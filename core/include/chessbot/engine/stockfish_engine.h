#pragma once
// Stockfish por UCI sobre pipes. Si el proceso no existe o muere, `available()` es falso y el controlador usa el motor de reserva.
#include <string>

#include "chessbot/infrastructure/loop.h"
#include "chessbot/ports/engine.h"

namespace chessbot {

class StockfishEngine : public IEngine {
 public:
  StockfishEngine(Loop& loop, std::string path) : loop_(loop), path_(std::move(path)) {}
  ~StockfishEngine() override;
  bool start();  // lanza el proceso y hace el apretón de manos UCI (bloqueante, <2 s)
  void think(const EngineRequest& req, std::function<void(EngineResult)> done) override;
  void cancel() override;
  bool available() const override { return pid_ > 0; }
  std::string name() const override { return "stockfish"; }

 private:
  void onReadable();
  void send(const std::string& line);
  void fail(const std::string& code);
  void kill();
  Loop& loop_;
  std::string path_;
  int pid_ = 0, in_ = -1, out_ = -1;
  std::string buf_;
  std::function<void(EngineResult)> done_;
  Loop::TimerId timeout_ = 0;
};

}  // namespace chessbot
