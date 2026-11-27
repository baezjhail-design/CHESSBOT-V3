#pragma once
// Puerto hacia los sensores del tablero (ESP32-T con 96 lectores NFC, o el simulador).
#include <array>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>

#include "chessbot/domain/types.h"

namespace chessbot {

struct BoardObservation {
  /// Bit i = hay una pieza en la casilla i (a1 = 0).
  std::uint64_t occupied = 0;
  /// Las 16 casillas de cada zona de captura. Izquierda: piezas negras capturadas. Derecha: blancas.
  std::uint16_t zoneLeft = 0;
  std::uint16_t zoneRight = 0;
  /// Con NFC cada lector identifica su pieza; sin identidad, vacío.
  std::optional<std::array<Piece, 64>> pieces;
  std::int64_t atMs = 0;  // reloj de pared
};

class IBoardSensor {
 public:
  virtual ~IBoardSensor() = default;
  /// Una observación nueva solo cuando algo cambia (la ESP32-T no repite lecturas iguales).
  virtual void subscribe(std::function<void(const BoardObservation&)> cb) = 0;
  virtual std::optional<BoardObservation> latest() const = 0;
  virtual bool online() const = 0;
  virtual std::string id() const = 0;
  virtual std::string firmware() const = 0;
  /// Retardo de detección medido por el propio sensor (ms), si lo sabe.
  virtual std::optional<int> latencyMs() const { return std::nullopt; }
};

}  // namespace chessbot
