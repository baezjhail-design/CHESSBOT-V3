#pragma once
// Ventilador según temperatura (portable). Curva: apagado bajo 40 °C, 30 % a 40 °C y 100 % a 70 °C, con histéresis de 3 °C.
#include <algorithm>
#include <cmath>
#include <cstdint>

namespace chessbot::fw {

class FanCurve {
 public:
  std::uint8_t update(double hottestC) {
    if (hottestC < 0) return on_ ? 100 : 0;  // sin lectura válida: por seguridad al máximo si ya estaba encendido
    if (!on_ && hottestC >= 40) on_ = true;
    if (on_ && hottestC < 37) on_ = false;
    if (!on_) return 0;
    const double f = 30 + (std::clamp(hottestC, 40.0, 70.0) - 40.0) / 30.0 * 70.0;
    return static_cast<std::uint8_t>(f + 0.5);
  }

 private:
  bool on_ = false;
};

/// Termistor NTC 10 k (beta 3950) en divisor con 10 k a 3,3 V: temperatura en °C desde el valor del ADC (0..4095).
inline double ntcCelsius(int adc) {
  if (adc <= 20 || adc >= 4075) return -1.0;  // abierto o en corto: no es una lectura válida
  const double r = 10000.0 * adc / (4095.0 - adc);
  const double k = 1.0 / (1.0 / 298.15 + std::log(r / 10000.0) / 3950.0);
  return k - 273.15;
}

}  // namespace chessbot::fw
