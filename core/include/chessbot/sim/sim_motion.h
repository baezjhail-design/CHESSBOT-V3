#pragma once
// Robot simulado: recorre las rutas a velocidad finita sobre el bucle de eventos y mueve las piezas del SimBoard.
#include <optional>

#include "chessbot/infrastructure/loop.h"
#include "chessbot/motion/planner.h"
#include "chessbot/ports/motion.h"
#include "chessbot/sim/sim_board.h"

namespace chessbot {

class SimMotion : public IMotionDriver {
 public:
  SimMotion(Loop& loop, SimBoard& board, double squaresPerSecond = 5.0) : loop_(loop), board_(board), speed_(squaresPerSecond) {}

  void execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) override;
  void stop() override;
  bool online() const override { return online_; }
  Point position() const override { return pos_; }
  std::string id() const override { return "sim-motion"; }
  std::string firmware() const override { return "sim-1.0"; }

  // Fallos inyectables para pruebas.
  void setOnline(bool on) { online_ = on; }
  void rejectNext() { rejectNext_ = true; }
  void hangNext() { hangNext_ = true; }  // nunca termina: el controlador debe vencer por tiempo
  void failNext() { failNext_ = true; }
  void setSpeed(double v) { speed_ = v; }

 private:
  void finish(MotionStatus st, const std::string& err);
  Loop& loop_;
  SimBoard& board_;
  double speed_;
  Point pos_ = kHome;
  bool online_ = true;
  bool rejectNext_ = false, hangNext_ = false, failNext_ = false;
  bool busy_ = false;
  MotionCommand cmd_;
  std::function<void(const MotionUpdate&)> cb_;
  Loop::TimerId tick_ = 0;
  std::int64_t startedAt_ = 0;
  std::int64_t durationMs_ = 0;
  bool lifted_ = false;
};

}  // namespace chessbot
