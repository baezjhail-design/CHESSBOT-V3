import { useEffect, useState } from 'react';
import { useGame } from '../state/game-store';
import type { Color } from '../types/game';

export interface ClockView {
  w: number | null;
  b: number | null;
  running: 'w' | 'b' | null;
}

const STOPPED_PHASES: ReadonlySet<string> = new Set(['PAUSED', 'GAME_OVER', 'RECOVERY_REQUIRED']);

/**
 * Cuánto falta para que el texto del reloj cambie (ver `formatClock`). Así el reloj se despierta una vez por segundo
 * mientras queda tiempo y solo diez veces por segundo en los últimos diez, en vez de diez veces siempre.
 */
export function nextClockDelay(msLeft: number): number {
  if (msLeft >= 10_000) return Math.max(16, (msLeft % 1000 || 1000) + 1);
  // Por debajo de diez segundos se muestran décimas, que redondean en los cortes de x,x5.
  return Math.max(16, ((msLeft + 50) % 100 || 100) + 1);
}

/**
 * Reloj local de un jugador, entre snapshots. El servidor sigue siendo la fuente de verdad.
 * Solo el componente que lo muestra se repinta: antes cada décima de segundo repintaba toda la pantalla de la partida.
 */
export function useLiveClock(color: Color): number | null {
  const snapshot = useGame((s) => s.snapshot);
  const snapshotAt = useGame((s) => s.snapshotAt);
  const [now, setNow] = useState(() => Date.now());
  const base = snapshot ? snapshot.clocks[color] : null;
  const live = snapshot !== null && base !== null && snapshot.clocks.running === color && !STOPPED_PHASES.has(snapshot.phase);

  useEffect(() => {
    if (!live || base === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const left = base - Math.max(0, t - snapshotAt);
      if (left > 0) timer = setTimeout(tick, nextClockDelay(left));
    };
    tick();
    return () => clearTimeout(timer);
  }, [live, base, snapshotAt]);

  if (base === null) return null;
  return live ? Math.max(0, base - Math.max(0, now - snapshotAt)) : base;
}

export function formatClock(ms: number | null): string {
  if (ms === null) return '—';
  const total = Math.max(0, ms);
  if (total < 10_000) return `0:${(total / 1000).toFixed(1).padStart(4, '0')}`;
  const seconds = Math.ceil(total / 1000);
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
