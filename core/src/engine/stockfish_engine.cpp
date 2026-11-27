#include "chessbot/engine/stockfish_engine.h"

#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <cstring>

namespace chessbot {

StockfishEngine::~StockfishEngine() { kill(); }

void StockfishEngine::kill() {
  if (out_ >= 0) loop_.unwatch(out_);
  if (timeout_) loop_.cancel(timeout_);
  timeout_ = 0;
  if (pid_ > 0) {
    ::kill(pid_, SIGKILL);
    ::waitpid(pid_, nullptr, 0);
  }
  if (in_ >= 0) ::close(in_);
  if (out_ >= 0) ::close(out_);
  pid_ = 0;
  in_ = out_ = -1;
}

bool StockfishEngine::start() {
  int toChild[2], fromChild[2];
  if (::pipe(toChild) || ::pipe(fromChild)) return false;
  const pid_t pid = ::fork();
  if (pid < 0) return false;
  if (pid == 0) {
    ::dup2(toChild[0], 0);
    ::dup2(fromChild[1], 1);
    ::close(toChild[0]); ::close(toChild[1]); ::close(fromChild[0]); ::close(fromChild[1]);
    ::execlp(path_.c_str(), path_.c_str(), static_cast<char*>(nullptr));
    ::_exit(127);
  }
  ::close(toChild[0]);
  ::close(fromChild[1]);
  in_ = toChild[1];
  out_ = fromChild[0];
  pid_ = pid;
  ::signal(SIGPIPE, SIG_IGN);
  send("uci");
  // Apretón de manos bloqueante con límite de 2 s.
  std::string acc;
  for (int waited = 0; waited < 2000;) {
    pollfd p{out_, POLLIN, 0};
    const int r = ::poll(&p, 1, 100);
    if (r > 0) {
      char tmp[512];
      const ssize_t n = ::read(out_, tmp, sizeof tmp);
      if (n <= 0) break;
      acc.append(tmp, static_cast<std::size_t>(n));
      if (acc.find("uciok") != std::string::npos) {
        send("isready");
        ::fcntl(out_, F_SETFL, O_NONBLOCK);
        loop_.watch(out_, [this] { onReadable(); });
        return true;
      }
    } else waited += 100;
  }
  kill();
  return false;
}

void StockfishEngine::send(const std::string& line) {
  const std::string l = line + "\n";
  if (in_ >= 0 && ::write(in_, l.data(), l.size()) < 0) fail("ENGINE_UNAVAILABLE");
}

void StockfishEngine::fail(const std::string& code) {
  auto cb = std::move(done_);
  done_ = nullptr;
  if (timeout_) loop_.cancel(timeout_);
  timeout_ = 0;
  if (code == "ENGINE_UNAVAILABLE") kill();  // proceso colgado o muerto: se descarta
  if (cb) cb({false, "", code});
}

void StockfishEngine::think(const EngineRequest& req, std::function<void(EngineResult)> done) {
  if (!available()) return done({false, "", "ENGINE_UNAVAILABLE"});
  done_ = std::move(done);
  const int elo = std::clamp(req.elo, 1320, 3190);  // rango que admite UCI_Elo
  send("setoption name UCI_LimitStrength value true");
  send("setoption name UCI_Elo value " + std::to_string(elo));
  send("position fen " + req.fen);
  send("go movetime " + std::to_string(req.movetimeMs));
  timeout_ = loop_.after(req.timeoutMs, [this] { fail("ENGINE_UNAVAILABLE"); });
}

void StockfishEngine::cancel() {
  if (!done_) return;
  send("stop");
  done_ = nullptr;
  if (timeout_) loop_.cancel(timeout_);
  timeout_ = 0;
}

void StockfishEngine::onReadable() {
  char tmp[1024];
  for (;;) {
    const ssize_t n = ::read(out_, tmp, sizeof tmp);
    if (n > 0) buf_.append(tmp, static_cast<std::size_t>(n));
    else if (n == 0) { fail("ENGINE_UNAVAILABLE"); return; }
    else break;
  }
  std::size_t nl;
  while ((nl = buf_.find('\n')) != std::string::npos) {
    const std::string line = buf_.substr(0, nl);
    buf_.erase(0, nl + 1);
    if (line.rfind("bestmove ", 0) == 0 && done_) {
      std::string mv = line.substr(9, line.find(' ', 9) == std::string::npos ? std::string::npos : line.find(' ', 9) - 9);
      auto cb = std::move(done_);
      done_ = nullptr;
      if (timeout_) loop_.cancel(timeout_);
      timeout_ = 0;
      if (mv.size() < 4 || mv == "(none)") cb({false, "", "ENGINE_UNAVAILABLE"});
      else cb({true, mv, ""});
    }
  }
}

}  // namespace chessbot
