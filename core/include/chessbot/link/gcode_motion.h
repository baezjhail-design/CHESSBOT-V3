#pragma once
// Movimiento con FluidNC (Grbl/G-code por UART) en la ESP32-M: CoreXY + electroimán.
// El núcleo traduce los tramos del planificador a líneas de G-code y vigila el estado con '?'.
#include <deque>

#include "chessbot/link/uart_link.h"
#include "chessbot/ports/motion.h"

namespace chessbot {

struct GcodeConfig {
  double squareMm = 50.0;        // lado de una casilla
  double xOffsetSq = 2.0;        // columnas de zona de captura a la izquierda: el 0 de la máquina queda en x = -2
  double travelFeed = 15000;     // mm/min sin pieza
  double carryFeed = 6000;       // mm/min con pieza (más lento: el imán puede soltarla)
  std::string magnetOn = "M62 P0";   // salida digital síncrona de FluidNC; cámbialo a "M3 S1000" si usas la salida de husillo
  std::string magnetOff = "M63 P0";
  int settleMs = 120;            // espera tras activar el imán antes de arrastrar
  int window = 3;                // líneas en vuelo (el búfer de recepción de FluidNC es pequeño)
};

class GcodeMotion : public IMotionDriver {
 public:
  GcodeMotion(Loop& loop, std::string path, int baud = 115200, GcodeConfig cfg = {});
  void start();

  void execute(const MotionCommand& cmd, std::function<void(const MotionUpdate&)> onUpdate) override;
  void stop() override;
  bool online() const override { return isOpenAlive(); }
  Point position() const override { return pos_; }
  std::string id() const override { return "fluidnc"; }
  std::string firmware() const override { return fw_.empty() ? "FluidNC" : fw_; }

  /// Conversión casilla ↔ máquina (pública para pruebas).
  std::string lineFor(Point p, double feed, bool rapid) const;
  Point toBoard(double mx, double my) const;

 private:
  bool isOpenAlive() const { return link_.isOpen() && loop_.nowMs() - lastRx_ <= 3000 && lastRx_ > 0; }
  void onBytes(const char* p, std::size_t n);
  void onLine(const std::string& line);
  void pump();
  void poll();
  void finish(MotionStatus st, const std::string& err);
  void emit(MotionStatus st);

  Loop& loop_;
  link::UartLink link_;
  GcodeConfig cfg_;
  std::string rx_;
  std::int64_t lastRx_ = 0;
  std::string fw_;
  Point pos_ = kHomePoint();
  static Point kHomePoint() { return Point{0, 8}; }
  bool busy_ = false, accepted_ = false, stopping_ = false;
  MotionCommand cmd_;
  std::deque<std::string> pending_;  // líneas por enviar
  int inFlight_ = 0;                 // enviadas sin 'ok' todavía
  bool allSent_ = false;
  std::string state_ = "?";
  bool magnet_ = false;
  std::function<void(const MotionUpdate&)> cb_;
  Loop::TimerId pollTimer_ = 0, totalTimer_ = 0, stopTimer_ = 0;
};

}  // namespace chessbot
