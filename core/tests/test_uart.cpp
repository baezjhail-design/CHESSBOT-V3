// Controladores serie contra ESP32 simuladas por pty: protocolo real, sin hardware.
#include <chrono>
#include <thread>

#include "chessbot/domain/position.h"
#include "chessbot/link/messages.h"
#include "chessbot/link/uart_board.h"
#include "chessbot/link/uart_motion.h"
#include "chessbot/sim/fake_esp.h"
#include "check.h"

using namespace chessbot;
using namespace chessbot::link;

static void runUntil(Loop& loop, const std::function<bool()>& done, int ms = 5000) {
  const auto t0 = loop.nowMs();
  auto id = loop.every(10, [&] { if (done() || loop.nowMs() - t0 > ms) loop.stop(); });
  loop.run();
  loop.cancel(id);
}

TEST(uart_messages_roundtrip) {
  msg::BoardState b;
  b.occupied = 0xFFFF00000000FFFFull; b.zoneLeft = 0xA5A5; b.zoneRight = 0x0001;
  std::array<std::uint8_t, 64> pcs{};
  pcs[4] = msg::pieceCode(Piece{PieceType::King, Color::White});
  pcs[60] = msg::pieceCode(Piece{PieceType::King, Color::Black});
  b.pieces = pcs;
  auto d = msg::decodeBoardState(encode(msg::encodeBoardState(7, b)).size() ? msg::encodeBoardState(7, b) : Frame{});
  CHECK(d && d->occupied == b.occupied && d->zoneLeft == 0xA5A5 && d->pieces && *d->pieces == pcs);
  CHECK(msg::pieceFromCode(pcs[60]) == (Piece{PieceType::King, Color::Black}));
  msg::MoveMsg m; m.id = 513; m.phase = 1; m.magnet = true; m.zone = 1; m.zoneSlot = 9; m.points = {{0, 8000}, {-500, 3250}};
  auto mm = msg::decodeMove(msg::encodeMove(3, m));
  CHECK(mm && mm->id == 513 && mm->zone == 1 && mm->zoneSlot == 9 && mm->points == m.points);
  CHECK(!msg::decodeMove(Frame{msg::MOVE, 1, {1, 2}}));  // truncado
  auto dn = msg::decodeDone(msg::encodeDone(1, {9, msg::DONE_FAILED, "MOTION_TIMEOUT"}));
  CHECK(dn && dn->error == "MOTION_TIMEOUT" && dn->id == 9);
}

TEST(uart_board_reports_changes_and_96_readers) {
  Loop loop;
  PtyPair pty;
  CHECK(pty.ok());
  FakeSensorEsp esp(pty.master());
  esp.start();
  SerialBoard board(loop, pty.path());
  std::vector<BoardObservation> seen;
  board.subscribe([&](const BoardObservation& o) { seen.push_back(o); });
  board.start();
  const auto start = Position::startpos().occupancy();
  esp.setState(start, 0, 0);
  runUntil(loop, [&] { return !seen.empty(); });
  CHECK(board.online());
  CHECK_EQ(board.firmware(), std::string("fake-sensor-1.0"));
  CHECK(!seen.empty() && seen.back().occupied == start);
  // levantar e2 y dejar una pieza capturada en la zona derecha, ranura 3 → cambia → nueva observación
  const std::size_t n = seen.size();
  esp.setState(start & ~(1ull << 12), 0, 1u << 3);
  runUntil(loop, [&] { return seen.size() > n; });
  CHECK(seen.size() == n + 1);
  CHECK(!(seen.back().occupied & (1ull << 12)) && seen.back().zoneRight == (1u << 3));
  // el mismo estado repetido no genera observación
  esp.setState(start & ~(1ull << 12), 0, 1u << 3);
  runUntil(loop, [] { return false; }, 300);
  CHECK(seen.size() == n + 1);
  esp.stop();
}

TEST(uart_board_goes_offline_when_silent) {
  Loop loop;
  PtyPair pty;
  FakeSensorEsp esp(pty.master());
  esp.start();
  SerialBoard board(loop, pty.path());
  board.start();
  esp.setState(1);
  runUntil(loop, [&] { return board.online(); });
  CHECK(board.online());
  esp.setSilent(true);
  runUntil(loop, [&] { return !board.online(); }, 6000);
  CHECK(!board.online());
  CHECK(!board.latest().has_value());
  esp.setSilent(false);  // vuelve: se recupera sola
  runUntil(loop, [&] { return board.online(); }, 4000);
  CHECK(board.online());
  esp.stop();
}

static MotionCommand cmd(const char* id, std::vector<Point> wp, bool magnet = true) {
  MotionCommand c;
  c.commandId = id; c.phase = MotionPhase::Carrying; c.magnet = magnet; c.waypoints = std::move(wp);
  c.from = 12; c.to = 28;
  return c;
}

struct MotionRig {
  Loop loop;
  PtyPair pty;
  FakeMotorEsp esp{pty.master(), 60};
  SerialMotion mot{loop, pty.path()};
  std::vector<MotionUpdate> ups;
  MotionRig() { esp.start(); mot.start(); runUntil(loop, [&] { return mot.online(); }); }
  ~MotionRig() { esp.stop(); }
  void run(MotionCommand c) { ups.clear(); mot.execute(c, [this](const MotionUpdate& u) { ups.push_back(u); }); }
  bool finished() const { return !ups.empty() && isFinal(ups.back().status); }
};

TEST(uart_motion_executes_and_reports_progress) {
  MotionRig r;
  CHECK(r.mot.online());
  r.run(cmd("c1", {{4.5, 6.5}, {4.5, 4.5}, {3.5, 4.5}}));
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.finished());
  CHECK(r.ups.front().status == MotionStatus::Accepted);
  CHECK(r.ups.back().status == MotionStatus::Completed);
  int running = 0;
  for (auto& u : r.ups) if (u.status == MotionStatus::Running) ++running;
  CHECK(running >= 1);
  CHECK(r.mot.position() == (Point{3.5, 4.5}));
  CHECK_EQ(r.esp.movesStarted(), 1);
}

TEST(uart_motion_resends_when_ack_is_lost_without_duplicating) {
  MotionRig r;
  r.esp.dropNextAcks(2);  // se pierden dos acuses: el Pi reenvía; el firmware no ejecuta dos veces
  r.run(cmd("c2", {{1, 1}, {2, 1}}));
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Completed);
  CHECK_EQ(r.esp.movesStarted(), 1);
}

TEST(uart_motion_firmware_failure_is_reported) {
  MotionRig r;
  r.esp.failNext("MOTION_TIMEOUT");
  r.run(cmd("c3", {{1, 1}, {5, 1}}));
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Failed);
  CHECK_EQ(r.ups.back().errorCode, std::string("MOTION_TIMEOUT"));
  CHECK(!r.ups.back().magnet);
}

TEST(uart_motion_stop_cancels_and_busy_is_rejected) {
  MotionRig r;
  r.run(cmd("c4", {{0, 0}, {8, 0}, {8, 8}}));
  std::vector<MotionUpdate> second;
  r.mot.execute(cmd("c5", {{0, 0}, {1, 0}}), [&](const MotionUpdate& u) { second.push_back(u); });
  runUntil(r.loop, [&] { return !second.empty(); }, 500);
  CHECK(!second.empty() && second.back().status == MotionStatus::Failed && second.back().errorCode == "MOTION_COMMAND_REJECTED");
  r.mot.stop();
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Cancelled);
}

TEST(uart_motion_estop_and_offline) {
  MotionRig r;
  r.esp.setEstop(true);
  r.run(cmd("c6", {{0, 0}, {1, 0}}));
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Failed);
  CHECK_EQ(r.ups.back().errorCode, std::string("EMERGENCY_STOP_ACTIVE"));
  r.esp.setEstop(false);
  r.esp.setSilent(true);  // la placa se cuelga: sin ACK tras 4 intentos → DEVICE_OFFLINE
  r.run(cmd("c7", {{0, 0}, {1, 0}}));
  runUntil(r.loop, [&] { return r.finished(); }, 4000);
  CHECK(r.ups.back().status == MotionStatus::Failed);
  CHECK_EQ(r.ups.back().errorCode, std::string("DEVICE_OFFLINE"));
}

// ───────── FluidNC (G-code) ─────────
#include "chessbot/link/gcode_motion.h"

struct GRig {
  Loop loop;
  PtyPair pty;
  FakeFluidNc esp;
  GcodeMotion mot{loop, pty.path()};
  std::vector<MotionUpdate> ups;
  explicit GRig(double speed = 20000) : esp(pty.master(), speed) { esp.start(); mot.start(); runUntil(loop, [&] { return mot.online(); }, 3000); }
  void run(MotionCommand c) { ups.clear(); mot.execute(c, [this](const MotionUpdate& u) { ups.push_back(u); }); }
  bool finished() const { return !ups.empty() && isFinal(ups.back().status); }
};

TEST(gcode_coordinates_and_version) {
  GRig r;
  CHECK(r.mot.online());
  CHECK_EQ(r.mot.firmware(), std::string("3.7.0 FluidNC v3.7.0"));
  CHECK_EQ(r.mot.lineFor(Point{0, 8}, 1000, true), std::string("G0 X100.00 Y0.00 F1000\n"));   // HOME: x = 2 columnas de zona
  CHECK_EQ(r.mot.lineFor(Point{4.5, 4.5}, 6000, false), std::string("G1 X325.00 Y175.00 F6000\n"));
  CHECK(r.mot.toBoard(325, 175) == (Point{4.5, 4.5}));
  CHECK(r.mot.toBoard(100, 0) == (Point{0, 8}));
}

TEST(gcode_carry_turns_magnet_on_then_off_and_reports_completion) {
  GRig r(300);
  r.run(cmd("g1", {{4.5, 6.5}, {4.5, 4.5}, {3.5, 4.5}}));
  bool sawMagnetOn = false;
  runUntil(r.loop, [&] { sawMagnetOn |= r.esp.magnet(); return r.finished(); });
  CHECK(r.finished());
  CHECK(r.ups.front().status == MotionStatus::Accepted);
  CHECK(r.ups.back().status == MotionStatus::Completed);
  CHECK(sawMagnetOn);
  CHECK(!r.esp.magnet());
  CHECK(r.mot.position() == (Point{3.5, 4.5}));
}

TEST(gcode_seek_does_not_use_magnet) {
  GRig r;
  auto c = cmd("g2", {{0, 8}, {2, 8}, {2, 6}}, false);
  c.phase = MotionPhase::Seeking;
  r.run(c);
  bool magnet = false;
  runUntil(r.loop, [&] { magnet |= r.esp.magnet(); return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Completed);
  CHECK(!magnet);
}

TEST(gcode_error_from_firmware_fails_the_move) {
  GRig r;
  r.esp.failNextMove();
  r.run(cmd("g3", {{1, 1}, {5, 1}}));
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Failed);
  CHECK_EQ(r.ups.back().errorCode, std::string("MOTION_COMMAND_REJECTED"));
  CHECK(!r.ups.back().magnet);
}

TEST(gcode_alarm_means_emergency_stop) {
  GRig r(400);
  r.run(cmd("g4", {{0, 8}, {8, 8}, {8, 0}}));
  runUntil(r.loop, [&] { return r.ups.size() > 1; }, 1000);
  r.esp.raiseAlarm();
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Failed);
  CHECK_EQ(r.ups.back().errorCode, std::string("EMERGENCY_STOP_ACTIVE"));
  // con alarma activa no se aceptan comandos nuevos
  r.run(cmd("g5", {{0, 8}, {1, 8}}));
  runUntil(r.loop, [&] { return r.finished(); }, 1000);
  CHECK_EQ(r.ups.back().errorCode, std::string("EMERGENCY_STOP_ACTIVE"));
}

TEST(gcode_stop_cancels_and_releases_magnet) {
  GRig r(400);
  r.run(cmd("g6", {{0, 0}, {8, 0}, {8, 8}, {0, 8}}));
  runUntil(r.loop, [&] { return r.esp.magnet(); }, 1500);
  r.mot.stop();
  runUntil(r.loop, [&] { return r.finished(); });
  CHECK(r.ups.back().status == MotionStatus::Cancelled);
  runUntil(r.loop, [] { return false; }, 200);
  CHECK(!r.esp.magnet());
}

TEST(gcode_silent_board_is_offline) {
  GRig r;
  r.esp.setSilent(true);
  runUntil(r.loop, [&] { return !r.mot.online(); }, 6000);
  CHECK(!r.mot.online());
  r.run(cmd("g7", {{0, 8}, {1, 8}}));
  runUntil(r.loop, [&] { return r.finished(); }, 1000);
  CHECK_EQ(r.ups.back().errorCode, std::string("DEVICE_OFFLINE"));
}

// ───────── Etiquetas, telemetría, tiempos ─────────
#include <cstdio>
#include <fstream>

static std::vector<msg::TagEntry> startTags(std::uint32_t base = 0x1000) {
  std::vector<msg::TagEntry> t;
  const Position p = Position::startpos();
  std::uint32_t uid = base;
  for (int sq = 0; sq < 64; ++sq) if (!p.at(sq).empty()) t.push_back({static_cast<std::uint8_t>(sq), uid++});
  return t;
}

TEST(tagmap_and_telemetry_roundtrip) {
  auto t = startTags();
  auto d = msg::decodeTagMap(msg::encodeTagMap(1, t));
  CHECK(d && d->size() == 32 && (*d)[31].uid == t[31].uid);
  CHECK(!msg::decodeTagMap(Frame{msg::TAG_MAP, 1, {3, 0, 0}}));
  CHECK(!msg::decodeTagMap(Frame{msg::TAG_MAP, 1, {1, 96, 0, 0, 0, 0}}));  // antena fuera de rango
  msg::Telemetry tl; tl.tempsDeci = {253, -32768, 612}; tl.fanPct = 70; tl.estop = true;
  auto dt = msg::decodeTelemetry(msg::encodeTelemetry(2, tl));
  CHECK(dt && dt->tempsDeci[0] == 253 && dt->tempsDeci[2] == 612 && dt->fanPct == 70 && dt->estop);
  msg::BoardState b; b.timing = std::make_pair<std::uint16_t, std::uint16_t>(310, 40);
  auto db = msg::decodeBoardState(msg::encodeBoardState(1, b));
  CHECK(db && db->timing && db->timing->first == 310 && db->timing->second == 40);
}

TEST(tag_calibration_from_start_position) {
  TagRegistry reg;
  CHECK_EQ(calibrateFromStart(startTags(), reg), std::string(""));
  CHECK_EQ(reg.size(), static_cast<std::size_t>(32));
  CHECK(reg.lookup(0x1000) && *reg.lookup(0x1000) == (Piece{PieceType::Rook, Color::White}));  // a1
  auto missing = startTags(); missing.pop_back();
  TagRegistry r2;
  CHECK_EQ(calibrateFromStart(missing, r2), std::string("CALIBRATION_MISSING_PIECES"));
  CHECK_EQ(r2.size(), static_cast<std::size_t>(0));
  auto dup = startTags(); dup[1].uid = dup[0].uid;
  CHECK_EQ(calibrateFromStart(dup, r2), std::string("CALIBRATION_DUPLICATE_TAG"));
  auto wrong = startTags(); wrong[0].antenna = 28;  // e4 vacía en la posición inicial
  CHECK_EQ(calibrateFromStart(wrong, r2), std::string("CALIBRATION_WRONG_POSITION"));
  auto zone = startTags(); zone[0].antenna = 70;
  CHECK_EQ(calibrateFromStart(zone, r2), std::string("CALIBRATION_PIECES_OUTSIDE"));
}

TEST(tag_registry_saves_and_loads_atomically) {
  TagRegistry a;
  calibrateFromStart(startTags(0xAB00), a);
  const std::string path = "/tmp/chessbot-tags-test.json";
  CHECK(a.save(path));
  TagRegistry b;
  CHECK(b.load(path));
  CHECK_EQ(b.size(), static_cast<std::size_t>(32));
  CHECK(b.lookup(0xAB00 + 4) && *b.lookup(0xAB00 + 4) == (Piece{PieceType::King, Color::White}));
  { std::ofstream(path) << "{ roto"; }
  TagRegistry c;
  CHECK(!c.load(path));  // JSON dañado: no se carga nada
  std::remove(path.c_str());
}

TEST(uart_board_identifies_pieces_reports_latency_and_telemetry) {
  Loop loop;
  PtyPair pty;
  FakeSensorEsp esp(pty.master());
  esp.start();
  TagRegistry reg;
  calibrateFromStart(startTags(), reg);
  SerialBoard board(loop, pty.path());
  board.setRegistry(&reg);
  std::vector<msg::Telemetry> tel;
  board.onTelemetry([&](const msg::Telemetry& t) { tel.push_back(t); });
  std::optional<BoardObservation> last;
  board.subscribe([&](const BoardObservation& o) { last = o; });
  board.start();
  esp.setTiming(310, 40);
  esp.setTags(startTags());
  esp.setState(Position::startpos().occupancy());
  runUntil(loop, [&] { return last && last->pieces; });
  CHECK(last && last->pieces && (*last->pieces)[4] == (Piece{PieceType::King, Color::White}) && (*last->pieces)[60] == (Piece{PieceType::King, Color::Black}));
  CHECK(board.detectionMs() && *board.detectionMs() == 350);
  CHECK_EQ(board.unknownTags(), 0);
  // una etiqueta desconocida se cuenta pero no inventa una pieza
  auto t2 = startTags(); t2[0].uid = 0xDEAD;
  esp.setTags(t2);
  runUntil(loop, [&] { return board.unknownTags() == 1; });
  CHECK_EQ(board.unknownTags(), 1);
  CHECK((*board.latest()->pieces)[0].empty());
  // telemetría y parada de emergencia
  msg::Telemetry t; t.tempsDeci = {412, 355, -32768}; t.fanPct = 55; t.estop = true;
  esp.setTelemetry(t);
  runUntil(loop, [&] { return !tel.empty(); });
  CHECK(!tel.empty() && tel.back().estop && tel.back().tempsDeci[0] == 412 && tel.back().fanPct == 55);
  esp.stop();
}
