#include "chessbot/engine/builtin_engine.h"

#include <algorithm>
#include <vector>

#include "chessbot/domain/position.h"

namespace chessbot {

namespace {
int value(PieceType t) {
  switch (t) {
    case PieceType::Pawn: return 100;
    case PieceType::Knight: return 320;
    case PieceType::Bishop: return 330;
    case PieceType::Rook: return 500;
    case PieceType::Queen: return 900;
    default: return 0;
  }
}

int evaluate(const Position& p) {  // desde el punto de vista de quien mueve
  int score = 0;
  for (Square s = 0; s < 64; ++s) {
    const Piece pc = p.at(s);
    if (pc.empty()) continue;
    int v = value(pc.type);
    const int f = fileOf(s), r = pc.color == Color::White ? rankOf(s) : 7 - rankOf(s);
    const int centre = 3 - std::max(std::abs(f - 3), std::abs(f - 4) ) + (3 - std::max(std::abs(r - 3), std::abs(r - 4)));
    v += pc.type == PieceType::Pawn ? r * 8 + centre * 2 : pc.type == PieceType::King ? 0 : centre * 4;
    score += pc.color == p.turn() ? v : -v;
  }
  return score;
}

int search(const Position& p, int depth, int alpha, int beta) {
  if (p.isCheckmate()) return -100000 - depth;
  if (p.isStalemate() || p.insufficientMaterial()) return 0;
  if (depth == 0) return evaluate(p);
  std::vector<Move> moves = p.legalMoves();
  std::stable_sort(moves.begin(), moves.end(), [&](const Move& a, const Move& b) {
    return value(p.at(a.to).type) > value(p.at(b.to).type);
  });
  for (const Move& m : moves) {
    const int s = -search(p.apply(m), depth - 1, -beta, -alpha);
    if (s >= beta) return beta;
    alpha = std::max(alpha, s);
  }
  return alpha;
}
}  // namespace

std::uint64_t BuiltinEngine::next() {
  rng_ ^= rng_ << 13;
  rng_ ^= rng_ >> 7;
  rng_ ^= rng_ << 17;
  return rng_;
}

void BuiltinEngine::think(const EngineRequest& req, std::function<void(EngineResult)> done) {
  auto pos = Position::fromFen(req.fen);
  if (!pos) return done({false, "", "ENGINE_UNAVAILABLE"});
  std::vector<Move> moves = pos->legalMoves();
  if (moves.empty()) return done({false, "", "ENGINE_UNAVAILABLE"});
  const int depth = req.elo >= 1800 ? 3 : 2;
  std::vector<std::pair<int, Move>> scored;
  for (const Move& m : moves) scored.push_back({-search(pos->apply(m), depth - 1, -1000000, 1000000), m});
  std::stable_sort(scored.begin(), scored.end(), [](auto& a, auto& b) { return a.first > b.first; });
  // Error humano: cuanto menor el ELO, más lejos de la mejor puede elegir.
  const double errorRate = std::clamp((2200.0 - req.elo) / 1800.0, 0.0, 0.85);
  std::size_t pick = 0;
  while (pick + 1 < scored.size() && static_cast<double>(next() % 1000) / 1000.0 < errorRate) ++pick;
  done({true, scored[std::min(pick, scored.size() - 1)].second.uci(), ""});
}

}  // namespace chessbot
