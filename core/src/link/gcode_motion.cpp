#include "chessbot/link/gcode_motion.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>

#include "chessbot/motion/planner.h"

namespace chessbot {

GcodeMotion::GcodeMotion(Loop& loop, std::string path, int baud, GcodeConfig cfg) : loop_(loop), link_(loop, std::move(path), baud), cfg_(std::move(cfg)) {
  link_.setOnBytes([this](const char* p, std::size_t n) { onBytes(p, n); });
}

void GcodeMotion::start() {
  if (link_.open()) link_.sendRaw("$I\n");
  loop_.every(1000, [this] {
    if (!link_.isOpen()) { if (link_.open()) link_.sendRaw("$I\n"); return; }
    if (!busy_) link_.sendRaw("?");  // con movimiento en curso ya sondea poll()
    if (busy_ && !isOpenAlive()) finish(MotionStatus::Failed, "DEVICE_OFFLINE");
  });
}

// Tablero: (0,0) esquina de a8, y hacia abajo; (0,8) es HOME = origen de la máquina en Y. Máquina: Y crece hacia las negras.
std::string GcodeMotion::lineFor(Point p, double feed, bool rapid) const {
  char b[96];
  std::snprintf(b, sizeof b, "%s X%.2f Y%.2f F%.0f\n", rapid ? "G0" : "G1", (p.x + cfg_.xOffsetSq) * cfg_.squareMm, (8.0 - p.y) * cfg_.squareMm, feed);
  return b;
}
Point GcodeMotion::toBoard(double mx, double my) const { return Point{mx / cfg_.squareMm - cfg_.xOffsetSq, 8.0 - my / cfg_.squareMm}; }

void GcodeMotion::emit(MotionStatus st) {
  if (cb_) cb_(MotionUpdate{cmd_.commandId, st, cmd_.phase, pos_, magnet_, ""});
}

void GcodeMotion::finish(MotionStatus st, const std::string& err) {
  if (!busy_) return;
  busy_ = false;
  loop_.cancel(pollTimer_);
  loop_.cancel(totalTimer_);
  loop_.cancel(stopTimer_);
  pending_.clear();
  if (st != MotionStatus::Completed) magnet_ = false;
  auto cb = std::move(cb_);
  cb_ = nullptr;
  if (cb) cb(MotionUpdate{cmd_.commandId, st, cmd_.phase, pos_, magnet_, err});
}

void GcodeMotion::execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) {
  auto failNow = [&](const char* code) {
    loop_.post([=, this] { onUpdate(MotionUpdate{cmd.commandId, MotionStatus::Failed, cmd.phase, pos_, false, code}); });
  };
  if (!online()) return failNow("DEVICE_OFFLINE");
  if (busy_ || state_.rfind("Alarm", 0) == 0) return failNow(busy_ ? "MOTION_COMMAND_REJECTED" : "EMERGENCY_STOP_ACTIVE");
  if (cmd.waypoints.empty()) return failNow("MOTION_COMMAND_REJECTED");
  busy_ = true; accepted_ = false; stopping_ = false; allSent_ = false; inFlight_ = 0;
  cmd_ = cmd; cb_ = std::move(onUpdate);
  pending_.clear();
  const auto& wp = cmd.waypoints;
  pending_.push_back("G90 G21 G94\n");
  pending_.push_back(lineFor(wp[0], cfg_.travelFeed, true));  // para Carrying ya está ahí: no se mueve
  if (cmd.magnet) {
    pending_.push_back(cfg_.magnetOn + "\n");
    pending_.push_back("G4 P" + std::to_string(cfg_.settleMs / 1000.0) + "\n");
  }
  for (std::size_t i = 1; i < wp.size(); ++i) pending_.push_back(lineFor(wp[i], cmd.magnet ? cfg_.carryFeed : cfg_.travelFeed, !cmd.magnet));
  if (cmd.magnet) {
    pending_.push_back("G4 P" + std::to_string(cfg_.settleMs / 1000.0) + "\n");  // se espera a llegar antes de soltar la pieza
    pending_.push_back(cfg_.magnetOff + "\n");
  }
  magnet_ = cmd.magnet;
  pump();
  pollTimer_ = loop_.every(100, [this] { poll(); });
  const double len = pathLength(wp);
  totalTimer_ = loop_.after(static_cast<std::int64_t>(len * 4000) + 8000, [this] {
    stop();
    finish(MotionStatus::Timeout, "MOTION_TIMEOUT");
  });
}

void GcodeMotion::pump() {
  while (!pending_.empty() && inFlight_ < cfg_.window) {
    if (!link_.sendRaw(pending_.front())) break;
    pending_.pop_front();
    ++inFlight_;
  }
  if (pending_.empty() && busy_) allSent_ = true;
}

void GcodeMotion::poll() {
  if (!busy_) return;
  link_.sendRaw("?");
  if (!isOpenAlive()) finish(MotionStatus::Failed, "DEVICE_OFFLINE");
}

void GcodeMotion::stop() {
  // '!' detiene la cabeza al instante; 0x18 (reset suave) vacía la cola; luego se apaga el imán por si quedó activo.
  link_.sendRaw("!");
  link_.sendRaw(std::string(1, '\x18'));
  link_.sendRaw(cfg_.magnetOff + "\n");
  if (!busy_) return;
  stopping_ = true;
  pending_.clear();
  loop_.cancel(stopTimer_);
  stopTimer_ = loop_.after(600, [this] { finish(MotionStatus::Cancelled, ""); });
}

void GcodeMotion::onBytes(const char* p, std::size_t n) {
  rx_.append(p, n);
  for (std::size_t nl; (nl = rx_.find_first_of("\r\n")) != std::string::npos;) {
    std::string line = rx_.substr(0, nl);
    rx_.erase(0, nl + 1);
    if (!line.empty()) onLine(line);
  }
  if (rx_.size() > 512) rx_.clear();  // basura sin salto de línea
}

void GcodeMotion::onLine(const std::string& line) {
  lastRx_ = loop_.nowMs();
  if (line == "ok") {
    if (inFlight_ > 0) --inFlight_;
    if (!busy_ || stopping_) return;
    if (!accepted_) { accepted_ = true; emit(MotionStatus::Accepted); }
    pump();
    return;
  }
  if (line.rfind("error:", 0) == 0) {
    if (inFlight_ > 0) --inFlight_;
    if (busy_ && !stopping_) { stop(); finish(MotionStatus::Failed, "MOTION_COMMAND_REJECTED"); }
    return;
  }
  if (line.rfind("ALARM:", 0) == 0) {
    state_ = "Alarm";
    if (busy_) finish(MotionStatus::Failed, "EMERGENCY_STOP_ACTIVE");
    return;
  }
  if (line.rfind("[VER:", 0) == 0) {
    const auto e = line.find(':', 5);
    fw_ = line.substr(5, e == std::string::npos ? std::string::npos : e - 5);
    return;
  }
  if (line[0] == '<') {  // <Idle|MPos:x,y,z|FS:..>
    const auto bar = line.find('|');
    state_ = line.substr(1, (bar == std::string::npos ? line.size() : bar) - 1);
    const auto m = line.find("MPos:");
    if (m != std::string::npos) {
      double x = 0, y = 0;
      if (std::sscanf(line.c_str() + m + 5, "%lf,%lf", &x, &y) == 2) pos_ = toBoard(x, y);
    }
    if (!busy_ || stopping_) return;
    if (state_.rfind("Alarm", 0) == 0) return finish(MotionStatus::Failed, "EMERGENCY_STOP_ACTIVE");
    if (state_.rfind("Run", 0) == 0 || state_.rfind("Jog", 0) == 0) { emit(MotionStatus::Running); return; }
    // Idle con todo enviado y confirmado: el movimiento terminó de verdad (no basta con los 'ok').
    if (state_ == "Idle" && allSent_ && inFlight_ == 0 && accepted_) {
      pos_ = cmd_.waypoints.back();
      finish(MotionStatus::Completed, "");
    }
  }
}

}  // namespace chessbot
