#include "chessbot/link/uart_board.h"

#include "chessbot/link/messages.h"

namespace chessbot {

SerialBoard::SerialBoard(Loop& loop, std::string path, int baud) : loop_(loop), link_(loop, std::move(path), baud) {
  link_.setOnFrame([this](const link::Frame& f) { onFrame(f); });
}

void SerialBoard::start() {
  link_.open();
  loop_.every(1000, [this] { watchdog(); });
  if (link_.isOpen()) link_.send({link::msg::REQUEST_STATE, link_.nextSeq(), {}});
}

void SerialBoard::watchdog() {
  if (!link_.isOpen()) {
    if (link_.open()) link_.send({link::msg::REQUEST_STATE, link_.nextSeq(), {}});
  } else if (!link_.alive(1500)) {
    link_.send({link::msg::PING, link_.nextSeq(), {}});  // silencio: pide un HELLO; si no llega, online() pasa a falso a los 3 s
  }
  if (wasOnline_ && !online()) wasOnline_ = false;
}

void SerialBoard::onFrame(const link::Frame& f) {
  using namespace link::msg;
  if (f.type == HELLO) {
    if (auto h = decodeHello(f); h && h->role == kRoleSensor) {
      fw_ = h->firmware;
      if (!have_ || !wasOnline_) link_.send({REQUEST_STATE, link_.nextSeq(), {}});  // acaba de (re)conectar: estado completo
      wasOnline_ = true;
    }
    return;
  }
  if (f.type == TELEMETRY) {
    if (auto t = decodeTelemetry(f)) { telemetry_ = *t; if (telemetryCb_) telemetryCb_(*t); }
    return;
  }
  if (f.type == TAG_MAP) {
    if (auto t = decodeTagMap(f)) {
      tags_ = *t;
      const auto before = obs_.pieces;
      rebuildPieces();
      if (have_ && obs_.pieces != before) { obs_.atMs = loop_.wallMs(); for (auto& cb : subs_) cb(obs_); }
    }
    return;
  }
  if (f.type != BOARD_STATE) return;
  auto b = decodeBoardState(f);
  if (!b) return;
  BoardObservation o;
  o.occupied = b->occupied;
  o.zoneLeft = b->zoneLeft;
  o.zoneRight = b->zoneRight;
  if (b->pieces) {
    std::array<Piece, 64> a{};
    for (int i = 0; i < 64; ++i) a[static_cast<std::size_t>(i)] = pieceFromCode((*b->pieces)[static_cast<std::size_t>(i)]);
    o.pieces = a;
  }
  o.atMs = loop_.wallMs();
  if (!o.pieces && obs_.pieces) o.pieces = obs_.pieces;  // las identidades llegan en TAG_MAP; se conservan mientras la ocupación no las contradiga
  if (b->timing) timing_ = b->timing;
  const bool changed = !have_ || o.occupied != obs_.occupied || o.zoneLeft != obs_.zoneLeft || o.zoneRight != obs_.zoneRight || o.pieces != obs_.pieces;
  obs_ = o;
  rebuildPieces();
  have_ = true;
  wasOnline_ = true;
  if (!changed) return;  // «solo cuando algo cambia»: la ESP32 puede repetir lecturas
  for (auto& cb : subs_) cb(obs_);
}

}  // namespace chessbot

namespace chessbot {
void SerialBoard::rebuildPieces() {
  if (!registry_ || tags_.empty()) return;
  std::array<Piece, 64> a{};
  unknown_ = 0;
  for (const auto& t : tags_) {
    if (t.antenna >= 64) continue;
    if (auto p = registry_->lookup(t.uid)) a[t.antenna] = *p;
    else ++unknown_;  // etiqueta que no está en el registro: ocupa la casilla pero no se sabe qué pieza es
  }
  // Una casilla que ya no está ocupada no puede conservar una pieza vieja
  for (int i = 0; i < 64; ++i)
    if (!(obs_.occupied & (1ull << i))) a[static_cast<std::size_t>(i)] = Piece{};
  obs_.pieces = a;
}
}  // namespace chessbot
