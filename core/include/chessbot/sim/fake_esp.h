#pragma once
// ESP32 simuladas que hablan el protocolo UART real por el otro extremo de un par de puertos serie virtuales (pty).
// Sirven para probar los controladores serie sin hardware y para ensayar el sistema completo: el núcleo cree que
// hay placas conectadas. Corren en su propio hilo, igual que lo haría un microcontrolador independiente.
#include <fcntl.h>
#include <poll.h>
#include <pty.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <mutex>
#include <string>
#include <thread>

#include "chessbot/link/messages.h"

namespace chessbot {

/// Par pty: `slavePath` es el «puerto de la ESP32» que se le da al núcleo; `masterFd` lo maneja la ESP simulada.
class PtyPair {
 public:
  PtyPair() {
    char name[128];
    if (::openpty(&master_, &slave_, name, nullptr, nullptr) == 0) {
      path_ = name;
      ::fcntl(master_, F_SETFL, ::fcntl(master_, F_GETFL) | O_NONBLOCK);
    }
  }
  ~PtyPair() { if (master_ >= 0) ::close(master_); if (slave_ >= 0) ::close(slave_); }
  PtyPair(const PtyPair&) = delete;
  PtyPair& operator=(const PtyPair&) = delete;
  bool ok() const { return master_ >= 0; }
  const std::string& path() const { return path_; }
  int master() const { return master_; }

 private:
  int master_ = -1, slave_ = -1;  // el esclavo se mantiene abierto para que el pty no se cierre al abrirlo el núcleo
  std::string path_;
};

class FakeEsp {
 public:
  explicit FakeEsp(int masterFd, std::uint8_t role, std::string fw = "fake-1.0") : fd_(masterFd), role_(role), fw_(std::move(fw)) {}
  virtual ~FakeEsp() { stop(); }
  void start() {
    run_ = true;
    th_ = std::thread([this] { loop(); });
  }
  void stop() {
    run_ = false;
    if (th_.joinable()) th_.join();
  }
  /// Hace que la placa deje de contestar (cable desconectado, placa colgada).
  void setSilent(bool s) { silent_ = s; }
  int framesReceived() const { return rx_; }

 protected:
  virtual void onFrame(const link::Frame& f) = 0;
  virtual void tick(std::int64_t /*nowMs*/) {}
  void send(const link::Frame& f) {
    if (silent_) return;
    const auto b = link::encode(f);
    std::lock_guard<std::mutex> g(wm_);
    std::size_t off = 0;
    while (off < b.size()) {
      const ssize_t n = ::write(fd_, b.data() + off, b.size() - off);
      if (n > 0) off += static_cast<std::size_t>(n);
      else { pollfd p{fd_, POLLOUT, 0}; ::poll(&p, 1, 5); }
    }
  }
  void hello() { send(link::msg::encodeHello(seq_++, {role_, fw_})); }
  std::uint8_t seq_ = 1;
  std::atomic<bool> silent_{false};

 private:
  static std::int64_t now() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
  }
  void loop() {
    std::int64_t nextHello = 0;
    while (run_) {
      pollfd p{fd_, POLLIN, 0};
      ::poll(&p, 1, 10);
      if (p.revents & POLLIN) {
        std::uint8_t buf[256];
        const ssize_t n = ::read(fd_, buf, sizeof buf);
        for (ssize_t i = 0; i < n; ++i)
          if (auto f = dec_.push(buf[i])) {
            if (silent_) continue;
            ++rx_;
            if (f->type == link::msg::PING) hello();
            else onFrame(*f);
          }
      }
      const std::int64_t t = now();
      if (t >= nextHello) { hello(); nextHello = t + 1000; }
      if (!silent_) tick(t);
    }
  }
  int fd_;
  std::uint8_t role_;
  std::string fw_;
  std::atomic<bool> run_{false};
  std::atomic<int> rx_{0};
  std::thread th_;
  std::mutex wm_;
  link::Decoder dec_;
};

/// ESP32-S simulada: 96 lectores. Cambiar una casilla envía BOARD_STATE.
class FakeSensorEsp : public FakeEsp {
 public:
  explicit FakeSensorEsp(int fd) : FakeEsp(fd, link::msg::kRoleSensor, "fake-sensor-1.0") {}
  void setState(std::uint64_t occ, std::uint16_t zl = 0, std::uint16_t zr = 0) {
    { std::lock_guard<std::mutex> g(m_); st_.occupied = occ; st_.zoneLeft = zl; st_.zoneRight = zr; dirty_ = true; }
  }
 protected:
  void onFrame(const link::Frame& f) override {
    if (f.type == link::msg::REQUEST_STATE) dirty_ = true;
  }
  void tick(std::int64_t) override {
    if (tdirty_.exchange(false)) { link::msg::Telemetry t; { std::lock_guard<std::mutex> g(m_); t = tel_; } send(link::msg::encodeTelemetry(seq_++, t)); }
    if (!dirty_.exchange(false)) return;
    link::msg::BoardState s;
    std::vector<link::msg::TagEntry> tags;
    { std::lock_guard<std::mutex> g(m_); s = st_; tags = tags_; }
    s.timing = std::make_pair(scanMs_.load(), ageMs_.load());
    send(link::msg::encodeBoardState(seq_++, s));
    if (!tags.empty()) send(link::msg::encodeTagMap(seq_++, tags));
  }
 public:
  void setTags(std::vector<link::msg::TagEntry> t) { std::lock_guard<std::mutex> g(m_); tags_ = std::move(t); dirty_ = true; }
  void setTelemetry(const link::msg::Telemetry& t) { std::lock_guard<std::mutex> g(m_); tel_ = t; tdirty_ = true; }
  void setTiming(std::uint16_t scan, std::uint16_t age) { scanMs_ = scan; ageMs_ = age; }
 private:
  std::vector<link::msg::TagEntry> tags_;
  link::msg::Telemetry tel_;
  std::atomic<bool> tdirty_{false};
  std::atomic<std::uint16_t> scanMs_{0}, ageMs_{0};
  std::mutex m_;
  link::msg::BoardState st_;
  std::atomic<bool> dirty_{false};
};

/// ESP32-M simulada: acepta MOVE, avanza por los puntos a `speed` casillas/s y avisa. Ignora un MOVE repetido (mismo id).
class FakeMotorEsp : public FakeEsp {
 public:
  explicit FakeMotorEsp(int fd, double speed = 40) : FakeEsp(fd, link::msg::kRoleMotor, "fake-motor-1.0"), speed_(speed) {}
  void failNext(std::string code) { failCode_ = std::move(code); }
  void dropNextAcks(int n) { dropAcks_ = n; }  // simula una trama perdida: el Pi debe reenviar
  int movesStarted() const { return started_; }
  void setEstop(bool on) { estop_ = on; }

 protected:
  void onFrame(const link::Frame& f) override {
    using namespace link::msg;
    if (f.type == STOP) {
      if (busy_) { busy_ = false; send(encodeDone(seq_++, {id_, DONE_CANCELLED, ""})); }
      return;
    }
    if (f.type != MOVE) return;
    auto m = decodeMove(f);
    if (!m) { send({NAK, f.seq, {NAK_BAD_COMMAND}}); return; }
    if (busy_ && m->id == id_) { if (dropAcks_ <= 0) send({ACK, f.seq, {}}); else --dropAcks_; return; }  // reenvío
    if (estop_) { send({NAK, f.seq, {NAK_ESTOP}}); return; }
    if (busy_) { send({NAK, f.seq, {NAK_BUSY}}); return; }
    ++started_;
    if (dropAcks_ > 0) --dropAcks_; else send({ACK, f.seq, {}});
    busy_ = true; id_ = m->id; mv_ = *m; seg_ = 0; frac_ = 0; last_ = 0;
    if (!m->points.empty()) { x_ = m->points[0].first; y_ = m->points[0].second; }
  }
  void tick(std::int64_t t) override {
    using namespace link::msg;
    if (!busy_) return;
    if (last_ == 0) { last_ = t; return; }
    if (t - last_ < 20) return;
    double dist = speed_ * static_cast<double>(t - last_) / 1000.0 * 1000.0;  // milésimas de casilla
    last_ = t;
    while (dist > 0 && seg_ + 1 < mv_.points.size()) {
      const auto [x1, y1] = mv_.points[seg_ + 1];
      const double dx = x1 - x_, dy = y1 - y_, d = std::hypot(dx, dy);
      if (d <= dist) { x_ = x1; y_ = y1; dist -= d; ++seg_; }
      else { x_ += dx / d * dist; y_ += dy / d * dist; dist = 0; }
    }
    send(encodeProgress(seq_++, {id_, static_cast<std::int16_t>(x_), static_cast<std::int16_t>(y_), mv_.magnet}));
    if (seg_ + 1 >= mv_.points.size()) {
      busy_ = false;
      if (!failCode_.empty()) { send(encodeDone(seq_++, {id_, DONE_FAILED, failCode_})); failCode_.clear(); }
      else send(encodeDone(seq_++, {id_, DONE_COMPLETED, ""}));
    }
  }

 private:
  double speed_;
  bool busy_ = false;
  std::uint16_t id_ = 0;
  link::msg::MoveMsg mv_;
  std::size_t seg_ = 0;
  double frac_ = 0, x_ = 0, y_ = 0;
  std::int64_t last_ = 0;
  std::string failCode_;
  int dropAcks_ = 0;
  std::atomic<int> started_{0};
  std::atomic<bool> estop_{false};
};

}  // namespace chessbot

// ── FluidNC simulado (Grbl por texto) ──
#include <deque>
#include <sstream>
namespace chessbot {

class FakeFluidNc {
 public:
  explicit FakeFluidNc(int masterFd, double mmPerSec = 4000) : fd_(masterFd), speed_(mmPerSec) {}
  ~FakeFluidNc() { stop(); }
  void start() { run_ = true; th_ = std::thread([this] { loop(); }); }
  void stop() { run_ = false; if (th_.joinable()) th_.join(); }
  void failNextMove() { failNext_ = true; }
  void raiseAlarm() { alarm_ = true; }
  void setSilent(bool s) { silent_ = s; }
  bool magnet() const { return magnet_; }
  int moveLines() const { return moves_; }
  std::string lastLine() { std::lock_guard<std::mutex> g(m_); return last_; }

 private:
  struct Seg { int kind; double x, y; };  // kind 0 = movimiento, 1 = imán on, 2 = imán off, 3 = pausa
  static std::int64_t now() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
  void out(const std::string& s) {
    if (silent_) return;
    std::size_t off = 0;
    while (off < s.size()) {
      const ssize_t n = ::write(fd_, s.data() + off, s.size() - off);
      if (n > 0) off += static_cast<std::size_t>(n); else { pollfd p{fd_, POLLOUT, 0}; ::poll(&p, 1, 5); }
    }
  }
  std::string status() {
    char b[128];
    const char* st = alarm_ ? "Alarm" : (q_.empty() ? "Idle" : "Run");
    std::snprintf(b, sizeof b, "<%s|MPos:%.3f,%.3f,0.000|FS:0,0>\r\n", st, x_, y_);
    return b;
  }
  void handleLine(const std::string& l) {
    { std::lock_guard<std::mutex> g(m_); last_ = l; }
    if (alarm_ && l != "$X") { out("error:9\r\n"); return; }
    if (l == "$I") { out("[VER:3.7.0 FluidNC v3.7.0:]\r\nok\r\n"); return; }
    if (l[0] == 'G' && (l[1] == '0' || l[1] == '1') && l.find('X') != std::string::npos) {
      if (failNext_) { failNext_ = false; out("error:20\r\n"); return; }
      double x = 0, y = 0, f = 0;
      const auto px = l.find('X'), py = l.find('Y'), pf = l.find('F');
      if (px != std::string::npos) x = std::atof(l.c_str() + px + 1);
      if (py != std::string::npos) y = std::atof(l.c_str() + py + 1);
      if (pf != std::string::npos) f = std::atof(l.c_str() + pf + 1);
      ++moves_;
      (void)f;
      q_.push_back({0, x, y});
      pendingOk_++;  // el 'ok' se da cuando hay sitio en el planificador (máx. 4 segmentos en cola)
      return;
    }
    if (l.rfind("M62", 0) == 0 || l.rfind("M3", 0) == 0) { q_.push_back({1, 0, 0}); pendingOk_++; return; }
    if (l.rfind("M63", 0) == 0 || l.rfind("M5", 0) == 0) { q_.push_back({2, 0, 0}); pendingOk_++; return; }
    if (l.rfind("G4", 0) == 0) { q_.push_back({3, 0, 0}); pendingOk_++; return; }
    out("ok\r\n");  // G90/G21/G94…
  }
  void loop() {
    std::string buf;
    std::int64_t last = now();
    while (run_) {
      pollfd p{fd_, POLLIN, 0};
      ::poll(&p, 1, 5);
      if (p.revents & POLLIN) {
        char c[256];
        const ssize_t n = ::read(fd_, c, sizeof c);
        for (ssize_t i = 0; i < n; ++i) {
          const char ch = c[i];
          if (silent_) continue;
          if (ch == '?') out(status());
          else if (ch == '!') held_ = true;
          else if (ch == 0x18) { q_.clear(); held_ = false; pendingOk_ = 0; out("\r\nGrbl 3.7 [FluidNC v3.7.0]\r\n"); }
          else if (ch == '\n') { if (!buf.empty()) handleLine(buf); buf.clear(); }
          else if (ch != '\r') buf.push_back(ch);
        }
      }
      const std::int64_t t = now();
      const double dt = static_cast<double>(t - last) / 1000.0;
      last = t;
      if (silent_ || alarm_ || held_) continue;
      double dist = speed_ * dt;
      while (!q_.empty()) {
        Seg& s = q_.front();
        if (s.kind == 1) { magnet_ = true; q_.pop_front(); continue; }
        if (s.kind == 2) { magnet_ = false; q_.pop_front(); continue; }
        if (s.kind == 3) { q_.pop_front(); continue; }
        if (dist <= 0) break;
        const double dx = s.x - x_, dy = s.y - y_, d = std::hypot(dx, dy);
        if (d <= dist) { x_ = s.x; y_ = s.y; dist -= d; q_.pop_front(); }
        else { x_ += dx / d * dist; y_ += dy / d * dist; dist = 0; }
      }
      while (pendingOk_ > 0 && q_.size() < 4) { out("ok\r\n"); --pendingOk_; }
    }
  }
  int fd_;
  double speed_;
  std::atomic<bool> run_{false}, failNext_{false}, alarm_{false}, silent_{false}, held_{false}, magnet_{false};
  std::atomic<int> moves_{0};
  std::thread th_;
  std::mutex m_;
  std::string last_;
  std::deque<Seg> q_;
  int pendingOk_ = 0;
  double x_ = 0, y_ = 0;
};

}  // namespace chessbot
