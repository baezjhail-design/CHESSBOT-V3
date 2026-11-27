#include "chessbot/motion/planner.h"

#include <cmath>

namespace chessbot {

namespace {
int sgn(double v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
void push(std::vector<Point>& v, Point p) {
  if (v.empty() || !(v.back() == p)) v.push_back(p);
}
}  // namespace

Point squareCenter(Square s) { return {fileOf(s) + 0.5, 8 - rankOf(s) - 0.5}; }

Point zoneCenter(int zone, int slot) {
  const int col = slot / 8;
  const int row = slot % 8;
  const double x = zone == 0 ? -0.5 - col : 8.5 + col;
  return {x, row + 0.5};
}

int firstFreeSlot(std::uint16_t mask) {
  for (int i = 0; i < 16; ++i)
    if (!(mask & (1u << i))) return i;
  return -1;
}

std::vector<Point> alleyPath(Square from, Square to) {
  const Point s = squareCenter(from);
  const Point t = squareCenter(to);
  const int sx = sgn(t.x - s.x) ? sgn(t.x - s.x) : 1;
  const int sy = sgn(t.y - s.y) ? sgn(t.y - s.y) : 1;
  const Point c1{s.x + 0.5 * sx, s.y + 0.5 * sy};
  const Point c4{t.x - 0.5 * sx, t.y - 0.5 * sy};
  const Point c2{c4.x, c1.y};
  std::vector<Point> out;
  for (Point p : {s, c1, c2, c4, t}) push(out, p);
  return out;
}

std::vector<Point> toZonePath(Square from, int zone, int slot) {
  const Point s = squareCenter(from);
  const Point z = zoneCenter(zone, slot);
  const int sx = zone == 0 ? -1 : 1;
  const int sy = sgn(z.y - s.y) ? sgn(z.y - s.y) : 1;
  const Point c1{s.x + 0.5 * sx, s.y + 0.5 * sy};  // esquina: ambas coordenadas enteras
  std::vector<Point> out;
  for (Point p : {s, c1, Point{z.x, c1.y}, z}) push(out, p);
  return out;
}

std::vector<Point> directPath(Point a, Point b) {
  // Del carro (cualquier punto) a un destino: primero a la línea de pasillo más cercana, luego recto.
  // Ejes alternos evitan cruzar piezas: se mueve en L por pasillos cuando el origen está sobre un pasillo.
  std::vector<Point> out;
  push(out, a);
  const bool aOnVAlley = std::fabs(a.x - std::round(a.x)) < 1e-9;
  if (aOnVAlley || std::fabs(a.y - std::round(a.y)) < 1e-9) {
    push(out, Point{b.x, a.y});
  } else {
    // Dentro de una casilla: salir hacia la esquina más cercana al destino.
    push(out, Point{a.x + 0.5 * (sgn(b.x - a.x) ? sgn(b.x - a.x) : 1), a.y + 0.5 * (sgn(b.y - a.y) ? sgn(b.y - a.y) : 1)});
  }
  push(out, b);
  return out;
}

double pathLength(const std::vector<Point>& p) {
  double t = 0;
  for (std::size_t i = 1; i < p.size(); ++i) t += std::hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  return t;
}

Point pointAlong(const std::vector<Point>& p, double f) {
  const double total = pathLength(p);
  if (p.empty()) return {};
  if (total == 0 || p.size() == 1) return p[0];
  double rem = std::fmin(std::fmax(f, 0), 1) * total;
  for (std::size_t i = 1; i < p.size(); ++i) {
    const double seg = std::hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
    if (rem <= seg) {
      const double k = seg == 0 ? 0 : rem / seg;
      return {p[i - 1].x + (p[i].x - p[i - 1].x) * k, p[i - 1].y + (p[i].y - p[i - 1].y) * k};
    }
    rem -= seg;
  }
  return p.back();
}

std::vector<Step> planMove(const Position& before, const Move& m, Point carriage, std::uint16_t zl, std::uint16_t zr) {
  const MoveInfo info = before.describe(m);
  std::vector<Step> steps;
  Point cur = carriage;

  auto seek = [&](Square sq) {
    Step st;
    st.phase = MotionPhase::Seeking;
    st.from = sq;
    st.to = sq;
    st.waypoints = directPath(cur, squareCenter(sq));
    st.magnet = false;
    cur = squareCenter(sq);
    steps.push_back(std::move(st));
  };
  auto carry = [&](Square a, Square b) {
    Step st;
    st.phase = MotionPhase::Carrying;
    st.from = a;
    st.to = b;
    st.waypoints = alleyPath(a, b);
    st.magnet = true;
    cur = squareCenter(b);
    steps.push_back(std::move(st));
  };

  if (info.captured != PieceType::None) {
    const int zone = before.at(info.capturedSquare).color == Color::Black ? 0 : 1;
    const int slot = firstFreeSlot(zone == 0 ? zl : zr);
    seek(info.capturedSquare);
    Step st;
    st.phase = MotionPhase::Carrying;
    st.from = info.capturedSquare;
    st.to = info.capturedSquare;
    st.zone = zone;
    st.zoneSlot = slot < 0 ? 15 : slot;
    st.waypoints = toZonePath(info.capturedSquare, st.zone, st.zoneSlot);
    st.magnet = true;
    cur = zoneCenter(st.zone, st.zoneSlot);
    steps.push_back(std::move(st));
  }
  seek(m.from);
  carry(m.from, m.to);
  if (info.castle) {
    seek(info.rookFrom);
    carry(info.rookFrom, info.rookTo);
  }
  Step home;
  home.phase = MotionPhase::Returning;
  home.from = info.castle ? info.rookTo : m.to;
  home.to = home.from;
  // Salir de la casilla destino por su esquina inferior izquierda, luego recto a casa por el pasillo.
  const Point c = squareCenter(home.from);
  home.waypoints = {c, Point{c.x - 0.5, c.y + 0.5}, Point{0, c.y + 0.5}, kHome};
  for (std::size_t i = home.waypoints.size() - 1; i > 0; --i)
    if (home.waypoints[i] == home.waypoints[i - 1]) home.waypoints.erase(home.waypoints.begin() + static_cast<long>(i));
  home.magnet = false;
  steps.push_back(std::move(home));
  return steps;
}

}  // namespace chessbot
