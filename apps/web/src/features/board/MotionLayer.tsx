import { useLayoutEffect, useRef } from 'react';
import type { Color, PieceType } from '../../types/game';
import type { Glider, Pt } from './glide';
import { SQ } from './geometry';
import { PieceGlyph } from './pieces';

const PIECE_PAD = 2;

export type Phase = 'seeking' | 'carrying' | 'returning';

interface Located {
  /** Índice del tramo en el que está el imán. */
  index: number;
  /** Dirección del tramo (radianes, 0 = hacia la derecha de la pantalla). */
  angle: number;
}

/** Ubica el punto en la ruta sin retroceder: tramo más cercano a partir del último en el que estuvo. */
function locate(route: Pt[], p: Pt, from: number): Located {
  let index = from;
  let best = Infinity;
  for (let i = from; i < route.length - 1; i++) {
    const a = route[i]!;
    const b = route[i + 1]!;
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
    const d = Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
    if (d < best - 0.5) {
      best = d;
      index = i;
    }
  }
  const a = route[index]!;
  const b = route[index + 1] ?? a;
  return { index, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

const pts = (list: Pt[]): string => list.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');

/** Trazado bajo las piezas: lo recorrido queda sólido y lo que falta avanza con puntos hacia el destino. */
export function MotionUnder({ glider, route, phase }: { glider: Glider; route: Pt[]; phase: Phase }) {
  const glow = useRef<SVGPolylineElement>(null);
  const done = useRef<SVGPolylineElement>(null);
  const ahead = useRef<SVGPolylineElement>(null);
  const halo = useRef<SVGCircleElement>(null);

  useLayoutEffect(() => {
    let at = 0;
    return glider.subscribe((p) => {
      at = locate(route, p, at).index;
      const passed = pts([...route.slice(0, at + 1), p]);
      glow.current?.setAttribute('points', passed);
      done.current?.setAttribute('points', passed);
      ahead.current?.setAttribute('points', pts([p, ...route.slice(at + 1)]));
      halo.current?.setAttribute('transform', `translate(${p.x} ${p.y})`);
    });
  }, [glider, route]);

  return (
    <g className={`cb-motion cb-motion--${phase}`}>
      <polyline ref={glow} className="cb-trace-glow" />
      <polyline ref={done} className="cb-trace-done" />
      <polyline ref={ahead} className="cb-trace-ahead" />
      <circle ref={halo} r={SQ * 0.9} fill="url(#cb-magnet-glow)" className="cb-magnet-glow" />
    </g>
  );
}

interface CarriedPiece {
  color: Color;
  type: PieceType;
}

/** Pieza que viaja, imán y flecha de rumbo, por encima de las piezas. */
export function MotionOver({ glider, route, carried, magnetOn }: { glider: Glider; route: Pt[]; carried: CarriedPiece | null; magnetOn: boolean }) {
  const piece = useRef<SVGGElement>(null);
  const magnet = useRef<SVGGElement>(null);
  const arrow = useRef<SVGGElement>(null);

  useLayoutEffect(() => {
    let at = 0;
    let last: Pt | null = null;
    // Rumbo = dirección real del movimiento (del punto anterior al actual), suavizada solo para no temblar.
    // Si el imán está quieto, la flecha conserva el último rumbo y se oculta.
    let heading: number | null = null;
    let moving = false;
    return glider.subscribe((p) => {
      const loc = locate(route, p, at);
      at = loc.index;
      if (last) {
        const dx = p.x - last.x;
        const dy = p.y - last.y;
        const dist = Math.hypot(dx, dy);
        moving = dist > 0.01;
        if (moving) {
          const target = Math.atan2(dy, dx);
          if (heading === null) heading = target;
          else {
            let diff = target - heading;
            while (diff > Math.PI) diff -= 2 * Math.PI;
            while (diff < -Math.PI) diff += 2 * Math.PI;
            heading += diff * 0.5;
          }
        }
      }
      if (heading === null) heading = loc.angle;
      last = p;
      piece.current?.setAttribute('transform', `translate(${p.x - SQ / 2} ${p.y - SQ / 2})`);
      magnet.current?.setAttribute('transform', `translate(${p.x} ${p.y})`);
      arrow.current?.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${(heading * 180) / Math.PI})`);
      arrow.current?.setAttribute('opacity', moving ? '1' : '0');
    });
  }, [glider, route]);

  return (
    <>
      {carried && (
        <g ref={piece}>
          <PieceGlyph color={carried.color} type={carried.type} x={PIECE_PAD} y={PIECE_PAD} size={SQ - PIECE_PAD * 2} className="cb-piece--carried" />
        </g>
      )}
      <g ref={arrow} className="cb-heading">
        <path d="M19 -7 L28 0 L19 7" />
      </g>
      <g ref={magnet} className={`cb-magnet${magnetOn ? ' cb-magnet--on' : ''}`}>
        <circle r="15" className="cb-magnet__ring" />
        <circle r="7" className="cb-magnet__core" />
      </g>
    </>
  );
}
