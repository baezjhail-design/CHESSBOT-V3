// chessbot-core: el núcleo del sistema. Autoridad única sobre la partida; la API le habla por un socket Unix.
#include <signal.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <memory>

#include "chessbot/application/game_controller.h"
#include "chessbot/engine/builtin_engine.h"
#include "chessbot/engine/stockfish_engine.h"
#include "chessbot/infrastructure/ipc_server.h"
#include "chessbot/link/gcode_motion.h"
#include "chessbot/link/tag_registry.h"
#include "chessbot/link/uart_board.h"
#include "chessbot/link/uart_motion.h"
#include "chessbot/sim/sim_board.h"
#include "chessbot/sim/sim_motion.h"

using namespace chessbot;
using nlohmann::json;

namespace {
Loop* g_loop = nullptr;
void onSignal(int) { if (g_loop) g_loop->stop(); }

double cpuTempC() {  // temperatura de la Raspberry Pi (o -1 si no hay sensor, p. ej. en un PC de desarrollo)
  std::ifstream f("/sys/class/thermal/thermal_zone0/temp");
  double m = 0;
  return (f >> m) ? m / 1000.0 : -1.0;
}

std::string envOr(const char* k, const std::string& d) {
  const char* v = std::getenv(k);
  return v && *v ? v : d;
}

void usage() {
  std::puts(
      "chessbot-core [opciones]\n"
      "  --socket RUTA        socket Unix para la API (CHESSBOT_SOCKET, por defecto /tmp/chessbot-core.sock)\n"
      "  --state-dir DIR      carpeta donde se guarda la partida en curso (CHESSBOT_STATE_DIR)\n"
      "  --stockfish RUTA     ejecutable de Stockfish (CHESSBOT_STOCKFISH, por defecto 'stockfish'); sin él se usa el motor integrado\n"
      "  --sim                robot y tablero simulados (por defecto si no se indican puertos)\n"
      "  --board-port RUTA    ESP32 de sensores (96 lectores NFC) por UART, p. ej. /dev/ttyAMA0 (CHESSBOT_BOARD_PORT)\n"
      "  --motor-port RUTA    ESP32 de movimiento por UART, p. ej. /dev/ttyAMA1 (CHESSBOT_MOTOR_PORT)\n"
      "  --motor-proto P      fluidnc (por defecto, G-code) o chessbot (protocolo propio por tramas)\n"
      "  --square-mm N        lado de una casilla en mm para FluidNC (por defecto 50)\n"
      "  --magnet-on/-off G   líneas de G-code que activan/apagan el imán (por defecto \"M62 P0\" / \"M63 P0\")\n"
      "  --hw-config RUTA     JSON con la calibración del hardware (ver contracts/hardware.example.json)\n"
      "  --tags RUTA          registro de etiquetas → piezas (por defecto <state-dir>/tags.json)\n"
      "  --baud N             velocidad de los puertos serie (por defecto 115200)\n"
      "  --speed N            velocidad del robot simulado en casillas por segundo (por defecto 5)\n"
      "  --think-ms N         tiempo de pensar del motor (por defecto 600)\n"
      "  --version");
}
}  // namespace

int main(int argc, char** argv) {
  std::string socketPath = envOr("CHESSBOT_SOCKET", "/tmp/chessbot-core.sock");
  std::string stateDir = envOr("CHESSBOT_STATE_DIR", "");
  std::string stockfish = envOr("CHESSBOT_STOCKFISH", "stockfish");
  std::string boardPort = envOr("CHESSBOT_BOARD_PORT", ""), motorPort = envOr("CHESSBOT_MOTOR_PORT", "");
  int baud = 115200;
  std::string motorProto = envOr("CHESSBOT_MOTOR_PROTO", "fluidnc");
  GcodeConfig gcfg;
  std::string hwConfig = envOr("CHESSBOT_HW_CONFIG", ""), tagsFile = envOr("CHESSBOT_TAGS", "");
  double warnC = 60, stopC = 75;
  double speed = 5.0;
  int thinkMs = 600;
  for (int i = 1; i < argc; ++i) {
    const std::string a = argv[i];
    auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : ""; };
    if (a == "--socket") socketPath = next();
    else if (a == "--state-dir") stateDir = next();
    else if (a == "--stockfish") stockfish = next();
    else if (a == "--speed") speed = std::atof(next().c_str());
    else if (a == "--think-ms") thinkMs = std::atoi(next().c_str());
    else if (a == "--board-port") boardPort = next();
    else if (a == "--motor-port") motorPort = next();
    else if (a == "--motor-proto") motorProto = next();
    else if (a == "--square-mm") gcfg.squareMm = std::atof(next().c_str());
    else if (a == "--magnet-on") gcfg.magnetOn = next();
    else if (a == "--magnet-off") gcfg.magnetOff = next();
    else if (a == "--hw-config") hwConfig = next();
    else if (a == "--tags") tagsFile = next();
    else if (a == "--baud") baud = std::atoi(next().c_str());
    else if (a == "--sim") { boardPort.clear(); motorPort.clear(); }
    else if (a == "--version") { std::puts("chessbot-core 0.1.0"); return 0; }
    else { usage(); return a == "--help" || a == "-h" ? 0 : 2; }
  }

  Loop loop;
  g_loop = &loop;
  ::signal(SIGINT, onSignal);
  ::signal(SIGTERM, onSignal);
  ::signal(SIGPIPE, SIG_IGN);

  if (!hwConfig.empty()) {  // calibración del hardware: lo que se ajusta en el banco sin recompilar
    std::ifstream in(hwConfig);
    json h = in ? json::parse(in, nullptr, false) : json();
    if (!h.is_object()) { std::fprintf(stderr, "[core] no se pudo leer --hw-config %s\n", hwConfig.c_str()); return 2; }
    auto num = [&](const char* k, double& v) { if (h.contains(k) && h[k].is_number()) v = h[k].get<double>(); };
    auto str = [&](const char* k, std::string& v) { if (h.contains(k) && h[k].is_string()) v = h[k].get<std::string>(); };
    num("squareMm", gcfg.squareMm); num("xOffsetSq", gcfg.xOffsetSq); num("travelFeed", gcfg.travelFeed); num("carryFeed", gcfg.carryFeed);
    str("magnetOn", gcfg.magnetOn); str("magnetOff", gcfg.magnetOff);
    double settle = gcfg.settleMs; num("settleMs", settle); gcfg.settleMs = static_cast<int>(settle);
    num("warnTempC", warnC); num("stopTempC", stopC);
    if (h.contains("baud") && h["baud"].is_number_integer()) baud = h["baud"].get<int>();
    if (gcfg.squareMm < 10 || gcfg.squareMm > 200) { std::fprintf(stderr, "[core] squareMm fuera de rango (10..200)\n"); return 2; }
  }
  if (boardPort.empty() != motorPort.empty()) {
    std::fprintf(stderr, "[core] --board-port y --motor-port van juntos (o ninguno, para el simulador)\n");
    return 2;
  }
  const bool real = !boardPort.empty();
  SimBoard board([&] { return loop.wallMs(); });
  SimMotion motion(loop, board, speed);
  SerialBoard realBoard(loop, boardPort, baud);
  SerialMotion realMotion(loop, motorPort, baud);
  GcodeMotion fluid(loop, motorPort, baud, gcfg);
  const bool useFluid = motorProto != "chessbot";
  TagRegistry registry;
  if (tagsFile.empty() && !stateDir.empty()) tagsFile = stateDir + "/tags.json";
  if (real && !tagsFile.empty() && registry.load(tagsFile)) std::fprintf(stderr, "[core] %zu etiquetas registradas\n", registry.size());
  realBoard.setRegistry(&registry);
  if (real) {
    realBoard.start();
    if (useFluid) fluid.start(); else realMotion.start();
    std::fprintf(stderr, "[core] hardware real: sensores %s, motores %s por %s (%d baudios)\n", boardPort.c_str(), motorPort.c_str(), useFluid ? "FluidNC" : "protocolo propio", baud);
  } else {
    board.setOccupancy(Position::startpos().occupancy());
  }
  IBoardSensor& sensors = real ? static_cast<IBoardSensor&>(realBoard) : static_cast<IBoardSensor&>(board);
  IMotionDriver& driver = real ? (useFluid ? static_cast<IMotionDriver&>(fluid) : static_cast<IMotionDriver&>(realMotion)) : static_cast<IMotionDriver&>(motion);
  BuiltinEngine builtin(static_cast<std::uint64_t>(loop.wallMs()) | 1);
  StockfishEngine sf(loop, stockfish);
  const bool haveSf = sf.start();
  std::fprintf(stderr, "[core] motor: %s\n", haveSf ? "stockfish" : "integrado (no se encontró Stockfish)");

  ControllerConfig cfg;
  cfg.thinkMs = thinkMs;
  cfg.mirrorUiMove = [&](std::uint64_t occ, int zone, int slot) {
    if (real) return;  // con tablero real las piezas las mueve una persona: no hay nada que reflejar
    board.setOccupancy(occ);
    if (zone >= 0) board.addToZone(zone, slot);
  };
  cfg.prepareBoard = [&](std::uint64_t occ) { if (real) return; board.setOccupancy(occ); board.setZones(0, 0); };
  GameController gc(loop, driver, sensors, haveSf ? static_cast<IEngine*>(&sf) : nullptr, builtin, cfg);

  const std::string stateFile = stateDir.empty() ? "" : stateDir + "/game.json";
  if (!stateFile.empty()) {
    std::ifstream in(stateFile);
    if (in) {
      json saved = json::parse(in, nullptr, false);
      if (!saved.is_discarded() && !saved.is_null()) {
        gc.restore(saved);
        if (gc.active()) {  // el tablero real tendría las piezas donde quedaron; el simulador las recoloca igual
          auto p = Position::fromFen(gc.snapshot()["fen"].get<std::string>());
          if (p && !real) board.setOccupancy(p->occupancy());
          std::fprintf(stderr, "[core] partida restaurada (en pausa)\n");
        }
      }
    }
    gc.setPersist([stateFile](const json& j) {
      const std::string tmp = stateFile + ".tmp";
      { std::ofstream out(tmp); out << j.dump(); }
      std::rename(tmp.c_str(), stateFile.c_str());  // atómico: un corte de luz no deja el archivo a medias
    });
  }

  // Vigilancia térmica y parada de emergencia: la ESP32-T informa cada segundo; la Pi vigila también su propia temperatura.
  bool estopSeen = false;
  std::int64_t lastHeatWarn = 0;
  auto checkHeat = [&](double c, const char* who) {
    if (c < 0) return;
    const std::int64_t now = loop.nowMs();
    if (c >= stopC) {
      std::fprintf(stderr, "[core] %s a %.1f °C: partida en pausa\n", who, c);
      gc.pause();
      gc.notice("OVERHEAT", "error");
      lastHeatWarn = now;
    } else if (c >= warnC && now - lastHeatWarn > 60000) {
      gc.notice("OVERHEAT_WARNING", "warning");
      lastHeatWarn = now;
    }
  };
  if (real) {
    realBoard.onTelemetry([&](const link::msg::Telemetry& t) {
      if (t.estop && !estopSeen) gc.stopMotion();  // botón físico: se corta el movimiento y se pide recuperación
      estopSeen = t.estop;
      for (auto v : t.tempsDeci) if (v != -32768) checkHeat(v / 10.0, "sensor de temperatura");
    });
  }
  loop.every(5000, [&] { checkHeat(cpuTempC(), "la Raspberry Pi"); });

  IpcServer ipc(loop, socketPath);
  ipc.setHello([&] { return json{{"version", "0.1.0"}, {"status", gc.status()}}; });
  gc.setSink([&](const json& j) { ipc.broadcast(j); });

  auto reply = [](const Result& r) { return r.ok ? json{{"ok", true}} : json{{"ok", false}, {"code", r.code}}; };
  ipc.setHandler([&](const std::string& cmd, const json& d) -> json {
    if (cmd == "newGame") return reply(gc.newGame(d));
    if (cmd == "pause") return reply(gc.pause());
    if (cmd == "resume") return reply(gc.resume());
    if (cmd == "reset") return reply(gc.reset());
    if (cmd == "stop") return reply(gc.stopMotion());
    if (cmd == "resign") return reply(gc.resign());
    if (cmd == "verify") return reply(gc.verifyBoard());
    if (cmd == "home") return reply(gc.home());
    if (cmd == "remoteMove") return reply(gc.remoteMove(d.value("uci", "")));
    if (cmd == "setClocks") return reply(gc.setClocks(d));
    if (cmd == "remoteEnd") return reply(gc.remoteEnd(d.value("winner", ""), d.value("reason", "")));
    if (cmd == "move") return reply(gc.requestMove(d.value("from", ""), d.value("to", ""), d.value("promotion", "")));
    if (cmd == "getGame") return {{"ok", true}, {"data", gc.active() ? gc.snapshot() : json(nullptr)}};
    if (cmd == "getSnapshot") return {{"ok", true}, {"data", gc.snapshot()}};
    if (cmd == "getStatus") return {{"ok", true}, {"data", gc.status()}};
    if (cmd == "getDevices") return {{"ok", true}, {"data", gc.devices()}};
    if (cmd == "calibrateTags") {  // con las 32 piezas en la posición inicial
      if (!real) return {{"ok", false}, {"code", "INVALID_REQUEST"}};
      if (gc.active()) return {{"ok", false}, {"code", "INVALID_REQUEST"}};
      TagRegistry fresh;
      const std::string err = calibrateFromStart(realBoard.tags(), fresh);
      if (!err.empty()) return {{"ok", false}, {"code", err}};
      registry = std::move(fresh);
      if (!tagsFile.empty() && !registry.save(tagsFile)) return {{"ok", false}, {"code", "INTERNAL"}};
      return {{"ok", true}, {"data", {{"tags", registry.size()}}}};
    }
    if (cmd == "getHardware") {
      json t = json(nullptr);
      if (auto tm = realBoard.telemetry()) {
        json temps = json::array();
        for (auto v : tm->tempsDeci) temps.push_back(v == -32768 ? json(nullptr) : json(v / 10.0));
        t = {{"temps", temps}, {"fanPct", tm->fanPct}, {"estop", tm->estop}};
      }
      return {{"ok", true}, {"data", {{"real", real}, {"telemetry", t}, {"cpuC", cpuTempC()}, {"detectionMs", realBoard.detectionMs() ? json(*realBoard.detectionMs()) : json(nullptr)},
                                      {"tagsRegistered", registry.size()}, {"tagsSeen", realBoard.tags().size()}, {"unknownTags", realBoard.unknownTags()}}}};
    }
    if (cmd == "sim" && real) return {{"ok", false}, {"code", "INVALID_REQUEST"}};  // no se manipula hardware real
    if (cmd == "sim") {  // manipulación del mundo simulado: lo que haría una persona o una avería
      const std::string act = d.value("action", "");
      if (act == "lift" || act == "drop") {
        auto s = parseSquare(d.value("square", ""));
        if (!s) return {{"ok", false}, {"code", "BAD_REQUEST"}};
        act == "lift" ? board.lift(*s) : board.drop(*s);
      } else if (act == "motionHang") motion.hangNext();
      else if (act == "motionFail") motion.failNext();
      else if (act == "motionReject") motion.rejectNext();
      else if (act == "sensorsOffline") board.setOnline(false);
      else if (act == "sensorsOnline") board.setOnline(true);
      else if (act == "motorsOffline") motion.setOnline(false);
      else if (act == "motorsOnline") motion.setOnline(true);
      else return {{"ok", false}, {"code", "BAD_REQUEST"}};
      return {{"ok", true}};
    }
    return {{"ok", false}, {"code", "UNKNOWN_COMMAND"}};
  });

  std::string err;
  if (!ipc.start(&err)) {
    std::fprintf(stderr, "[core] no se pudo abrir el socket %s: %s\n", socketPath.c_str(), err.c_str());
    return 1;
  }
  std::fprintf(stderr, "[core] listo en %s\n", socketPath.c_str());
  loop.run();
  std::fprintf(stderr, "[core] cerrando\n");
  return 0;
}
