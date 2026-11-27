// ChessBot launcher - ventana nativa a pantalla completa con webview (sin navegador ni terminal).
// Lógica pura: core.hpp | servidor estático y sondeo: net.hpp | proceso hijo: proc.hpp
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <thread>

#include "core.hpp"
#include "log.hpp"
#include "net.hpp"
#include "pages.hpp"
#include "proc.hpp"

#include "webview/webview.h"

#ifdef _WIN32
#include <windows.h>
#else
#include <fcntl.h>
#include <glib-unix.h>
#include <sys/file.h>
#include <unistd.h>
#endif

using namespace cb;

namespace {

std::atomic<bool> g_stop{false};
std::atomic<bool> g_reload{false};  // la navegación principal falló: volver a esperar
std::string g_origin;               // único origen al que se permite navegar

const char *kHelp =
    "ChessBot launcher " CHESSBOT_VERSION "\n"
    "Ventana nativa a pantalla completa para la interfaz de ChessBot.\n\n"
    "Uso: chessbot [opciones]\n\n"
    "Modos (por defecto: real, contra http://127.0.0.1:3000):\n"
    "  --url URL              Muestra URL (p. ej. http://tablero.local:3000) con la API real.\n"
    "                         También se lee de la variable CHESSBOT_URL.\n"
    "  --server \"CMD ARGS\"    Arranca CMD, espera a URL + health (máx. 30 s) y mata a CMD al cerrar.\n"
    "                         Sin --server, si existe server/run.sh (run.bat) junto al binario\n"
    "                         y la URL es local, se arranca solo (--no-server lo evita).\n"
    "  --demo, --mode demo    Simulador interno: sirve ui/ en 127.0.0.1, sin red ni robot.\n\n"
    "Opciones (mandan sobre chessbot.ini):\n"
    "  --config FILE          Archivo ini (por defecto chessbot.ini junto al binario).\n"
    "  --health RUTA          Ruta de salud del servidor (/api/v1/status).\n"
    "  --ui-dir DIR, --ui DIR Carpeta de la interfaz (por defecto ui/ junto al binario).\n"
    "  --windowed, --fullscreen  Ventana normal / pantalla completa (por defecto).\n"
    "  --width N, --height N  Tamaño de la ventana con --windowed (1280x800).\n"
    "  --hide-cursor          Oculta el cursor (pantallas táctiles de kiosco).\n"
    "  --gpu                  No tocar la configuración gráfica (WEBKIT_*, aceleración).\n"
    "  --devtools             Herramientas de desarrollo (solo para depurar).\n"
    "  --log FILE             Archivo de registro (por defecto, carpeta de estado del usuario).\n"
    "  --help, --version\n\n"
    "Salir: Ctrl+Shift+Q (o SIGTERM/SIGINT en Linux).\n";

fs::path exe_dir() {
#ifdef _WIN32
  char b[MAX_PATH];
  DWORD n = GetModuleFileNameA(nullptr, b, MAX_PATH);
  return fs::path(std::string(b, n)).parent_path();
#else
  std::error_code ec;
  fs::path p = fs::read_symlink("/proc/self/exe", ec);
  return ec ? fs::path(".") : p.parent_path();
#endif
}

// Un solo ejemplar: flock en Linux, mutex con nombre en Windows.
bool single_instance() {
#ifdef _WIN32
  HANDLE m = CreateMutexA(nullptr, TRUE, "Local\\ChessBotLauncher");
  return !(m && GetLastError() == ERROR_ALREADY_EXISTS);
#else
  std::error_code ec;
  fs::create_directories(state_dir(), ec);
  int fd = open((state_dir() / "launcher.lock").c_str(), O_RDWR | O_CREAT | O_CLOEXEC, 0644);
  if (fd < 0) return true;  // sin candado: mejor arrancar que no hacerlo
  return flock(fd, LOCK_EX | LOCK_NB) == 0;  // el fd queda abierto hasta salir
#endif
}

std::string read_file(const fs::path &p) {
  std::ifstream f(p, std::ios::binary);
  std::stringstream ss;
  ss << f.rdbuf();
  return ss.str();
}

// Guion que se ejecuta antes de la página: fuente de datos + endurecimiento de kiosco.
std::string init_script(const char *source, bool hide_cursor) {
  std::string js = "window.__CHESSBOT_SOURCE__='";
  js += source;
  js += "';\n";
  js += R"JS((function(){
  var css = 'html{touch-action:pan-x pan-y}';
  CURSOR_CSS
  function addStyle(){ var s=document.createElement('style'); s.textContent=css;
    (document.head||document.documentElement).appendChild(s); }
  if (document.documentElement) addStyle(); else document.addEventListener('DOMContentLoaded', addStyle);
  var on=function(t,f,o){ window.addEventListener(t,f,o); };
  on('contextmenu', function(e){ e.preventDefault(); }, true);
  on('wheel', function(e){ if (e.ctrlKey) e.preventDefault(); }, {capture:true, passive:false});
  ['gesturestart','gesturechange','gestureend'].forEach(function(t){
    on(t, function(e){ e.preventDefault(); }, true); });
  on('keydown', function(e){
    var k = (e.key||'').toLowerCase();
    if (e.ctrlKey && e.shiftKey && k==='q') { e.preventDefault(); if (window.__cbquit) window.__cbquit(); return; }
    if ((e.ctrlKey||e.metaKey) && (k==='+'||k==='-'||k==='='||k==='_'||k==='0')) e.preventDefault();
  }, true);
  window.open = function(){ return null; };
  on('click', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && a.origin && a.origin !== location.origin && a.protocol.indexOf('http')===0) e.preventDefault();
  }, true);
})();)JS";
  const std::string tag = "CURSOR_CSS";
  js.replace(js.find(tag), tag.size(), hide_cursor ? "css += '*{cursor:none!important}';" : "");
  return js;
}

// Mensaje de salida antes de tener ventana: stderr es lo único útil en consola.
int fail(const std::string &msg, int code) {
  logf("error: %s", msg.c_str());
  std::fprintf(stderr, "chessbot: %s\n", msg.c_str());
  return code;
}

#ifdef _WIN32
// ---- Windows: manejadores COM mínimos para WebView2 -----------------------------------

template <class I, class A>
struct Handler final : I {
  std::function<void(ICoreWebView2 *, A *)> fn;
  LONG ref = 1;
  explicit Handler(std::function<void(ICoreWebView2 *, A *)> f) : fn(std::move(f)) {}
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID r, void **o) override {
    if (IsEqualIID(r, IID_IUnknown)) {  // WebView2 solo usa AddRef/Release
      *o = this;
      AddRef();
      return S_OK;
    }
    *o = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&ref); }
  ULONG STDMETHODCALLTYPE Release() override {
    LONG n = InterlockedDecrement(&ref);
    if (!n) delete this;
    return n;
  }
  HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2 *s, A *a) override { fn(s, a); return S_OK; }
};

std::string narrow(LPWSTR w) {
  if (!w) return "";
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
  std::string s(n > 0 ? n - 1 : 0, '\0');
  if (n > 1) WideCharToMultiByte(CP_UTF8, 0, w, -1, &s[0], n, nullptr, nullptr);
  return s;
}

void enforce_fullscreen(webview::webview &w) {
  HWND hwnd = (HWND)w.window().value();
  MONITORINFO mi{};
  mi.cbSize = sizeof mi;
  GetMonitorInfo(MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY), &mi);
  SetWindowLongPtr(hwnd, GWL_STYLE, WS_POPUP | WS_VISIBLE);
  SetWindowPos(hwnd, HWND_TOP, mi.rcMonitor.left, mi.rcMonitor.top, mi.rcMonitor.right - mi.rcMonitor.left,
               mi.rcMonitor.bottom - mi.rcMonitor.top, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
  ShowWindow(hwnd, SW_SHOW);
  SetForegroundWindow(hwnd);
}

void setup_window(webview::webview &w, const Options &o) {
  HWND hwnd = (HWND)w.window().value();
  if (!o.windowed) {
    MONITORINFO mi{};
    mi.cbSize = sizeof mi;
    GetMonitorInfo(MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY), &mi);
    SetWindowLongPtr(hwnd, GWL_STYLE, WS_POPUP | WS_VISIBLE);
    SetWindowPos(hwnd, HWND_TOP, mi.rcMonitor.left, mi.rcMonitor.top,
                 mi.rcMonitor.right - mi.rcMonitor.left, mi.rcMonitor.bottom - mi.rcMonitor.top,
                 SWP_FRAMECHANGED | SWP_SHOWWINDOW);
  }
  auto *ctl = (ICoreWebView2Controller *)w.browser_controller().value();
  ICoreWebView2 *core = nullptr;
  if (!ctl || FAILED(ctl->get_CoreWebView2(&core)) || !core) return;
  ICoreWebView2Settings *st = nullptr;
  if (SUCCEEDED(core->get_Settings(&st)) && st) {
    st->put_AreDefaultContextMenusEnabled(FALSE);
    st->put_IsZoomControlEnabled(FALSE);
    st->put_AreDevToolsEnabled(o.devtools ? TRUE : FALSE);
    st->put_IsStatusBarEnabled(FALSE);
    st->put_IsBuiltInErrorPageEnabled(FALSE);
    st->Release();
  }
  EventRegistrationToken tok;
  // Navegación solo al origen permitido (y a nuestras pantallas).
  core->add_NavigationStarting(
      new Handler<ICoreWebView2NavigationStartingEventHandler, ICoreWebView2NavigationStartingEventArgs>(
          [](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *a) {
            LPWSTR u = nullptr;
            if (SUCCEEDED(a->get_Uri(&u))) {
              std::string url = narrow(u);
              if (!navigation_allowed(url, g_origin)) { a->put_Cancel(TRUE); logf("navegación bloqueada: %s", url.c_str()); }
              CoTaskMemFree(u);
            }
          }),
      &tok);
  // Ventanas nuevas: siempre bloqueadas.
  core->add_NewWindowRequested(
      new Handler<ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2NewWindowRequestedEventArgs>(
          [](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *a) { a->put_Handled(TRUE); }),
      &tok);
  // Fallo al cargar el origen principal: volver a la pantalla de espera.
  core->add_NavigationCompleted(
      new Handler<ICoreWebView2NavigationCompletedEventHandler, ICoreWebView2NavigationCompletedEventArgs>(
          [](ICoreWebView2 *s, ICoreWebView2NavigationCompletedEventArgs *a) {
            BOOL ok = TRUE;
            a->get_IsSuccess(&ok);
            LPWSTR u = nullptr;
            if (!ok && SUCCEEDED(s->get_Source(&u))) {
              if (origin_of(narrow(u)) == g_origin) g_reload = true;
              CoTaskMemFree(u);
            }
          }),
      &tok);
}

#else
// ---- Linux: GTK3 + WebKit2GTK -----------------------------------------------------------

gboolean on_policy(WebKitWebView *, WebKitPolicyDecision *d, WebKitPolicyDecisionType t, gpointer) {
  if (t == WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) {  // ventanas nuevas: nunca
    webkit_policy_decision_ignore(d);
    return TRUE;
  }
  if (t == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
    auto *nd = WEBKIT_NAVIGATION_POLICY_DECISION(d);
    WebKitNavigationAction *na = webkit_navigation_policy_decision_get_navigation_action(nd);
    const char *u = webkit_uri_request_get_uri(webkit_navigation_action_get_request(na));
    std::string url = u ? u : "";
    if (!navigation_allowed(url, g_origin)) {
      logf("navegación bloqueada: %s", url.c_str());
      webkit_policy_decision_ignore(d);
      return TRUE;
    }
  }
  return FALSE;  // decisión por defecto (permitir)
}

gboolean on_load_failed(WebKitWebView *, WebKitLoadEvent, const char *uri, GError *err, gpointer) {
  if (uri && origin_of(uri) == g_origin) {
    logf("fallo al cargar %s: %s", uri, err ? err->message : "?");
    g_reload = true;
  }
  return TRUE;  // no mostrar la página de error del motor
}

// Propiedad de GObject solo si existe en esta versión de WebKitGTK.
void set_bool(GObject *o, const char *name, gboolean v) {
  if (g_object_class_find_property(G_OBJECT_GET_CLASS(o), name)) g_object_set(o, name, v, nullptr);
}

void enforce_fullscreen(webview::webview &w) {
  auto *win = GTK_WINDOW(w.window().value());
  gtk_window_set_decorated(win, FALSE);
  gtk_window_fullscreen(win);
  gtk_window_present(win);
}

void setup_window(webview::webview &w, const Options &o) {
  auto *win = GTK_WINDOW(w.window().value());
  auto *view = WEBKIT_WEB_VIEW(w.browser_controller().value());

  // Ajustes ligeros: sin WebGL/WebRTC/cámara/notificaciones; audio sin gesto previo.
  WebKitSettings *s = webkit_web_view_get_settings(view);
  GObject *so = G_OBJECT(s);
  set_bool(so, "enable-webgl", FALSE);
  set_bool(so, "enable-webrtc", FALSE);
  // El micrófono hace falta para la entrada por voz (solo audio; la cámara se sigue denegando más abajo).
  set_bool(so, "enable-media-stream", TRUE);
  set_bool(so, "enable-mediasource", TRUE);
  set_bool(so, "enable-offline-web-application-cache", FALSE);
  set_bool(so, "enable-page-cache", FALSE);
  set_bool(so, "enable-html5-database", FALSE);
  set_bool(so, "enable-java", FALSE);
  set_bool(so, "enable-plugins", FALSE);
  set_bool(so, "enable-developer-extras", o.devtools);
  set_bool(so, "media-playback-requires-user-gesture", FALSE);
  set_bool(so, "media-playback-allows-inline", TRUE);
  if (!o.gpu) webkit_settings_set_hardware_acceleration_policy(s, WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER);
  webkit_web_context_set_cache_model(webkit_web_view_get_context(view), WEBKIT_CACHE_MODEL_DOCUMENT_BROWSER);

  g_signal_connect(view, "decide-policy", G_CALLBACK(on_policy), nullptr);
  g_signal_connect(view, "load-failed", G_CALLBACK(on_load_failed), nullptr);
  g_signal_connect(view, "context-menu", G_CALLBACK(+[](WebKitWebView *, WebKitContextMenu *, GdkEvent *, WebKitHitTestResult *, gpointer) -> gboolean { return TRUE; }), nullptr);
  g_signal_connect(view, "show-notification", G_CALLBACK(+[](WebKitWebView *, gpointer, gpointer) -> gboolean { return TRUE; }), nullptr);
  g_signal_connect(view, "permission-request",
                   G_CALLBACK(+[](WebKitWebView *, WebKitPermissionRequest *r, gpointer) -> gboolean {
                     // Solo el micrófono, y sin cámara. Lo demás (geolocalización, cámara, notificaciones) se deniega.
                     if (WEBKIT_IS_USER_MEDIA_PERMISSION_REQUEST(r)) {
                       auto *um = WEBKIT_USER_MEDIA_PERMISSION_REQUEST(r);
                       if (webkit_user_media_permission_is_for_audio_device(um) && !webkit_user_media_permission_is_for_video_device(um)) {
                         webkit_permission_request_allow(r);
                         return TRUE;
                       }
                     }
                     webkit_permission_request_deny(r);
                     return TRUE;
                   }),
                   nullptr);

  // Ctrl+Shift+Q funciona aunque la página no haya cargado.
  g_signal_connect(win, "key-press-event",
                   G_CALLBACK(+[](GtkWidget *, GdkEventKey *e, gpointer p) -> gboolean {
                     const guint m = GDK_CONTROL_MASK | GDK_SHIFT_MASK;
                     if ((e->state & m) == m && (e->keyval == GDK_KEY_Q || e->keyval == GDK_KEY_q)) {
                       static_cast<webview::webview *>(p)->terminate();
                       return TRUE;
                     }
                     return FALSE;
                   }),
                   &w);

  if (o.hide_cursor) {
    g_signal_connect_after(win, "map", G_CALLBACK(+[](GtkWidget *wd, gpointer) {
      GdkWindow *gw = gtk_widget_get_window(wd);
      if (!gw) return;
      GdkCursor *c = gdk_cursor_new_for_display(gdk_window_get_display(gw), GDK_BLANK_CURSOR);
      gdk_window_set_cursor(gw, c);
      g_object_unref(c);
    }), nullptr);
  }

  if (o.windowed) {
    w.set_size(o.width, o.height, WEBVIEW_HINT_NONE);
  } else {
    // Sin bordes y a pantalla completa; el tamaño manual cubre el caso sin gestor de ventanas.
    gtk_window_set_decorated(win, FALSE);
    GdkDisplay *d = gdk_display_get_default();
    GdkMonitor *m = d ? (gdk_display_get_primary_monitor(d) ? gdk_display_get_primary_monitor(d)
                                                              : gdk_display_get_monitor(d, 0))
                      : nullptr;
    GdkRectangle g{0, 0, 1280, 800};
    if (m) gdk_monitor_get_geometry(m, &g);
    w.set_size(g.width, g.height, WEBVIEW_HINT_NONE);
    gtk_window_move(win, g.x, g.y);
    gtk_window_fullscreen(win);
  }
}
#endif

// Muestra una pantalla propia (desde cualquier hilo).
void show_page(webview::webview &w, std::string html) {
  w.dispatch([&w, html = std::move(html)] { w.set_html(html); });
}

void navigate_to(webview::webview &w, const std::string &url) {
  logf("navegando a %s", url.c_str());
  w.dispatch([&w, url] { w.navigate(url); });
}

void sleep_ms(int ms) {
  for (int i = 0; i < ms / 50 && !g_stop; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(50));
}

// Espera a que `url` responda mostrando "no se encontró"; se repite si la carga falla luego.
void wait_for_url(webview::webview &w, const std::string &url, const UrlParts &u) {
  bool shown = false;
  while (!g_stop) {
    if (probe(u, u.path, 500)) {
      g_reload = false;
      navigate_to(w, url);
      while (!g_stop && !g_reload) sleep_ms(500);  // vigila fallos de carga posteriores
      shown = false;
      continue;
    }
    if (!shown) { show_page(w, page_not_found(url)); shown = true; logf("sin respuesta de %s; reintentando", url.c_str()); }
    sleep_ms(3000);
  }
}

// Modo --server: arranca el hijo, espera /api/v1/status y navega.
void run_server_flow(webview::webview &w, Child &child, const Options &o, const std::string &url, const UrlParts &u,
                     const fs::path &child_log, const fs::path &cwd) {
  show_page(w, page_starting());
  std::string err = child.start(o.server_cmd, child_log, cwd);
  if (!err.empty()) {
    logf("servidor: %s", err.c_str());
    show_page(w, page_error("No se pudo iniciar el servidor", err, ""));
    return;
  }
  logf("servidor lanzado: %s", o.server_cmd.c_str());
  std::string status_path = o.health;
  auto t0 = std::chrono::steady_clock::now();
  bool timeout_shown = false;
  while (!g_stop) {
    if (!child.alive()) {
      std::string tail = tail_text(read_file(child_log), 2500);
      logf("el servidor terminó antes de responder");
      show_page(w, page_error("El servidor se detuvo", "El proceso terminó antes de estar listo. Final de su registro:", tail));
      return;
    }
    if (probe(u, status_path, 400)) break;
    if (!timeout_shown && std::chrono::steady_clock::now() - t0 > std::chrono::seconds(30)) {
      timeout_shown = true;
      logf("el servidor no respondió en 30 s");
      show_page(w, page_error("El servidor no responde", "Pasaron 30 s sin respuesta del servidor. Sigo reintentando. Registro:",
                              tail_text(read_file(child_log), 2500)));
    }
    sleep_ms(timeout_shown ? 3000 : 500);
  }
  if (g_stop) return;
  UrlParts root = u;
  root.path = u.path;
  wait_for_url(w, url, root);
}

}  // namespace

int main(int argc, char **argv) {
  std::vector<std::string> args(argv + 1, argv + argc);

  // Precedencia: valores por defecto < chessbot.ini < CHESSBOT_URL < línea de comandos.
  std::string cfg_path = (exe_dir() / "chessbot.ini").string();
  for (size_t i = 0; i + 1 < args.size(); ++i)
    if (args[i] == "--config") cfg_path = args[i + 1];
  for (auto &a : args)
    if (a.rfind("--config=", 0) == 0) cfg_path = a.substr(9);
  Options base;
  std::vector<std::string> warnings;
  std::error_code ec0;
  bool ini_found = fs::is_regular_file(cfg_path, ec0);
  if (ini_found) apply_ini(base, parse_ini(read_file(cfg_path)), warnings);
  const char *envu = std::getenv("CHESSBOT_URL");
  if (envu && *envu) { base.url = envu; base.mode = "real"; }
  ParseResult pr = parse_args(args, base);
  Options &o = pr.opts;

#ifdef _WIN32
  // App GUI: para --help/--version intenta usar la consola desde la que se lanzó.
  if ((o.help || o.version || !pr.error.empty()) && AttachConsole(ATTACH_PARENT_PROCESS)) {
    std::freopen("CONOUT$", "w", stdout);
    std::freopen("CONOUT$", "w", stderr);
  }
#endif
  if (!pr.error.empty()) {
    std::fprintf(stderr, "chessbot: %s\nUsa --help para ver las opciones.\n", pr.error.c_str());
    return 2;
  }
  if (o.help) { std::fputs(kHelp, stdout); return 0; }
  if (o.version) { std::puts("chessbot " CHESSBOT_VERSION); return 0; }

  // A partir de aquí no hay terminal: todo al log.
  fs::path logp = o.log_file.empty() ? state_dir() / "launcher.log" : fs::path(o.log_file);
  if (!log_open(logp)) std::fprintf(stderr, "chessbot: no se pudo abrir el log %s\n", logp.string().c_str());
  logf("=== ChessBot launcher " CHESSBOT_VERSION " ===");
  logf(ini_found ? "configuración: %s" : "sin archivo de configuración (%s)", cfg_path.c_str());
  for (auto &w : warnings) logf("%s", w.c_str());

  if (!single_instance()) {
    logf("ya hay otro ejemplar en ejecución; salgo");
    return 0;
  }

  // ── Voz: la primera apertura descarga Piper y Vosk ella sola ──────────────────
  // Esto se ejecuta ANTES de decidir el modo, así que vale para los cuatro ejecutables:
  // principal de Windows, principal de Linux, y los dos dev-test (que son el mismo binario
  // en modo demo y por tanto no tienen `server/run.sh` que lo haga por ellos).
  //
  // En Windows se lanza `voice/instalar-voces.bat`, que busca el intérprete de Python. En
  // Linux el principal delega en `server/run.sh` (que además arranca el núcleo y la API), y
  // solo cuando ese script NO existe —es decir, en dev-test— se lanza aquí el gestor directo.
  // Así nunca hay dos procesos intentando abrir los puertos 5002 y 5003 a la vez.
  //
  // Child::start no bloquea: CreateProcess/fork vuelven enseguida y el gestor Python instala
  // en segundo plano, así que la interfaz abre igual aunque la descarga tarde minutos o no
  // haya internet. El propio gestor es idempotente (marcador en disco) y su destructor apaga
  // los servidores de voz al cerrar ChessBot, sin dejar procesos huérfanos.
  Child voice;
  {
    std::error_code voice_err;
    const fs::path voice_dir = exe_dir() / "voice";
#ifdef _WIN32
    const fs::path voice_bat = voice_dir / "instalar-voces.bat";
    // CHESSBOT_SKIP_VOICE_INSTALL lo interpreta el gestor Python: así se puede saltar la
    // descarga y seguir arrancando los servicios de voz que ya estén instalados.
    if (fs::is_regular_file(voice_bat, voice_err)) {
      const std::string cmd = "cmd.exe /c \"\"" + voice_bat.string() + "\"\"";
      const std::string err = voice.start(cmd, state_dir() / "voice.log", exe_dir());
      if (!err.empty()) logf("voz: %s", err.c_str());
      else logf("voz: gestor de Piper/Vosk lanzado (%s)", voice_bat.string().c_str());
    }
#else
    const fs::path run_sh = exe_dir() / "server" / "run.sh";
    const fs::path voice_py = voice_dir / "instalar-voces.py";
    if (!fs::is_regular_file(run_sh, voice_err) && fs::is_regular_file(voice_py, voice_err)) {
      const std::string cmd = "python3 '" + voice_py.string() + "' --serve --quiet";
      const std::string err = voice.start(cmd, state_dir() / "voice.log", exe_dir());
      if (!err.empty()) logf("voz: %s", err.c_str());
      else logf("voz: dev-test sin backend; gestor de Piper/Vosk lanzado (%s)", voice_py.string().c_str());
    }
#endif
  }

#ifndef _WIN32
  if (!o.gpu) {  // Raspberry Pi: evita pantallas en blanco con WebKitGTK (ver README)
    setenv("WEBKIT_DISABLE_DMABUF_RENDERER", "1", 0);
    setenv("WEBKIT_DISABLE_COMPOSITING_MODE", "1", 0);
  }
  signal(SIGPIPE, SIG_IGN);
#endif

  // --- modo y destino ---
#ifdef _WIN32
  const fs::path run_script = exe_dir() / "server" / "run.bat";
#else
  const fs::path run_script = exe_dir() / "server" / "run.sh";
#endif
  std::error_code ec1;
  Plan plan = make_plan(o, fs::is_regular_file(run_script, ec1));
  if (plan.autostart) {
#ifdef _WIN32
    o.server_cmd = "cmd.exe /c \"\"" + run_script.string() + "\"\"";
#else
    o.server_cmd = "sh '" + run_script.string() + "'";
#endif
    logf("arrancando el servidor incluido: %s", run_script.string().c_str());
  }
  const fs::path server_cwd = run_script.parent_path();
  const bool in_server_dir = plan.autostart;

  StaticServer server;
  Child child;
  const char *source = plan.demo ? "demo" : "real";
  std::string target;
  UrlParts up;
  fs::path ui = o.ui_dir.empty() ? exe_dir() / "ui" : fs::path(o.ui_dir);
  if (ui.is_relative() && !o.ui_dir.empty() && !fs::exists(ui)) ui = exe_dir() / ui;
  std::string early_error;
  if (plan.demo) {  // simulador: sin red ni backend
    std::error_code ec;
    if (!fs::is_regular_file(ui / "index.html", ec)) {
      early_error = "No se encontró la interfaz en " + ui.string() + " (falta index.html). Usa --ui-dir.";
    } else {
      int port = server.start(ui);
      if (!port) return fail("no se pudo abrir el servidor local", 1);
      target = "http://127.0.0.1:" + std::to_string(port) + "/";
      logf("simulador: sirviendo %s en %s", ui.string().c_str(), target.c_str());
    }
  } else {
    auto u = parse_url(plan.url);
    if (!u) return fail("URL inválida (se espera http://host:puerto/): " + plan.url, 2);
    up = *u;
    target = plan.url;
    logf("modo real: %s%s", target.c_str(), o.server_cmd.empty() ? "" : " (con servidor propio)");
  }
  g_origin = early_error.empty() ? origin_of(target) : "";

  try {
    webview::webview w(o.devtools, nullptr);
    w.set_title("ChessBot");
    w.init(init_script(source, o.hide_cursor));
    w.bind("__cbquit", [&w](const std::string &) -> std::string { w.terminate(); return "null"; });
    setup_window(w, o);
    w.set_html(early_error.empty() ? page_starting() : page_error("Falta la interfaz", early_error, ""));

#ifndef _WIN32
    // Cierre limpio con SIGTERM/SIGINT dentro del bucle principal de GTK.
    auto quit = +[](gpointer p) -> gboolean { static_cast<webview::webview *>(p)->terminate(); return G_SOURCE_REMOVE; };
    g_unix_signal_add(SIGTERM, quit, &w);
    g_unix_signal_add(SIGINT, quit, &w);
#endif

    std::thread worker;
    if (early_error.empty()) {
      worker = std::thread([&] {
        try {
          if (plan.demo) navigate_to(w, target);
          else if (!o.server_cmd.empty()) run_server_flow(w, child, o, target, up, state_dir() / "server.log", in_server_dir ? server_cwd : fs::path());
          else wait_for_url(w, target, up);
        } catch (const std::exception &e) { logf("hilo de arranque: %s", e.what()); }
      });
    }
    // Muchos gestores de ventanas ignoran la pantalla completa pedida antes de que la ventana exista:
    // se reaplica ya mostrada (y una segunda vez por si el gestor tardó en reaccionar).
    std::thread fsWorker;
    if (!o.windowed) {
      fsWorker = std::thread([&] {
        for (int ms : {250, 900, 2500}) {
          sleep_ms(ms == 250 ? 250 : ms == 900 ? 650 : 1600);
          if (g_stop) return;
          w.dispatch([&w] { enforce_fullscreen(w); });
        }
      });
    }
    w.run();
    g_stop = true;
    if (fsWorker.joinable()) fsWorker.join();
    logf("cerrando");
    g_stop = true;
    if (worker.joinable()) worker.join();
  } catch (const std::exception &e) {
    return fail(std::string("no se pudo crear la ventana: ") + e.what(), 1);
  }
  child.kill_tree();
  server.stop();
  logf("fin");
  return 0;
}
