#pragma once
// Registro de etiquetas 125 kHz: qué pieza es cada etiqueta. Vive en la Pi (un archivo JSON), así el firmware de la ESP32-T
// solo informa de identificadores y cambiar o reponer una pieza no obliga a reprogramar nada.
#include <array>
#include <cstdint>
#include <map>
#include <optional>
#include <string>

#include <vector>

#include "chessbot/domain/types.h"
#include "chessbot/link/messages.h"

namespace chessbot {

class TagRegistry {
 public:
  void set(std::uint32_t uid, Piece p) { map_[uid] = p; }
  std::optional<Piece> lookup(std::uint32_t uid) const {
    auto it = map_.find(uid);
    return it == map_.end() ? std::nullopt : std::optional<Piece>(it->second);
  }
  std::size_t size() const { return map_.size(); }
  void clear() { map_.clear(); }
  bool load(const std::string& path);
  bool save(const std::string& path) const;  // atómico: escribe a .tmp y renombra

 private:
  std::map<std::uint32_t, Piece> map_;
};

/// Calibración con las 32 piezas en la posición inicial: asigna cada etiqueta a la pieza de su casilla.
/// Devuelve el código de error (vacío si salió bien). No modifica el registro si falla.
std::string calibrateFromStart(const std::vector<link::msg::TagEntry>& tags, TagRegistry& out);

}  // namespace chessbot
