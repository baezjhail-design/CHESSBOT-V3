// Suaviza la posición del imán entre mensajes del robot (llegan cada ~50 ms) para que el trazado y la pieza
// se deslicen a la frecuencia de la pantalla. Escribe directamente en el DOM de quien se suscribe: no repinta React.
export interface Pt {
  x: number;
  y: number;
}
export interface Glider {
  subscribe(fn: (p: Pt) => void): () => void;
  push(target: Pt | null): void;
  dispose(): void;
}

const TAU_MS = 70;

export function createGlider(): Glider {
  const listeners = new Set<(p: Pt) => void>();
  let pos: Pt | null = null;
  let target: Pt | null = null;
  let raf = 0;
  let last = 0;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const emit = () => {
    if (pos) for (const fn of listeners) fn(pos);
  };
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const frame = (now: number) => {
    raf = 0;
    if (!pos || !target) return;
    const dt = Math.min(now - last, 64);
    last = now;
    const k = 1 - Math.exp(-dt / TAU_MS);
    const dx = target.x - pos.x;
    const dy = target.y - pos.y;
    if (Math.hypot(dx, dy) < 0.25) pos = { ...target };
    else pos = { x: pos.x + dx * k, y: pos.y + dy * k };
    emit();
    if (pos.x !== target.x || pos.y !== target.y) raf = requestAnimationFrame(frame);
  };

  return {
    subscribe(fn) {
      listeners.add(fn);
      if (pos) fn(pos);
      return () => void listeners.delete(fn);
    },
    push(next) {
      if (!next) {
        stop();
        pos = null;
        target = null;
        return;
      }
      target = next;
      if (!pos || reduced) {
        pos = { ...next };
        stop();
        emit();
        return;
      }
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    },
    dispose() {
      stop();
      listeners.clear();
    },
  };
}
