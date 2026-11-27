#include "chessbot/domain/position.h"
#include "check.h"

using namespace chessbot;

namespace {
std::uint64_t perftFen(const char* fen, int depth) {
  auto p = Position::fromFen(fen);
  return p ? perft(*p, depth) : 0;
}
Move mv(const char* uci) {
  Move m;
  m.from = *parseSquare(std::string_view(uci, 2));
  m.to = *parseSquare(std::string_view(uci + 2, 2));
  if (uci[4]) m.promotion = pieceFromChar(uci[4]);
  return m;
}
}  // namespace

TEST(perft_startpos) {
  const auto p = Position::startpos();
  CHECK_EQ(perft(p, 1), 20u);
  CHECK_EQ(perft(p, 2), 400u);
  CHECK_EQ(perft(p, 3), 8902u);
  CHECK_EQ(perft(p, 4), 197281u);
}
TEST(perft_startpos_5) { CHECK_EQ(perft(Position::startpos(), 5), 4865609u); }
TEST(perft_kiwipete) {
  const char* f = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
  CHECK_EQ(perftFen(f, 1), 48u);
  CHECK_EQ(perftFen(f, 2), 2039u);
  CHECK_EQ(perftFen(f, 3), 97862u);
  CHECK_EQ(perftFen(f, 4), 4085603u);
}
TEST(perft_position3_endgame_enpassant) {
  const char* f = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
  CHECK_EQ(perftFen(f, 1), 14u);
  CHECK_EQ(perftFen(f, 2), 191u);
  CHECK_EQ(perftFen(f, 3), 2812u);
  CHECK_EQ(perftFen(f, 4), 43238u);
  CHECK_EQ(perftFen(f, 5), 674624u);
}
TEST(perft_position4_promotions) {
  const char* f = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
  CHECK_EQ(perftFen(f, 1), 6u);
  CHECK_EQ(perftFen(f, 2), 264u);
  CHECK_EQ(perftFen(f, 3), 9467u);
  CHECK_EQ(perftFen(f, 4), 422333u);
}
TEST(perft_position5) {
  const char* f = "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8";
  CHECK_EQ(perftFen(f, 1), 44u);
  CHECK_EQ(perftFen(f, 2), 1486u);
  CHECK_EQ(perftFen(f, 3), 62379u);
}
TEST(fen_roundtrip) {
  for (const char* f : {"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
                        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 12 40"}) {
    auto p = Position::fromFen(f);
    CHECK(p.has_value());
    if (p) CHECK_EQ(p->fen(), std::string(f));
  }
}
TEST(fen_rejects_garbage) {
  CHECK(!Position::fromFen("").has_value());
  CHECK(!Position::fromFen("8/8/8/8/8/8/8/8 w - - 0 1").has_value());  // sin reyes
  CHECK(!Position::fromFen("rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1").has_value());
  CHECK(!Position::fromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1").has_value());
}
TEST(ep_only_in_fen_when_capturable) {
  auto p = Position::startpos().apply(mv("e2e4"));
  CHECK_EQ(p.fen(), std::string("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"));
  auto q = *Position::fromFen("rnbqkbnr/ppp1pppp/8/4P3/3p4/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3");
  q = q.apply(mv("c2c4"));
  CHECK(q.fen().find(" c3 ") != std::string::npos);
}
TEST(san_basic) {
  Position p = Position::startpos();
  CHECK_EQ(p.san(mv("e2e4")), std::string("e4"));
  CHECK_EQ(p.san(mv("g1f3")), std::string("Nf3"));
  p = p.apply(mv("e2e4")).apply(mv("d7d5"));
  CHECK_EQ(p.san(mv("e4d5")), std::string("exd5"));
}
TEST(san_disambiguation_check_mate_castle_promotion) {
  auto p = *Position::fromFen("4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1");
  CHECK_EQ(p.san(mv("e1g1")), std::string("O-O"));
  CHECK_EQ(p.san(mv("e1c1")), std::string("O-O-O"));
  auto d = *Position::fromFen("4k3/8/8/8/8/4K3/8/R6R w - - 0 1");
  CHECK_EQ(d.san(mv("a1d1")), std::string("Rad1"));
  CHECK_EQ(d.san(mv("h1d1")), std::string("Rhd1"));
  auto mate = *Position::fromFen("6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1");
  CHECK_EQ(mate.san(mv("a1a8")), std::string("Ra8#"));
  auto promo = *Position::fromFen("8/P6k/8/8/8/8/8/K7 w - - 0 1");
  CHECK_EQ(promo.san(mv("a7a8q")), std::string("a8=Q"));
  CHECK_EQ(promo.findLegal(*parseSquare("a7"), *parseSquare("a8")).size(), 4u);
}
TEST(game_end_detection) {
  auto fool = Position::startpos().apply(mv("f2f3")).apply(mv("e7e5")).apply(mv("g2g4")).apply(mv("d8h4"));
  CHECK(fool.isCheckmate());
  auto stale = *Position::fromFen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
  CHECK(stale.isStalemate());
  CHECK(!stale.isCheckmate());
  CHECK(Position::fromFen("8/8/4k3/8/8/3K4/8/8 w - - 0 1")->insufficientMaterial());
  CHECK(Position::fromFen("8/8/4k3/8/8/3K4/8/6B1 w - - 0 1")->insufficientMaterial());
  CHECK(!Position::fromFen("8/8/4k3/8/8/3K4/8/6R1 w - - 0 1")->insufficientMaterial());
  CHECK(!Position::fromFen("8/8/4k3/8/8/3K4/8/5NN1 w - - 0 1")->insufficientMaterial());
}
TEST(describe_special_moves) {
  auto p = *Position::fromFen("r3k2r/8/8/3pP3/8/8/8/R3K2R w KQkq d6 0 1");
  const auto ep = p.describe(mv("e5d6"));
  CHECK(ep.enPassant);
  CHECK_EQ(ep.capturedSquare, *parseSquare("d5"));
  const auto castle = p.describe(mv("e1g1"));
  CHECK(castle.castle);
  CHECK_EQ(castle.rookFrom, *parseSquare("h1"));
  CHECK_EQ(castle.rookTo, *parseSquare("f1"));
  const auto cap = p.describe(mv("a1a8"));
  CHECK(cap.captured == PieceType::Rook);
}
TEST(illegal_moves_rejected) {
  auto p = Position::startpos();
  CHECK(!p.isLegal(mv("e2e5")));
  CHECK(!p.isLegal(mv("e7e5")));  // turno de las negras
  CHECK(p.isLegal(mv("e2e4")));
  auto pinned = *Position::fromFen("4k3/8/8/8/4r3/8/4N3/4K3 w - - 0 1");
  CHECK(pinned.legalMovesFrom(*parseSquare("e2")).empty());  // clavado
}
