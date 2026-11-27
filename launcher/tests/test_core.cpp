// Pruebas de la lógica pura del launcher (sin pantalla). Salida distinta de 0 si algo falla.
#include <cstdio>
#include <fstream>

#include "core.hpp"

static int g_fail = 0, g_n = 0;
#define CHECK(c)                                                          \
  do {                                                                    \
    ++g_n;                                                                \
    if (!(c)) { ++g_fail; std::printf("FALLO %s:%d  %s\n", __FILE__, __LINE__, #c); } \
  } while (0)

using namespace cb;

static void test_args() {
  auto r = parse_args({});
  CHECK(r.error.empty() && r.opts.url.empty() && r.opts.mode.empty() && !r.opts.windowed && r.opts.width == 1280);
  r = parse_args({"--url", "http://pi:3000", "--hide-cursor", "--windowed", "--width=900", "--height", "600"});
  CHECK(r.error.empty() && r.opts.url == "http://pi:3000" && r.opts.hide_cursor && r.opts.windowed);
  CHECK(r.opts.width == 900 && r.opts.height == 600 && r.opts.mode == "real");
  r = parse_args({"--server", "node app.js --port 3000", "--url=http://127.0.0.1:3000"});
  CHECK(r.error.empty() && r.opts.server_cmd == "node app.js --port 3000");
  CHECK(parse_args({"--demo"}).opts.mode == "demo");
  CHECK(parse_args({"--mode", "demo"}).opts.mode == "demo");
  CHECK(!parse_args({"--mode", "otro"}).error.empty());
  CHECK(parse_args({"--no-server"}).opts.no_server);
  CHECK(parse_args({"--health", "/ok"}).opts.health == "/ok");
  CHECK(!parse_args({"--nope"}).error.empty());
  CHECK(!parse_args({"--url"}).error.empty());
  CHECK(!parse_args({"--width", "abc"}).error.empty());
  CHECK(!parse_args({"--width", "5"}).error.empty());
  CHECK(parse_args({"--help"}).opts.help && parse_args({"--version"}).opts.version);
  r = parse_args({"--ui", "/a", "--ui-dir", "/b", "--log", "/l", "--devtools", "--gpu"});
  CHECK(r.opts.ui_dir == "/b" && r.opts.log_file == "/l" && r.opts.devtools && r.opts.gpu);
}

static void test_ini() {
  std::vector<std::string> w;
  Options base;
  auto ini = parse_ini("\xEF\xBB\xBF# comentario\n[seccion]\nMode = demo\nurl=\"http://pi:3000\"\n"
                       "fullscreen = false\nhide_cursor=yes\nwidth=900\nheight=abc\n; otro\n"
                       "colorin=1\nbasura sin igual\ndevtools=quizas\nhealth=/salud\n");
  apply_ini(base, ini, w);
  CHECK(base.mode == "demo" && base.url == "http://pi:3000" && base.windowed && base.hide_cursor);
  CHECK(base.width == 900 && base.height == 800);  // height inválido: se conserva el valor por defecto
  CHECK(!base.devtools && base.health == "/salud");
  CHECK(w.size() == 4);  // height, colorin, línea sin igual, devtools
  bool unk = false, bad = false;
  for (auto &m : w) { unk |= m.find("desconocida") != std::string::npos; bad |= m.find("inválido") != std::string::npos; }
  CHECK(unk && bad);
  // Comentarios al final de línea; '#' dentro de un valor sin espacio previo se conserva.
  w.clear();
  Options oc;
  apply_ini(oc, parse_ini("mode=demo   # simulador\nurl=http://h:1/#/x ; nota\nhide_cursor=true\t# si\n"), w);
  CHECK(oc.mode == "demo" && oc.url == "http://h:1/#/x" && oc.hide_cursor && w.empty());
  // Mal ini: nunca rompe.
  w.clear();
  Options o2;
  apply_ini(o2, parse_ini("=\n===\nmode=\nfullscreen=\n\x01\x02\n"), w);
  CHECK(o2.mode.empty() && !o2.windowed);
  // Precedencia: CLI > ini > valores por defecto.
  Options ini_o;
  w.clear();
  apply_ini(ini_o, parse_ini("mode=demo\nwidth=900\nurl=http://ini:1\nfullscreen=false\n"), w);
  auto r = parse_args({"--url", "http://cli:2", "--fullscreen", "--height", "500"}, ini_o);
  CHECK(r.opts.url == "http://cli:2");              // CLI sobre ini
  CHECK(r.opts.mode == "real");                     // --url en CLI anula mode=demo del ini
  CHECK(!r.opts.windowed);                          // --fullscreen anula fullscreen=false
  CHECK(r.opts.width == 900 && r.opts.height == 500);  // ini sobre defecto; CLI sobre ini
  r = parse_args({}, ini_o);
  CHECK(r.opts.mode == "demo" && r.opts.windowed && r.opts.url == "http://ini:1");
  CHECK(parse_args({"--mode", "demo"}, Options()).opts.mode == "demo");
}

static void test_plan() {
  Options o;
  Plan p = make_plan(o, false);
  CHECK(!p.demo && p.url == "http://127.0.0.1:3000" && !p.autostart);  // sin nada: real
  p = make_plan(o, true);
  CHECK(p.autostart);                                  // existe server/run.*
  o.no_server = true;
  CHECK(!make_plan(o, true).autostart);
  o = Options();
  o.url = "http://tablero.local:3000";
  CHECK(!make_plan(o, true).autostart);                // remoto: no se autoarranca
  o = Options();
  o.server_cmd = "x";
  CHECK(!make_plan(o, true).autostart);                // ya hay --server
  o = Options();
  o.mode = "demo";
  o.url = "http://x:1";
  p = make_plan(o, true);
  CHECK(p.demo && !p.autostart && p.url.empty());      // demo no toca red ni backend
}

static void test_urls() {
  auto u = parse_url("http://127.0.0.1:3000/api?x=1#h");
  CHECK(u && u->host == "127.0.0.1" && u->port == 3000 && u->path == "/api?x=1");
  u = parse_url("https://tablero.local");
  CHECK(u && u->port == 443 && u->path == "/");
  u = parse_url("http://[::1]:8080/");
  CHECK(u && u->host == "::1" && u->port == 8080);
  CHECK(!parse_url("ftp://x"));
  CHECK(!parse_url("javascript:alert(1)"));
  CHECK(!parse_url("http://u:p@host/"));
  CHECK(!parse_url("http://host:99999/"));
  CHECK(origin_of("HTTP://Pi.Local:80/x") == "http://pi.local:80");
  std::string o = origin_of("http://127.0.0.1:3000/#/game");
  CHECK(navigation_allowed("http://127.0.0.1:3000/assets/a.js", o));
  CHECK(navigation_allowed("http://127.0.0.1:3000/#/x", o));
  CHECK(!navigation_allowed("http://127.0.0.1:3001/", o));
  CHECK(!navigation_allowed("https://127.0.0.1:3000/", o));
  CHECK(!navigation_allowed("http://evil.example/", o));
  CHECK(!navigation_allowed("file:///etc/passwd", o));
  CHECK(!navigation_allowed("http://127.0.0.1:3000@evil.example/", o));
  CHECK(navigation_allowed("about:blank", o));
  CHECK(navigation_allowed("data:text/html;charset=utf-8,<p>", o));
  CHECK(!navigation_allowed("data:application/javascript,1", o));
  CHECK(url_join("http://a:1/", "/api/v1/status") == "http://a:1/api/v1/status");
}

static void test_mime() {
  CHECK(mime_for("a.js").rfind("text/javascript", 0) == 0);
  CHECK(mime_for("a.CSS").rfind("text/css", 0) == 0);
  CHECK(mime_for("x/y.svg") == "image/svg+xml");
  CHECK(mime_for("f.woff2") == "font/woff2");
  CHECK(mime_for("d.json").rfind("application/json", 0) == 0);
  CHECK(mime_for("i.png") == "image/png");
  CHECK(mime_for("i.html").rfind("text/html", 0) == 0);
  CHECK(mime_for("sin_ext") == "application/octet-stream");
}

static void touch(const std::filesystem::path &p, const std::string &c = "x") {
  std::filesystem::create_directories(p.parent_path());
  std::ofstream(p, std::ios::binary) << c;
}

static void test_paths() {
  namespace fs = std::filesystem;
  int salt = 0;
  fs::path tmp = fs::temp_directory_path() / ("cbtest_" + std::to_string(reinterpret_cast<size_t>(&salt)));
  fs::remove_all(tmp);
  fs::path root = tmp / "ui";
  touch(root / "index.html", "<html>");
  touch(root / "assets" / "app-1a2b.js", "js");
  touch(root / "sub dir" / "f.txt", "t");
  touch(tmp / "secreto.txt", "no");  // fuera de la raíz

  auto rel = [&](const std::optional<fs::path> &p) {
    return p ? fs::relative(*p, fs::canonical(root)).generic_string() : std::string("<nada>");
  };
  CHECK(rel(resolve_safe(root, "/")) == "index.html");
  CHECK(rel(resolve_safe(root, "/index.html")) == "index.html");
  CHECK(rel(resolve_safe(root, "/assets/app-1a2b.js?v=1")) == "assets/app-1a2b.js");
  CHECK(rel(resolve_safe(root, "/sub%20dir/f.txt")) == "sub dir/f.txt");
  CHECK(rel(resolve_safe(root, "/assets/")) == "<nada>");  // carpeta sin index.html
  CHECK(rel(resolve_safe(root, "/./assets//app-1a2b.js")) == "assets/app-1a2b.js");
  // Ataques: ninguno debe resolver.
  CHECK(!resolve_safe(root, "/../secreto.txt"));
  CHECK(!resolve_safe(root, "/assets/../../secreto.txt"));
  CHECK(!resolve_safe(root, "/%2e%2e/secreto.txt"));
  CHECK(!resolve_safe(root, "/%2E%2E%2Fsecreto.txt") );
  CHECK(!resolve_safe(root, "/..%2fsecreto.txt"));
  CHECK(!resolve_safe(root, "/assets\\..\\..\\secreto.txt"));
  CHECK(!resolve_safe(root, "/etc/passwd"));
  CHECK(!resolve_safe(root, (tmp / "secreto.txt").generic_string()));  // ruta absoluta sin "/" inicial válida
  CHECK(!resolve_safe(root, "secreto.txt"));
  CHECK(!resolve_safe(root, ""));
  CHECK(!resolve_safe(root, "/index.html%00.png"));
  CHECK(!resolve_safe(root, "/%zz"));
  CHECK(!resolve_safe(root, "/%4"));
  CHECK(!resolve_safe(root, "/C:/Windows/win.ini"));
  CHECK(!resolve_safe(root, "//etc/passwd"));
#ifndef _WIN32
  fs::create_directory_symlink(tmp, root / "escape");
  fs::create_symlink(tmp / "secreto.txt", root / "link.txt");
  CHECK(!resolve_safe(root, "/escape/secreto.txt"));
  CHECK(!resolve_safe(root, "/link.txt"));
#endif
  fs::remove_all(tmp);
}

static void test_http() {
  auto r = parse_request_line("GET /a/b.js?x=1 HTTP/1.1");
  CHECK(r && r->method == "GET" && r->target == "/a/b.js?x=1");
  CHECK(!parse_request_line("GET"));
  CHECK(!parse_request_line("GET /x"));
  CHECK(!parse_request_line("GET /x FTP/1.0"));
  CHECK(!parse_request_line("  /x HTTP/1.1"));
  auto g = parse_range("bytes=0-99", 1000);
  CHECK(g && g->begin == 0 && g->end == 99);
  g = parse_range("bytes=900-", 1000);
  CHECK(g && g->begin == 900 && g->end == 999);
  g = parse_range("bytes=-100", 1000);
  CHECK(g && g->begin == 900 && g->end == 999);
  g = parse_range("bytes=10-5000", 1000);
  CHECK(g && g->end == 999);
  CHECK(!parse_range("bytes=1000-", 1000));
  CHECK(!parse_range("bytes=5-1", 1000));
  CHECK(!parse_range("bytes=0-1,5-6", 1000));
  CHECK(!parse_range("items=0-1", 1000));
  CHECK(!parse_range("bytes=a-b", 1000));
  CHECK(!parse_range("bytes=0-1", 0));
}

static void test_misc() {
  auto v = split_command("node \"mi app.js\" --port 3000 'a b'");
  CHECK(v.size() == 5 && v[1] == "mi app.js" && v[4] == "a b");
  CHECK(split_command("   ").empty());
  CHECK(split_command("x \"\"").size() == 2);
  CHECK(html_escape("<a href=\"x\">&</a>") == "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  CHECK(js_escape("a'b\\c\n<") == "a\\'b\\\\c\\n\\x3c");
  CHECK(tail_text("abc", 10) == "abc");
  CHECK(tail_text("l1\nl2\nl3\n", 6) == "l3\n");
  auto d = percent_decode("a%20b%2Fc");
  CHECK(d && *d == "a b/c");
  CHECK(!percent_decode("%"));
  CHECK(!percent_decode("%00"));
}

int main() {
  test_args();
  test_ini();
  test_plan();
  test_urls();
  test_mime();
  test_paths();
  test_http();
  test_misc();
  std::printf("%d comprobaciones, %d fallos\n", g_n, g_fail);
  return g_fail ? 1 : 0;
}
