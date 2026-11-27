// ESP32-T (tablero) — firmware ESP-IDF. SOLO COMPILA PARA LA PLACA (ESP_PLATFORM). La lógica probada en PC está en
// include/scanner.h y include/thermal.h; lo de aquí es pegamento con el hardware y está SIN VALIDAR en placa real.
#ifdef ESP_PLATFORM
#include <cstdio>
#include <cstring>

#include "chessbot/link/frame.h"
#include "chessbot/link/messages.h"
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "pins.h"
#include "scanner.h"
#include "thermal.h"

using namespace chessbot;

static std::uint32_t nowMs() { return static_cast<std::uint32_t>(esp_timer_get_time() / 1000); }

// TODO(hw): implementar con el lector 125 kHz elegido (EM4095/ATA5577…). Cada llamada: direccionar el multiplexor
// (S0..S3 + EN de la placa correspondiente), esperar el asentamiento (~2 ms), activar el campo, decodificar Manchester
// y devolver los 32 bits de identificador, o nullopt si no hay etiqueta. Debe tardar un tiempo constante.
class RealBank : public fw::IAntennaBank {
 public:
  std::optional<std::uint32_t> read(int /*antenna*/) override { return std::nullopt; }
};

static void sendFrame(const link::Frame& f) {
  const auto b = link::encode(f);
  uart_write_bytes(UART_NUM_1, b.data(), b.size());
}

extern "C" void app_main() {
  uart_config_t cfg{};
  cfg.baud_rate = 115200; cfg.data_bits = UART_DATA_8_BITS; cfg.parity = UART_PARITY_DISABLE; cfg.stop_bits = UART_STOP_BITS_1;
  uart_driver_install(UART_NUM_1, 1024, 1024, 0, nullptr, 0);
  uart_param_config(UART_NUM_1, &cfg);
  uart_set_pin(UART_NUM_1, pins::UART_TX, pins::UART_RX, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
  gpio_set_direction(static_cast<gpio_num_t>(pins::ESTOP_IN), GPIO_MODE_INPUT);
  gpio_set_pull_mode(static_cast<gpio_num_t>(pins::ESTOP_IN), GPIO_PULLUP_ONLY);

  RealBank bank;
  fw::Scanner scanner(bank, nowMs);
  fw::FanCurve fan;
  link::Decoder dec;
  std::uint8_t seq = 1;
  std::uint32_t nextHello = 0, nextTel = 0;
  bool forceState = true;

  for (;;) {
    std::uint8_t rx[64];
    const int n = uart_read_bytes(UART_NUM_1, rx, sizeof rx, 0);
    for (int i = 0; i < n; ++i)
      if (auto f = dec.push(rx[i])) {
        if (f->type == link::msg::REQUEST_STATE) forceState = true;
        if (f->type == link::msg::PING) nextHello = 0;
      }
    const bool changed = scanner.sweep();
    if (changed || forceState) {
      forceState = false;
      const auto& s = scanner.state();
      link::msg::BoardState b;
      b.occupied = s.occupied; b.zoneLeft = s.zoneLeft; b.zoneRight = s.zoneRight;
      b.timing = std::make_pair(scanner.scanMs(), scanner.ageMs());
      sendFrame(link::msg::encodeBoardState(seq++, b));
      std::vector<link::msg::TagEntry> tags;
      for (auto [a, uid] : s.tags) tags.push_back({a, uid});
      sendFrame(link::msg::encodeTagMap(seq++, tags));
    }
    const std::uint32_t t = nowMs();
    if (t >= nextHello) { sendFrame(link::msg::encodeHello(seq++, {link::msg::kRoleSensor, "esp32t-0.1"})); nextHello = t + 1000; }
    if (t >= nextTel) {
      link::msg::Telemetry tl;
      double hottest = -1;
      // TODO(hw): leer los 3 ADC (adc_oneshot) y convertir con fw::ntcCelsius(adc). Mientras tanto, «sin sensor».
      (void)hottest;
      tl.fanPct = fan.update(hottest);
      tl.estop = gpio_get_level(static_cast<gpio_num_t>(pins::ESTOP_IN)) == 0;
      // TODO(hw): ledc_set_duty(FAN_PWM, tl.fanPct)
      sendFrame(link::msg::encodeTelemetry(seq++, tl));
      nextTel = t + 1000;
    }
    vTaskDelay(1);
  }
}
#endif  // ESP_PLATFORM
