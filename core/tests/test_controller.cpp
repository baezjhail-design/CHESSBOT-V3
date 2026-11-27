#include <memory>

#include "chessbot/application/game_controller.h"
#include "chessbot/engine/builtin_engine.h"
#include "chessbot/sim/sim_board.h"
#include "chessbot/sim/sim_motion.h"
#include "check.h"

using namespace chessbot;
using nlohmann::json;

namespace {
struct FailingEngine : IEngine {
  void think(const EngineRequest&, std::function<void(EngineResult)> done) override { done({false, "", "ENGINE_UNAVAILABLE"}); }
  void cancel() override {}
  bool available() const override { return true; }
  std::string name() const override { return "failing"; }
};

struct Rig {
  Loop loop{true};
  SimBoard board{[this] { return loop.wallMs(); }};
  SimMotion motion{loop, board, 50.0};  // rápido para que las pruebas avancen poco tiempo virtual
  BuiltinEngine builtin;
  FailingEngine failing;
  std::unique_ptr<GameController> gc;
  std::vector<json> events;

  explicit Rig(bool failingPrimary = false, ControllerConfig cfg = {}) {
    cfg.mirrorUiMove = [this](std::uint64_t occ, int zone, int slot) {
      board.setOccupancy(occ);
      if (zone >= 0) board.addToZone(zone, slot);
    };
    cfg.prepareBoard = [this](std::uint64_t occ) { board.setOccupancy(occ); board.setZones(0, 0); };
    cfg.thinkMs = 10;
    cfg.demoPauseMs = 10;
    board.setOccupancy(Position::startpos().occupancy());
    gc = std::make_unique<GameController>(loop, motion, board, failingPrimary ? static_cast<IEngine*>(&failing) : nullptr, builtin, cfg);
    gc->setSink([this](const json& j) { events.push_back(j); });
  }
  void run(int ms) { for (int t = 0; t < ms; t += 50) loop.advance(50); }
  bool runUntil(const std::function<bool()>& pred, int maxMs = 60000) {
    for (int t = 0; t < maxMs; t += 50) { if (pred()) return true; loop.advance(50); }
    return pred();
  }
  std::string phase() { return gc->snapshot()["phase"]; }
  int moveCount() { return static_cast<int>(gc->snapshot()["moves"].size()); }
  bool boardMatchesFen() {
    auto p = Position::fromFen(gc->snapshot()["fen"].get<std::string>());
    return p && p->occupancy() == board.occupancy();
  }
  int count(const std::string& type) { int n = 0; for (auto& e : events) if (e["type"] == type) ++n; return n; }
  bool hasError(const std::string& code) { for (auto& e : events) if (e["type"] == "system.error" && e["data"]["code"] == code) return true; return false; }
};

json req(const std::string& mode, const std::string& color = "w", json minutes = nullptr) {
  return {{"mode", mode}, {"humanColor", color}, {"masterId", "capablanca"}, {"elo", 1200}, {"minutes", minutes}, {"incrementSeconds", 0}, {"commentary", false}};
}
}  // namespace

TEST(controller_robot_demo_plays_and_board_follows) {
  Rig r;
  CHECK(r.gc->newGame(req("robot-demo")).ok);
  CHECK(r.runUntil([&] { return r.moveCount() >= 8; }));
  // Pausa pedida en pleno movimiento: el robot termina la jugada y después para; el tablero físico coincide.
  r.gc->pause();
  CHECK(r.runUntil([&] { return r.phase() == "PAUSED"; }));
  CHECK(r.boardMatchesFen());
  CHECK(r.count("motion.progress") > 20);
}

TEST(controller_human_move_from_ui_then_robot_replies_and_confirms) {
  Rig r;
  CHECK(r.gc->newGame(req("human-vs-robot", "w")).ok);
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  auto snap = r.gc->snapshot();
  CHECK(snap["legalTargets"].contains("e2"));
  CHECK(!r.gc->requestMove("e2", "e5", "").ok);  // ilegal
  CHECK(r.gc->requestMove("e2", "e4", "").ok);
  CHECK(r.runUntil([&] { return r.moveCount() == 2 && r.phase() == "WAITING_FOR_HUMAN"; }));
  CHECK(r.boardMatchesFen());
  CHECK_EQ(r.gc->snapshot()["moves"][0]["san"].get<std::string>(), std::string("e4"));
}

TEST(controller_detects_human_move_made_on_the_board) {
  Rig r;
  r.gc->newGame(req("human-vs-robot", "w"));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.board.lift(*parseSquare("d2"));  // levantar solo no es una jugada
  r.run(1000);
  CHECK_EQ(r.moveCount(), 0);
  CHECK(!r.hasError("BOARD_STATE_MISMATCH"));
  r.board.drop(*parseSquare("d4"));
  CHECK(r.runUntil([&] { return r.moveCount() >= 1; }));
  CHECK_EQ(r.gc->snapshot()["moves"][0]["san"].get<std::string>(), std::string("d4"));
  CHECK(r.runUntil([&] { return r.moveCount() == 2 && r.phase() == "WAITING_FOR_HUMAN"; }));
}

TEST(controller_warns_on_impossible_board_but_keeps_waiting) {
  Rig r;
  r.gc->newGame(req("human-vs-robot", "w"));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.board.drop(*parseSquare("e5"));  // pieza aparecida de la nada
  r.run(1500);
  CHECK(r.hasError("BOARD_STATE_MISMATCH"));
  CHECK_EQ(r.phase(), std::string("WAITING_FOR_HUMAN"));
  CHECK_EQ(r.moveCount(), 0);
}

TEST(controller_pawn_promotion_asks_for_piece) {
  Rig r;
  r.gc->restore({{"gameId", "t"}, {"request", req("two-humans")}, {"human", "w"}, {"moves", json::array()}, {"remaining", {nullptr, nullptr}}});
  // Posición con peón en a7 por jugadas: se construye con una partida corta.
  const char* seq[] = {"a2a4", "b7b5", "a4b5", "a7a6", "b5a6", "c8b7", "a6b7", "b8c6"};
  json mv = json::array();
  for (auto s : seq) mv.push_back(s);
  r.gc->restore({{"gameId", "t"}, {"request", req("two-humans")}, {"human", "w"}, {"moves", mv}, {"remaining", {nullptr, nullptr}}});
  r.board.setOccupancy(Position::fromFen(r.gc->snapshot()["fen"].get<std::string>())->occupancy());
  CHECK(r.gc->resume().ok);
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  CHECK(r.gc->requestMove("b7", "a8", "").ok);
  CHECK(!r.gc->snapshot()["promotionRequired"].is_null());
  CHECK(r.gc->requestMove("b7", "a8", "q").ok);
  CHECK(r.runUntil([&] { return r.moveCount() == 9; }));
  CHECK(r.gc->snapshot()["moves"][8]["promotion"] == "q");
}

TEST(controller_motion_timeout_goes_to_recovery_and_verify_resumes) {
  ControllerConfig cfg;
  cfg.stepTimeoutMs = 2000;
  Rig r(false, cfg);
  r.gc->newGame(req("human-vs-robot", "w"));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.motion.hangNext();
  r.gc->requestMove("e2", "e4", "");
  CHECK(r.runUntil([&] { return r.phase() == "RECOVERY_REQUIRED"; }));
  CHECK(r.hasError("MOTION_TIMEOUT"));
  CHECK(r.gc->snapshot()["errorCode"] == "MOTION_TIMEOUT");
  CHECK(r.gc->verifyBoard().ok);  // la pieza se devolvió a su casilla: el tablero coincide
  CHECK(r.runUntil([&] { return r.moveCount() == 2; }));
}

TEST(controller_robot_rejection_and_failure_are_reported) {
  Rig r;
  r.gc->newGame(req("human-vs-robot", "w"));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.motion.rejectNext();
  r.gc->requestMove("e2", "e4", "");
  CHECK(r.runUntil([&] { return r.phase() == "RECOVERY_REQUIRED"; }));
  CHECK(r.hasError("MOTION_COMMAND_REJECTED"));
  CHECK_EQ(r.moveCount(), 1);  // la jugada humana quedó; la del robot no se dio por hecha
}

TEST(controller_board_mismatch_after_robot_move_halts_after_retries) {
  Rig r;
  r.gc->newGame(req("human-vs-robot", "w"));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.gc->requestMove("e2", "e4", "");
  // La persona mete un estorbo en cuanto el robot toma la pieza: los sensores no coincidirán nunca.
  CHECK(r.runUntil([&] { return r.phase() == "EXECUTING_ROBOT_MOVE"; }));
  r.board.drop(*parseSquare("a4"));  // estorbo en una casilla que debería estar vacía
  CHECK(r.runUntil([&] { return r.phase() == "RECOVERY_REQUIRED"; }));
  CHECK(r.hasError("BOARD_STATE_MISMATCH"));
  CHECK(!r.gc->verifyBoard().ok);  // sigue sin coincidir
  r.board.lift(*parseSquare("a4"));
  r.board.setOccupancy(Position::fromFen(r.gc->snapshot()["fen"].get<std::string>())->occupancy());
  CHECK(r.gc->verifyBoard().ok);
}

TEST(controller_engine_failure_falls_back_to_builtin) {
  Rig r(true);
  r.gc->newGame(req("human-vs-robot", "w"));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.gc->requestMove("e2", "e4", "");
  CHECK(r.runUntil([&] { return r.moveCount() == 2; }));
  CHECK(!r.hasError("ENGINE_UNAVAILABLE"));
}

TEST(controller_clock_runs_out) {
  Rig r;
  r.gc->newGame(req("two-humans", "w", 0.05));  // 3 s
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  CHECK(r.runUntil([&] { return r.phase() == "GAME_OVER"; }, 10000));
  auto res = r.gc->snapshot()["result"];
  CHECK(res["reason"] == "timeout");
  CHECK(res["winner"] == "b");
}

TEST(controller_pause_resume_and_resign) {
  Rig r;
  r.gc->newGame(req("two-humans", "w", 5));
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.gc->pause();
  CHECK_EQ(r.phase(), std::string("PAUSED"));
  const auto t0 = r.gc->snapshot()["clocks"]["w"].get<double>();
  r.run(2000);
  CHECK_EQ(r.gc->snapshot()["clocks"]["w"].get<double>(), t0);
  r.gc->resume();
  CHECK_EQ(r.phase(), std::string("WAITING_FOR_HUMAN"));
  r.gc->resign();
  CHECK_EQ(r.phase(), std::string("GAME_OVER"));
  CHECK(r.gc->snapshot()["result"]["reason"] == "resignation");
}

TEST(controller_emergency_stop) {
  Rig r;
  r.gc->newGame(req("robot-demo"));
  CHECK(r.runUntil([&] { return r.phase() == "EXECUTING_ROBOT_MOVE"; }));
  r.gc->stopMotion();
  CHECK_EQ(r.phase(), std::string("RECOVERY_REQUIRED"));
  CHECK(r.hasError("EMERGENCY_STOP_ACTIVE"));
  r.run(500);
  CHECK_EQ(r.phase(), std::string("RECOVERY_REQUIRED"));  // nadie sigue solo tras una parada
}

TEST(controller_persistence_roundtrip) {
  json saved;
  {
    Rig r;
    r.gc->setPersist([&](const json& j) { saved = j; });
    r.gc->newGame(req("two-humans", "w"));
    r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; });
    r.gc->requestMove("e2", "e4", "");
    r.runUntil([&] { return r.moveCount() == 1; });
    r.gc->requestMove("e7", "e5", "");
    r.runUntil([&] { return r.moveCount() == 2; });
  }
  Rig r2;
  r2.gc->restore(saved);
  CHECK_EQ(r2.moveCount(), 2);
  CHECK_EQ(r2.phase(), std::string("PAUSED"));
  r2.board.setOccupancy(Position::fromFen(r2.gc->snapshot()["fen"].get<std::string>())->occupancy());
  r2.gc->resume();
  CHECK_EQ(r2.phase(), std::string("WAITING_FOR_HUMAN"));
}

TEST(controller_full_robot_game_reaches_an_end_or_many_moves) {
  Rig r;
  r.gc->newGame(req("robot-demo"));
  CHECK(r.runUntil([&] { return r.moveCount() >= 40 || r.phase() == "GAME_OVER"; }, 600000));
  CHECK(r.hasError("") == false);
  CHECK(r.phase() != "RECOVERY_REQUIRED");
}

TEST(controller_online_remote_move_is_executed_and_local_move_is_reported) {
  Rig r;
  json q = req("online", "w");
  q["peerName"] = "Ana";
  CHECK(r.gc->newGame(q).ok);
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  CHECK_EQ(r.gc->snapshot()["peer"]["name"].get<std::string>(), std::string("Ana"));
  CHECK(!r.gc->pause().ok);
  CHECK(r.gc->requestMove("e2", "e4", "").ok);
  CHECK(r.runUntil([&] { return r.count("online.local-move") == 1; }));
  CHECK(r.runUntil([&] { return r.phase() == "THINKING"; }));
  CHECK(!r.gc->remoteMove("e2e5").ok);  // ilegal => desincronización
  CHECK(r.hasError("ONLINE_DESYNC"));
}

TEST(controller_online_remote_move_moves_pieces_and_releases_hold) {
  Rig r;
  CHECK(r.gc->newGame(req("online", "w")).ok);
  CHECK(r.runUntil([&] { return r.phase() == "WAITING_FOR_HUMAN"; }));
  r.gc->requestMove("e2", "e4", "");
  CHECK(r.runUntil([&] { return r.phase() == "THINKING"; }));
  CHECK(r.gc->remoteMove("e7e5").ok);
  CHECK(r.runUntil([&] { return r.moveCount() == 2 && r.phase() == "WAITING_FOR_HUMAN"; }));
  CHECK(r.boardMatchesFen());
  CHECK_EQ(r.count("online.hold"), 2);
  // una jugada que llega antes de tiempo se encola
  r.gc->requestMove("g1", "f3", "");
  CHECK(r.gc->remoteMove("b8c6").ok);
  CHECK(r.runUntil([&] { return r.moveCount() == 4 && r.phase() == "WAITING_FOR_HUMAN"; }));
  CHECK(r.boardMatchesFen());
  // el servidor termina la partida
  CHECK(r.gc->remoteEnd("b", "timeout").ok);
  CHECK_EQ(r.phase(), std::string("GAME_OVER"));
}
