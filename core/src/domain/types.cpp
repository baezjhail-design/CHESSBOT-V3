#include "chessbot/domain/types.h"

namespace chessbot {

std::string squareName(Square s) {
  if (s < 0 || s > 63) return "--";
  return std::string{static_cast<char>('a' + fileOf(s)), static_cast<char>('1' + rankOf(s))};
}

std::optional<Square> parseSquare(std::string_view n) {
  if (n.size() != 2 || n[0] < 'a' || n[0] > 'h' || n[1] < '1' || n[1] > '8') return std::nullopt;
  return makeSquare(n[0] - 'a', n[1] - '1');
}

char pieceChar(PieceType t) {
  switch (t) {
    case PieceType::Pawn: return 'p';
    case PieceType::Knight: return 'n';
    case PieceType::Bishop: return 'b';
    case PieceType::Rook: return 'r';
    case PieceType::Queen: return 'q';
    case PieceType::King: return 'k';
    default: return '?';
  }
}

PieceType pieceFromChar(char c) {
  switch (c | 0x20) {
    case 'p': return PieceType::Pawn;
    case 'n': return PieceType::Knight;
    case 'b': return PieceType::Bishop;
    case 'r': return PieceType::Rook;
    case 'q': return PieceType::Queen;
    case 'k': return PieceType::King;
    default: return PieceType::None;
  }
}

std::string Move::uci() const {
  std::string s = squareName(from) + squareName(to);
  if (promotion != PieceType::None) s += pieceChar(promotion);
  return s;
}

}  // namespace chessbot
