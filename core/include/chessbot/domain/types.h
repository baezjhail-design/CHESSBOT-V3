#pragma once
// Tipos básicos del dominio. No dependen de red, hardware ni de ninguna biblioteca externa (softwarerules §6.1).
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace chessbot {

enum class Color : std::uint8_t { White = 0, Black = 1 };
constexpr Color other(Color c) { return c == Color::White ? Color::Black : Color::White; }
constexpr char colorChar(Color c) { return c == Color::White ? 'w' : 'b'; }

enum class PieceType : std::uint8_t { None = 0, Pawn, Knight, Bishop, Rook, Queen, King };

struct Piece {
  PieceType type = PieceType::None;
  Color color = Color::White;
  constexpr bool empty() const { return type == PieceType::None; }
  constexpr bool operator==(const Piece&) const = default;
};

/// 0..63 con a1 = 0, b1 = 1, ..., h8 = 63.
using Square = int;
constexpr Square kNoSquare = -1;
constexpr int fileOf(Square s) { return s & 7; }
constexpr int rankOf(Square s) { return s >> 3; }
constexpr Square makeSquare(int file, int rank) { return rank * 8 + file; }
constexpr bool onBoard(int file, int rank) { return file >= 0 && file < 8 && rank >= 0 && rank < 8; }

std::string squareName(Square s);
std::optional<Square> parseSquare(std::string_view name);

/// Letra minúscula de la pieza: p n b r q k. `None` da '?'.
char pieceChar(PieceType t);
PieceType pieceFromChar(char c);

struct Move {
  Square from = kNoSquare;
  Square to = kNoSquare;
  PieceType promotion = PieceType::None;
  constexpr bool operator==(const Move&) const = default;
  std::string uci() const;
};

}  // namespace chessbot
