#include "chessbot/sim/sim_motion.h"

#include <algorithm>

namespace chessbot {

void SimMotion::execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) {
  if (!online_) {
    loop_.post([=, this] { MotionUpdate u{cmd.commandId, MotionStatus::Failed, cmd.phase, pos_, false, "DEVICE_OFFLINE"}; onUpdate(u); });
    return;
  }
  if (busy_ || rejectNext_) {
    rejectNext_ = false;
    loop_.post([=, this] { MotionUpdate u{cmd.commandId, MotionStatus::Failed, cmd.phase, pos_, false, "MOTION_COMMAND_REJECTED"}; onUpdate(u); });
    return;
  }
  busy_ = true;
  cmd_ = cmd;
  cb_ = std::move(onUpdate);
  cb_(MotionUpdate{cmd.commandId, MotionStatus::Accepted, cmd.phase, pos_, cmd.magnet, ""});
  const auto& wp = cmd.waypoints;
  const double len = pathLength(wp);
  durationMs_ = std::max<std::int64_t>(50, static_cast<std::int64_t>(len / speed_ * 1000));
  startedAt_ = loop_.nowMs();
  // Al empezar a llevar una pieza, el lector de su casilla de origen se apaga (la pieza viaja pegada al imán).
  lifted_ = false;
  if (cmd.magnet && cmd.from != kNoSquare) {
    board_.lift(cmd.from);
    lifted_ = true;
  }
  if (hangNext_) {
    hangNext_ = false;
    return;
  }
  const bool willFail = failNext_;
  failNext_ = false;
  tick_ = loop_.every(50, [this, willFail] {
    const std::int64_t el = loop_.nowMs() - startedAt_;
    const double f = std::min(1.0, static_cast<double>(el) / static_cast<double>(durationMs_));
    pos_ = pointAlong(cmd_.waypoints, willFail ? std::min(f, 0.5) : f);
    if (willFail && f >= 0.5) return finish(MotionStatus::Failed, "MOTION_COMMAND_REJECTED");
    if (f >= 1.0) return finish(MotionStatus::Completed, "");
    cb_(MotionUpdate{cmd_.commandId, MotionStatus::Running, cmd_.phase, pos_, cmd_.magnet, ""});
  });
}

void SimMotion::finish(MotionStatus st, const std::string& err) {
  loop_.cancel(tick_);
  tick_ = 0;
  busy_ = false;
  if (st == MotionStatus::Completed && cmd_.magnet) {
    if (cmd_.zone >= 0) board_.addToZone(cmd_.zone, cmd_.zoneSlot);
    else if (lifted_) board_.drop(cmd_.to);
    lifted_ = false;
  } else if (lifted_) {
    // Parada a medias: la pieza queda donde estaba el imán; se devuelve a su casilla para no inventar estados.
    board_.drop(cmd_.from);
    lifted_ = false;
  }
  auto cb = std::move(cb_);
  cb(MotionUpdate{cmd_.commandId, st, cmd_.phase, pos_, false, err});
}

void SimMotion::stop() {
  if (busy_) finish(MotionStatus::Cancelled, "");
}

}  // namespace chessbot
