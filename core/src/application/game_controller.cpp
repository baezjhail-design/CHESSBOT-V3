#include "chessbot/application/game_controller.h"

#include <algorithm>

namespace chessbot {

using nlohmann::json;

const char* phaseName(Phase p) {
  switch (p) {
    case Phase::Idle: return "IDLE";
    case Phase::Ready: return "READY";
    case Phase::WaitingForHuman: return "WAITING_FOR_HUMAN";
    case Phase::ValidatingHumanMove: return "VALIDATING_HUMAN_MOVE";
    case Phase::Thinking: return "THINKING";
    case Phase::PlanningRobotMove: return "PLANNING_ROBOT_MOVE";
    case Phase::ExecutingRobotMove: return "EXECUTING_ROBOT_MOVE";
    case Phase::RecoveryRequired: return "RECOVERY_REQUIRED";
    case Phase::Paused: return "PAUSED";
    case Phase::GameOver: return "GAME_OVER";
  }
  return "IDLE";
}

namespace {
std::string pieceStr(PieceType t) { return t == PieceType::None ? "" : std::string(1, pieceChar(t)); }
const char* colorStr(Color c) { return c == Color::White ? "w" : "b"; }
const char* statusStr(MotionStatus s) {
  switch (s) {
    case MotionStatus::Accepted: return "accepted";
    case MotionStatus::Running: return "running";
    case MotionStatus::Completed: return "completed";
    case MotionStatus::Failed: return "failed";
    case MotionStatus::Cancelled: return "cancelled";
    case MotionStatus::Timeout: return "timeout";
  }
  return "failed";
}
const char* motionPhaseStr(MotionPhase p) { return p == MotionPhase::Seeking ? "seeking" : p == MotionPhase::Carrying ? "carrying" : "returning"; }
json pointsJson(const std::vector<Point>& v) {
  json a = json::array();
  for (const Point& p : v) a.push_back({p.x, p.y});
  return a;
}
std::string base36(std::int64_t v) {
  std::string s;
  do { s.insert(s.begin(), "0123456789abcdefghijklmnopqrstuvwxyz"[v % 36]); v /= 36; } while (v);
  return s;
}
}  // namespace

GameController::GameController(Loop& loop, IMotionDriver& motion, IBoardSensor& sensors, IEngine* primary, IEngine& fallback, ControllerConfig cfg)
    : loop_(loop), motion_(motion), sensors_(sensors), primary_(primary), fallback_(fallback), cfg_(std::move(cfg)) {
  obs_ = sensors_.latest();
  sensors_.subscribe([this](const BoardObservation& o) { onObservation(o); });
  clockTimer_ = loop_.every(200, [this] { tickClock(); });
  deviceTimer_ = loop_.every(2500, [this] { emit("devices.status", devices()); });
}

// ───────────────────────── salida ─────────────────────────
void GameController::emit(const char* type, json data) {
  if (sink_) sink_(json{{"type", type}, {"data", std::move(data)}});
}
void GameController::emitSnapshot() {
  ++revision_;
  emit("game.snapshot", snapshot());
  emitSensors();
}
void GameController::emitError(const std::string& code, const char* severity, const std::string& corr) {
  emit("system.error", {{"code", code}, {"severity", severity}, {"correlationId", corr.empty() ? json(nullptr) : json(corr)}, {"at", loop_.wallMs()}});
}

std::vector<std::string> GameController::mismatches(const BoardObservation& obs) const {
  std::vector<std::string> out;
  const std::uint64_t diff = obs.occupied ^ pos_.occupancy();
  for (Square s = 0; s < 64; ++s)
    if (diff & (1ull << s)) out.push_back(squareName(s));
  return out;
}

void GameController::emitSensors() {
  if (!sensors_.online()) return;
  const std::uint64_t occ = obs_ ? obs_->occupied : pos_.occupancy();
  const std::uint64_t expected = pos_.occupancy();
  json occupied = json::array();
  for (Square s = 0; s < 64; ++s)
    if (occ & (1ull << s)) occupied.push_back(squareName(s));
  json lifted = nullptr;
  const std::uint64_t gone = expected & ~occ;
  if (gone && !(gone & (gone - 1))) lifted = squareName(__builtin_ctzll(gone));
  json mism = json::array();
  if (obs_ && (phase_ == Phase::RecoveryRequired || (phase_ == Phase::WaitingForHuman && unresolved_ > 0)))
    for (const auto& n : mismatches(*obs_)) mism.push_back(n);
  emit("sensors.observation", {{"occupied", occupied}, {"lifted", lifted}, {"mismatches", mism}, {"at", loop_.wallMs()}});
}

json GameController::snapshot() const {
  json moves = json::array();
  for (const auto& r : moves_) {
    json m = {{"san", r.san}, {"from", squareName(r.move.from)}, {"to", squareName(r.move.to)}, {"color", colorStr(r.color)}, {"piece", pieceStr(r.piece)}, {"check", r.check}};
    m["captured"] = r.captured == PieceType::None ? json(nullptr) : json(pieceStr(r.captured));
    m["promotion"] = r.move.promotion == PieceType::None ? json(nullptr) : json(pieceStr(r.move.promotion));
    moves.push_back(std::move(m));
  }
  json legal = json::object();
  if (active_ && phase_ == Phase::WaitingForHuman && !promotion_)
    for (const Move& m : pos_.legalMoves()) {
      auto& arr = legal[squareName(m.from)];
      if (arr.is_null()) arr = json::array();
      const std::string t = squareName(m.to);
      if (std::find(arr.begin(), arr.end(), t) == arr.end()) arr.push_back(t);
    }
  const std::int64_t now = loop_.wallMs();
  auto live = [&](Color c) -> json {
    const auto& v = remaining_[static_cast<int>(c)];
    if (!v) return nullptr;
    if (running_ == c) return std::max<std::int64_t>(0, *v - (now - clockAt_));
    return *v;
  };
  const std::string mode = request_.value("mode", "human-vs-robot");
  json opp = nullptr;
  if (active_ && mode != "two-humans" && mode != "online") opp = {{"masterId", request_.value("masterId", "")}, {"elo", request_.value("elo", 1500)}};
  json out = {
      {"schemaVersion", 1},
      {"gameId", gameId_},
      {"revision", revision_},
      {"phase", phaseName(phase_)},
      {"mode", mode},
      {"fen", pos_.fen()},
      {"turn", colorStr(pos_.turn())},
      {"humanColor", human_ ? json(colorStr(*human_)) : json(nullptr)},
      {"moves", moves},
      {"clocks", {{"w", live(Color::White)}, {"b", live(Color::Black)}, {"running", running_ ? json(colorStr(*running_)) : json(nullptr)}, {"at", now}}},
      {"opponent", opp},
      {"peer", mode == "online" && active_ ? json{{"name", request_.value("peerName", "Rival")}} : json(nullptr)},
      {"legalTargets", legal},
      {"promotionRequired", promotion_ ? json{{"from", promotion_->first}, {"to", promotion_->second}} : json(nullptr)},
      {"result", result_ ? *result_ : json(nullptr)},
      {"errorCode", errorCode_.empty() ? json(nullptr) : json(errorCode_)},
  };
  return out;
}

json GameController::status() const {
  return {{"core", "online"}, {"phase", phaseName(phase_)}, {"active", active_}, {"engine", (primary_ && primary_->available()) ? primary_->name() : fallback_.name()}};
}

json GameController::devices() const {
  const std::int64_t now = loop_.wallMs();
  auto st = [](bool on) { return on ? "online" : "offline"; };
  json a = json::array();
  a.push_back({{"id", "chess-core"}, {"kind", "core"}, {"state", "online"}, {"lastSeen", now}, {"latencyMs", 1}, {"firmware", "0.1.0"}});
  a.push_back({{"id", sensors_.id()}, {"kind", "sensors"}, {"state", !sensors_.online() ? "offline" : ((phase_ == Phase::RecoveryRequired && errorCode_ == "BOARD_STATE_MISMATCH") || (sensors_.latencyMs() && *sensors_.latencyMs() > 2000) ? "degraded" : "online")}, {"lastSeen", sensors_.online() ? json(now) : json(nullptr)}, {"latencyMs", sensors_.latencyMs() ? json(*sensors_.latencyMs()) : json(nullptr)}, {"firmware", sensors_.firmware()}});
  a.push_back({{"id", motion_.id()}, {"kind", "motors"}, {"state", st(motion_.online())}, {"lastSeen", motion_.online() ? json(now) : json(nullptr)}, {"latencyMs", nullptr}, {"firmware", motion_.firmware()}});
  const bool sf = primary_ && primary_->available();
  a.push_back({{"id", "engine-" + (sf ? primary_->name() : fallback_.name())}, {"kind", "engine"}, {"state", "online"}, {"lastSeen", now}, {"latencyMs", nullptr}, {"firmware", sf ? "uci" : "builtin"}});
  return a;
}

// ───────────────────────── comandos ─────────────────────────
Result GameController::newGame(const json& r) {
  const std::string mode = r.value("mode", "");
  if (mode != "human-vs-robot" && mode != "two-humans" && mode != "robot-demo" && mode != "online") return Result::bad("INVALID_REQUEST");
  if (mode == "online" && r.value("humanColor", "") != "w" && r.value("humanColor", "") != "b") return Result::bad("INVALID_REQUEST");
  cancelAll();
  request_ = r;
  active_ = true;
  pos_ = Position::startpos();
  moves_.clear();
  keys_ = {pos_.key()};
  promotion_.reset();
  result_.reset();
  errorCode_.clear();
  executing_.reset();
  pendingPause_ = false;
  pendingRemote_.clear();
  unresolved_ = 0;
  gameId_ = "g-" + base36(loop_.wallMs());
  if (mode == "robot-demo") human_.reset();
  else if (mode == "two-humans") human_ = Color::White;
  else {
    const std::string hc = r.value("humanColor", "w");
    human_ = hc == "b" ? Color::Black : hc == "w" ? Color::White : ((loop_.wallMs() / 7) % 2 ? Color::Black : Color::White);
  }
  const bool hasClock = r.contains("minutes") && !r["minutes"].is_null();
  for (int i = 0; i < 2; ++i) remaining_[i] = hasClock ? std::optional<std::int64_t>(static_cast<std::int64_t>(r["minutes"].get<double>() * 60000)) : std::nullopt;
  incrementMs_ = static_cast<std::int64_t>(r.value("incrementSeconds", 0)) * 1000;
  running_.reset();
  carriage_ = motion_.position();
  if (cfg_.prepareBoard) cfg_.prepareBoard(pos_.occupancy());
  setPhase(Phase::Ready);
  emitSnapshot();
  save();
  const int gen = gen_;
  loop_.after(300, [this, gen] {
    if (gen != gen_) return;
    if (!sensors_.online() || !obs_) return recover("SENSOR_READ_FAILED");
    if (obs_->occupied != pos_.occupancy()) return recover("BOARD_STATE_MISMATCH");
    advance();
  });
  return Result::good();
}

Result GameController::pause() {
  if (online()) return Result::bad("INVALID_REQUEST");  // los relojes del rival no se detienen
  if (!active_ || result_ || phase_ == Phase::Paused || phase_ == Phase::Idle) return Result::good();
  if (phase_ == Phase::ExecutingRobotMove || phase_ == Phase::PlanningRobotMove) {
    pendingPause_ = true;  // el robot termina la jugada en curso: parar a medias dejaría el tablero en un estado intermedio
    return Result::good();
  }
  if (phase_ == Phase::RecoveryRequired) return Result::good();
  const bool wasThinking = phase_ == Phase::Thinking;
  cancelAll();
  settleClock();
  running_.reset();
  pausedFrom_ = wasThinking ? Phase::Thinking : Phase::WaitingForHuman;
  setPhase(Phase::Paused);
  emitSnapshot();
  save();
  return Result::good();
}

Result GameController::resume() {
  pendingPause_ = false;
  if (phase_ != Phase::Paused) return Result::good();
  if (sensors_.online() && obs_ && obs_->occupied != pos_.occupancy() && phase_ == Phase::Paused) {
    // Tras un reinicio o una pausa larga las piezas pueden no coincidir: se verifica antes de seguir.
    bool lifted = (pos_.occupancy() & ~obs_->occupied) != 0 && (obs_->occupied & ~pos_.occupancy()) == 0;
    if (!lifted) return recover("BOARD_STATE_MISMATCH"), Result::good();
  }
  advance();
  return Result::good();
}

Result GameController::reset() {
  cancelAll();
  motion_.stop();
  active_ = false;
  pos_ = Position::startpos();
  moves_.clear();
  keys_.clear();
  promotion_.reset();
  result_.reset();
  errorCode_.clear();
  request_ = json::object();
  human_.reset();
  gameId_.clear();
  running_.reset();
  setPhase(Phase::Idle);
  emitSnapshot();
  save();
  return Result::good();
}

Result GameController::stopMotion() {
  ++gen_;
  motion_.stop();
  emit("motion.progress", {{"commandId", "stop"}, {"status", "cancelled"}, {"from", "a1"}, {"to", "a1"}, {"phase", "returning"}, {"waypoints", json::array()}, {"position", {motion_.position().x, motion_.position().y}}, {"magnet", false}, {"errorCode", nullptr}});
  if (active_ && !result_) recover("EMERGENCY_STOP_ACTIVE");
  else emitError("EMERGENCY_STOP_ACTIVE", "error");
  return Result::good();
}

Result GameController::resign() {
  if (!active_ || result_) return Result::good();
  const Color loser = human_ ? *human_ : pos_.turn();
  finish(colorStr(other(loser)), "resignation");
  return Result::good();
}

Result GameController::verifyBoard() {
  if (!sensors_.online()) { emitError("SENSOR_READ_FAILED", "error"); return Result::bad("SENSOR_READ_FAILED"); }
  obs_ = sensors_.latest();
  if (!active_ || phase_ != Phase::RecoveryRequired) { emitSensors(); return Result::good(); }
  if (obs_ && obs_->occupied != pos_.occupancy()) {
    emitSensors();
    emitError("BOARD_STATE_MISMATCH", "error");
    return Result::bad("BOARD_STATE_MISMATCH");
  }
  errorCode_.clear();
  unresolved_ = 0;
  advance();
  return Result::good();
}

Result GameController::home() {
  if (phase_ == Phase::ExecutingRobotMove || phase_ == Phase::PlanningRobotMove) return Result::bad("MOTION_COMMAND_REJECTED");
  MotionCommand c;
  c.commandId = "home-" + std::to_string(++cmdCounter_);
  c.phase = MotionPhase::Returning;
  c.waypoints = directPath(motion_.position(), kHome);
  c.from = c.to = 0;
  const std::string id = c.commandId;
  const auto wp = c.waypoints;
  motion_.execute(c, [this, id, wp](const MotionUpdate& u) {
    carriage_ = u.position;
    emit("motion.progress", {{"commandId", id}, {"status", statusStr(u.status)}, {"from", "a1"}, {"to", "a1"}, {"phase", "returning"}, {"waypoints", pointsJson(wp)}, {"position", {u.position.x, u.position.y}}, {"magnet", false}, {"errorCode", u.errorCode.empty() ? json(nullptr) : json(u.errorCode)}});
  });
  return Result::good();
}

std::optional<Move> GameController::parseMove(const std::string& from, const std::string& to, const std::string& promo, bool* needsPromo) const {
  *needsPromo = false;
  auto f = parseSquare(from), t = parseSquare(to);
  if (!f || !t) return std::nullopt;
  auto c = pos_.findLegal(*f, *t);
  if (c.empty()) return std::nullopt;
  if (c[0].promotion != PieceType::None) {
    if (promo.empty()) { *needsPromo = true; return std::nullopt; }
    const PieceType pt = pieceFromChar(promo[0]);
    for (const Move& m : c) if (m.promotion == pt) return m;
    return std::nullopt;
  }
  return c[0];
}

Result GameController::requestMove(const std::string& from, const std::string& to, const std::string& promo) {
  if (!active_ || result_ || phase_ != Phase::WaitingForHuman) return Result::bad("INVALID_MOVE");
  bool needs = false;
  auto m = parseMove(from, to, promo, &needs);
  if (needs) { promotion_ = std::make_pair(from, to); emitSnapshot(); return Result::good(); }
  if (!m) return Result::bad("INVALID_MOVE");
  const Position after = pos_.apply(*m);
  if (cfg_.mirrorUiMove) {
    const MoveInfo info = pos_.describe(*m);
    int zone = -1, slot = -1;
    if (info.captured != PieceType::None) {
      zone = pos_.at(info.capturedSquare).color == Color::Black ? 0 : 1;
      slot = firstFreeSlot(obs_ ? (zone == 0 ? obs_->zoneLeft : obs_->zoneRight) : 0);
      if (slot < 0) slot = 15;
    }
    setPhase(Phase::ValidatingHumanMove);
    cfg_.mirrorUiMove(after.occupancy(), zone, slot);
  } else {
    if (!obs_ || obs_->occupied != after.occupancy()) return Result::bad("BOARD_STATE_MISMATCH");
    setPhase(Phase::ValidatingHumanMove);
  }
  commitHuman(*m);
  return Result::good();
}

// ───────────────────────── flujo ─────────────────────────
bool GameController::robotToMove() const {
  const std::string mode = request_.value("mode", "");
  if (mode == "robot-demo") return true;
  return (mode == "human-vs-robot" || mode == "online") && human_ && pos_.turn() != *human_;
}

void GameController::advance() {
  if (checkEnd()) return;
  startClock(pos_.turn());
  promotion_.reset();
  errorCode_.clear();
  if (pendingPause_) {
    pendingPause_ = false;
    settleClock();
    running_.reset();
    pausedFrom_ = robotToMove() ? Phase::Thinking : Phase::WaitingForHuman;
    setPhase(Phase::Paused);
    emitSnapshot();
    save();
    return;
  }
  if (robotToMove()) return robotTurn();
  setPhase(Phase::WaitingForHuman);
  emitSnapshot();
  if (obs_) {  // la persona pudo mover mientras el robot volvía a casa
    loop_.cancel(settleTimer_);
    settleTimer_ = loop_.after(cfg_.settleMs, [this] { evaluateHuman(); });
  }
}

bool GameController::checkEnd() {
  if (pos_.isCheckmate()) { finish(colorStr(other(pos_.turn())), "checkmate"); return true; }
  if (pos_.isStalemate()) { finish("draw", "stalemate"); return true; }
  if (pos_.insufficientMaterial()) { finish("draw", "insufficient"); return true; }
  if (std::count(keys_.begin(), keys_.end(), pos_.key()) >= 3) { finish("draw", "repetition"); return true; }
  if (pos_.fiftyMoveRule()) { finish("draw", "fifty-move"); return true; }
  return false;
}

void GameController::finish(const std::string& winner, const std::string& reason) {
  cancelAll();
  settleClock();
  running_.reset();
  result_ = json{{"winner", winner}, {"reason", reason}};
  errorCode_.clear();
  promotion_.reset();
  setPhase(Phase::GameOver);
  emitSnapshot();
  save();
}

void GameController::engineThen(const EngineRequest& req, std::function<void(Move)> ok) {
  const int gen = gen_;
  auto accept = [this, gen, ok](const EngineResult& r) -> bool {
    if (!r.ok) return false;
    for (const Move& m : pos_.legalMoves())
      if (m.uci() == r.uci) { if (gen == gen_) ok(m); return true; }
    return false;  // el motor devolvió algo ilegal: se trata como fallo
  };
  IEngine* first = primary_ && primary_->available() ? primary_ : &fallback_;
  first->think(req, [this, gen, req, accept, ok](EngineResult r) {
    if (gen != gen_) return;
    if (accept(r)) return;
    if (&fallback_ != (primary_ && primary_->available() ? primary_ : &fallback_)) {
      fallback_.think(req, [this, gen, accept](EngineResult r2) {
        if (gen != gen_) return;
        if (!accept(r2)) recover("ENGINE_UNAVAILABLE");
      });
    } else recover("ENGINE_UNAVAILABLE");
  });
}

void GameController::playRobotMove(const Move& m, int gen) {
  if (gen != gen_) return;
  setPhase(Phase::PlanningRobotMove);
  emitSnapshot();
  const std::uint16_t zl = obs_ ? obs_->zoneLeft : 0, zr = obs_ ? obs_->zoneRight : 0;
  auto steps = std::make_shared<std::vector<Step>>(planMove(pos_, m, motion_.position(), zl, zr));
  setPhase(Phase::ExecutingRobotMove);
  executing_ = m;
  emitSnapshot();
  if (online()) emit("online.hold", {{"on", true}});  // el reloj de esta persona espera mientras el robot mueve la pieza del rival
  runPlan(m, steps, 0, "cmd-" + std::to_string(++cmdCounter_), gen, false);
}

void GameController::robotTurn() {
  setPhase(Phase::Thinking);
  emitSnapshot();
  const int gen = gen_;
  if (online()) {  // no hay motor: se espera la jugada del rival remoto
    if (!pendingRemote_.empty()) {
      const std::string uci = pendingRemote_.front();
      pendingRemote_.erase(pendingRemote_.begin());
      loop_.post([this, uci, gen] { if (gen == gen_) remoteMove(uci); });
    }
    return;
  }
  EngineRequest req;
  req.fen = pos_.fen();
  req.elo = request_.value("elo", 1500);
  req.movetimeMs = cfg_.thinkMs;
  req.timeoutMs = cfg_.engineTimeoutMs;
  engineThen(req, [this, gen](Move m) { playRobotMove(m, gen); });
}

Result GameController::remoteMove(const std::string& uci) {
  if (!active_ || result_ || !online()) return Result::bad("INVALID_REQUEST");
  if (!(phase_ == Phase::Thinking && robotToMove())) {
    pendingRemote_.push_back(uci);  // llegó antes de tiempo (el robot aún cierra la jugada anterior)
    return Result::good();
  }
  for (const Move& m : pos_.legalMoves())
    if (m.uci() == uci) {
      playRobotMove(m, gen_);
      return Result::good();
    }
  recover("ONLINE_DESYNC");  // el servidor ya validó la jugada: si aquí no es legal, las dos partidas se separaron
  return Result::bad("INVALID_MOVE");
}

Result GameController::setClocks(const json& c) {
  if (!online() || !active_) return Result::bad("INVALID_REQUEST");
  for (int i = 0; i < 2; ++i) {
    const char* k = i == 0 ? "w" : "b";
    remaining_[i] = c.contains(k) && c[k].is_number() ? std::optional<std::int64_t>(c[k].get<std::int64_t>()) : std::nullopt;
  }
  const std::string run = c.contains("running") && c["running"].is_string() ? c["running"].get<std::string>() : "";
  running_ = run == "w" ? std::optional<Color>(Color::White) : run == "b" ? std::optional<Color>(Color::Black) : std::nullopt;
  if (c.contains("held") && c["held"].is_boolean() && c["held"].get<bool>()) running_.reset();  // el servidor detuvo el reloj mientras el robot mueve
  clockAt_ = loop_.wallMs();
  if (active_ && !result_) emitSnapshot();
  return Result::good();
}

Result GameController::remoteEnd(const std::string& winner, const std::string& reason) {
  if (!active_ || result_ || !online()) return Result::good();  // ya terminó localmente: no se pisa
  finish(winner, reason);
  return Result::good();
}

void GameController::runPlan(Move m, std::shared_ptr<std::vector<Step>> steps, std::size_t i, std::string cmdId, int gen, bool committed) {
  if (gen != gen_) return;
  if (i >= steps->size()) {
    executing_.reset();
    if (online()) emit("online.hold", {{"on", false}});
    if (request_.value("mode", "") == "robot-demo") loop_.after(cfg_.demoPauseMs, [this, gen] { if (gen == gen_) advance(); });
    else advance();
    return;
  }
  const Step& st = (*steps)[i];
  if (st.phase == MotionPhase::Returning && !committed) {
    confirmThenCommit(m, cmdId, cfg_.confirmRetries, gen, [this, m, steps, i, cmdId, gen] { runPlan(m, steps, i, cmdId, gen, true); });
    return;
  }
  MotionCommand c;
  c.commandId = cmdId;
  c.from = st.from;
  c.to = st.to;
  c.phase = st.phase;
  c.waypoints = st.waypoints;
  c.magnet = st.magnet;
  c.zone = st.zone;
  c.zoneSlot = st.zoneSlot;
  const std::string from = squareName(m.from), to = squareName(m.to);
  const json wp = pointsJson(st.waypoints);
  loop_.cancel(stepTimer_);
  stepTimer_ = loop_.after(cfg_.stepTimeoutMs, [this, gen, cmdId, from, to, wp, st] {
    if (gen != gen_) return;
    ++gen_;
    motion_.stop();
    emit("motion.progress", {{"commandId", cmdId}, {"status", "timeout"}, {"from", from}, {"to", to}, {"phase", motionPhaseStr(st.phase)}, {"waypoints", wp}, {"position", {motion_.position().x, motion_.position().y}}, {"magnet", false}, {"errorCode", "MOTION_TIMEOUT"}});
    recover("MOTION_TIMEOUT");
  });
  motion_.execute(c, [this, gen, cmdId, from, to, wp, st, m, steps, i, committed](const MotionUpdate& u) {
    if (gen != gen_) return;
    carriage_ = u.position;
    const bool lastOfStep = u.status == MotionStatus::Completed;
    // Un paso terminado no es la jugada terminada: solo se informa `completed` tras confirmar con los sensores.
    const char* status = lastOfStep ? "running" : statusStr(u.status);
    emit("motion.progress", {{"commandId", cmdId}, {"status", status}, {"from", from}, {"to", to}, {"phase", motionPhaseStr(st.phase)}, {"waypoints", wp}, {"position", {u.position.x, u.position.y}}, {"magnet", u.magnet}, {"errorCode", u.errorCode.empty() ? json(nullptr) : json(u.errorCode)}});
    if (!isFinal(u.status)) return;
    loop_.cancel(stepTimer_);
    if (u.status == MotionStatus::Completed) return runPlan(m, steps, i + 1, cmdId, gen, committed);
    recover(u.errorCode.empty() ? (u.status == MotionStatus::Timeout ? "MOTION_TIMEOUT" : "MOTION_COMMAND_REJECTED") : u.errorCode);
  });
}

void GameController::confirmThenCommit(Move m, std::string cmdId, int retries, int gen, std::function<void()> next) {
  if (gen != gen_) return;
  if (!sensors_.online() || !obs_) return recover("SENSOR_READ_FAILED");
  const Position after = pos_.apply(m);
  if (obs_->occupied == after.occupancy()) {
    emit("motion.progress", {{"commandId", cmdId}, {"status", "completed"}, {"from", squareName(m.from)}, {"to", squareName(m.to)}, {"phase", "carrying"}, {"waypoints", json::array()}, {"position", {carriage_.x, carriage_.y}}, {"magnet", false}, {"errorCode", nullptr}});
    commit(m, pos_.turn());
    emitSnapshot();
    next();
    return;
  }
  if (retries > 0) {
    loop_.after(cfg_.confirmGapMs, [=, this] { confirmThenCommit(m, cmdId, retries - 1, gen, next); });
    return;
  }
  recover("BOARD_STATE_MISMATCH");
}

void GameController::commit(const Move& m, Color mover) {
  MoveRec rec;
  rec.move = m;
  rec.san = pos_.san(m);
  rec.color = mover;
  const MoveInfo info = pos_.describe(m);
  rec.piece = info.piece.type;
  rec.captured = info.captured;
  pos_ = pos_.apply(m);
  rec.check = pos_.inCheck();
  moves_.push_back(rec);
  keys_.push_back(pos_.key());
  if (!online()) {
    settleClock();
    auto& left = remaining_[static_cast<int>(mover)];
    if (left && incrementMs_) *left += incrementMs_;
  }
  if (online() && human_ && mover == *human_) emit("online.local-move", {{"uci", m.uci()}, {"ply", static_cast<int>(moves_.size()) - 1}});
  promotion_.reset();
  save();
}

void GameController::commitHuman(const Move& m) {
  const int gen = gen_;
  emitSnapshot();
  loop_.after(150, [this, m, gen] {
    if (gen != gen_) return;
    commit(m, pos_.turn());
    advance();
  });
}

void GameController::recover(const std::string& code) {
  cancelAll();
  settleClock();
  running_.reset();
  executing_.reset();
  errorCode_ = code;
  setPhase(Phase::RecoveryRequired);
  emitSnapshot();
  emitError(code, "error", "cmd-" + std::to_string(cmdCounter_));
  save();
}

// ───────────────────────── sensores ─────────────────────────
void GameController::onObservation(const BoardObservation& o) {
  obs_ = o;
  emitSensors();
  if (phase_ == Phase::WaitingForHuman) {
    loop_.cancel(settleTimer_);
    settleTimer_ = loop_.after(cfg_.settleMs, [this] { evaluateHuman(); });
  }
}

void GameController::evaluateHuman() {
  if (phase_ != Phase::WaitingForHuman || !obs_ || !active_) return;
  const std::uint64_t exp = pos_.occupancy(), got = obs_->occupied;
  if (got == exp) {
    if (unresolved_ || promotion_) { unresolved_ = 0; promotion_.reset(); emitSnapshot(); }
    return;
  }
  std::vector<Move> cands;
  for (const Move& m : pos_.legalMoves())
    if (pos_.apply(m).occupancy() == got) cands.push_back(m);
  if (cands.empty()) {
    if ((got & ~exp) == 0) return;  // solo hay piezas levantadas: la persona está pensando o moviendo
    if (unresolved_++ == 0) { emitSensors(); emitError("BOARD_STATE_MISMATCH", "warning"); }
    return;
  }
  unresolved_ = 0;
  const Move first = cands.front();
  if (first.promotion != PieceType::None) {
    promotion_ = std::make_pair(squareName(first.from), squareName(first.to));
    emitSnapshot();
    return;
  }
  setPhase(Phase::ValidatingHumanMove);
  commitHuman(first);
}

// ───────────────────────── reloj y utilidades ─────────────────────────
void GameController::startClock(Color c) {
  if (online()) return;  // el servidor manda los relojes
  settleClock();
  running_ = remaining_[static_cast<int>(c)] ? std::optional<Color>(c) : std::nullopt;
  clockAt_ = loop_.wallMs();
}
void GameController::settleClock() {
  if (online()) return;
  const std::int64_t now = loop_.wallMs();
  if (running_) {
    auto& left = remaining_[static_cast<int>(*running_)];
    if (left) *left = std::max<std::int64_t>(0, *left - (now - clockAt_));
  }
  clockAt_ = now;
}
void GameController::tickClock() {
  if (online()) return;  // la caída por tiempo la decide el servidor
  if (!running_ || result_) return;
  const auto& left = remaining_[static_cast<int>(*running_)];
  if (left && *left - (loop_.wallMs() - clockAt_) <= 0) {
    const Color loser = *running_;
    remaining_[static_cast<int>(loser)] = 0;
    finish(colorStr(other(loser)), "timeout");
  }
}
void GameController::cancelAll() {
  ++gen_;
  loop_.cancel(settleTimer_);
  loop_.cancel(stepTimer_);
  settleTimer_ = stepTimer_ = 0;
  if (primary_) primary_->cancel();
  fallback_.cancel();
}

// ───────────────────────── persistencia ─────────────────────────
void GameController::save() {
  if (!persist_) return;
  if (online()) return persist_(json(nullptr));  // una partida online no se restaura tras reiniciar: la sala remota sigue su curso
  if (!active_) return persist_(json(nullptr));
  json mv = json::array();
  for (const auto& r : moves_) mv.push_back(r.move.uci());
  persist_(json{{"gameId", gameId_}, {"request", request_}, {"human", human_ ? json(colorStr(*human_)) : json(nullptr)}, {"moves", mv},
                {"remaining", {remaining_[0] ? json(*remaining_[0]) : json(nullptr), remaining_[1] ? json(*remaining_[1]) : json(nullptr)}},
                {"incrementMs", incrementMs_}, {"revision", revision_}, {"result", result_ ? *result_ : json(nullptr)}});
}

void GameController::restore(const json& s) {
  if (!s.is_object() || !s.contains("moves")) return;
  Position p = Position::startpos();
  std::vector<MoveRec> recs;
  std::vector<std::string> keys{p.key()};
  for (const auto& u : s["moves"]) {
    const std::string uci = u.get<std::string>();
    bool found = false;
    for (const Move& m : p.legalMoves())
      if (m.uci() == uci) {
        MoveRec r;
        r.move = m; r.san = p.san(m); r.color = p.turn();
        const MoveInfo info = p.describe(m);
        r.piece = info.piece.type; r.captured = info.captured;
        p = p.apply(m);
        r.check = p.inCheck();
        recs.push_back(r); keys.push_back(p.key());
        found = true;
        break;
      }
    if (!found) return;  // archivo corrupto: se ignora, no se adivina
  }
  pos_ = p; moves_ = recs; keys_ = keys;
  request_ = s.value("request", json::object());
  gameId_ = s.value("gameId", "g-restored");
  human_.reset();
  if (s.contains("human") && s["human"].is_string()) human_ = s["human"] == "b" ? Color::Black : Color::White;
  for (int i = 0; i < 2; ++i) remaining_[i] = s["remaining"][i].is_null() ? std::nullopt : std::optional<std::int64_t>(s["remaining"][i].get<std::int64_t>());
  incrementMs_ = s.value("incrementMs", 0);
  revision_ = s.value("revision", 0);
  result_.reset();
  if (s.contains("result") && !s["result"].is_null()) result_ = s["result"];
  active_ = true;
  running_.reset();
  pausedFrom_ = Phase::WaitingForHuman;
  setPhase(result_ ? Phase::GameOver : Phase::Paused);
}

}  // namespace chessbot
