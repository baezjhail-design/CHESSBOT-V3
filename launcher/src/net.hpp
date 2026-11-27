// ChessBot launcher - servidor HTTP estático mínimo y sondeo HTTP (sockets BSD/Winsock).
#pragma once

#include <atomic>
#include <cctype>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <functional>
#include <string>
#include <thread>

#include "core.hpp"
#include "log.hpp"

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
using sock_t = SOCKET;
#define CB_BAD_SOCK INVALID_SOCKET
inline void sock_close(sock_t s) { closesocket(s); }
#define CB_NOSIGNAL 0
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
using sock_t = int;
#define CB_BAD_SOCK (-1)
inline void sock_close(sock_t s) { ::close(s); }
#define CB_NOSIGNAL MSG_NOSIGNAL
#endif

namespace cb {

inline void net_init() {
#ifdef _WIN32
  static bool done = false;
  if (!done) { WSADATA d; WSAStartup(MAKEWORD(2, 2), &d); done = true; }
#endif
}

inline void set_timeouts(sock_t s, int ms) {
#ifdef _WIN32
  DWORD t = ms;
  setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, (const char *)&t, sizeof t);
  setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, (const char *)&t, sizeof t);
#else
  timeval tv{ms / 1000, (ms % 1000) * 1000};
  setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
  setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
#endif
}

inline bool send_all(sock_t s, const char *p, size_t n) {
  while (n) {
    int k = (int)::send(s, p, (int)(n > 65536 ? 65536 : n), CB_NOSIGNAL);
    if (k <= 0) return false;
    p += k;
    n -= (size_t)k;
  }
  return true;
}

// ------------------------------------------------------------------ servidor

class StaticServer {
 public:
  ~StaticServer() { stop(); }

  // Escucha en 127.0.0.1 con puerto libre elegido por el SO. Devuelve el puerto o 0.
  int start(const fs::path &root) {
    net_init();
    root_ = root;
    lsock_ = ::socket(AF_INET, SOCK_STREAM, 0);
    if (lsock_ == CB_BAD_SOCK) return 0;
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_port = 0;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    socklen_t len = sizeof a;
    if (::bind(lsock_, (sockaddr *)&a, sizeof a) != 0 || ::listen(lsock_, 32) != 0 ||
        ::getsockname(lsock_, (sockaddr *)&a, &len) != 0) {
      sock_close(lsock_);
      lsock_ = CB_BAD_SOCK;
      return 0;
    }
    port_ = ntohs(a.sin_port);
    running_ = true;
    th_ = std::thread([this] { loop(); });
    return port_;
  }

  void stop() {
    running_ = false;
    if (lsock_ != CB_BAD_SOCK) {
#ifndef _WIN32
      ::shutdown(lsock_, SHUT_RDWR);  // en Linux close() no despierta a accept()
#endif
      sock_close(lsock_);
      lsock_ = CB_BAD_SOCK;
    }
    if (th_.joinable()) th_.join();
  }

 private:
  fs::path root_;
  sock_t lsock_ = CB_BAD_SOCK;
  int port_ = 0;
  std::atomic<bool> running_{false};
  std::atomic<int> active_{0};
  std::thread th_;

  void loop() {
    while (running_) {
      sock_t c = ::accept(lsock_, nullptr, nullptr);
      if (c == CB_BAD_SOCK) {
        if (!running_) break;
        std::this_thread::sleep_for(std::chrono::milliseconds(50));  // error transitorio
        continue;
      }
      if (active_ >= 64) {  // protección: no crear hilos sin límite
        static const char busy[] = "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
        send_all(c, busy, sizeof busy - 1);
        sock_close(c);
        continue;
      }
      ++active_;
      std::thread([this, c] {
        try { handle(c); } catch (...) {}
        sock_close(c);
        --active_;
      }).detach();
    }
  }

  static void reply(sock_t c, int code, const char *text, const std::string &extra = "",
                    const std::string &body = "", bool head = false) {
    std::string h = "HTTP/1.1 " + std::to_string(code) + " " + text +
                    "\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n" + extra +
                    "Content-Length: " + std::to_string(body.size()) + "\r\n\r\n";
    send_all(c, h.data(), h.size());
    if (!head && !body.empty()) send_all(c, body.data(), body.size());
  }

  // Puerto del servicio local de voz al que corresponde una ruta, o 0 si no es de voz.
  // Se compara el prefijo completo para no colar /tts-malicioso ni mezclarlo con ui/.
  static int voice_port_for(const std::string &target) {
    auto prefix = [&target](const char *p) {
      const size_t n = std::strlen(p);
      return target.compare(0, n, p) == 0 &&
             (target.size() == n || target[n] == '/' || target[n] == '?');
    };
    if (prefix("/tts")) return 5002;
    if (prefix("/stt")) return 5003;
    return 0;
  }

  // Reenvía la petición completa (cabeceras + cuerpo) al servicio de voz y devuelve su
  // respuesta tal cual. Los servidores Python contestan HTTP/1.0 con Content-Length y
  // cierran la conexión, así que basta con leer hasta EOF. Hace falta para el POST de
  // síntesis, no solo para los health-checks, y por eso se permite cualquier método.
  static bool proxy_voice(sock_t c, std::string &req, int port) {
    const size_t hend = req.find("\r\n\r\n");
    if (hend == std::string::npos) return false;
    size_t need = hend + 4;
    std::string hdr = req.substr(0, hend);
    for (char &ch : hdr) ch = (char)std::tolower((unsigned char)ch);
    const size_t p = hdr.find("\r\ncontent-length:");
    if (p != std::string::npos) {
      const size_t s = hdr.find_first_not_of(" \t", p + 17);
      if (s != std::string::npos) {
        const long long n = std::strtoll(hdr.c_str() + s, nullptr, 10);
        if (n > 0 && n < 16 * 1024 * 1024) need += (size_t)n;
      }
    }
    char buf[8192];
    while (req.size() < need) {  // el primer recv casi nunca trae el cuerpo del POST
      const int k = (int)::recv(c, buf, sizeof buf, 0);
      if (k <= 0) break;
      req.append(buf, (size_t)k);
    }

    sock_t up = ::socket(AF_INET, SOCK_STREAM, 0);
    if (up == CB_BAD_SOCK) return false;
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_port = htons((unsigned short)port);
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (::connect(up, (sockaddr *)&a, sizeof a) != 0) {
      sock_close(up);
      return false;
    }
    set_timeouts(up, 20000);  // sintetizar una frase puede tardar varios segundos
    const bool sent = send_all(up, req.data(), req.size());
    if (sent) {
      while (true) {
        const int k = (int)::recv(up, buf, sizeof buf, 0);
        if (k <= 0) break;
        if (!send_all(c, buf, (size_t)k)) break;
      }
    }
    sock_close(up);
    return sent;
  }

  void handle(sock_t c) {
    set_timeouts(c, 5000);
    std::string req;
    char buf[2048];
    while (req.find("\r\n\r\n") == std::string::npos && req.size() < 16384) {
      int k = (int)::recv(c, buf, sizeof buf, 0);
      if (k <= 0) return;
      req.append(buf, (size_t)k);
    }
    auto eol = req.find("\r\n");
    auto rl = parse_request_line(req.substr(0, eol));
    if (!rl) return reply(c, 400, "Bad Request");
    // Vite proxiea /tts y /stt en desarrollo (vite.config.ts) y la API lo hace en modo
    // real; en modo demo la interfaz la sirve este StaticServer, así que sin este tramo
    // /tts/health daba 404 y /tts/synthesize (POST) 405 aunque Piper y Vosk estuvieran
    // corriendo. Es el único cambio: no afecta al modo real ni a los archivos estáticos.
    if (const int vport = voice_port_for(rl->target)) {
      set_timeouts(c, 20000);
      if (!proxy_voice(c, req, vport))
        reply(c, 502, "Bad Gateway", "Content-Type: text/plain\r\n", "voz no disponible\n");
      return;
    }
    if (rl->method != "GET" && rl->method != "HEAD")
      return reply(c, 405, "Method Not Allowed", "Allow: GET, HEAD\r\n");
    bool head = rl->method == "HEAD";
    auto path = resolve_safe(root_, rl->target);
    if (!path) return reply(c, 404, "Not Found", "Content-Type: text/plain\r\n", "404\n", head);

    std::error_code ec;
    unsigned long long size = fs::file_size(*path, ec);
    std::ifstream f(*path, std::ios::binary);
    if (ec || !f) return reply(c, 404, "Not Found", "", "", head);

    // Cabecera Range (necesaria para que WebKit reproduzca audio/vídeo).
    std::optional<Range> rg;
    auto pos = req.find("\r\nRange:");
    if (pos == std::string::npos) pos = req.find("\r\nrange:");
    if (pos != std::string::npos) {
      auto e = req.find("\r\n", pos + 2);
      std::string v = req.substr(pos + 8, e - pos - 8);
      v.erase(0, v.find_first_not_of(" \t"));
      rg = parse_range(v, size);
    }
    std::string name = path->filename().string();
    std::string h = "HTTP/1.1 ";
    unsigned long long from = 0, len = size;
    if (rg) {
      from = rg->begin;
      len = rg->end - rg->begin + 1;
      h += "206 Partial Content\r\nContent-Range: bytes " + std::to_string(rg->begin) + "-" +
           std::to_string(rg->end) + "/" + std::to_string(size) + "\r\n";
    } else {
      h += "200 OK\r\n";
    }
    h += "Connection: close\r\nX-Content-Type-Options: nosniff\r\nAccept-Ranges: bytes\r\n";
    h += "Content-Type: " + mime_for(name) + "\r\nContent-Length: " + std::to_string(len) + "\r\n";
    // index.html sin caché; los demás archivos llevan hash en el nombre.
    h += name == "index.html" ? "Cache-Control: no-cache\r\n\r\n" : "Cache-Control: max-age=3600\r\n\r\n";
    if (!send_all(c, h.data(), h.size()) || head) return;
    f.seekg((std::streamoff)from);
    std::string chunk(65536, '\0');
    while (len > 0 && f) {
      size_t want = len > chunk.size() ? chunk.size() : (size_t)len;
      f.read(&chunk[0], (std::streamsize)want);
      size_t got = (size_t)f.gcount();
      if (!got || !send_all(c, chunk.data(), got)) return;
      len -= got;
    }
  }
};

// -------------------------------------------------------------------- sondeo

// Conecta a host:puerto con límite de tiempo. Devuelve el socket o CB_BAD_SOCK.
inline sock_t connect_timeout(const std::string &host, int port, int timeout_ms) {
  net_init();
  addrinfo hints{}, *res = nullptr;
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &hints, &res) != 0) return CB_BAD_SOCK;
  sock_t out = CB_BAD_SOCK;
  for (addrinfo *p = res; p && out == CB_BAD_SOCK; p = p->ai_next) {
    sock_t s = ::socket(p->ai_family, p->ai_socktype, p->ai_protocol);
    if (s == CB_BAD_SOCK) continue;
#ifdef _WIN32
    u_long nb = 1;
    ioctlsocket(s, FIONBIO, &nb);
#else
    fcntl(s, F_SETFL, fcntl(s, F_GETFL) | O_NONBLOCK);
#endif
    int r = ::connect(s, p->ai_addr, (int)p->ai_addrlen);
    bool ok = r == 0;
    if (!ok) {
      fd_set w, e;
      FD_ZERO(&w); FD_ZERO(&e);
      FD_SET(s, &w); FD_SET(s, &e);
      timeval tv{timeout_ms / 1000, (timeout_ms % 1000) * 1000};
      if (::select((int)s + 1, nullptr, &w, &e, &tv) > 0 && FD_ISSET(s, &w)) {
        int err = 1;
        socklen_t l = sizeof err;
        getsockopt(s, SOL_SOCKET, SO_ERROR, (char *)&err, &l);
        ok = err == 0;
      }
    }
    if (ok) {
#ifdef _WIN32
      u_long b = 0;
      ioctlsocket(s, FIONBIO, &b);
#else
      fcntl(s, F_SETFL, fcntl(s, F_GETFL) & ~O_NONBLOCK);
#endif
      set_timeouts(s, timeout_ms);
      out = s;
    } else {
      sock_close(s);
    }
  }
  freeaddrinfo(res);
  return out;
}

// ¿Responde `url` (ruta `path`)? http: GET y estado < max_status; https: solo conexión TCP
// (no hay TLS propio; el motor web se encarga del certificado al navegar).
inline bool probe(const UrlParts &u, const std::string &path, int max_status, int timeout_ms = 2500) {
  sock_t s = connect_timeout(u.host, u.port, timeout_ms);
  if (s == CB_BAD_SOCK) return false;
  bool ok = false;
  if (u.scheme == "https") {
    ok = true;
  } else {
    std::string rq = "GET " + path + " HTTP/1.1\r\nHost: " + u.host + ":" + std::to_string(u.port) +
                     "\r\nConnection: close\r\nAccept: */*\r\n\r\n";
    char buf[64] = {0};
    if (send_all(s, rq.data(), rq.size())) {
      int k = (int)::recv(s, buf, sizeof buf - 1, 0);
      int code = 0;
      if (k >= 12 && std::strncmp(buf, "HTTP/", 5) == 0) code = std::atoi(buf + 9);
      ok = code >= 100 && code < max_status;
    }
  }
  sock_close(s);
  return ok;
}

}  // namespace cb
