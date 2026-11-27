#include "chessbot/infrastructure/ipc_server.h"

#include <fcntl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

#include <cerrno>
#include <cstring>

namespace chessbot {

using nlohmann::json;

IpcServer::~IpcServer() {
  for (auto& [fd, _] : clients_) { loop_.unwatch(fd); ::close(fd); }
  if (listen_ >= 0) { loop_.unwatch(listen_); ::close(listen_); ::unlink(path_.c_str()); }
}

bool IpcServer::start(std::string* error) {
  listen_ = ::socket(AF_UNIX, SOCK_STREAM, 0);
  if (listen_ < 0) { if (error) *error = std::strerror(errno); return false; }
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  if (path_.size() >= sizeof(addr.sun_path)) { if (error) *error = "ruta de socket demasiado larga"; return false; }
  std::strncpy(addr.sun_path, path_.c_str(), sizeof(addr.sun_path) - 1);
  ::unlink(path_.c_str());
  if (::bind(listen_, reinterpret_cast<sockaddr*>(&addr), sizeof addr) < 0 || ::listen(listen_, 8) < 0) {
    if (error) *error = std::strerror(errno);
    return false;
  }
  ::chmod(path_.c_str(), 0600);  // solo el usuario del servicio habla con el núcleo
  ::fcntl(listen_, F_SETFL, O_NONBLOCK);
  loop_.watch(listen_, [this] { onAccept(); });
  return true;
}

void IpcServer::onAccept() {
  for (;;) {
    const int fd = ::accept(listen_, nullptr, nullptr);
    if (fd < 0) return;
    ::fcntl(fd, F_SETFL, O_NONBLOCK);
    clients_[fd] = "";
    loop_.watch(fd, [this, fd] { onReadable(fd); });
    if (hello_) sendLine(fd, json{{"hello", hello_()}});
  }
}

void IpcServer::drop(int fd) {
  loop_.unwatch(fd);
  ::close(fd);
  clients_.erase(fd);
}

void IpcServer::onReadable(int fd) {
  char tmp[4096];
  for (;;) {
    const ssize_t n = ::read(fd, tmp, sizeof tmp);
    if (n > 0) {
      auto it = clients_.find(fd);
      if (it == clients_.end()) return;
      it->second.append(tmp, static_cast<std::size_t>(n));
      if (it->second.size() > (1u << 20)) return drop(fd);  // línea absurda: se corta al cliente
    } else if (n == 0) return drop(fd);
    else if (errno == EAGAIN || errno == EWOULDBLOCK) break;
    else if (errno != EINTR) return drop(fd);
  }
  auto it = clients_.find(fd);
  if (it == clients_.end()) return;
  std::size_t nl;
  while ((nl = it->second.find('\n')) != std::string::npos) {
    const std::string line = it->second.substr(0, nl);
    it->second.erase(0, nl + 1);
    if (line.empty()) continue;
    json reply;
    json req = json::parse(line, nullptr, false);
    if (req.is_discarded() || !req.is_object() || !req.contains("cmd")) {
      reply = {{"ok", false}, {"code", "BAD_REQUEST"}};
    } else {
      json out = handler_ ? handler_(req["cmd"].get<std::string>(), req.value("data", json::object())) : json{{"ok", false}, {"code", "NO_HANDLER"}};
      reply = std::move(out);
      if (req.contains("id")) reply["id"] = req["id"];
    }
    sendLine(fd, reply);
    it = clients_.find(fd);
    if (it == clients_.end()) return;
  }
}

void IpcServer::sendLine(int fd, const json& j) {
  const std::string s = j.dump() + "\n";
  std::size_t off = 0;
  int spins = 0;
  while (off < s.size()) {
    const ssize_t n = ::send(fd, s.data() + off, s.size() - off, MSG_NOSIGNAL);
    if (n > 0) off += static_cast<std::size_t>(n);
    else if (errno == EAGAIN && ++spins < 200) ::usleep(500);  // cliente lento: espera breve y luego se le corta
    else if (errno != EINTR) return drop(fd);
  }
}

void IpcServer::broadcast(const json& event) {
  const json line{{"event", event}};
  std::vector<int> fds;
  for (auto& [fd, _] : clients_) fds.push_back(fd);
  for (int fd : fds) sendLine(fd, line);
}

}  // namespace chessbot
