#include "chessbot/domain/position.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <sstream>

namespace chessbot {
namespace {

constexpr int kKnight[8][2] = {{1, 2}, {2, 1}, {2, -1}, {1, -2}, {-1, -2}, {-2, -1}, {-2, 1}, {-1, 2}};
constexpr int kKing[8][2] = {{1, 0}, {1, 1}, {0, 1}, {-1, 1}, {-1, 0}, {-1, -1}, {0, -1}, {1, -1}};
constexpr int kDiag[4][2] = {{1, 1}, {-1, 1}, {-1, -1}, {1, -1}};
constexpr int kOrth[4][2] = {{1, 0}, {0, 1}, {-1, 0}, {0, -1}};
constexpr PieceType kPromos[4] = {PieceType::Queen, PieceType::Rook, PieceType::Bishop, PieceType::Knight};

enum Castle : int { WK = 1, WQ = 2, BK = 4, BQ = 8 };

}  // namespace

Position Position::startpos() {
  return *fromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
}

std::optional<Position> Position::fromFen(std::string_view fen) {
  std::istringstream in{std::string(fen)};
  std::string placement, turn, castling, ep;
  int half = 0, full = 1;
  if (!(in >> placement >> turn >> castling >> ep)) return std::nullopt;
  if (!(in >> half)) half = 0;
  if (!(in >> full)) full = 1;

  Position p;
  int rank = 7, file = 0;
  int kings[2] = {0, 0};
  for (char c : placement) {
    if (c == '/') {
      if (file != 8) return std::nullopt;
      --rank;
      file = 0;
      if (rank < 0) return std::nullopt;
    } else if (std::isdigit(static_cast<unsigned char>(c))) {
      file += c - '0';
      if (file > 8) return std::nullopt;
    } else {
      const PieceType t = pieceFromChar(c);
      if (t == PieceType::None || file > 7) return std::nullopt;
      const Color col = std::isupper(static_cast<unsigned char>(c)) ? Color::White : Color::Black;
      p.board_[static_cast<std::size_t>(makeSquare(file, rank))] = Piece{t, col};
      if (t == PieceType::King) ++kings[static_cast<int>(col)];
      ++file;
    }
  }
  if (rank != 0 || file != 8 || kings[0] != 1 || kings[1] != 1) return std::nullopt;

  if (turn == "w") p.turn_ = Color::White;
  else if (turn == "b") p.turn_ = Color::Black;
  else return std::nullopt;

  for (char c : castling) {
    if (c == 'K') p.castling_ |= WK;
    else if (c == 'Q') p.castling_ |= WQ;
    else if (c == 'k') p.castling_ |= BK;
    else if (c == 'q') p.castling_ |= BQ;
    else if (c != '-') return std::nullopt;
  }
  if (ep != "-") {
    const auto s = parseSquare(ep);
    if (!s) return std::nullopt;
    p.ep_ = *s;
  }
  p.halfmove_ = half;
  p.fullmove_ = full < 1 ? 1 : full;
  // El rey del lado que no mueve no puede estar en jaque.
  if (p.inCheck(other(p.turn_))) return std::nullopt;
  return p;
}

Square Position::kingSquare(Color c) const {
  for (Square s = 0; s < 64; ++s) {
    const Piece pc = board_[static_cast<std::size_t>(s)];
    if (pc.type == PieceType::King && pc.color == c) return s;
  }
  return kNoSquare;
}

bool Position::attacked(Square s, Color by) const {
  const int f = fileOf(s), r = rankOf(s);
  auto is = [&](int ff, int rr, PieceType t) {
    if (!onBoard(ff, rr)) return false;
    const Piece pc = board_[static_cast<std::size_t>(makeSquare(ff, rr))];
    return pc.type == t && pc.color == by;
  };
  const int pr = by == Color::White ? r - 1 : r + 1;
  if (is(f - 1, pr, PieceType::Pawn) || is(f + 1, pr, PieceType::Pawn)) return true;
  for (const auto& d : kKnight)
    if (is(f + d[0], r + d[1], PieceType::Knight)) return true;
  for (const auto& d : kKing)
    if (is(f + d[0], r + d[1], PieceType::King)) return true;
  auto slide = [&](const int (&dirs)[4][2], PieceType a, PieceType b) {
    for (const auto& d : dirs) {
      int ff = f + d[0], rr = r + d[1];
      while (onBoard(ff, rr)) {
        const Piece pc = board_[static_cast<std::size_t>(makeSquare(ff, rr))];
        if (!pc.empty()) {
          if (pc.color == by && (pc.type == a || pc.type == b)) return true;
          break;
        }
        ff += d[0];
        rr += d[1];
      }
    }
    return false;
  };
  return slide(kDiag, PieceType::Bishop, PieceType::Queen) || slide(kOrth, PieceType::Rook, PieceType::Queen);
}

bool Position::inCheck(Color c) const {
  const Square k = kingSquare(c);
  return k != kNoSquare && attacked(k, other(c));
}

void Position::pseudoMoves(std::vector<Move>& out) const {
  const Color us = turn_, them = other(us);
  const int dir = us == Color::White ? 1 : -1;
  const int startRank = us == Color::White ? 1 : 6;
  const int promoRank = us == Color::White ? 7 : 0;
  auto add = [&](Square from, Square to) { out.push_back(Move{from, to, PieceType::None}); };
  auto addPawn = [&](Square from, Square to) {
    if (rankOf(to) == promoRank) for (PieceType t : kPromos) out.push_back(Move{from, to, t});
    else add(from, to);
  };

  for (Square s = 0; s < 64; ++s) {
    const Piece pc = board_[static_cast<std::size_t>(s)];
    if (pc.empty() || pc.color != us) continue;
    const int f = fileOf(s), r = rankOf(s);
    switch (pc.type) {
      case PieceType::Pawn: {
        if (onBoard(f, r + dir) && at(makeSquare(f, r + dir)).empty()) {
          addPawn(s, makeSquare(f, r + dir));
          if (r == startRank && at(makeSquare(f, r + 2 * dir)).empty()) add(s, makeSquare(f, r + 2 * dir));
        }
        for (int df : {-1, 1}) {
          if (!onBoard(f + df, r + dir)) continue;
          const Square to = makeSquare(f + df, r + dir);
          const Piece target = at(to);
          if (!target.empty() && target.color == them) addPawn(s, to);
          else if (target.empty() && to == ep_) add(s, to);
        }
        break;
      }
      case PieceType::Knight:
        for (const auto& d : kKnight) {
          if (!onBoard(f + d[0], r + d[1])) continue;
          const Square to = makeSquare(f + d[0], r + d[1]);
          if (at(to).empty() || at(to).color == them) add(s, to);
        }
        break;
      case PieceType::King:
        for (const auto& d : kKing) {
          if (!onBoard(f + d[0], r + d[1])) continue;
          const Square to = makeSquare(f + d[0], r + d[1]);
          if (at(to).empty() || at(to).color == them) add(s, to);
        }
        {
          const int home = us == Color::White ? 0 : 7;
          const int kside = us == Color::White ? WK : BK;
          const int qside = us == Color::White ? WQ : BQ;
          if (s == makeSquare(4, home) && ((castling_ & (kside | qside)) != 0) && !attacked(s, them)) {
            auto rookAt = [&](int file) { const Piece rk = at(makeSquare(file, home)); return rk.type == PieceType::Rook && rk.color == us; };
            if ((castling_ & kside) && rookAt(7) && at(makeSquare(5, home)).empty() && at(makeSquare(6, home)).empty() &&
                !attacked(makeSquare(5, home), them))
              add(s, makeSquare(6, home));
            if ((castling_ & qside) && rookAt(0) && at(makeSquare(1, home)).empty() && at(makeSquare(2, home)).empty() &&
                at(makeSquare(3, home)).empty() && !attacked(makeSquare(3, home), them))
              add(s, makeSquare(2, home));
          }
        }
        break;
      case PieceType::Bishop:
      case PieceType::Rook:
      case PieceType::Queen: {
        auto ray = [&](int df, int dr) {
          int ff = f + df, rr = r + dr;
          while (onBoard(ff, rr)) {
            const Square to = makeSquare(ff, rr);
            const Piece target = at(to);
            if (target.empty()) add(s, to);
            else {
              if (target.color == them) add(s, to);
              break;
            }
            ff += df;
            rr += dr;
          }
        };
        if (pc.type != PieceType::Rook) for (const auto& d : kDiag) ray(d[0], d[1]);
        if (pc.type != PieceType::Bishop) for (const auto& d : kOrth) ray(d[0], d[1]);
        break;
      }
      default: break;
    }
  }
}

bool Position::legalAfter(const Move& m) const { return !apply(m).inCheck(turn_); }

std::vector<Move> Position::legalMoves() const {
  std::vector<Move> pseudo;
  pseudo.reserve(48);
  pseudoMoves(pseudo);
  std::vector<Move> legal;
  legal.reserve(pseudo.size());
  for (const Move& m : pseudo)
    if (legalAfter(m)) legal.push_back(m);
  return legal;
}

std::vector<Move> Position::legalMovesFrom(Square from) const {
  std::vector<Move> out;
  for (const Move& m : legalMoves())
    if (m.from == from) out.push_back(m);
  return out;
}

std::vector<Move> Position::findLegal(Square from, Square to) const {
  std::vector<Move> out;
  for (const Move& m : legalMoves())
    if (m.from == from && m.to == to) out.push_back(m);
  return out;
}

bool Position::isLegal(const Move& m) const {
  for (const Move& l : legalMoves())
    if (l == m) return true;
  return false;
}

MoveInfo Position::describe(const Move& m) const {
  MoveInfo info;
  info.piece = at(m.from);
  info.promotion = m.promotion;
  const Piece target = at(m.to);
  if (info.piece.type == PieceType::Pawn && fileOf(m.from) != fileOf(m.to) && target.empty()) {
    info.enPassant = true;
    info.captured = PieceType::Pawn;
    info.capturedSquare = makeSquare(fileOf(m.to), rankOf(m.from));
  } else if (!target.empty()) {
    info.captured = target.type;
    info.capturedSquare = m.to;
  }
  if (info.piece.type == PieceType::King && std::abs(fileOf(m.to) - fileOf(m.from)) == 2) {
    info.castle = true;
    const int rank = rankOf(m.from);
    const bool kingside = fileOf(m.to) == 6;
    info.rookFrom = makeSquare(kingside ? 7 : 0, rank);
    info.rookTo = makeSquare(kingside ? 5 : 3, rank);
  }
  return info;
}

Position Position::apply(const Move& m) const {
  Position q = *this;
  const MoveInfo info = describe(m);
  const Piece moving = at(m.from);
  auto set = [&](Square s, Piece pc) { q.board_[static_cast<std::size_t>(s)] = pc; };

  if (info.enPassant) set(info.capturedSquare, Piece{});
  set(m.from, Piece{});
  set(m.to, m.promotion != PieceType::None ? Piece{m.promotion, moving.color} : moving);
  if (info.castle) {
    set(info.rookTo, at(info.rookFrom));
    set(info.rookFrom, Piece{});
  }

  if (moving.type == PieceType::King) q.castling_ &= moving.color == Color::White ? ~(WK | WQ) : ~(BK | BQ);
  for (Square s : {m.from, m.to}) {
    if (s == 0) q.castling_ &= ~WQ;
    else if (s == 7) q.castling_ &= ~WK;
    else if (s == 56) q.castling_ &= ~BQ;
    else if (s == 63) q.castling_ &= ~BK;
  }
  q.ep_ = (moving.type == PieceType::Pawn && std::abs(rankOf(m.to) - rankOf(m.from)) == 2) ? (m.from + m.to) / 2 : kNoSquare;
  q.halfmove_ = (moving.type == PieceType::Pawn || info.captured != PieceType::None) ? 0 : halfmove_ + 1;
  if (turn_ == Color::Black) ++q.fullmove_;
  q.turn_ = other(turn_);
  return q;
}

std::string Position::san(const Move& m) const {
  const MoveInfo info = describe(m);
  std::string out;
  if (info.castle) {
    out = fileOf(m.to) == 6 ? "O-O" : "O-O-O";
  } else {
    const bool pawn = info.piece.type == PieceType::Pawn;
    if (!pawn) {
      out += static_cast<char>(std::toupper(pieceChar(info.piece.type)));
      bool clash = false, sameFile = false, sameRank = false;
      for (const Move& o : legalMoves()) {
        if (o.to != m.to || o.from == m.from || at(o.from).type != info.piece.type) continue;
        clash = true;
        sameFile |= fileOf(o.from) == fileOf(m.from);
        sameRank |= rankOf(o.from) == rankOf(m.from);
      }
      if (clash) {
        if (!sameFile) out += static_cast<char>('a' + fileOf(m.from));
        else if (!sameRank) out += static_cast<char>('1' + rankOf(m.from));
        else out += squareName(m.from);
      }
    } else if (info.captured != PieceType::None) {
      out += static_cast<char>('a' + fileOf(m.from));
    }
    if (info.captured != PieceType::None) out += 'x';
    out += squareName(m.to);
    if (m.promotion != PieceType::None) {
      out += '=';
      out += static_cast<char>(std::toupper(pieceChar(m.promotion)));
    }
  }
  const Position after = apply(m);
  if (after.inCheck()) out += after.legalMoves().empty() ? '#' : '+';
  return out;
}

bool Position::isCheckmate() const { return inCheck() && legalMoves().empty(); }
bool Position::isStalemate() const { return !inCheck() && legalMoves().empty(); }

bool Position::insufficientMaterial() const {
  int minors = 0;
  bool knight = false;
  int bishopColors[2] = {0, 0};
  for (Square s = 0; s < 64; ++s) {
    const Piece pc = at(s);
    if (pc.empty() || pc.type == PieceType::King) continue;
    if (pc.type == PieceType::Pawn || pc.type == PieceType::Rook || pc.type == PieceType::Queen) return false;
    ++minors;
    if (pc.type == PieceType::Knight) knight = true;
    else ++bishopColors[(fileOf(s) + rankOf(s)) & 1];
  }
  if (minors <= 1) return true;
  return !knight && (bishopColors[0] == 0 || bishopColors[1] == 0);
}

std::uint64_t Position::occupancy() const {
  std::uint64_t bits = 0;
  for (Square s = 0; s < 64; ++s)
    if (!at(s).empty()) bits |= (std::uint64_t{1} << s);
  return bits;
}

std::string Position::key() const {
  std::string f = fen();
  std::size_t spaces = 0, i = 0;
  for (; i < f.size() && spaces < 4; ++i)
    if (f[i] == ' ') ++spaces;
  return f.substr(0, i > 0 ? i - 1 : 0);
}

std::string Position::fen() const {
  std::string out;
  for (int rank = 7; rank >= 0; --rank) {
    int empty = 0;
    for (int file = 0; file < 8; ++file) {
      const Piece pc = at(makeSquare(file, rank));
      if (pc.empty()) {
        ++empty;
        continue;
      }
      if (empty) out += static_cast<char>('0' + empty);
      empty = 0;
      char c = pieceChar(pc.type);
      if (pc.color == Color::White) c = static_cast<char>(std::toupper(c));
      out += c;
    }
    if (empty) out += static_cast<char>('0' + empty);
    if (rank > 0) out += '/';
  }
  out += ' ';
  out += colorChar(turn_);
  out += ' ';
  std::string rights;
  if (castling_ & WK) rights += 'K';
  if (castling_ & WQ) rights += 'Q';
  if (castling_ & BK) rights += 'k';
  if (castling_ & BQ) rights += 'q';
  out += rights.empty() ? "-" : rights;
  out += ' ';
  bool epShown = false;
  if (ep_ != kNoSquare) {
    for (const Move& m : legalMoves())
      if (m.to == ep_ && at(m.from).type == PieceType::Pawn && fileOf(m.from) != fileOf(m.to)) epShown = true;
  }
  out += epShown ? squareName(ep_) : "-";
  out += ' ' + std::to_string(halfmove_) + ' ' + std::to_string(fullmove_);
  return out;
}

std::uint64_t perft(const Position& p, int depth) {
  if (depth == 0) return 1;
  const auto moves = p.legalMoves();
  if (depth == 1) return moves.size();
  std::uint64_t total = 0;
  for (const Move& m : moves) total += perft(p.apply(m), depth - 1);
  return total;
}

}  // namespace chessbot
