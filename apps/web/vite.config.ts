import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const API = process.env.VITE_API_URL ?? 'http://localhost:3000';

// El navegador solo habla con la API (HTTP + WebSocket). Nunca con MQTT ni con las ESP32.
const proxy = {
  '/api': { target: API, changeOrigin: true },
  '/ws': { target: API.replace(/^http/, 'ws'), ws: true },
  // Voz de los maestros (Piper, scripts/tts) y reconocimiento de órdenes (Vosk, scripts/stt).
  // Ambos son servicios locales de la misma máquina: no son la API ni el hardware. Antes faltaba
  // `/stt` aquí, así que el micrófono funcionaba en el ejecutable pero no en modo desarrollo.
  '/tts': { target: process.env.TTS_URL ?? 'http://127.0.0.1:5002', changeOrigin: true },
  '/stt': { target: process.env.STT_URL ?? 'http://127.0.0.1:5003', changeOrigin: true },
};

export default defineConfig({
  plugins: [react()],
  build: {
    // Navegadores de hace años (Chromium de Raspberry Pi OS incluido) ya entienden ES2022: no hace falta transformar nada.
    target: 'es2022',
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 400,
    // El entorno de build usa un binario de papelera (safe-delete) que se cuelga al vaciar dist/;
    // lo vaciamos a mano con `rm -rf` antes de compilar en lugar de dejar que Vite lo intente.
    emptyOutDir: false,
    rollupOptions: {
      output: {
        // React casi nunca cambia: en su propio archivo se descarga y compila una sola vez.
        manualChunks: (id) => {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/(chess\.js)\//.test(id)) return 'chess';
          return undefined;
        },
      },
    },
  },
  server: { port: 5173, proxy },
  // `vite preview` sirve la versión compilada (la que debe usarse en la Raspberry) con el mismo proxy a la API.
  preview: { port: 5173, proxy },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
