#pragma once
// Sensores reales: ESP32-S con los 96 lectores NFC (64 casillas + 2 zonas de 16), por UART.
#include <optional>

#include "chessbot/link/messages.h"
#include "chessbot/link/tag_registry.h"
#include "chessbot/link/uart_link.h"
#include "chessbot/ports/sensors.h"

namespace chessbot {

class SerialBoard : public IBoardSensor {
 public:
  SerialBoard(Loop& loop, std::string path, int baud = 115200);
  /// Abre el puerto y empieza a vigilar. Si el puerto no existe todavía, reintenta cada 2 s (la ESP32 puede arrancar después).
  void start();

  void subscribe(std::function<void(const BoardObservation&)> cb) override { subs_.push_back(std::move(cb)); }
  std::optional<BoardObservation> latest() const override { return online() ? std::optional<BoardObservation>(obs_) : std::nullopt; }
  bool online() const override { return link_.alive() && have_; }
  std::string id() const override { return "esp32-sensors"; }
  std::string firmware() const override { return fw_.empty() ? "?" : fw_; }

  /// Registro con el que se traducen las etiquetas a piezas (opcional; sin él solo hay ocupación).
  void setRegistry(const TagRegistry* r) { registry_ = r; }
  void onTelemetry(std::function<void(const link::msg::Telemetry&)> cb) { telemetryCb_ = std::move(cb); }
  const std::vector<link::msg::TagEntry>& tags() const { return tags_; }
  std::optional<link::msg::Telemetry> telemetry() const { return telemetry_; }
  /// Retardo de detección de la última lectura: barrido completo + edad del cambio en la ESP32 (meta del proyecto: < 2000 ms).
  std::optional<int> latencyMs() const override { return detectionMs(); }
  std::optional<int> detectionMs() const { return timing_ ? std::optional<int>(timing_->first + timing_->second) : std::nullopt; }
  int unknownTags() const { return unknown_; }

 private:
  void onFrame(const link::Frame& f);
  void watchdog();
  Loop& loop_;
  link::UartLink link_;
  BoardObservation obs_;
  bool have_ = false;
  bool wasOnline_ = false;
  void rebuildPieces();
  const TagRegistry* registry_ = nullptr;
  std::vector<link::msg::TagEntry> tags_;
  std::optional<link::msg::Telemetry> telemetry_;
  std::function<void(const link::msg::Telemetry&)> telemetryCb_;
  std::optional<std::pair<std::uint16_t, std::uint16_t>> timing_;
  int unknown_ = 0;
  std::string fw_;
  std::vector<std::function<void(const BoardObservation&)>> subs_;
};

}  // namespace chessbot
