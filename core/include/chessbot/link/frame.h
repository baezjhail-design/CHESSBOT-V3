#pragma once
// Trama del enlace serie Pi ↔ ESP32 (UART). Dos ESP32 distintas (movimiento y sensores) usan la misma trama.
//   0x7E | byte-stuffed( tipo, secuencia, payload..., crc16 alto, crc16 bajo ) | 0x7E
// El relleno de bytes (0x7D, byte ^ 0x20) evita que 0x7E aparezca dentro de la trama.
// CRC-16/CCITT-FALSE (polinomio 0x1021, inicio 0xFFFF) sobre tipo + secuencia + payload.
// Una trama con CRC malo se descarta en silencio: el emisor reintenta por falta de ACK, nunca se actúa sobre datos dudosos.
#include <cstdint>
#include <optional>
#include <vector>

namespace chessbot::link {

constexpr std::uint8_t kFlag = 0x7E;
constexpr std::uint8_t kEscape = 0x7D;
constexpr std::size_t kMaxPayload = 240;

struct Frame {
  std::uint8_t type = 0;
  std::uint8_t seq = 0;
  std::vector<std::uint8_t> payload;
  bool operator==(const Frame&) const = default;
};

std::uint16_t crc16(const std::uint8_t* data, std::size_t n);
std::vector<std::uint8_t> encode(const Frame& f);

/// Decodificador incremental: se le dan bytes a medida que llegan del puerto serie.
class Decoder {
 public:
  /// Devuelve una trama completa y válida si este byte la cierra.
  std::optional<Frame> push(std::uint8_t b);
  std::size_t droppedFrames() const { return dropped_; }

 private:
  std::vector<std::uint8_t> buf_;
  bool inFrame_ = false;
  bool escaped_ = false;
  std::size_t dropped_ = 0;
};

}  // namespace chessbot::link
