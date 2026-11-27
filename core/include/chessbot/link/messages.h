#pragma once
// Mensajes del enlace serie Pi ↔ ESP32 (ver contracts/uart/protocol.md). Todo en little-endian.
// Se comparte con el firmware: no depende de nada del núcleo salvo los tipos de pieza.
#include <algorithm>
#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "chessbot/domain/types.h"
#include "chessbot/link/frame.h"

namespace chessbot::link::msg {

enum Type : std::uint8_t {
  HELLO = 0x01,          // ESP→Pi: rol ('S' sensores, 'M' motores), longitud y texto de firmware. Una vez por segundo.
  PING = 0x02,           // Pi→ESP: pide un HELLO inmediato
  ACK = 0x03,            // acuse: misma secuencia que la trama acusada
  NAK = 0x04,            // rechazo: 1 byte de código (NakCode), misma secuencia
  BOARD_STATE = 0x20,    // ESP-S→Pi: estado de los 96 lectores
  REQUEST_STATE = 0x21,  // Pi→ESP-S: pide BOARD_STATE ahora
  TAG_MAP = 0x22,        // ESP-S→Pi: identificador de la etiqueta que lee cada antena ocupada
  TELEMETRY = 0x23,      // ESP-S→Pi: temperaturas, ventiladores y parada de emergencia (1/s y ante cambios)
  MOVE = 0x40,           // Pi→ESP-M: ejecutar un tramo
  PROGRESS = 0x41,       // ESP-M→Pi: posición durante el tramo
  DONE = 0x42,           // ESP-M→Pi: estado final del tramo
  STOP = 0x43,           // Pi→ESP-M: parada inmediata, imán apagado
};
enum NakCode : std::uint8_t { NAK_BUSY = 1, NAK_BAD_COMMAND = 2, NAK_ESTOP = 3 };
enum DoneStatus : std::uint8_t { DONE_COMPLETED = 0, DONE_FAILED = 1, DONE_CANCELLED = 2 };
constexpr std::uint8_t kRoleSensor = 'S';
constexpr std::uint8_t kRoleMotor = 'M';

// ── helpers de bytes ──
inline void put16(std::vector<std::uint8_t>& v, std::uint16_t x) { v.push_back(x & 0xFF); v.push_back(x >> 8); }
inline std::uint16_t get16(const std::uint8_t* p) { return static_cast<std::uint16_t>(p[0] | (p[1] << 8)); }
inline std::int16_t geti16(const std::uint8_t* p) { return static_cast<std::int16_t>(get16(p)); }

// ── HELLO ──
struct Hello { std::uint8_t role = 0; std::string firmware; };
inline Frame encodeHello(std::uint8_t seq, const Hello& h) {
  Frame f{HELLO, seq, {h.role, static_cast<std::uint8_t>(std::min<std::size_t>(h.firmware.size(), 32))}};
  f.payload.insert(f.payload.end(), h.firmware.begin(), h.firmware.begin() + std::min<std::size_t>(h.firmware.size(), 32));
  return f;
}
inline std::optional<Hello> decodeHello(const Frame& f) {
  if (f.type != HELLO || f.payload.size() < 2 || f.payload.size() < 2u + f.payload[1]) return std::nullopt;
  return Hello{f.payload[0], std::string(f.payload.begin() + 2, f.payload.begin() + 2 + f.payload[1])};
}

// ── BOARD_STATE: occupied u64 | zoneLeft u16 | zoneRight u16 | flags u8 (bit0: trae piezas) | [64 × código] ──
// Código de pieza: 0 vacío; 1..6 = peón..rey; +8 si es negra.
struct BoardState {
  std::uint64_t occupied = 0;
  std::uint16_t zoneLeft = 0, zoneRight = 0;
  std::optional<std::array<std::uint8_t, 64>> pieces;
  /// Tiempos de la ESP32-T (flags bit1): duración del último barrido completo y edad del cambio al enviarlo.
  std::optional<std::pair<std::uint16_t, std::uint16_t>> timing;  // (scanMs, ageMs)
};
inline Frame encodeBoardState(std::uint8_t seq, const BoardState& b) {
  Frame f{BOARD_STATE, seq, {}};
  for (int i = 0; i < 8; ++i) f.payload.push_back(static_cast<std::uint8_t>(b.occupied >> (8 * i)));
  put16(f.payload, b.zoneLeft);
  put16(f.payload, b.zoneRight);
  f.payload.push_back((b.pieces ? 1 : 0) | (b.timing ? 2 : 0));
  if (b.pieces) f.payload.insert(f.payload.end(), b.pieces->begin(), b.pieces->end());
  if (b.timing) { put16(f.payload, b.timing->first); put16(f.payload, b.timing->second); }
  return f;
}
inline std::optional<BoardState> decodeBoardState(const Frame& f) {
  if (f.type != BOARD_STATE || f.payload.size() < 13) return std::nullopt;
  BoardState b;
  for (int i = 0; i < 8; ++i) b.occupied |= static_cast<std::uint64_t>(f.payload[i]) << (8 * i);
  b.zoneLeft = get16(&f.payload[8]);
  b.zoneRight = get16(&f.payload[10]);
  if (f.payload[12] & 1) {
    if (f.payload.size() < 13 + 64) return std::nullopt;
    std::array<std::uint8_t, 64> a{};
    std::copy_n(f.payload.begin() + 13, 64, a.begin());
    b.pieces = a;
  }
  if (f.payload[12] & 2) {
    const std::size_t o = 13 + ((f.payload[12] & 1) ? 64 : 0);
    if (f.payload.size() < o + 4) return std::nullopt;
    b.timing = std::make_pair(get16(&f.payload[o]), get16(&f.payload[o + 2]));
  }
  return b;
}
inline std::uint8_t pieceCode(const Piece& p) { return p.empty() ? 0 : static_cast<std::uint8_t>(static_cast<int>(p.type) | (p.color == Color::Black ? 8 : 0)); }
inline Piece pieceFromCode(std::uint8_t c) {
  const int t = c & 7;
  if (t < 1 || t > 6) return Piece{};
  return Piece{static_cast<PieceType>(t), (c & 8) ? Color::Black : Color::White};
}

// ── MOVE: id u16 | fase u8 | imán u8 | zona i8 | ranura i8 | n u8 | n × (x i16, y i16) en milésimas de casilla ──
struct MoveMsg {
  std::uint16_t id = 0;
  std::uint8_t phase = 0;  // 0 Seeking, 1 Carrying, 2 Returning
  bool magnet = false;
  int zone = -1, zoneSlot = -1;
  std::vector<std::pair<std::int16_t, std::int16_t>> points;
};
inline Frame encodeMove(std::uint8_t seq, const MoveMsg& m) {
  Frame f{MOVE, seq, {}};
  put16(f.payload, m.id);
  f.payload.push_back(m.phase);
  f.payload.push_back(m.magnet ? 1 : 0);
  f.payload.push_back(static_cast<std::uint8_t>(static_cast<std::int8_t>(m.zone)));
  f.payload.push_back(static_cast<std::uint8_t>(static_cast<std::int8_t>(m.zoneSlot)));
  f.payload.push_back(static_cast<std::uint8_t>(m.points.size()));
  for (auto [x, y] : m.points) { put16(f.payload, static_cast<std::uint16_t>(x)); put16(f.payload, static_cast<std::uint16_t>(y)); }
  return f;
}
inline std::optional<MoveMsg> decodeMove(const Frame& f) {
  if (f.type != MOVE || f.payload.size() < 7) return std::nullopt;
  MoveMsg m;
  m.id = get16(&f.payload[0]);
  m.phase = f.payload[2];
  m.magnet = f.payload[3] != 0;
  m.zone = static_cast<std::int8_t>(f.payload[4]);
  m.zoneSlot = static_cast<std::int8_t>(f.payload[5]);
  const std::size_t n = f.payload[6];
  if (f.payload.size() < 7 + n * 4) return std::nullopt;
  for (std::size_t i = 0; i < n; ++i) m.points.emplace_back(geti16(&f.payload[7 + 4 * i]), geti16(&f.payload[9 + 4 * i]));
  return m;
}

// ── PROGRESS: id u16 | x i16 | y i16 | imán u8 ──
struct Progress { std::uint16_t id = 0; std::int16_t x = 0, y = 0; bool magnet = false; };
inline Frame encodeProgress(std::uint8_t seq, const Progress& p) {
  Frame f{PROGRESS, seq, {}};
  put16(f.payload, p.id); put16(f.payload, static_cast<std::uint16_t>(p.x)); put16(f.payload, static_cast<std::uint16_t>(p.y));
  f.payload.push_back(p.magnet ? 1 : 0);
  return f;
}
inline std::optional<Progress> decodeProgress(const Frame& f) {
  if (f.type != PROGRESS || f.payload.size() < 7) return std::nullopt;
  return Progress{get16(&f.payload[0]), geti16(&f.payload[2]), geti16(&f.payload[4]), f.payload[6] != 0};
}

// ── DONE: id u16 | estado u8 | n u8 | texto de error (n bytes) ──
struct Done { std::uint16_t id = 0; std::uint8_t status = DONE_COMPLETED; std::string error; };
inline Frame encodeDone(std::uint8_t seq, const Done& d) {
  Frame f{DONE, seq, {}};
  put16(f.payload, d.id);
  f.payload.push_back(d.status);
  const auto n = std::min<std::size_t>(d.error.size(), 48);
  f.payload.push_back(static_cast<std::uint8_t>(n));
  f.payload.insert(f.payload.end(), d.error.begin(), d.error.begin() + n);
  return f;
}
inline std::optional<Done> decodeDone(const Frame& f) {
  if (f.type != DONE || f.payload.size() < 4 || f.payload.size() < 4u + f.payload[3]) return std::nullopt;
  return Done{get16(&f.payload[0]), f.payload[2], std::string(f.payload.begin() + 4, f.payload.begin() + 4 + f.payload[3])};
}


// ── TAG_MAP: n u8 | n × (antena u8 0..95, uid u32) ──  antena 0..63 = casillas (a1 = 0), 64..79 zona izquierda, 80..95 zona derecha.
struct TagEntry { std::uint8_t antenna = 0; std::uint32_t uid = 0; };
inline Frame encodeTagMap(std::uint8_t seq, const std::vector<TagEntry>& tags) {
  Frame f{TAG_MAP, seq, {static_cast<std::uint8_t>(std::min<std::size_t>(tags.size(), 48))}};
  for (std::size_t i = 0; i < f.payload[0]; ++i) {
    f.payload.push_back(tags[i].antenna);
    for (int k = 0; k < 4; ++k) f.payload.push_back(static_cast<std::uint8_t>(tags[i].uid >> (8 * k)));
  }
  return f;
}
inline std::optional<std::vector<TagEntry>> decodeTagMap(const Frame& f) {
  if (f.type != TAG_MAP || f.payload.empty() || f.payload.size() < 1u + 5u * f.payload[0]) return std::nullopt;
  std::vector<TagEntry> out;
  for (std::size_t i = 0; i < f.payload[0]; ++i) {
    const std::uint8_t* p = &f.payload[1 + 5 * i];
    if (p[0] >= 96) return std::nullopt;
    out.push_back({p[0], static_cast<std::uint32_t>(p[1] | (p[2] << 8) | (p[3] << 16) | (static_cast<std::uint32_t>(p[4]) << 24))});
  }
  return out;
}

// ── TELEMETRY: 3 temperaturas i16 (décimas de °C, -32768 = sin sensor) | ventilador % u8 | flags u8 (bit0 parada de emergencia) ──
struct Telemetry {
  std::array<std::int16_t, 3> tempsDeci{-32768, -32768, -32768};
  std::uint8_t fanPct = 0;
  bool estop = false;
};
inline Frame encodeTelemetry(std::uint8_t seq, const Telemetry& t) {
  Frame f{TELEMETRY, seq, {}};
  for (auto v : t.tempsDeci) put16(f.payload, static_cast<std::uint16_t>(v));
  f.payload.push_back(t.fanPct);
  f.payload.push_back(t.estop ? 1 : 0);
  return f;
}
inline std::optional<Telemetry> decodeTelemetry(const Frame& f) {
  if (f.type != TELEMETRY || f.payload.size() < 8) return std::nullopt;
  Telemetry t;
  for (int i = 0; i < 3; ++i) t.tempsDeci[static_cast<std::size_t>(i)] = geti16(&f.payload[static_cast<std::size_t>(2 * i)]);
  t.fanPct = f.payload[6];
  t.estop = (f.payload[7] & 1) != 0;
  return t;
}

}  // namespace chessbot::link::msg
