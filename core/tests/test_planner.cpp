#include "chessbot/motion/planner.h"
#include "check.h"

using namespace chessbot;

static Square sq(const char* n) { return *parseSquare(n); }

TEST(planner_alley_path_matches_frontend_geometry) {
  auto p = alleyPath(sq("e2"), sq("e4"));
  CHECK(p.front() == squareCenter(sq("e2")));
  CHECK(p.back() == squareCenter(sq("e4")));
  for (const Point& q : p) CHECK(q.x == 4.5 || q.x == 4.0 || q.x == 5.0 || q.y == 4.0 || q.y == 5.0 || q.y == 6.0 || q.y == 5.5 || q.y == 4.5 || q.y == 6.5);
  // Los puntos intermedios están siempre sobre una línea de pasillo (coordenada entera).
  for (std::size_t i = 1; i + 1 < p.size(); ++i) CHECK(p[i].x == static_cast<int>(p[i].x) || p[i].y == static_cast<int>(p[i].y));
}

TEST(planner_capture_goes_to_zone_then_piece_moves_then_home) {
  auto pos = *Position::fromFen("rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2");
  Move m{sq("e4"), sq("d5"), PieceType::None};
  auto steps = planMove(pos, m, kHome, 0, 0);
  CHECK_EQ(steps.size(), 5u);  // ir a d5, llevar a zona, ir a e4, llevar a d5, volver
  CHECK_EQ(steps[1].zone, 0);  // negra capturada: zona izquierda
  CHECK_EQ(steps[1].zoneSlot, 0);
  CHECK(steps[1].waypoints.back() == zoneCenter(0, 0));
  CHECK(steps.back().phase == MotionPhase::Returning);
  CHECK(steps.back().waypoints.back() == kHome);
}

TEST(planner_castling_moves_the_rook_too) {
  auto pos = *Position::fromFen("r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1");
  auto steps = planMove(pos, Move{sq("e1"), sq("g1"), PieceType::None}, kHome, 0, 0);
  int carries = 0;
  for (auto& s : steps) carries += s.phase == MotionPhase::Carrying;
  CHECK_EQ(carries, 2);
}

TEST(planner_en_passant_captures_behind_the_pawn) {
  auto pos = *Position::fromFen("rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 3");
  Move m{sq("d4"), sq("e3"), PieceType::None};
  auto steps = planMove(pos, m, kHome, 0, 0);
  CHECK_EQ(steps[0].from, sq("e4"));  // el peón blanco capturado está en e4, no en e3
  CHECK_EQ(steps[1].zone, 1);
}
