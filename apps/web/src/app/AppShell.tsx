import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Icon, type IconName } from '../components/Icon';
import { StatusDot } from '../components/Ui';
import { useGame } from '../state/game-store';
import { usePrefs } from '../state/prefs-store';
import { AlertStack } from './AlertStack';
import './shell.css';

const NAV: Array<{ to: string; label: string; icon: IconName }> = [
  { to: '/', label: 'Jugar', icon: 'home' },
  { to: '/partida', label: 'Partida', icon: 'board' },
  { to: '/diagnostico', label: 'Diagnóstico', icon: 'pulse' },
  { to: '/ajustes', label: 'Ajustes', icon: 'sliders' },
];

declare global {
  interface Window {
    /** Lo define el ejecutable de pantalla completa: cierra la aplicación. En el navegador no existe. */
    __cbquit?: () => unknown;
  }
}

/** Botón para cerrar Chessbot. Solo existe dentro del ejecutable; pide una segunda pulsación para no cerrar por accidente. */
function QuitButton() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  if (typeof window === 'undefined' || typeof window.__cbquit !== 'function') return null;
  return (
    <button type="button" className={`cb-nav__quit${armed ? ' is-armed' : ''}`} onClick={() => (armed ? void window.__cbquit?.() : setArmed(true))} title="Cerrar Chessbot">
      <Icon name="power" size={22} />
      <span>{armed ? '¿Seguro?' : 'Cerrar'}</span>
    </button>
  );
}

function Mark() {
  return (
    <svg width="34" height="34" viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="var(--surface-2)" />
      <rect x="10" y="10" width="22" height="22" fill="var(--sq-light)" />
      <rect x="32" y="32" width="22" height="22" fill="var(--sq-light)" />
      <rect x="32" y="10" width="22" height="22" fill="var(--sq-dark)" />
      <rect x="10" y="32" width="22" height="22" fill="var(--sq-dark)" />
      <circle cx="32" cy="32" r="9" fill="var(--magnet)" stroke="var(--bg)" strokeWidth="3" />
    </svg>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const connection = useGame((s) => s.connection);
  const snapshot = useGame((s) => s.snapshot);
  const source = usePrefs((s) => s.source);
  const inGame = snapshot !== null && snapshot.phase !== 'IDLE' && snapshot.phase !== 'GAME_OVER';
  const label = connection === 'online' ? (source === 'demo' ? 'Simulador' : 'Conectado') : connection === 'offline' ? 'Sin conexión' : 'Conectando';
  const dot = connection === 'online' ? 'online' : connection === 'offline' ? 'offline' : 'busy';

  return (
    <div className="cb-shell">
      <nav className="cb-nav" aria-label="Principal">
        <div className="cb-nav__brand" aria-label="ChessBot">
          <Mark />
        </div>
        <ul className="cb-nav__list">
          {NAV.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.to === '/'} className={({ isActive }) => `cb-nav__link${isActive ? ' is-active' : ''}`}>
                <Icon name={item.icon} size={22} />
                <span>{item.label}</span>
                {item.to === '/partida' && inGame && <i className="cb-nav__live" aria-label="Partida en curso" />}
              </NavLink>
            </li>
          ))}
        </ul>
        <QuitButton />
        <div className="cb-nav__status" title={`Estado: ${label}`}>
          <StatusDot state={dot} />
          <span>{label}</span>
        </div>
      </nav>
      <main className="cb-main">
        <AlertStack />
        {children}
      </main>
    </div>
  );
}
