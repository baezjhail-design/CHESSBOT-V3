#include "chessbot/link/frame.h"
#include "check.h"

using namespace chessbot::link;

static std::optional<Frame> feed(Decoder& d, const std::vector<std::uint8_t>& bytes) {
  std::optional<Frame> last;
  for (auto b : bytes) if (auto f = d.push(b)) last = f;
  return last;
}

TEST(frame_crc_known_value) {
  const std::uint8_t s[] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
  CHECK_EQ(crc16(s, 9), static_cast<std::uint16_t>(0x29B1));  // vector estándar de CRC-16/CCITT-FALSE
}

TEST(frame_roundtrip_with_special_bytes) {
  Frame f{3, 17, {0x00, 0x7E, 0x7D, 0xFF, 0x20, 0x7E}};
  Decoder d;
  auto got = feed(d, encode(f));
  CHECK(got.has_value());
  CHECK(got && *got == f);
}

TEST(frame_flag_never_appears_inside) {
  Frame f{1, 2, std::vector<std::uint8_t>(200, 0x7E)};
  auto bytes = encode(f);
  for (std::size_t i = 1; i + 1 < bytes.size(); ++i) CHECK(bytes[i] != kFlag);
}

TEST(frame_corrupted_is_dropped_and_next_one_arrives) {
  Frame a{1, 1, {1, 2, 3}}, b{2, 2, {9}};
  auto bad = encode(a);
  bad[4] ^= 0x01;
  Decoder d;
  CHECK(!feed(d, bad).has_value());
  CHECK_EQ(d.droppedFrames(), 1u);
  auto good = feed(d, encode(b));
  CHECK(good && *good == b);
}

TEST(frame_resync_after_noise_and_split_delivery) {
  Frame f{5, 9, {10, 20, 30}};
  auto bytes = encode(f);
  Decoder d;
  for (std::uint8_t noise : {0x12, 0x34, 0x56}) d.push(noise);
  std::optional<Frame> got;
  for (auto b : bytes) if (auto x = d.push(b)) got = x;  // llegada byte a byte
  CHECK(got && *got == f);
}
