// Lógica portable del firmware de la ESP32-T, probada en el PC con una banca de antenas simulada.
#include <map>

#include "check.h"
#include "scanner.h"
#include "thermal.h"

using namespace chessbot::fw;

struct FakeBank : IAntennaBank {
  std::map<int, std::uint32_t> tags;
  std::uint32_t* clock = nullptr;
  std::uint32_t perReadMs = 5;  // tiempo de lectura de cada antena
  std::optional<std::uint32_t> read(int a) override {
    if (clock) *clock += perReadMs;
    auto it = tags.find(a);
    return it == tags.end() ? std::nullopt : std::optional<std::uint32_t>(it->second);
  }
};

TEST(scanner_sweeps_96_antennas_and_reports_timing) {
  std::uint32_t t = 0;
  FakeBank bank; bank.clock = &t;
  bank.tags = {{0, 0xA1}, {12, 0xA2}, {70, 0xB1}, {95, 0xC1}};
  Scanner sc(bank, [&] { return t; });
  CHECK(!sc.sweep());  // un solo barrido no basta: antirrebote
  CHECK(sc.sweep());
  const auto& s = sc.state();
  CHECK_EQ(s.occupied, (1ull << 0) | (1ull << 12));
  CHECK_EQ(s.zoneLeft, static_cast<std::uint16_t>(1u << 6));
  CHECK_EQ(s.zoneRight, static_cast<std::uint16_t>(1u << 15));
  CHECK_EQ(s.tags.size(), static_cast<std::size_t>(4));
  CHECK_EQ(sc.scanMs(), static_cast<std::uint16_t>(96 * 5));  // 480 ms por barrido completo
}

TEST(scanner_ignores_a_single_glitch_but_accepts_a_real_change) {
  std::uint32_t t = 0;
  FakeBank bank; bank.clock = &t;
  bank.tags = {{4, 1}};
  Scanner sc(bank, [&] { return t; });
  sc.sweep(); CHECK(sc.sweep());
  bank.tags[28] = 9;           // lectura espuria de un solo barrido
  CHECK(!sc.sweep());
  bank.tags.erase(28);
  CHECK(!sc.sweep());          // desapareció: no hubo cambio confirmado
  CHECK_EQ(sc.state().occupied, 1ull << 4);
  bank.tags.erase(4); bank.tags[20] = 1;  // pieza movida de e1 a e3: dos barridos iguales
  CHECK(!sc.sweep());
  CHECK(sc.sweep());
  CHECK_EQ(sc.state().occupied, 1ull << 20);
}

TEST(scanner_is_stricter_with_magnet_on_and_meets_the_2s_goal) {
  std::uint32_t t = 0;
  FakeBank bank; bank.clock = &t;
  Scanner sc(bank, [&] { return t; });
  sc.sweep(); sc.sweep();
  sc.setMagnetActive(true);
  bank.tags[10] = 5;
  int sweeps = 0;
  bool changed = false;
  const std::uint32_t start = t;
  while (!changed && sweeps < 10) { changed = sc.sweep(); ++sweeps; }
  CHECK(changed);
  CHECK_EQ(sweeps, 4);  // el doble de confirmaciones con el imán activo
  // Con 96 × 5 ms por barrido, ni siquiera con el imán activo se pasa de 2 s hasta confirmar
  CHECK(t - start <= 2000);
  CHECK(sc.ageMs() <= 2000);
}

TEST(fan_curve_hysteresis_and_ntc) {
  FanCurve f;
  CHECK_EQ(f.update(30), 0);
  CHECK_EQ(f.update(40), 30);
  CHECK_EQ(f.update(38), 30);   // histéresis: sigue encendido
  CHECK_EQ(f.update(36), 0);
  CHECK_EQ(f.update(70), 100);
  CHECK_EQ(f.update(-1), 100);  // sin lectura con el ventilador encendido: al máximo
  const double t25 = ntcCelsius(2048);  // divisor a la mitad = 25 °C
  CHECK(t25 > 24.5 && t25 < 25.5);
  CHECK(ntcCelsius(0) < 0 && ntcCelsius(4095) < 0);
}
