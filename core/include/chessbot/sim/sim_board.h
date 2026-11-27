#pragma once
// Tablero simulado: hace de los 96 lectores NFC. Las pruebas y el modo de demostración lo manipulan como una persona.
#include <functional>
#include <vector>

#include "chessbot/ports/sensors.h"

namespace chessbot {

class SimBoard : public IBoardSensor {
 public:
  explicit SimBoard(std::function<std::int64_t()> wallClock) : wall_(std::move(wallClock)) {}

  void subscribe(std::function<void(const BoardObservation&)> cb) override { subs_.push_back(std::move(cb)); }
  std::optional<BoardObservation> latest() const override { return online_ ? std::optional<BoardObservation>(obs_) : std::nullopt; }
  bool online() const override { return online_; }
  std::string id() const override { return "sim-board"; }
  std::string firmware() const override { return "sim-1.0"; }

  // --- Manipulación (la persona, la prueba o el robot simulado) ---
  void setOccupancy(std::uint64_t occ) { obs_.occupied = occ; publish(); }
  void setZones(std::uint16_t left, std::uint16_t right) { obs_.zoneLeft = left; obs_.zoneRight = right; publish(); }
  void lift(Square s) { obs_.occupied &= ~(1ull << s); publish(); }
  void drop(Square s) { obs_.occupied |= (1ull << s); publish(); }
  void addToZone(int zone, int slot) { (zone == 0 ? obs_.zoneLeft : obs_.zoneRight) |= static_cast<std::uint16_t>(1u << slot); publish(); }
  void setOnline(bool on) { online_ = on; }
  std::uint64_t occupancy() const { return obs_.occupied; }

 private:
  void publish() {
    obs_.atMs = wall_();
    if (!online_) return;
    const BoardObservation copy = obs_;
    for (auto& cb : subs_) cb(copy);
  }
  std::function<std::int64_t()> wall_;
  BoardObservation obs_;
  bool online_ = true;
  std::vector<std::function<void(const BoardObservation&)>> subs_;
};

}  // namespace chessbot
