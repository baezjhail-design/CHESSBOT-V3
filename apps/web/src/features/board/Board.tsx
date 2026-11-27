import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { Color, Square } from '../../types/game';
import type { MotionEvent, SensorObservation } from '../../types/events';
import { FILES, SQ, boardPointToSvg, fileIndex, isDark, rankNumber, squareOrigin, squaresInViewOrder } from './geometry';
import { PieceGlyph, pieceLabel } from './pieces';
import { createGlider } from './glide';
import { MotionOver, MotionUnder } from './MotionLayer';
import { parsePlacement, type Placement } from './piece-tracker';
import { useTrackedPieces } from './useTrackedPieces';
import './board.css';

export interface BoardProps {
  fen: string;
  /** Quién queda abajo. Igual que la GUI anterior: si juegas con negras, el tablero gira. */
  bottom: Color;
  lastMove?: { from: Square; to: Square } | null;
  /** Casilla del rey en jaque, si la hay. */
  checkSquare?: Square | null;
  selected?: Square | null;
  targets?: Square[];
  interactive?: boolean;
  onSquare?: (square: Square) => void;
  /** Movimiento físico en curso: el imán bajo el tablero y la pieza que arrastra. */
  motion?: MotionEvent | null;
  sensors?: SensorObservation | null;
  showSensors?: boolean;
  /** Jugada ya enviada y todavía sin confirmar: se muestra translúcida, nunca como hecha. */
  pendingMove?: { from: Square; to: Square } | null;
  /** Casillas con pieza que se puede arrastrar. */
  draggable?: Square[];
  onDrop?: (from: Square, to: Square) => void;
  onPickUp?: (square: Square) => void;
  size?: 'fill' | 'hero';
}

const PIECE_PAD = 2;
const NO_SQUARES: Square[] = [];

// ── Capas ─────────────────────────────────────────────────────────────────────
// El tablero se repinta mientras el imán se mueve (decenas de veces por segundo). Las capas que no dependen
// de la posición del imán son componentes memoizados con props simples: React las salta sin recorrerlas.
// El SVG resultante es el mismo de siempre, con las mismas clases.

interface SquaresProps {
  order: Square[];
  bottom: Color;
  lastFrom: Square | null;
  lastTo: Square | null;
  selected: Square | null;
  checkSquare: Square | null;
}

const SquaresLayer = memo(function SquaresLayer({ order, bottom, lastFrom, lastTo, selected, checkSquare }: SquaresProps) {
  return (
    <>
      {order.map((sq) => {
        const o = squareOrigin(sq, bottom);
        const rowEdge = bottom === 'w' ? rankNumber(sq) === 1 : rankNumber(sq) === 8;
        const colEdge = bottom === 'w' ? sq[0] === 'a' : sq[0] === 'h';
        const dark = isDark(sq);
        return (
          <g key={sq}>
            <rect x={o.x} y={o.y} width={SQ} height={SQ} className={dark ? 'cb-sq cb-sq--dark' : 'cb-sq cb-sq--light'} />
            {(sq === lastFrom || sq === lastTo) && <rect x={o.x} y={o.y} width={SQ} height={SQ} className="cb-hl cb-hl--last" />}
            {selected === sq && <rect x={o.x} y={o.y} width={SQ} height={SQ} className="cb-hl cb-hl--selected" />}
            {checkSquare === sq && <circle cx={o.x + SQ / 2} cy={o.y + SQ / 2} r={SQ * 0.62} fill="url(#cb-check-glow)" />}
            {colEdge && (
              <text x={o.x + 6} y={o.y + 20} className={dark ? 'cb-coord cb-coord--on-dark' : 'cb-coord cb-coord--on-light'}>
                {rankNumber(sq)}
              </text>
            )}
            {rowEdge && (
              <text x={o.x + SQ - 7} y={o.y + SQ - 8} textAnchor="end" className={dark ? 'cb-coord cb-coord--on-dark' : 'cb-coord cb-coord--on-light'}>
                {sq[0]}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
});

const SensorsLayer = memo(function SensorsLayer({ order, bottom, occupied, mismatch }: { order: Square[]; bottom: Color; occupied: Set<Square>; mismatch: Set<Square> }) {
  return (
    <>
      {order.map((sq) => {
        const o = squareOrigin(sq, bottom);
        if (mismatch.has(sq)) {
          return <rect key={sq} x={o.x + 6} y={o.y + 6} width={SQ - 12} height={SQ - 12} rx="10" className="cb-sensor-mismatch" />;
        }
        return occupied.has(sq) ? <circle key={sq} cx={o.x + SQ - 16} cy={o.y + 16} r={8} className="cb-sensor cb-sensor--on" /> : null;
      })}
    </>
  );
});

const TargetsLayer = memo(function TargetsLayer({ targets, placement, bottom }: { targets: Square[]; placement: Placement; bottom: Color }) {
  return (
    <>
      {targets.map((sq) => {
        const o = squareOrigin(sq, bottom);
        return placement.has(sq) ? (
          <circle key={sq} cx={o.x + SQ / 2} cy={o.y + SQ / 2} r={SQ * 0.46} className="cb-target cb-target--capture" />
        ) : (
          <circle key={sq} cx={o.x + SQ / 2} cy={o.y + SQ / 2} r={SQ * 0.16} className="cb-target" />
        );
      })}
    </>
  );
});

interface GridProps {
  order: Square[];
  bottom: Color;
  placement: Placement;
  targetSet: ReadonlySet<Square>;
  draggableSet: ReadonlySet<Square>;
  selected: Square | null;
  interactive: boolean;
  cursor: Square;
  setCursor: (sq: Square) => void;
  gridRef: RefObject<HTMLDivElement | null>;
  onPointerDown: (sq: Square, e: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: () => void;
  onCell: (sq: Square) => void;
}

/** Las 64 casillas pulsables (accesibilidad y entrada). No se repintan mientras el imán se mueve. */
const GridLayer = memo(function GridLayer(p: GridProps) {
  const { order, bottom, placement, targetSet, draggableSet, selected, interactive, cursor, setCursor, gridRef } = p;
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const dx = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const dy = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    const sign = bottom === 'w' ? 1 : -1;
    const file = Math.min(7, Math.max(0, fileIndex(cursor) + dx * sign));
    const rank = Math.min(8, Math.max(1, rankNumber(cursor) + dy * sign));
    const next = `${FILES[file]}${rank}` as Square;
    setCursor(next);
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLButtonElement>(`[data-square="${next}"]`)?.focus());
  };
  return (
    <div className="cb-board__grid" ref={gridRef} role="group" aria-label="Casillas" onKeyDown={onKey}>
      {order.map((sq) => {
        const piece = placement.get(sq);
        const label = `${sq}${piece ? `, ${pieceLabel(piece.color, piece.type)}` : ', vacía'}${targetSet.has(sq) ? ', destino posible' : ''}${selected === sq ? ', seleccionada' : ''}`;
        return (
          <button
            key={sq}
            type="button"
            data-square={sq}
            className={`cb-board__cell${draggableSet.has(sq) ? ' is-draggable' : ''}`}
            tabIndex={sq === cursor ? 0 : -1}
            aria-label={label}
            disabled={!interactive}
            onFocus={() => setCursor(sq)}
            onPointerDown={(e) => p.onPointerDown(sq, e)}
            onPointerMove={p.onPointerMove}
            onPointerUp={p.onPointerUp}
            onPointerCancel={p.onPointerCancel}
            onClick={() => p.onCell(sq)}
          />
        );
      })}
    </div>
  );
});

// ── Tablero ───────────────────────────────────────────────────────────────────

export function Board(props: BoardProps) {
  const { fen, bottom, lastMove, checkSquare = null, selected = null, targets = NO_SQUARES, interactive = false, motion, sensors, showSensors, pendingMove, draggable = NO_SQUARES } = props;
  const { pieces, ghosts } = useTrackedPieces(fen);
  const placement = useMemo(() => parsePlacement(fen), [fen]);
  const order = useMemo(() => squaresInViewOrder(bottom), [bottom]);
  const [cursor, setCursor] = useState<Square>('e2');
  const gridRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: Square; x: number; y: number } | null>(null);
  const press = useRef<{ from: Square; x: number; y: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);

  // Conjuntos estables: solo cambian si cambia su contenido, no su identidad.
  const targetKey = targets.join(',');
  const draggableKey = draggable.join(',');
  const stableTargets = useMemo(() => (targetKey ? (targetKey.split(',') as Square[]) : NO_SQUARES), [targetKey]);
  const targetSet = useMemo(() => new Set<Square>(stableTargets), [stableTargets]);
  const draggableSet = useMemo(() => new Set<Square>(draggableKey ? (draggableKey.split(',') as Square[]) : NO_SQUARES), [draggableKey]);
  const occupied = useMemo(() => new Set<Square>(sensors?.occupied ?? []), [sensors]);
  const mismatch = useMemo(() => new Set<Square>(sensors?.mismatches ?? []), [sensors]);

  // Los manejadores leen siempre lo último sin cambiar de identidad: así la rejilla no se repinta por ellos.
  const latest = useRef({ onSquare: props.onSquare, onPickUp: props.onPickUp, onDrop: props.onDrop, draggableSet, order });
  useLayoutEffect(() => {
    latest.current = { onSquare: props.onSquare, onPickUp: props.onPickUp, onDrop: props.onDrop, draggableSet, order };
  });

  const carrying = motion && motion.status === 'running' && motion.phase === 'carrying' ? motion : null;
  const running = motion && motion.status === 'running' ? motion : null;
  const magnet = running ? boardPointToSvg(running.position, bottom) : null;
  // La ruta se calcula una sola vez por tramo del robot: llega repetida en cada mensaje de avance.
  const routeKey = running && running.waypoints.length > 1 ? `${bottom}|${running.waypoints.map((p) => p.join(',')).join(';')}` : '';
  const route = useMemo(() => {
    if (!routeKey) return null;
    return routeKey.slice(2).split(';').map((s) => {
      const [x, y] = s.split(',').map(Number) as [number, number];
      return boardPointToSvg([x, y], bottom);
    });
  }, [routeKey]);
  const trace = route;

  // El imán se desliza entre mensajes; las capas de movimiento lo siguen sin repintar el tablero.
  const glider = useMemo(() => createGlider(), []);
  const magnetX = magnet?.x;
  const magnetY = magnet?.y;
  useLayoutEffect(() => {
    glider.push(magnetX === undefined || magnetY === undefined ? null : { x: magnetX, y: magnetY });
  }, [glider, magnetX, magnetY]);
  useLayoutEffect(() => () => glider.dispose(), [glider]);
  const carriedPiece = carrying ? pieces.find((p) => p.square === carrying.from) ?? null : null;

  const toSvg = useCallback((clientX: number, clientY: number) => {
    const rect = boardRef.current!.getBoundingClientRect();
    return { x: ((clientX - rect.left) / rect.width) * SQ * 8, y: ((clientY - rect.top) / rect.height) * SQ * 8 };
  }, []);
  const squareAt = useCallback(
    (clientX: number, clientY: number): Square | null => {
      const { x, y } = toSvg(clientX, clientY);
      const col = Math.floor(x / SQ);
      const row = Math.floor(y / SQ);
      if (col < 0 || col > 7 || row < 0 || row > 7) return null;
      return latest.current.order[row * 8 + col] ?? null;
    },
    [toSvg],
  );
  const onPointerDown = useCallback((sq: Square, e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !latest.current.draggableSet.has(sq)) return;
    press.current = { from: sq, x: e.clientX, y: e.clientY, active: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);
  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      const p = press.current;
      if (!p) return;
      if (!p.active && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 7) return;
      if (!p.active) {
        p.active = true;
        latest.current.onPickUp?.(p.from);
      }
      setDrag({ from: p.from, ...toSvg(e.clientX, e.clientY) });
    },
    [toSvg],
  );
  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      const p = press.current;
      press.current = null;
      if (!p?.active) return;
      suppressClick.current = true;
      setDrag(null);
      const target = squareAt(e.clientX, e.clientY);
      if (target && target !== p.from) latest.current.onDrop?.(p.from, target);
    },
    [squareAt],
  );
  const onPointerCancel = useCallback(() => {
    press.current = null;
    setDrag(null);
  }, []);
  const onCell = useCallback((sq: Square) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    latest.current.onSquare?.(sq);
  }, []);

  return (
    <div ref={boardRef} className={`cb-board cb-board--${props.size ?? 'fill'}${magnet ? ' cb-board--moving' : ''}${drag ? ' cb-board--dragging' : ''}`}>
      <svg className="cb-board__svg" viewBox={`0 0 ${SQ * 8} ${SQ * 8}`} role="img" aria-label="Tablero de ajedrez">
        <defs>
          <radialGradient id="cb-magnet-glow">
            <stop offset="0" stopColor="var(--magnet)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--magnet)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="cb-check-glow">
            <stop offset="0" stopColor="var(--danger)" stopOpacity="0.95" />
            <stop offset="0.7" stopColor="var(--danger)" stopOpacity="0.35" />
            <stop offset="1" stopColor="var(--danger)" stopOpacity="0" />
          </radialGradient>
        </defs>

        <SquaresLayer order={order} bottom={bottom} lastFrom={lastMove?.from ?? null} lastTo={lastMove?.to ?? null} selected={selected} checkSquare={checkSquare} />

        {trace && (
          <>
            <MotionUnder glider={glider} route={trace} phase={running?.phase ?? 'seeking'} />
            {motion && motion.phase === 'carrying' && (() => {
              const o = squareOrigin(motion.to, bottom);
              return <rect x={o.x + 5} y={o.y + 5} width={SQ - 10} height={SQ - 10} rx="12" className="cb-pending" />;
            })()}
          </>
        )}
        {pendingMove && !trace && (() => {
          const o = squareOrigin(pendingMove.to, bottom);
          return <rect x={o.x + 5} y={o.y + 5} width={SQ - 10} height={SQ - 10} rx="12" className="cb-pending" />;
        })()}

        {ghosts.map((p) => {
          const o = squareOrigin(p.square, bottom);
          return <PieceGlyph key={`g-${p.id}`} color={p.color} type={p.type} x={o.x + PIECE_PAD} y={o.y + PIECE_PAD} size={SQ - PIECE_PAD * 2} className="cb-piece--ghost" />;
        })}

        {pieces.map((p) => {
          const o = squareOrigin(p.square, bottom);
          const isCarried = carrying !== null && p.square === carrying.from;
          if (isCarried && trace) return null; // la pieza viaja en la capa de movimiento, con el imán
          const isDragged = drag !== null && p.square === drag.from;
          const isPending = !isDragged && pendingMove !== null && pendingMove !== undefined && p.square === pendingMove.from;
          let x = o.x;
          let y = o.y;
          if (isCarried && magnet) {
            x = magnet.x - SQ / 2;
            y = magnet.y - SQ / 2;
          } else if (isDragged && drag) {
            x = drag.x - SQ / 2;
            y = drag.y - SQ / 2;
          } else if (isPending && pendingMove) {
            const t = squareOrigin(pendingMove.to, bottom);
            x = t.x;
            y = t.y;
          }
          const cls = isCarried || isDragged ? 'cb-piece--carried' : isPending ? 'cb-piece--pending' : '';
          return <PieceGlyph key={p.id} color={p.color} type={p.type} x={x + PIECE_PAD} y={y + PIECE_PAD} size={SQ - PIECE_PAD * 2} className={cls} />;
        })}

        {showSensors && <SensorsLayer order={order} bottom={bottom} occupied={occupied} mismatch={mismatch} />}

        <TargetsLayer targets={stableTargets} placement={placement} bottom={bottom} />

        {magnet && trace && <MotionOver glider={glider} route={trace} carried={carriedPiece} magnetOn={!!motion?.magnet} />}
      </svg>

      <GridLayer
        order={order}
        bottom={bottom}
        placement={placement}
        targetSet={targetSet}
        draggableSet={draggableSet}
        selected={selected}
        interactive={interactive}
        cursor={cursor}
        setCursor={setCursor}
        gridRef={gridRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onCell={onCell}
      />
    </div>
  );
}
