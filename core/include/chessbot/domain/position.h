#pragma once
// Posición de ajedrez: reglas completas (jugadas legales, enroque, al paso, promoción, SAN, finales).
// Es la única implementación de las reglas del sistema; la API y la pantalla no tienen otra (softwarerules §2.4).
#include <array>
#include <optional>
#include <string>
#include <vector>

#include "chessbot/domain/types.h"

namespace chessbot {

/// Qué pasa físicamente en el tablero al jugar una jugada legal.
struct MoveInfo {
  Piece piece;
  PieceType captured = PieceType::None;
  Square capturedSquare = kNoSquare;  // distinta de `to` en la captura al paso
  bool enPassant = false;
  bool castle = false;
  Square rookFrom = kNoSquare;
  Square rookTo = kNoSquare;
  PieceType promotion = PieceType::None;
};

class Position {
 public:
  static Position startpos();
  static std::optional<Position> fromFen(std::string_view fen);

  /// FEN completa. La casilla al paso solo aparece si hay una captura al paso legal (como chess.js).
  std::string fen() const;
  /// Primeros cuatro campos de la FEN: identifica la posición para la repetición.
  std::string key() const;

  Color turn() const { return turn_; }
  Piece at(Square s) const { return board_[static_cast<std::size_t>(s)]; }
  int halfmoveClock() const { return halfmove_; }
  int fullmoveNumber() const { return fullmove_; }

  std::vector<Move> legalMoves() const;
  std::vector<Move> legalMovesFrom(Square from) const;
  /// Busca una jugada legal. Con promoción ausente acepta la única jugada que coincida.
  std::vector<Move> findLegal(Square from, Square to) const;
  bool isLegal(const Move& m) const;

  MoveInfo describe(const Move& m) const;
  /// Posición resultante. La jugada debe ser legal.
  Position apply(const Move& m) const;
  std::string san(const Move& m) const;

  bool inCheck() const { return inCheck(turn_); }
  bool inCheck(Color c) const;
  bool isCheckmate() const;
  bool isStalemate() const;
  bool insufficientMaterial() const;
  bool fiftyMoveRule() const { return halfmove_ >= 100; }

  /// Un bit por casilla ocupada (bit i = casilla i).
  std::uint64_t occupancy() const;
  Square kingSquare(Color c) const;

 private:
  bool attacked(Square s, Color by) const;
  void pseudoMoves(std::vector<Move>& out) const;
  bool legalAfter(const Move& m) const;

  std::array<Piece, 64> board_{};
  Color turn_ = Color::White;
  int castling_ = 0;  // 1 = K blanco, 2 = Q blanco, 4 = k negro, 8 = q negro
  Square ep_ = kNoSquare;
  int halfmove_ = 0;
  int fullmove_ = 1;
};

/// Cuenta nodos hasta una profundidad: valida la generación de jugadas contra cifras publicadas.
std::uint64_t perft(const Position& p, int depth);

}  // namespace chessbot
