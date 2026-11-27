#pragma once
// Barrido de las 96 antenas (64 casillas + 2 zonas de 16) con detección de cambios y antirrebote.
// Código portable: no toca hardware. En la placa se le da un `IAntennaBank` real (multiplexores 16:1 + lector 125 kHz);
// en el PC se prueba con uno simulado (core/tests/test_firmware.cpp).
#include <algorithm>
#include <cstdint>
#include <functional>
#include <optional>
#include <vector>

namespace chessbot::fw {

constexpr int kAntennas = 96;  // 0..63 casillas (a1 = 0), 64..79 zona izquierda, 80..95 zona derecha

struct IAntennaBank {
  virtual ~IAntennaBank() = default;
  /// Selecciona la antena (direcciona los multiplexores), la activa y lee. Devuelve el UID de 32 bits de la etiqueta
  /// que haya encima, o nullopt si no hay ninguna. Debe tardar lo mismo siempre (el tiempo de barrido sale de aquí).
  virtual std::optional<std::uint32_t> read(int antenna) = 0;
};

struct Snapshot {
  std::uint64_t occupied = 0;
  std::uint16_t zoneLeft = 0, zoneRight = 0;
  std::vector<std::pair<std::uint8_t, std::uint32_t>> tags;  // (antena, uid)
  bool operator==(const Snapshot&) const = default;
};

class Scanner {
 public:
  Scanner(IAntennaBank& bank, std::function<std::uint32_t()> nowMs, int confirmSweeps = 2) : bank_(bank), now_(std::move(nowMs)), confirm_(confirmSweeps) {}

  /// Con el electroimán activo las lecturas son más ruidosas: se exige el doble de barridos iguales para aceptar un cambio.
  void setMagnetActive(bool on) { magnet_ = on; }

  /// Un barrido completo. Devuelve true si el estado confirmado cambió.
  bool sweep() {
    const std::uint32_t t0 = now_();
    Snapshot cur;
    for (int a = 0; a < kAntennas; ++a) {
      if (auto uid = bank_.read(a)) {
        cur.tags.emplace_back(static_cast<std::uint8_t>(a), *uid);
        if (a < 64) cur.occupied |= 1ull << a;
        else if (a < 80) cur.zoneLeft |= static_cast<std::uint16_t>(1u << (a - 64));
        else cur.zoneRight |= static_cast<std::uint16_t>(1u << (a - 80));
      }
    }
    scanMs_ = static_cast<std::uint16_t>(std::min<std::uint32_t>(now_() - t0, 65535));
    const int need = magnet_ ? confirm_ * 2 : confirm_;
    if (cur == candidate_) { if (agree_ < 1000) ++agree_; } else { candidate_ = cur; agree_ = 1; firstSeenMs_ = t0; }
    if (agree_ >= need && !(candidate_ == confirmed_)) {
      confirmed_ = candidate_;
      changeAtMs_ = firstSeenMs_;
      return true;
    }
    return false;
  }

  const Snapshot& state() const { return confirmed_; }
  std::uint16_t scanMs() const { return scanMs_; }
  /// Tiempo desde que el cambio se vio por primera vez hasta ahora (se manda junto con el estado).
  std::uint16_t ageMs() const { return static_cast<std::uint16_t>(std::min<std::uint32_t>(now_() - changeAtMs_, 65535)); }

 private:
  IAntennaBank& bank_;
  std::function<std::uint32_t()> now_;
  int confirm_;
  bool magnet_ = false;
  Snapshot candidate_, confirmed_;
  int agree_ = 0;
  std::uint32_t firstSeenMs_ = 0, changeAtMs_ = 0;
  std::uint16_t scanMs_ = 0;
};

}  // namespace chessbot::fw
