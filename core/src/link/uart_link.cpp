#include "chessbot/link/uart_link.h"

#include <fcntl.h>
#include <poll.h>
#include <termios.h>
#include <unistd.h>

#include <cerrno>

namespace chessbot::link {

static speed_t baudConst(int b) {
  switch (b) {
    case 9600: return B9600;
    case 19200: return B19200;
    case 38400: return B38400;
    case 57600: return B57600;
    case 230400: return B230400;
    case 460800: return B460800;
    case 921600: return B921600;
    default: return B115200;
  }
}

UartLink::~UartLink() { close(); }

bool UartLink::open() {
  close();
  const int fd = ::open(path_.c_str(), O_RDWR | O_NOCTTY | O_NONBLOCK | O_CLOEXEC);
  if (fd < 0) return false;
  termios tio{};
  if (::tcgetattr(fd, &tio) != 0) { ::close(fd); return false; }
  ::cfmakeraw(&tio);
  tio.c_cflag |= CLOCAL | CREAD;
  tio.c_cflag &= ~static_cast<tcflag_t>(CRTSCTS);
  tio.c_cc[VMIN] = 0;
  tio.c_cc[VTIME] = 0;
  ::cfsetispeed(&tio, baudConst(baud_));
  ::cfsetospeed(&tio, baudConst(baud_));
  if (::tcsetattr(fd, TCSANOW, &tio) != 0) { ::close(fd); return false; }
  ::tcflush(fd, TCIOFLUSH);
  fd_ = fd;
  loop_.watch(fd_, [this] { onReadable(); });
  return true;
}

void UartLink::close() {
  if (fd_ < 0) return;
  loop_.unwatch(fd_);
  ::close(fd_);
  fd_ = -1;
}

bool UartLink::send(const Frame& f) {
  const auto bytes = encode(f);
  return sendRaw(std::string(bytes.begin(), bytes.end()));
}

bool UartLink::sendRaw(const std::string& bytes) {
  if (fd_ < 0) return false;
  std::size_t off = 0;
  int stalls = 0;
  while (off < bytes.size()) {
    const ssize_t n = ::write(fd_, bytes.data() + off, bytes.size() - off);
    if (n > 0) { off += static_cast<std::size_t>(n); stalls = 0; continue; }
    if (n < 0 && errno == EINTR) continue;
    if (n < 0 && errno == EAGAIN && ++stalls < 20) {  // búfer del puerto lleno: espera un momento (máx. ~100 ms)
      pollfd p{fd_, POLLOUT, 0};
      ::poll(&p, 1, 5);
      continue;
    }
    return false;
  }
  return true;
}

void UartLink::onReadable() {
  std::uint8_t buf[512];
  for (;;) {
    const ssize_t n = ::read(fd_, buf, sizeof buf);
    if (n > 0) {
      if (onBytes_) onBytes_(reinterpret_cast<const char*>(buf), static_cast<std::size_t>(n));
      else for (ssize_t i = 0; i < n; ++i)
        if (auto f = dec_.push(buf[i])) {
          lastSeen_ = loop_.nowMs();
          if (onFrame_) onFrame_(*f);
        }
      if (n < static_cast<ssize_t>(sizeof buf)) return;
      continue;
    }
    if (n < 0 && (errno == EAGAIN || errno == EINTR)) return;
    // 0 o error: el dispositivo desapareció (cable fuera). Se cierra; el vigilante intentará reabrirlo.
    close();
    return;
  }
}

}  // namespace chessbot::link
