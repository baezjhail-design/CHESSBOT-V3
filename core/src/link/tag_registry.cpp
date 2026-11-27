#include "chessbot/link/tag_registry.h"

#include <cstdio>
#include <cstring>
#include <fstream>

#include <set>

#include <nlohmann/json.hpp>

#include "chessbot/domain/position.h"

namespace chessbot {
using nlohmann::json;

static const char* kNames = " PNBRQK";

bool TagRegistry::load(const std::string& path) {
  std::ifstream in(path);
  if (!in) return false;
  json j = json::parse(in, nullptr, false);
  if (j.is_discarded() || !j.contains("tags") || !j["tags"].is_object()) return false;
  std::map<std::uint32_t, Piece> m;
  for (auto& [k, v] : j["tags"].items()) {
    if (!v.is_string() || v.get<std::string>().size() != 2) return false;
    const std::string s = v.get<std::string>();
    Piece p;
    p.color = s[0] == 'w' ? Color::White : Color::Black;
    const char* c = std::strchr(kNames + 1, s[1]);
    if ((s[0] != 'w' && s[0] != 'b') || !c) return false;
    p.type = static_cast<PieceType>(c - kNames);
    m[static_cast<std::uint32_t>(std::stoul(k, nullptr, 16))] = p;
  }
  map_ = std::move(m);
  return true;
}

bool TagRegistry::save(const std::string& path) const {
  json t = json::object();
  for (auto& [uid, p] : map_) {
    char k[16];
    std::snprintf(k, sizeof k, "%08X", uid);
    t[k] = std::string(1, p.color == Color::White ? 'w' : 'b') + kNames[static_cast<int>(p.type)];
  }
  const std::string tmp = path + ".tmp";
  { std::ofstream out(tmp); if (!out) return false; out << json{{"version", 1}, {"tags", t}}.dump(2); }
  return std::rename(tmp.c_str(), path.c_str()) == 0;
}

}  // namespace chessbot

namespace chessbot {
std::string calibrateFromStart(const std::vector<link::msg::TagEntry>& tags, TagRegistry& out) {
  const Position start = Position::startpos();
  TagRegistry fresh;
  std::set<std::uint32_t> uids;
  std::set<int> seen;
  for (const auto& t : tags) {
    if (t.antenna >= 64) return "CALIBRATION_PIECES_OUTSIDE";  // hay piezas en las zonas de captura
    const Piece p = start.at(t.antenna);
    if (p.empty()) return "CALIBRATION_WRONG_POSITION";        // pieza donde no va en la posición inicial
    if (!uids.insert(t.uid).second) return "CALIBRATION_DUPLICATE_TAG";  // dos piezas con la misma etiqueta
    seen.insert(t.antenna);
    fresh.set(t.uid, p);
  }
  if (seen.size() != 32) return "CALIBRATION_MISSING_PIECES";
  out = std::move(fresh);
  return "";
}
}  // namespace chessbot
