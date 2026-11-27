#pragma once
// Motor integrado de reserva: material + posición, búsqueda alfa-beta corta. Siempre disponible, nunca falla.
// La fuerza se baja con el ELO: a ELO bajo elige entre las mejores jugadas con probabilidad creciente de error.
#include <cstdint>

#include "chessbot/ports/engine.h"

namespace chessbot {

class BuiltinEngine : public IEngine {
 public:
  explicit BuiltinEngine(std::uint64_t seed = 12345) : rng_(seed) {}
  void think(const EngineRequest& req, std::function<void(EngineResult)> done) override;
  void cancel() override {}
  bool available() const override { return true; }
  std::string name() const override { return "builtin"; }

 private:
  std::uint64_t next();
  std::uint64_t rng_;
};

}  // namespace chessbot
