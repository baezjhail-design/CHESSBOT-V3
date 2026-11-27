#pragma once
// Puerto hacia el motor de ajedrez (Stockfish por UCI o el motor integrado).
#include <functional>
#include <string>

namespace chessbot {

struct EngineRequest {
  std::string fen;
  int elo = 1500;
  int movetimeMs = 500;
  /// Tiempo máximo duro: si el motor no responde, la petición falla con ENGINE_UNAVAILABLE.
  int timeoutMs = 8000;
};

struct EngineResult {
  bool ok = false;
  std::string uci;        // "e2e4", "a7a8q"
  std::string errorCode;  // "ENGINE_UNAVAILABLE" si falló
};

class IEngine {
 public:
  virtual ~IEngine() = default;
  /// Una petición a la vez. El resultado llega siempre, también en fallo.
  virtual void think(const EngineRequest& req, std::function<void(EngineResult)> done) = 0;
  virtual void cancel() = 0;
  virtual bool available() const = 0;
  virtual std::string name() const = 0;
};

}  // namespace chessbot
