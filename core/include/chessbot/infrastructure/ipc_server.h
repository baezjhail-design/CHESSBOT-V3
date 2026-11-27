#pragma once
// Servidor IPC: socket Unix con un objeto JSON por línea (NDJSON). Es la única puerta del núcleo hacia la API.
//   cliente → núcleo: {"id":1,"cmd":"move","data":{"from":"e2","to":"e4"}}
//   núcleo → cliente: {"id":1,"ok":true,"data":{...}}  o  {"id":1,"ok":false,"code":"INVALID_MOVE"}
//                     {"event":{"type":"game.snapshot","data":{...}}}   (difusión a todos los clientes)
#include <functional>
#include <map>
#include <string>

#include <nlohmann/json.hpp>

#include "chessbot/infrastructure/loop.h"

namespace chessbot {

class IpcServer {
 public:
  using Handler = std::function<nlohmann::json(const std::string& cmd, const nlohmann::json& data)>;
  IpcServer(Loop& loop, std::string path) : loop_(loop), path_(std::move(path)) {}
  ~IpcServer();
  bool start(std::string* error = nullptr);
  void setHandler(Handler h) { handler_ = std::move(h); }
  /// Mensaje de bienvenida que recibe cada cliente al conectar.
  void setHello(std::function<nlohmann::json()> f) { hello_ = std::move(f); }
  void broadcast(const nlohmann::json& event);

 private:
  void onAccept();
  void onReadable(int fd);
  void drop(int fd);
  void sendLine(int fd, const nlohmann::json& j);
  Loop& loop_;
  std::string path_;
  int listen_ = -1;
  Handler handler_;
  std::function<nlohmann::json()> hello_;
  std::map<int, std::string> clients_;  // fd → búfer de entrada
};

}  // namespace chessbot
