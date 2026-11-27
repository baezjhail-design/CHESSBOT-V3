#pragma once
// Planificador de rutas del imán. Todas las rutas van por los pasillos (las líneas entre casillas),
// así que ninguna pieza estorba. Es la misma geometría que dibuja la pantalla (`alley-path.ts`).
#include <cstdint>
#include <vector>

#include "chessbot/domain/position.h"
#include "chessbot/ports/motion.h"

namespace chessbot {

constexpr Point kHome{0, 8};

Point squareCenter(Square s);
/// Centro de una casilla de captura. Zona 0: x < 0 (negras capturadas). Zona 1: x > 8 (blancas capturadas).
Point zoneCenter(int zone, int slot);
/// Primera casilla libre de la zona según la máscara de 16 bits; -1 si está llena.
int firstFreeSlot(std::uint16_t mask);

std::vector<Point> alleyPath(Square from, Square to);
std::vector<Point> toZonePath(Square from, int zone, int slot);
std::vector<Point> directPath(Point a, Point b);
double pathLength(const std::vector<Point>& p);
Point pointAlong(const std::vector<Point>& p, double fraction);

/// Un paso físico: ir a recoger (sin imán) o llevar (con imán), y qué cambia en el tablero al terminar.
struct Step {
  MotionPhase phase = MotionPhase::Seeking;
  Square from = kNoSquare;
  Square to = kNoSquare;  // casilla de destino; igual a `from` si el destino es una zona
  std::vector<Point> waypoints;
  bool magnet = false;
  int zone = -1;
  int zoneSlot = -1;
};

/// Secuencia completa de una jugada: captura a la zona, pieza, torre del enroque y regreso a casa.
/// `zoneMask` es la ocupación actual de la zona donde irá la pieza capturada.
std::vector<Step> planMove(const Position& before, const Move& m, Point carriage, std::uint16_t zoneMaskLeft, std::uint16_t zoneMaskRight);

}  // namespace chessbot
