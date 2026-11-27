#include "chessbot/link/uart_motion.h"

#include <cmath>

#include "chessbot/link/messages.h"
#include "chessbot/motion/planner.h"

namespace chessbot {
using namespace link::msg;

SerialMotion::SerialMotion(Loop& loop, std::string path, int baud) : loop_(loop), link_(loop, std::move(path), baud) {
  link_.setOnFrame([this](const link::Frame& f) { onFrame(f); });
}

void SerialMotion::start() {
  link_.open();
  loop_.every(1000, [this] { watchdog(); });
}

void SerialMotion::watchdog() {
  if (!link_.isOpen()) link_.open();
  else if (!link_.alive(1500)) link_.send({PING, link_.nextSeq(), {}});
  // El cable se cayó con un movimiento en curso: no se sabe dónde está el imán → fallo, no se supone nada.
  if (busy_ && !link_.alive(3000)) finish(MotionStatus::Failed, "DEVICE_OFFLINE");
}

void SerialMotion::emit(MotionStatus st, const std::string& err) {
  if (cb_) cb_(MotionUpdate{cmd_.commandId, st, cmd_.phase, pos_, magnet_, err});
}

void SerialMotion::finish(MotionStatus st, const std::string& err) {
  if (!busy_) return;
  busy_ = false;
  loop_.cancel(ackTimer_);
  loop_.cancel(totalTimer_);
  loop_.cancel(stopTimer_);
  if (st != MotionStatus::Completed) magnet_ = false;
  auto cb = std::move(cb_);
  cb_ = nullptr;
  if (cb) cb(MotionUpdate{cmd_.commandId, st, cmd_.phase, pos_, magnet_, err});
}

void SerialMotion::sendMove() {
  MoveMsg m;
  m.id = wireId_;
  m.phase = static_cast<std::uint8_t>(cmd_.phase);
  m.magnet = cmd_.magnet;
  m.zone = cmd_.zone;
  m.zoneSlot = cmd_.zoneSlot;
  for (const Point& p : cmd_.waypoints)
    m.points.emplace_back(static_cast<std::int16_t>(std::lround(p.x * 1000)), static_cast<std::int16_t>(std::lround(p.y * 1000)));
  link_.send(encodeMove(moveSeq_, m));
}

void SerialMotion::execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) {
  auto failNow = [&](const char* code) {
    loop_.post([=, this] { onUpdate(MotionUpdate{cmd.commandId, MotionStatus::Failed, cmd.phase, pos_, false, code}); });
  };
  if (!online()) return failNow("DEVICE_OFFLINE");
  if (busy_) return failNow("MOTION_COMMAND_REJECTED");
  if (cmd.waypoints.empty() || cmd.waypoints.size() > 50) return failNow("MOTION_COMMAND_REJECTED");
  busy_ = true;
  accepted_ = false;
  cmd_ = cmd;
  cb_ = std::move(onUpdate);
  magnet_ = cmd.magnet;
  ++wireId_;
  moveSeq_ = link_.nextSeq();
  tries_ = 1;
  sendMove();
  ackTimer_ = loop_.every(300, [this] {
    if (accepted_) return;
    if (++tries_ > 4) return finish(MotionStatus::Failed, "DEVICE_OFFLINE");  // 4 intentos sin ACK
    sendMove();
  });
  // Tiempo máximo: recorrido a un mínimo de 0,25 casillas/s + margen. Pasado eso, el estado es dudoso: Timeout.
  const double len = pathLength(cmd.waypoints);
  totalTimer_ = loop_.after(static_cast<std::int64_t>(len * 4000) + 8000, [this] {
    link_.send({STOP, link_.nextSeq(), {}});
    finish(MotionStatus::Timeout, "MOTION_TIMEOUT");
  });
}

void SerialMotion::stop() {
  if (!busy_) { link_.send({STOP, link_.nextSeq(), {}}); return; }
  link_.send({STOP, link_.nextSeq(), {}});
  loop_.cancel(stopTimer_);
  int n = 0;
  stopTimer_ = loop_.every(200, [this, n]() mutable {  // se repite hasta que la ESP32 confirma con DONE(cancelado)
    if (++n > 5) return finish(MotionStatus::Cancelled, "");  // sin respuesta: se da por cancelado, el imán ya no se considera activo
    link_.send({STOP, link_.nextSeq(), {}});
  });
}

void SerialMotion::onFrame(const link::Frame& f) {
  switch (f.type) {
    case HELLO:
      if (auto h = decodeHello(f); h && h->role == kRoleMotor) { seenHello_ = true; fw_ = h->firmware; }
      return;
    case ACK:
      if (busy_ && !accepted_ && f.seq == moveSeq_) {
        accepted_ = true;
        loop_.cancel(ackTimer_);
        emit(MotionStatus::Accepted);
      }
      return;
    case NAK:
      if (busy_ && f.seq == moveSeq_)
        finish(MotionStatus::Failed, !f.payload.empty() && f.payload[0] == NAK_ESTOP ? "EMERGENCY_STOP_ACTIVE" : "MOTION_COMMAND_REJECTED");
      return;
    case PROGRESS:
      if (auto p = decodeProgress(f); p && busy_ && p->id == wireId_) {
        if (!accepted_) { accepted_ = true; loop_.cancel(ackTimer_); emit(MotionStatus::Accepted); }
        pos_ = Point{p->x / 1000.0, p->y / 1000.0};
        magnet_ = p->magnet;
        emit(MotionStatus::Running);
      }
      return;
    case DONE:
      if (auto d = decodeDone(f); d && busy_ && d->id == wireId_) {
        if (!accepted_) { accepted_ = true; emit(MotionStatus::Accepted); }
        const MotionStatus st = d->status == DONE_COMPLETED ? MotionStatus::Completed : d->status == DONE_CANCELLED ? MotionStatus::Cancelled : MotionStatus::Failed;
        if (st == MotionStatus::Completed) pos_ = cmd_.waypoints.back();
        finish(st, st == MotionStatus::Failed ? (d->error.empty() ? "MOTION_COMMAND_REJECTED" : d->error) : "");
      }
      return;
    default:
      return;
  }
}

}  // namespace chessbot
