#pragma once
// Un puerto serie con tramas: abre el dispositivo, decodifica lo que llega y vigila que el otro lado siga vivo.
#include <functional>
#include <string>

#include "chessbot/infrastructure/loop.h"
#include "chessbot/link/frame.h"

namespace chessbot::link {

class UartLink {
 public:
  using OnFrame = std::function<void(const Frame&)>;
  UartLink(Loop& loop, std::string path, int baud) : loop_(loop), path_(std::move(path)), baud_(baud) {}
  ~UartLink();
  UartLink(const UartLink&) = delete;
  UartLink& operator=(const UartLink&) = delete;

  /// Abre el puerto (115200 8N1 por defecto). false si no existe o no se puede configurar.
  bool open();
  void setOnFrame(OnFrame cb) { onFrame_ = std::move(cb); }
  /// Modo texto (FluidNC/Grbl): entrega los bytes tal cual, sin tramas.
  void setOnBytes(std::function<void(const char*, std::size_t)> cb) { onBytes_ = std::move(cb); }
  /// Envía bytes sin trama (líneas de G-code o caracteres de tiempo real como '?', '!' y 0x18).
  bool sendRaw(const std::string& s);
  /// Envía una trama. false si el puerto está cerrado o el envío falló.
  bool send(const Frame& f);
  /// Hay vida si llegó alguna trama válida en los últimos `timeoutMs`.
  bool alive(std::int64_t timeoutMs = 3000) const { return lastSeen_ > 0 && loop_.nowMs() - lastSeen_ <= timeoutMs; }
  std::int64_t lastSeenMs() const { return lastSeen_; }
  std::uint8_t nextSeq() { return seq_++; }
  std::size_t droppedFrames() const { return dec_.droppedFrames(); }
  bool isOpen() const { return fd_ >= 0; }
  const std::string& path() const { return path_; }
  void close();

 private:
  void onReadable();
  Loop& loop_;
  std::string path_;
  int baud_;
  int fd_ = -1;
  Decoder dec_;
  OnFrame onFrame_;
  std::function<void(const char*, std::size_t)> onBytes_;
  std::int64_t lastSeen_ = 0;
  std::uint8_t seq_ = 1;
};

}  // namespace chessbot::link
