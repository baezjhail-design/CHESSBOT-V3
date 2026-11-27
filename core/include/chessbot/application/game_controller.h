#pragma once
// Controlador de partida: la máquina de estados que es la única autoridad sobre el estado de la partida (softwarerules §9).
// Un solo hilo (el del Loop): ninguna carrera entre reloj, sensores, motor de ajedrez y robot.
// Ningún movimiento se da por hecho hasta que el robot lo confirma y los sensores coinciden.
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "chessbot/domain/position.h"
#include "chessbot/infrastructure/loop.h"
#include "chessbot/motion/planner.h"
#include "chessbot/ports/engine.h"
#include "chessbot/ports/motion.h"
#include "chessbot/ports/sensors.h"

namespace chessbot {

enum class Phase { Idle, Ready, WaitingForHuman, ValidatingHumanMove, Thinking, PlanningRobotMove, ExecutingRobotMove, RecoveryRequired, Paused, GameOver };
const char* phaseName(Phase p);

struct ControllerConfig {
  int thinkMs = 600;            // tiempo que se le da al motor
  int engineTimeoutMs = 8000;
  int stepTimeoutMs = 30000;    // un paso del robot que no termina en este tiempo es MOTION_TIMEOUT
  int settleMs = 400;           // los sensores deben quedar quietos este tiempo antes de interpretar una jugada humana
  int confirmRetries = 3;       // lecturas de confirmación tras mover (softwarerules: máximo 3 reintentos)
  int confirmGapMs = 300;
  int demoPauseMs = 900;        // pausa entre jugadas en robot contra robot
  /// Con tablero simulado, una jugada hecha en pantalla se refleja en los sensores. Con tablero real no: la persona mueve la pieza.
  std::function<void(std::uint64_t occupancy, int zone, int slot)> mirrorUiMove;
  /// Prepara el tablero al empezar (simulador: coloca las piezas). Con tablero real es nulo y se exige la posición inicial.
  std::function<void(std::uint64_t occupancy)> prepareBoard;
};

struct Result {
  bool ok = true;
  std::string code;  // INVALID_MOVE, ...
  static Result good() { return {}; }
  static Result bad(std::string c) { return {false, std::move(c)}; }
};

class GameController {
 public:
  using Sink = std::function<void(const nlohmann::json&)>;

  GameController(Loop& loop, IMotionDriver& motion, IBoardSensor& sensors, IEngine* primary, IEngine& fallback, ControllerConfig cfg = {});

  void setSink(Sink s) { sink_ = std::move(s); }
  /// Estado guardado: se invoca tras cada cambio relevante para persistirlo.
  void setPersist(std::function<void(const nlohmann::json&)> f) { persist_ = std::move(f); }
  void restore(const nlohmann::json& saved);

  Result newGame(const nlohmann::json& request);
  Result pause();
  Result resume();
  Result reset();
  Result stopMotion();
  Result requestMove(const std::string& from, const std::string& to, const std::string& promotion);
  Result resign();
  Result verifyBoard();
  Result home();
  /// Aviso del hardware (sobrecalentamiento, etc.) hacia la pantalla.
  void notice(const std::string& code, const char* severity) { emitError(code, severity); }
  /// Modo online: el rival remoto jugó `uci`; el robot la ejecuta en el tablero físico.
  Result remoteMove(const std::string& uci);
  /// Modo online: el servidor es la autoridad de los relojes. `running` es "w", "b" o vacío.
  Result setClocks(const nlohmann::json& clocks);
  /// Modo online: el servidor dio por terminada la partida (tiempo, abandono, mate visto por el servidor…).
  Result remoteEnd(const std::string& winner, const std::string& reason);

  nlohmann::json snapshot() const;  // si no hay partida: instantánea IDLE
  bool active() const { return active_; }
  nlohmann::json status() const;
  nlohmann::json devices() const;
  Phase phase() const { return phase_; }

 private:
  struct MoveRec { Move move; std::string san; Color color; PieceType piece; PieceType captured; bool check; };

  void emitSnapshot();
  void emitSensors();
  void emit(const char* type, nlohmann::json data);
  void emitError(const std::string& code, const char* severity, const std::string& corr = "");
  void setPhase(Phase p) { phase_ = p; }

  void advance();
  bool checkEnd();
  void finish(const std::string& winner, const std::string& reason);
  bool robotToMove() const;
  void robotTurn();
  void engineThen(const EngineRequest& req, std::function<void(Move)> ok);
  void runPlan(Move m, std::shared_ptr<std::vector<Step>> steps, std::size_t i, std::string cmdId, int gen, bool committed);
  void confirmThenCommit(Move m, std::string cmdId, int retries, int gen, std::function<void()> next);
  void commitHuman(const Move& m);
  void playRobotMove(const Move& m, int gen);
  bool online() const { return request_.value("mode", "") == "online"; }
  void commit(const Move& m, Color mover);
  void recover(const std::string& code);
  void onObservation(const BoardObservation& obs);
  void evaluateHuman();
  std::vector<std::string> mismatches(const BoardObservation& obs) const;
  void startClock(Color c);
  void settleClock();
  void tickClock();
  void cancelAll();
  void save();
  Position afterOcc(const Move& m) const { return pos_.apply(m); }
  std::optional<Move> parseMove(const std::string& from, const std::string& to, const std::string& promo, bool* needsPromo) const;

  Loop& loop_;
  IMotionDriver& motion_;
  IBoardSensor& sensors_;
  IEngine* primary_;
  IEngine& fallback_;
  ControllerConfig cfg_;
  Sink sink_;
  std::function<void(const nlohmann::json&)> persist_;

  Phase phase_ = Phase::Idle;
  Phase pausedFrom_ = Phase::WaitingForHuman;
  bool pendingPause_ = false;
  bool active_ = false;  // hay partida creada
  int gen_ = 0;
  std::int64_t revision_ = 0;
  std::string gameId_;
  nlohmann::json request_ = nlohmann::json::object();
  std::optional<Color> human_;
  Position pos_ = Position::startpos();
  std::vector<MoveRec> moves_;
  std::vector<std::string> keys_;  // claves de posición para la repetición
  std::optional<std::pair<std::string, std::string>> promotion_;
  std::optional<nlohmann::json> result_;
  std::string errorCode_;
  std::optional<Move> executing_;
  Point carriage_ = kHome;
  std::optional<BoardObservation> obs_;
  Loop::TimerId settleTimer_ = 0, clockTimer_ = 0, stepTimer_ = 0, deviceTimer_ = 0;
  int unresolved_ = 0;
  std::string lastCmdFrom_, lastCmdTo_;
  // Reloj
  std::optional<std::int64_t> remaining_[2];
  std::int64_t incrementMs_ = 0;
  std::optional<Color> running_;
  std::int64_t clockAt_ = 0;
  std::int64_t lastDeviceSeen_ = 0;
  std::int64_t cmdCounter_ = 0;
  std::vector<std::string> pendingRemote_;  // jugadas del rival llegadas antes de que el robot esté listo
};

}  // namespace chessbot
