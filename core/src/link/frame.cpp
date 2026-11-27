#include "chessbot/link/frame.h"

namespace chessbot::link {

std::uint16_t crc16(const std::uint8_t* d, std::size_t n) {
  std::uint16_t crc = 0xFFFF;
  for (std::size_t i = 0; i < n; ++i) {
    crc ^= static_cast<std::uint16_t>(d[i]) << 8;
    for (int b = 0; b < 8; ++b) crc = (crc & 0x8000) ? static_cast<std::uint16_t>((crc << 1) ^ 0x1021) : static_cast<std::uint16_t>(crc << 1);
  }
  return crc;
}

std::vector<std::uint8_t> encode(const Frame& f) {
  std::vector<std::uint8_t> raw{f.type, f.seq};
  raw.insert(raw.end(), f.payload.begin(), f.payload.end());
  const std::uint16_t c = crc16(raw.data(), raw.size());
  raw.push_back(static_cast<std::uint8_t>(c >> 8));
  raw.push_back(static_cast<std::uint8_t>(c & 0xFF));
  std::vector<std::uint8_t> out{kFlag};
  for (std::uint8_t b : raw) {
    if (b == kFlag || b == kEscape) { out.push_back(kEscape); out.push_back(b ^ 0x20); }
    else out.push_back(b);
  }
  out.push_back(kFlag);
  return out;
}

std::optional<Frame> Decoder::push(std::uint8_t b) {
  if (b == kFlag) {
    std::optional<Frame> result;
    if (inFrame_ && !buf_.empty()) {
      if (buf_.size() >= 4 && buf_.size() <= kMaxPayload + 4) {
        const std::size_t n = buf_.size() - 2;
        const std::uint16_t got = static_cast<std::uint16_t>((buf_[n] << 8) | buf_[n + 1]);
        if (got == crc16(buf_.data(), n)) {
          Frame f;
          f.type = buf_[0];
          f.seq = buf_[1];
          f.payload.assign(buf_.begin() + 2, buf_.begin() + static_cast<long>(n));
          result = std::move(f);
        } else ++dropped_;
      } else ++dropped_;
    }
    buf_.clear();
    escaped_ = false;
    inFrame_ = true;  // un flag cierra una trama y abre la siguiente: resincroniza tras ruido
    return result;
  }
  if (!inFrame_) return std::nullopt;
  if (escaped_) { buf_.push_back(b ^ 0x20); escaped_ = false; }
  else if (b == kEscape) escaped_ = true;
  else buf_.push_back(b);
  if (buf_.size() > kMaxPayload + 8) { buf_.clear(); inFrame_ = false; ++dropped_; }
  return std::nullopt;
}

}  // namespace chessbot::link
