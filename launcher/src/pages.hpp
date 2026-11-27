// ChessBot launcher - pantallas propias (arranque, error, "no se encontró"), sin recursos externos.
#pragma once

#include <string>

#include "core.hpp"

namespace cb {

// Marco común: fondo azul noche, acento cobre, tipografía del sistema.
inline std::string page(const std::string &title, const std::string &body_html, bool busy) {
  std::string h =
      "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\">"
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
      "<title>ChessBot</title><style>"
      ":root{color-scheme:dark}"
      "html,body{height:100%;margin:0;background:#0b1220;color:#dde3ee;"
      "font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;cursor:default}"
      "main{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;"
      "gap:18px;padding:24px;box-sizing:border-box;text-align:center}"
      ".logo{display:grid;grid-template-columns:repeat(2,26px);gap:0}"
      ".logo i{display:block;width:26px;height:26px;background:#dde3ee}"
      ".logo i:nth-child(2),.logo i:nth-child(3){background:#5b77a6}"
      "h1{margin:0;font-size:clamp(22px,4vw,34px);font-weight:600;letter-spacing:.02em}"
      "h1 b{color:#f0a04b;font-weight:600}"
      "p{margin:0;max-width:44em;color:#9aa8bf;font-size:clamp(14px,2vw,18px);line-height:1.5}"
      "code,pre{font-family:ui-monospace,Menlo,Consolas,monospace}"
      "code{color:#f0a04b}"
      "pre{max-width:min(92vw,60em);max-height:38vh;overflow:auto;text-align:left;background:#111a2e;"
      "border:1px solid #1f2b45;border-radius:8px;padding:12px 14px;margin:0;color:#c3cde0;font-size:13px;white-space:pre-wrap}"
      ".bar{width:min(260px,60vw);height:4px;background:#1a2438;border-radius:4px;overflow:hidden;position:relative}"
      ".bar::after{content:'';position:absolute;inset:0 auto 0 0;width:38%;background:#f0a04b;border-radius:4px;"
      "animation:m 1.3s ease-in-out infinite}"
      "@keyframes m{0%{left:-40%}100%{left:102%}}"
      ".hint{font-size:13px;color:#5f6e87}"
      "</style></head><body><main>"
      "<div class=\"logo\"><i></i><i></i><i></i><i></i></div>";
  h += "<h1>" + title + "</h1>" + body_html;
  if (busy) h += "<div class=\"bar\"></div>";
  h += "<p class=\"hint\">Ctrl+Shift+Q para salir</p></main></body></html>";
  return h;
}

inline std::string page_starting() {
  return page("Iniciando <b>ChessBot</b>&hellip;", "<p>Arrancando el servidor, un momento.</p>", true);
}

inline std::string page_not_found(const std::string &url) {
  return page("No se encontr&oacute; el tablero",
              "<p>No hay respuesta de <code>" + html_escape(url) +
                  "</code>.<br>Comprueba que el tablero est&eacute; encendido y en la misma red. "
                  "Reintentando autom&aacute;ticamente cada 3 s&hellip;</p>",
              true);
}

inline std::string page_error(const std::string &headline, const std::string &detail,
                              const std::string &log_tail) {
  std::string b = "<p>" + html_escape(detail) + "</p>";
  if (!log_tail.empty()) b += "<pre>" + html_escape(log_tail) + "</pre>";
  return page(html_escape(headline), b, false);
}

}  // namespace cb
