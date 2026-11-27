#pragma once
// Movimiento real: ESP32-M (CoreXY + electroimán) por UART.
// Un comando se reenvía si no hay ACK (misma secuencia; el firmware ignora un id repetido). Solo `DONE` cierra el comando.
#include "chessbot/link/uart_link.h"
#include "chessbot/ports/motion.h"

namespace chessbot {

class SerialMotion : public IMotionDriver {
 public:
  SerialMotion(Loop& loop, std::string path, int baud = 115200);
  void start();

  void execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) override;
  void stop() override;
  bool online() const override { return link_.alive() && seenHello_; }
  Point position() const override { return pos_; }
  std::string id() const override { return "esp32-motion"; }
  std::string firmware() const override { return fw_.empty() ? "?" : fw_; }

 private:
  void onFrame(const link::Frame& f);
  void watchdog();
  void sendMove();
  void finish(MotionStatus st, const std::string& err);
  void emit(MotionStatus st, const std::string& err = "");

  Loop& loop_;
  link::UartLink link_;
  bool seenHello_ = false;
  std::string fw_;
  Point pos_{0, 8};  // HOME (0,8)
  bool busy_ = false, accepted_ = false;
  MotionCommand cmd_;
  std::uint16_t wireId_ = 0;
  std::uint8_t moveSeq_ = 0;
  int tries_ = 0;
  Loop::TimerId ackTimer_ = 0, totalTimer_ = 0, stopTimer_ = 0;
  std::function<void(const MotionUpdate&)> cb_;
  bool magnet_ = false;
};

}  // namespace chessbot
