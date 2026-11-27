import { memo } from 'react';
import { MasterCrest } from '../../components/MasterCrest';
import type { Color, PieceType } from '../../types/game';
import { formatClock, useLiveClock } from '../../hooks/useClock';

interface Props {
  name: string;
  subtitle: string;
  color: Color;
  /** Escudo: color, pieza y, si es un maestro, su id (para su icono y su voz). */
  crestHue: number;
  crestEmblem: PieceType;
  masterId?: string | null;
  captured: PieceType[];
  /** Ventaja de material de este jugador (puede ser 0 o negativa). */
  advantage: number;
  active: boolean;
  /** Si hay reloj en la partida. */
  hasClock: boolean;
}

function Mini({ type, color }: { type: PieceType; color: Color }) {
  return (
    <svg viewBox="0 0 100 100" width="22" height="22" className={`cb-piece--${color}`} aria-hidden>
      <use href={`#cb-piece-${type}`} width="100" height="100" />
    </svg>
  );
}

/** El reloj se suscribe solo: su avance no repinta el resto de la tarjeta ni la pantalla. */
function LiveClock({ color, name, active }: { color: Color; name: string; active: boolean }) {
  const ms = useLiveClock(color);
  const low = ms !== null && ms < 30_000;
  return (
    <div className={`cb-clock${active ? ' is-active' : ''}${low ? ' is-low' : ''}`} role="timer" aria-label={`Tiempo de ${name}`}>
      {formatClock(ms)}
    </div>
  );
}

export const PlayerCard = memo(function PlayerCard({ name, subtitle, color, crestHue, crestEmblem, masterId, captured, advantage, active, hasClock }: Props) {
  const taken: Color = color === 'w' ? 'b' : 'w';
  return (
    <div className={`cb-player${active ? ' is-active' : ''}`}>
      <MasterCrest hue={crestHue} emblem={crestEmblem} size={46} masterId={masterId} />
      <div className="cb-player__who">
        <span className="cb-player__name">{name}</span>
        <span className="cb-player__sub">{subtitle}</span>
      </div>
      <div className="cb-player__captured" aria-label={captured.length ? `Piezas capturadas: ${captured.length}` : undefined}>
        {captured.map((t, i) => (
          <Mini key={`${t}-${i}`} type={t} color={taken} />
        ))}
        {advantage > 0 && <span className="cb-player__adv">+{advantage}</span>}
      </div>
      {hasClock && <LiveClock color={color} name={name} active={active} />}
    </div>
  );
});
