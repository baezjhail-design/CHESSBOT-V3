import { useId } from 'react';
import type { PieceType } from '../types/game';
import { useVoiceStatus } from '../services/voice/speaker';
import { MasterAvatarArt } from './MasterAvatar';
import './master-crest.css';

interface Props {
  hue: number;
  emblem: PieceType;
  size?: number;
  label?: string;
  /** Si es un maestro de la partida: el escudo muestra su avatar (en vez de la pieza) y éste habla con la voz. */
  masterId?: string | null;
}

const OUTER = 'M32 3 L57 15 V36 C57 49 46 58 32 61 C18 58 7 49 7 36 V15 Z';
const INNER = 'M32 9 L51 18 V35 C51 45 43 52 32 55 C21 52 13 45 13 35 V18 Z';

/** Escudo del maestro: su color y, si es un maestro, su avatar; si no, la pieza que lo representa. */
export function MasterCrest({ hue, emblem, size = 56, label, masterId }: Props) {
  const speaking = useVoiceStatus((s) => masterId != null && s.speaking === masterId);
  const clipId = `cbclip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={`cb-crest${speaking ? ' is-speaking' : ''}`}>
      {masterId && <path d={OUTER} className="cb-crest__wave" fill="none" stroke={`hsl(${hue} 80% 72%)`} strokeWidth="2" />}
      <path d={OUTER} fill={`hsl(${hue} 42% 24%)`} stroke={`hsl(${hue} 62% 64%)`} strokeWidth="2.5" strokeLinejoin="round" />
      <path d={INNER} fill={`hsl(${hue} 40% 30%)`} />
      {masterId ? (
        <>
          <clipPath id={clipId}>
            <path d={INNER} />
          </clipPath>
          {/* El recorte va en un <g> aparte: sobre el <svg> anidado se interpretaría en la cuadrícula de 100, no en la del escudo. */}
          <g clipPath={`url(#${clipId})`}>
            <svg x="8" y="7" width="48" height="48" viewBox="0 0 100 100">
              <MasterAvatarArt masterId={masterId} hue={hue} />
            </svg>
          </g>
          <path d={INNER} fill="none" stroke={`hsl(${hue} 55% 18%)`} strokeWidth="1" opacity="0.6" />
        </>
      ) : (
        <svg x="12" y="11" width="40" height="40" viewBox="0 0 100 100" className="cb-piece--w">
          <use href={`#cb-piece-${emblem}`} width="100" height="100" />
        </svg>
      )}
    </svg>
  );
}
