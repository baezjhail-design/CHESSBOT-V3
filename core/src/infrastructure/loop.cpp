#include "chessbot/infrastructure/loop.h"

#include <poll.h>

#include <algorithm>
#include <cerrno>
#include <chrono>

namespace chessbot {

Loop::Loop(bool manual) : manual_(manual) {
  using namespace std::chrono;
  wallBase_ = duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
  if (manual_) wallBase_ = 1'700'000'000'000;  // fijo: las pruebas no dependen del reloj real
}

std::int64_t Loop::realMonotonic() const {
  using namespace std::chrono;
  return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

std::int64_t Loop::nowMs() const { return manual_ ? virtualNow_ : realMonotonic(); }

std::int64_t Loop::wallMs() const {
  if (manual_) return wallBase_ + virtualNow_;
  using namespace std::chrono;
  return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

Loop::TimerId Loop::after(std::int64_t ms, Fn fn) {
  const TimerId id = nextId_++;
  timers_.emplace(nowMs() + std::max<std::int64_t>(ms, 0), Timer{id, 0, std::move(fn)});
  return id;
}

Loop::TimerId Loop::every(std::int64_t ms, Fn fn) {
  const TimerId id = nextId_++;
  const std::int64_t period = std::max<std::int64_t>(ms, 1);
  timers_.emplace(nowMs() + period, Timer{id, period, std::move(fn)});
  return id;
}

void Loop::cancel(TimerId id) {
  for (auto it = timers_.begin(); it != timers_.end(); ++it) {
    if (it->second.id == id) {
      timers_.erase(it);
      return;
    }
  }
}

void Loop::watch(int fd, Fn onReadable) { watches_[fd] = std::move(onReadable); }
void Loop::unwatch(int fd) { watches_.erase(fd); }

void Loop::fireDue() {
  // Se dispara solo lo vencido al empezar: un temporizador que se re-arma a 0 ms no acapara el bucle.
  const std::int64_t now = nowMs();
  std::vector<Timer> due;
  for (auto it = timers_.begin(); it != timers_.end() && it->first <= now;) {
    due.push_back(it->second);
    it = timers_.erase(it);
  }
  for (Timer& t : due) {
    if (t.period > 0) timers_.emplace(now + t.period, t);
    t.fn();
  }
}

void Loop::advance(std::int64_t ms) {
  const std::int64_t target = virtualNow_ + ms;
  while (true) {
    if (timers_.empty() || timers_.begin()->first > target) break;
    const std::int64_t when = timers_.begin()->first;
    if (when > virtualNow_) virtualNow_ = when;
    auto it = timers_.begin();
    Timer t = it->second;
    timers_.erase(it);
    if (t.period > 0) timers_.emplace(virtualNow_ + t.period, t);
    t.fn();
  }
  virtualNow_ = target;
}

void Loop::run() {
  stopped_ = false;
  while (!stopped_) {
    int timeout = -1;
    if (!timers_.empty()) {
      const std::int64_t wait = timers_.begin()->first - nowMs();
      timeout = static_cast<int>(std::clamp<std::int64_t>(wait, 0, 1000));
    } else {
      timeout = 1000;
    }
    std::vector<pollfd> fds;
    fds.reserve(watches_.size());
    for (const auto& [fd, fn] : watches_) {
      (void)fn;
      fds.push_back(pollfd{fd, POLLIN, 0});
    }
    const int n = ::poll(fds.data(), static_cast<nfds_t>(fds.size()), timeout);
    if (n < 0 && errno != EINTR) break;
    if (n > 0) {
      for (const pollfd& p : fds) {
        if (!(p.revents & (POLLIN | POLLHUP | POLLERR))) continue;
        auto it = watches_.find(p.fd);
        if (it != watches_.end()) {
          Fn fn = it->second;  // copia: el manejador puede cerrar el descriptor
          fn();
        }
      }
    }
    fireDue();
  }
}

}  // namespace chessbot
