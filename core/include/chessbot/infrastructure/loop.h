#pragma once
// Bucle de eventos de un solo hilo: temporizadores y descriptores de archivo.
// Todo el núcleo corre en este hilo, así que no hay carreras entre el reloj, los sensores y el motor.
// En modo manual el tiempo es virtual: las pruebas avanzan segundos en microsegundos y son deterministas.
#include <cstdint>
#include <functional>
#include <map>
#include <vector>

namespace chessbot {

class Loop {
 public:
  using TimerId = std::uint64_t;
  using Fn = std::function<void()>;

  explicit Loop(bool manual = false);

  /// Milisegundos monotónicos (virtuales en modo manual).
  std::int64_t nowMs() const;
  /// Milisegundos desde la época Unix (en modo manual: base fija más tiempo virtual).
  std::int64_t wallMs() const;

  TimerId after(std::int64_t ms, Fn fn);
  TimerId every(std::int64_t ms, Fn fn);
  void cancel(TimerId id);
  /// Ejecuta `fn` en la próxima vuelta del bucle.
  void post(Fn fn) { after(0, std::move(fn)); }

  void watch(int fd, Fn onReadable);
  void unwatch(int fd);

  /// Corre hasta `stop()`.
  void run();
  void stop() { stopped_ = true; }
  /// Solo modo manual: avanza el tiempo virtual disparando los temporizadores en orden.
  void advance(std::int64_t ms);

 private:
  struct Timer {
    TimerId id;
    std::int64_t period;  // 0 = una vez
    Fn fn;
  };
  void fireDue();
  std::int64_t realMonotonic() const;

  bool manual_;
  bool stopped_ = false;
  std::int64_t virtualNow_ = 0;
  std::int64_t wallBase_;
  TimerId nextId_ = 1;
  std::multimap<std::int64_t, Timer> timers_;
  std::map<int, Fn> watches_;
};

}  // namespace chessbot
