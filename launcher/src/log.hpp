// ChessBot launcher - registro en archivo (la app no tiene terminal).
#pragma once

#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <filesystem>
#include <mutex>
#include <string>
#include <system_error>

#ifdef _WIN32
#include <io.h>
#else
#include <unistd.h>
#endif

namespace cb {

namespace fs = std::filesystem;

// Carpeta de estado: Linux ~/.local/state/chessbot, Windows %LOCALAPPDATA%\ChessBot.
inline fs::path state_dir() {
#ifdef _WIN32
  const char *b = std::getenv("LOCALAPPDATA");
  return fs::path(b && *b ? b : ".") / "ChessBot";
#else
  const char *x = std::getenv("XDG_STATE_HOME");
  const char *h = std::getenv("HOME");
  if (x && *x) return fs::path(x) / "chessbot";
  return fs::path(h && *h ? h : "/tmp") / ".local" / "state" / "chessbot";
#endif
}

inline FILE *&log_fp() { static FILE *f = nullptr; return f; }
inline std::mutex &log_mu() { static std::mutex m; return m; }

// Abre el log (truncando a un .1 si pasa de 1 MB) y redirige stdout/stderr a él.
inline bool log_open(const fs::path &path) {
  std::error_code ec;
  if (path.has_parent_path()) fs::create_directories(path.parent_path(), ec);
  if (fs::exists(path, ec) && fs::file_size(path, ec) > 1024 * 1024) {
    fs::path old = path;
    old += ".1";
    fs::rename(path, old, ec);  // conserva solo la generación anterior
    if (ec) fs::remove(path, ec);
  }
  FILE *f = std::fopen(path.string().c_str(), "ab");
  if (!f) return false;
  setvbuf(f, nullptr, _IOLBF, 0);
  log_fp() = f;
  // GTK/WebKit escriben avisos por stderr: que acaben en el log.
  std::fflush(stdout);
  std::fflush(stderr);
#ifdef _WIN32
  _dup2(_fileno(f), 1);
  _dup2(_fileno(f), 2);
#else
  dup2(fileno(f), 1);
  dup2(fileno(f), 2);
  FILE *in = std::freopen("/dev/null", "r", stdin);
  (void)in;
#endif
  return true;
}

inline void logf(const char *fmt, ...) {
  std::lock_guard<std::mutex> lk(log_mu());
  FILE *f = log_fp();
  if (!f) return;
  char ts[32];
  std::time_t t = std::time(nullptr);
  std::tm tmv;
#ifdef _WIN32
  localtime_s(&tmv, &t);
#else
  localtime_r(&t, &tmv);
#endif
  std::strftime(ts, sizeof ts, "%Y-%m-%d %H:%M:%S", &tmv);
  std::fprintf(f, "[%s] ", ts);
  va_list ap;
  va_start(ap, fmt);
  std::vfprintf(f, fmt, ap);
  va_end(ap);
  std::fputc('\n', f);
}

}  // namespace cb
