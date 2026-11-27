import { memo, useEffect, useMemo, useRef } from 'react';
import type { MoveRecord } from '../../types/game';

export const MoveList = memo(function MoveList({ moves }: { moves: MoveRecord[] }) {
  const endRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [moves.length]);

  const rows = useMemo(() => {
    const out: Array<{ n: number; w?: MoveRecord; b?: MoveRecord; wi: number; bi: number }> = [];
    moves.forEach((m, i) => {
      if (m.color === 'w') out.push({ n: out.length + 1, w: m, wi: i, bi: -1 });
      else if (out.length && !out[out.length - 1]!.b) {
        out[out.length - 1]!.b = m;
        out[out.length - 1]!.bi = i;
      } else out.push({ n: out.length + 1, b: m, wi: -1, bi: i });
    });
    return out;
  }, [moves]);

  if (moves.length === 0) {
    return <p className="cb-empty">Aún no hay jugadas. Las blancas abren la partida.</p>;
  }

  const last = moves.length - 1;

  return (
    <ol className="cb-moves" aria-label="Jugadas">
      {rows.map((r) => (
        <li key={r.n} ref={r.wi === last || r.bi === last ? endRef : undefined} className="cb-moves__row">
          <span className="cb-moves__n">{r.n}</span>
          <span className={`cb-moves__m${r.wi === last ? ' is-last' : ''}`}>{r.w?.san ?? '…'}</span>
          <span className={`cb-moves__m${r.bi === last ? ' is-last' : ''}`}>{r.b?.san ?? ''}</span>
        </li>
      ))}
    </ol>
  );
});
