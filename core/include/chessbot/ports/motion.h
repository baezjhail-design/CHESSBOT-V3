#pragma once
// Puerto hacia el sistema de movimiento (ESP32-M, FluidNC o el simulador).
#include <functional>
#include <string>
#include <vector>

#include "chessbot/domain/types.h"

namespace chessbot {

/// Posición bajo el tablero en unidades de casilla con blancas abajo: (0,0) es la esquina de a8 y (8,8) la de h1.
struct Point {
  double x = 0;
  double y = 0;
  constexpr bool operator==(const Point&) const = default;
};

enum class MotionPhase { Seeking, Carrying, Returning };
enum class MotionStatus { Accepted, Running, Completed, Failed, Cancelled, Timeout };

struct MotionCommand {
  std::string commandId;
  Square from = kNoSquare;
  Square to = kNoSquare;
  MotionPhase phase = MotionPhase::Seeking;
  std::vector<Point> waypoints;
  bool magnet = false;
  /// Destino fuera del tablero: zona de captura (0 = izquierda, 1 = derecha) y casilla 0..15. -1 = no aplica.
  int zone = -1;
  int zoneSlot = -1;
};

struct MotionUpdate {
  std::string commandId;
  MotionStatus status = MotionStatus::Accepted;
  MotionPhase phase = MotionPhase::Seeking;
  Point position;
  bool magnet = false;
  std::string errorCode;  // vacío si no hay error
};

inline bool isFinal(MotionStatus s) {
  return s == MotionStatus::Completed || s == MotionStatus::Failed || s == MotionStatus::Cancelled || s == MotionStatus::Timeout;
}

class IMotionDriver {
 public:
  virtual ~IMotionDriver() = default;
  /// Envía un comando. `onUpdate` recibe `Accepted`, varios `Running` y exactamente un estado final.
  /// Enviar no significa ejecutar: solo el estado final `Completed` confirma el movimiento (softwarerules §2.5).
  virtual void execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) = 0;
  /// Parada inmediata: el comando en curso termina como `Cancelled` y el imán se apaga.
  virtual void stop() = 0;
  virtual bool online() const = 0;
  virtual Point position() const = 0;
  virtual std::string id() const = 0;
  virtual std::string firmware() const = 0;
};

}  // namespace chessbot
