import { Suspense, lazy, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PieceDefs } from '../features/board/pieces';
import { NewGameScreen } from '../features/game/NewGameScreen';
import { useGame } from '../state/game-store';
import { usePrefs } from '../state/prefs-store';
import { piperReady, usePiperStatus } from '../services/voice/piper';
import { sttReady, useSttStatus } from '../services/voice/stt';
import { applyLook } from '../styles/apply-look';
import { AppShell } from './AppShell';

// Cada pantalla se descarga al visitarla. El navegador de una Raspberry compila menos JavaScript al arrancar.
const GameScreen = lazy(() => import('../features/game/GameScreen').then((m) => ({ default: m.GameScreen })));
const DiagnosticsScreen = lazy(() => import('../features/diagnostics/DiagnosticsScreen').then((m) => ({ default: m.DiagnosticsScreen })));
const SettingsScreen = lazy(() => import('../features/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })));

export function App() {
  const source = usePrefs((s) => s.source);
  const boardTheme = usePrefs((s) => s.boardTheme);
  const accent = usePrefs((s) => s.accent);
  const customAccent = usePrefs((s) => s.customAccent);
  const uiTheme = usePrefs((s) => s.uiTheme);
  const pieceStyle = usePrefs((s) => s.pieceStyle);
  const corners = usePrefs((s) => s.corners);
  const textSize = usePrefs((s) => s.textSize);
  const animations = usePrefs((s) => s.animations);
  const boot = useGame((s) => s.boot);

  // Cada vez que cambia el origen de datos (robot real / simulador) se reconecta desde cero.
  useEffect(() => boot(source), [boot, source]);

  // La primera vez, Piper y Vosk se descargan en segundo plano y pueden estar listos minutos
  // después de abrir la ventana. Sin este sondeo, el verdict negativo quedaba cacheado y el
  // usuario tenía que recargar para que apareciera el micrófono o la voz de los maestros.
  useEffect(() => {
    const revisar = () => {
      if (usePiperStatus.getState().state !== 'ready') void piperReady();
      if (useSttStatus.getState().state !== 'ready') void sttReady();
    };
    revisar();
    const timer = window.setInterval(revisar, 8000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.board = boardTheme;
  }, [boardTheme]);

  useEffect(() => {
    applyLook({ accent, customAccent, uiTheme, pieceStyle, corners, textSize, animations });
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#0d1424');
  }, [accent, customAccent, uiTheme, pieceStyle, corners, textSize, animations]);

  return (
    <HashRouter>
      <PieceDefs />
      <AppShell>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<NewGameScreen />} />
            <Route path="/partida" element={<GameScreen />} />
            <Route path="/diagnostico" element={<DiagnosticsScreen />} />
            <Route path="/ajustes" element={<SettingsScreen />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </HashRouter>
  );
}
