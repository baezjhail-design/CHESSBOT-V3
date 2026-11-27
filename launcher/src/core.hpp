// ChessBot launcher - lógica pura (sin ventanas ni sockets).
// Se prueba en CI sin pantalla: ver launcher/tests/test_core.cpp.
#pragma once

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <filesystem>
#include <optional>
#include <string>
#include <system_error>
#include <vector>

#define CHESSBOT_VERSION "1.0.0"

namespace cb {

namespace fs = std::filesystem;

// ---------------------------------------------------------------- opciones

struct Options {
  std::string mode;        // "real" | "demo" | "" (= real)
  std::string health = "/api/v1/status";  // ruta que indica "servidor listo"
  std::string config;      // --config FILE (por defecto chessbot.ini junto al binario)
  bool no_server = false;  // --no-server: no arrancar server/run.* automáticamente
  std::string url;         // --url / CHESSBOT_URL
  std::string server_cmd;  // --server "COMANDO ARGS"
  std::string ui_dir;      // --ui / --ui-dir
  std::string log_file;    // --log
  bool windowed = false;
  int width = 1280;
  int height = 800;
  bool hide_cursor = false;
  bool devtools = false;
  bool gpu = false;
  bool help = false;
  bool version = false;
};

struct ParseResult {
  Options opts;
  std::string error;  // vacío si todo va bien
};

inline bool parse_int(const std::string &s, int lo, int hi, int &out) {
  if (s.empty() || s.size() > 6) return false;
  for (char c : s)
    if (!std::isdigit(static_cast<unsigned char>(c))) return false;
  int v = std::atoi(s.c_str());
  if (v < lo || v > hi) return false;
  out = v;
  return true;
}

// Analiza argv (sin el nombre del programa). `env_url` = valor de CHESSBOT_URL.
// Admite "--opcion valor" y "--opcion=valor".
// `base` trae los valores previos (valores por defecto < ini < variable de entorno);
// los argumentos de línea de comandos mandan sobre todo lo anterior.
inline ParseResult parse_args(const std::vector<std::string> &args, const Options &base = Options()) {
  ParseResult r;
  r.opts = base;
  Options &o = r.opts;
  for (size_t i = 0; i < args.size(); ++i) {
    std::string a = args[i], val;
    bool has_val = false;
    if (a.rfind("--", 0) == 0) {
      auto eq = a.find('=');
      if (eq != std::string::npos) {
        val = a.substr(eq + 1);
        a = a.substr(0, eq);
        has_val = true;
      }
    }
    // Obtiene el valor de la opción (inline o el siguiente argumento).
    auto need = [&](std::string &dst) -> bool {
      if (!has_val) {
        if (i + 1 >= args.size()) {
          r.error = "falta el valor de " + a;
          return false;
        }
        val = args[++i];
      }
      dst = val;
      return true;
    };
    std::string v;
    if (a == "--help" || a == "-h") o.help = true;
    else if (a == "--version" || a == "-V") o.version = true;
    else if (a == "--windowed") o.windowed = true;
    else if (a == "--fullscreen") o.windowed = false;
    else if (a == "--no-server") o.no_server = true;
    else if (a == "--mode") {
      if (!need(v)) return r;
      if (v != "real" && v != "demo") { r.error = "--mode debe ser real o demo"; return r; }
      o.mode = v;
    } else if (a == "--demo") o.mode = "demo";
    else if (a == "--health") { if (!need(o.health)) return r; }
    else if (a == "--config") { if (!need(o.config)) return r; }
    else if (a == "--hide-cursor") o.hide_cursor = true;
    else if (a == "--devtools") o.devtools = true;
    else if (a == "--gpu") o.gpu = true;
    else if (a == "--url") { if (!need(o.url)) return r; o.mode = "real"; }
    else if (a == "--server") { if (!need(o.server_cmd)) return r; o.mode = "real"; }
    else if (a == "--ui" || a == "--ui-dir") { if (!need(o.ui_dir)) return r; }
    else if (a == "--log") { if (!need(o.log_file)) return r; }
    else if (a == "--width") {
      if (!need(v)) return r;
      if (!parse_int(v, 200, 16384, o.width)) { r.error = "--width inválido: " + v; return r; }
    } else if (a == "--height") {
      if (!need(v)) return r;
      if (!parse_int(v, 200, 16384, o.height)) { r.error = "--height inválido: " + v; return r; }
    } else {
      r.error = "opción desconocida: " + args[i];
      return r;
    }
  }
  return r;
}

// ------------------------------------------------------------------- chessbot.ini

struct IniEntry { std::string key, value; };

inline std::string trim(const std::string &s) {
  size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}

// Lee "clave=valor" por línea. Comentarios con # o ;, secciones [x] ignoradas,
// BOM y comillas externas toleradas. Nunca falla.
inline std::vector<IniEntry> parse_ini(std::string text) {
  std::vector<IniEntry> out;
  if (text.compare(0, 3, "\xEF\xBB\xBF") == 0) text.erase(0, 3);
  size_t i = 0;
  while (i <= text.size()) {
    size_t j = text.find('\n', i);
    if (j == std::string::npos) j = text.size();
    std::string line = trim(text.substr(i, j - i));
    i = j + 1;
    if (line.empty() || line[0] == '#' || line[0] == ';' || line[0] == '[') continue;
    auto eq = line.find('=');
    if (eq == std::string::npos) { out.push_back({"", line}); continue; }  // línea inválida
    std::string k = trim(line.substr(0, eq)), v = trim(line.substr(eq + 1));
    if (!v.empty() && v[0] != '"' && v[0] != '\'') {  // comentario al final: "valor   # texto"
      auto c = v.find_first_of("#;");
      while (c != std::string::npos && c > 0 && v[c - 1] != ' ' && v[c - 1] != '\t') c = v.find_first_of("#;", c + 1);
      if (c != std::string::npos) v = trim(v.substr(0, c));
    }
    if (v.size() >= 2 && (v.front() == '"' || v.front() == '\'') && v.back() == v.front()) v = v.substr(1, v.size() - 2);
    std::transform(k.begin(), k.end(), k.begin(), [](unsigned char c) { return std::tolower(c); });
    out.push_back({k, v});
  }
  return out;
}

inline bool parse_bool(std::string v, bool &out) {
  std::transform(v.begin(), v.end(), v.begin(), [](unsigned char c) { return std::tolower(c); });
  if (v == "true" || v == "1" || v == "yes" || v == "si" || v == "on") { out = true; return true; }
  if (v == "false" || v == "0" || v == "no" || v == "off") { out = false; return true; }
  return false;
}

// Aplica el ini sobre `o`. Claves desconocidas o valores inválidos se ignoran y se
// anotan en `warnings` (el llamante las escribe en el log).
inline void apply_ini(Options &o, const std::vector<IniEntry> &ini, std::vector<std::string> &warnings) {
  for (const auto &e : ini) {
    const std::string &k = e.key, &v = e.value;
    bool b = false;
    auto badval = [&] { warnings.push_back("ini: valor inválido para '" + k + "': " + v); };
    if (k.empty()) warnings.push_back("ini: línea ignorada: " + v);
    else if (k == "mode") { if (v == "real" || v == "demo") o.mode = v; else badval(); }
    else if (k == "url") o.url = v;
    else if (k == "server") o.server_cmd = v;
    else if (k == "ui") o.ui_dir = v;
    else if (k == "health") { if (!v.empty() && v[0] == '/') o.health = v; else badval(); }
    else if (k == "log") o.log_file = v;
    else if (k == "fullscreen") { if (parse_bool(v, b)) o.windowed = !b; else badval(); }
    else if (k == "hide_cursor") { if (parse_bool(v, b)) o.hide_cursor = b; else badval(); }
    else if (k == "devtools") { if (parse_bool(v, b)) o.devtools = b; else badval(); }
    else if (k == "gpu") { if (parse_bool(v, b)) o.gpu = b; else badval(); }
    else if (k == "width") { if (!parse_int(v, 200, 16384, o.width)) badval(); }
    else if (k == "height") { if (!parse_int(v, 200, 16384, o.height)) badval(); }
    else warnings.push_back("ini: clave desconocida ignorada: " + k);
  }
}

// ------------------------------------------------------------------- URLs

struct UrlParts {
  std::string scheme, host, path = "/";
  int port = 0;
};

// Analiza http://host[:puerto][/ruta] y https://...; devuelve nullopt si no es válida.
inline std::optional<UrlParts> parse_url(const std::string &url) {
  UrlParts u;
  auto p = url.find("://");
  if (p == std::string::npos) return std::nullopt;
  u.scheme = url.substr(0, p);
  std::transform(u.scheme.begin(), u.scheme.end(), u.scheme.begin(),
                 [](unsigned char c) { return std::tolower(c); });
  if (u.scheme != "http" && u.scheme != "https") return std::nullopt;
  std::string rest = url.substr(p + 3);
  auto slash = rest.find_first_of("/?#");
  std::string auth = rest.substr(0, slash);
  if (slash != std::string::npos) {
    u.path = rest.substr(slash);
    if (u.path[0] != '/') u.path = "/" + u.path;
    auto h = u.path.find('#');
    if (h != std::string::npos) u.path.resize(h);
  }
  if (auth.find('@') != std::string::npos) return std::nullopt;
  std::string port_s;
  if (!auth.empty() && auth[0] == '[') {  // IPv6
    auto e = auth.find(']');
    if (e == std::string::npos) return std::nullopt;
    u.host = auth.substr(1, e - 1);
    if (e + 1 < auth.size()) {
      if (auth[e + 1] != ':') return std::nullopt;
      port_s = auth.substr(e + 2);
    }
  } else {
    auto c = auth.rfind(':');
    u.host = auth.substr(0, c);
    if (c != std::string::npos) port_s = auth.substr(c + 1);
  }
  if (u.host.empty()) return std::nullopt;
  u.port = u.scheme == "https" ? 443 : 80;
  if (!port_s.empty() && !parse_int(port_s, 1, 65535, u.port)) return std::nullopt;
  return u;
}

// Origen normalizado "esquema://host:puerto" ("" si la URL no es http/https).
inline std::string origin_of(const std::string &url) {
  auto u = parse_url(url);
  if (!u) return "";
  std::string h = u->host;
  std::transform(h.begin(), h.end(), h.begin(), [](unsigned char c) { return std::tolower(c); });
  if (h.find(':') != std::string::npos) h = "[" + h + "]";
  return u->scheme + "://" + h + ":" + std::to_string(u->port);
}

// ¿Se permite navegar a `url`? Solo el origen permitido y las pantallas propias
// (about:blank, data:) que el launcher genera.
inline bool navigation_allowed(const std::string &url, const std::string &allowed_origin) {
  if (url.rfind("about:", 0) == 0 || url.rfind("data:text/html", 0) == 0) return true;
  std::string o = origin_of(url);
  return !o.empty() && o == allowed_origin;
}

// Quita un "/" final y devuelve la URL base para añadir rutas.
inline std::string url_join(std::string base, const std::string &path) {
  while (!base.empty() && base.back() == '/') base.pop_back();
  return base + path;
}

// ---------------------------------------------------------- servidor estático

inline std::string mime_for(const std::string &path) {
  auto dot = path.find_last_of('.');
  std::string e = dot == std::string::npos ? "" : path.substr(dot + 1);
  std::transform(e.begin(), e.end(), e.begin(), [](unsigned char c) { return std::tolower(c); });
  struct M { const char *ext, *mime; };
  static const M tbl[] = {
      {"html", "text/html; charset=utf-8"}, {"htm", "text/html; charset=utf-8"},
      {"js", "text/javascript; charset=utf-8"}, {"mjs", "text/javascript; charset=utf-8"},
      {"css", "text/css; charset=utf-8"}, {"json", "application/json; charset=utf-8"},
      {"map", "application/json; charset=utf-8"}, {"svg", "image/svg+xml"},
      {"png", "image/png"}, {"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"},
      {"gif", "image/gif"}, {"webp", "image/webp"}, {"avif", "image/avif"},
      {"ico", "image/x-icon"}, {"woff2", "font/woff2"}, {"woff", "font/woff"},
      {"ttf", "font/ttf"}, {"otf", "font/otf"}, {"txt", "text/plain; charset=utf-8"},
      {"wasm", "application/wasm"}, {"webmanifest", "application/manifest+json"},
      {"mp3", "audio/mpeg"}, {"ogg", "audio/ogg"}, {"wav", "audio/wav"},
      {"m4a", "audio/mp4"}, {"mp4", "video/mp4"}, {"webm", "video/webm"},
  };
  for (const auto &m : tbl)
    if (e == m.ext) return m.mime;
  return "application/octet-stream";
}

inline int hexval(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

// Decodifica %XX; falla con secuencias inválidas o un NUL.
inline std::optional<std::string> percent_decode(const std::string &s) {
  std::string out;
  for (size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '%') {
      if (i + 2 >= s.size()) return std::nullopt;
      int h = hexval(s[i + 1]), l = hexval(s[i + 2]);
      if (h < 0 || l < 0) return std::nullopt;
      out.push_back(static_cast<char>(h * 16 + l));
      i += 2;
    } else {
      out.push_back(s[i]);
    }
  }
  if (out.find('\0') != std::string::npos) return std::nullopt;
  return out;
}

// Convierte la ruta de la petición ("/assets/a.js?x=1") en un archivo dentro de
// `root`. Devuelve nullopt si es peligrosa (.., barra invertida, NUL, unidad de
// Windows, enlace simbólico hacia fuera) o no existe. "/" y carpetas -> index.html.
inline std::optional<fs::path> resolve_safe(const fs::path &root, const std::string &target) {
  std::string t = target;
  auto q = t.find_first_of("?#");
  if (q != std::string::npos) t.resize(q);
  if (t.empty() || t[0] != '/') return std::nullopt;  // solo rutas de origen
  auto dec = percent_decode(t);
  if (!dec) return std::nullopt;
  const std::string &p = *dec;
  if (p.find('\\') != std::string::npos || p.find(':') != std::string::npos) return std::nullopt;
  fs::path rel;
  size_t i = 0;
  while (i <= p.size()) {
    size_t j = p.find('/', i);
    if (j == std::string::npos) j = p.size();
    std::string seg = p.substr(i, j - i);
    if (seg == "..") return std::nullopt;
    if (!seg.empty() && seg != ".") rel /= seg;
    i = j + 1;
  }
  std::error_code ec;
  fs::path base = fs::weakly_canonical(root, ec);
  if (ec) return std::nullopt;
  fs::path full = base / rel;
  if (fs::is_directory(full, ec)) full /= "index.html";
  if (!fs::is_regular_file(full, ec)) return std::nullopt;
  fs::path canon = fs::canonical(full, ec);
  if (ec) return std::nullopt;
  // El archivo real debe seguir dentro de la raíz (evita symlinks de escape).
  auto b = base.begin(), c = canon.begin();
  for (; b != base.end(); ++b, ++c)
    if (c == canon.end() || *b != *c) return std::nullopt;
  return canon;
}

struct RequestLine {
  std::string method, target;
};

// Primera línea de la petición: "GET /ruta HTTP/1.1".
inline std::optional<RequestLine> parse_request_line(const std::string &line) {
  auto a = line.find(' ');
  if (a == std::string::npos) return std::nullopt;
  auto b = line.find(' ', a + 1);
  if (b == std::string::npos) return std::nullopt;
  RequestLine r{line.substr(0, a), line.substr(a + 1, b - a - 1)};
  if (r.method.empty() || r.target.empty()) return std::nullopt;
  if (line.compare(b + 1, 5, "HTTP/") != 0) return std::nullopt;
  return r;
}

struct Range {
  unsigned long long begin = 0, end = 0;  // ambos inclusive
};

// Interpreta "bytes=a-b" (un solo rango). nullopt = sin rango o inválido.
inline std::optional<Range> parse_range(const std::string &hdr, unsigned long long size) {
  if (hdr.rfind("bytes=", 0) != 0 || size == 0) return std::nullopt;
  std::string s = hdr.substr(6);
  if (s.find(',') != std::string::npos) return std::nullopt;
  auto dash = s.find('-');
  if (dash == std::string::npos) return std::nullopt;
  std::string a = s.substr(0, dash), b = s.substr(dash + 1);
  auto num = [](const std::string &x, unsigned long long &o) {
    if (x.empty() || x.size() > 18) return false;
    for (char c : x) if (!std::isdigit(static_cast<unsigned char>(c))) return false;
    o = std::stoull(x);
    return true;
  };
  Range r;
  if (a.empty()) {  // sufijo: últimos N bytes
    unsigned long long n;
    if (!num(b, n) || n == 0) return std::nullopt;
    r.begin = n >= size ? 0 : size - n;
    r.end = size - 1;
  } else {
    if (!num(a, r.begin) || r.begin >= size) return std::nullopt;
    if (b.empty()) r.end = size - 1;
    else if (!num(b, r.end)) return std::nullopt;
    if (r.end >= size) r.end = size - 1;
    if (r.end < r.begin) return std::nullopt;
  }
  return r;
}

// ------------------------------------------------------------ utilidades

// Divide una línea de comando estilo shell sencillo: espacios, "dobles" y 'simples',
// y \ para escapar fuera de comillas simples.
inline std::vector<std::string> split_command(const std::string &s) {
  std::vector<std::string> out;
  std::string cur;
  bool in_tok = false;
  char q = 0;
  for (size_t i = 0; i < s.size(); ++i) {
    char c = s[i];
    if (q) {
      if (c == q) q = 0;
      else if (c == '\\' && q == '"' && i + 1 < s.size() && (s[i + 1] == '"' || s[i + 1] == '\\')) cur.push_back(s[++i]);
      else cur.push_back(c);
    } else if (c == '"' || c == '\'') {
      q = c;
      in_tok = true;
    } else if (std::isspace(static_cast<unsigned char>(c))) {
      if (in_tok) { out.push_back(cur); cur.clear(); in_tok = false; }
    } else {
      // En Windows la barra invertida es separador de rutas: solo se escapa en Linux.
#ifndef _WIN32
      if (c == '\\' && i + 1 < s.size()) c = s[++i];
#endif
      cur.push_back(c);
      in_tok = true;
    }
  }
  if (in_tok) out.push_back(cur);
  return out;
}

inline std::string html_escape(const std::string &s) {
  std::string o;
  for (char c : s) {
    switch (c) {
      case '&': o += "&amp;"; break;
      case '<': o += "&lt;"; break;
      case '>': o += "&gt;"; break;
      case '"': o += "&quot;"; break;
      default: o.push_back(c);
    }
  }
  return o;
}

// Escapa texto para meterlo en una cadena JS entre comillas simples.
inline std::string js_escape(const std::string &s) {
  std::string o;
  for (char c : s) {
    if (c == '\\' || c == '\'') { o.push_back('\\'); o.push_back(c); }
    else if (c == '\n') o += "\\n";
    else if (c == '\r') {}
    else if (c == '<') o += "\\x3c";
    else o.push_back(c);
  }
  return o;
}

// Últimas `max_bytes` del texto, empezando en un salto de línea si es posible.
inline std::string tail_text(const std::string &s, size_t max_bytes) {
  if (s.size() <= max_bytes) return s;
  std::string t = s.substr(s.size() - max_bytes);
  auto nl = t.find('\n');
  if (nl != std::string::npos && nl + 1 < t.size()) t = t.substr(nl + 1);
  return t;
}

// ------------------------------------------------------------ plan de arranque

struct Plan {
  bool demo = false;
  std::string url;
  bool autostart = false;  // lanzar server/run.sh|bat junto al binario
};

inline bool is_loopback_host(const std::string &h) {
  return h == "127.0.0.1" || h == "localhost" || h == "::1";
}

// Decide el modo: demo solo si mode=demo; si no, real (url por defecto 127.0.0.1:3000).
// El servidor se autoarranca solo si no hay --server, la URL es local y existe run.sh/run.bat.
inline Plan make_plan(const Options &o, bool run_script_exists) {
  Plan p;
  if (o.mode == "demo") { p.demo = true; return p; }
  p.url = o.url.empty() ? "http://127.0.0.1:3000" : o.url;
  auto u = parse_url(p.url);
  p.autostart = o.server_cmd.empty() && !o.no_server && run_script_exists && u && is_loopback_host(u->host);
  return p;
}

}  // namespace cb
