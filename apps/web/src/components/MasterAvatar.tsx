// Avatares originales de los maestros: personas dibujadas y estilizadas, planas y geométricas.
// No son retratos ni buscan parecido físico: cada uno es un personaje inventado para esta aplicación, con rasgos
// que sugieren su manera de jugar (peinado, gafas, ropa, gesto). Los maestros nuevos del catálogo reciben uno
// propio y estable, generado desde su id y su color.
//
// Se dibujan en una cuadrícula de 100 x 100 con el busto centrado, para insertarse dentro del escudo.

type HairStyle = 'slick' | 'tousled' | 'receding' | 'wavy' | 'crop' | 'long' | 'bun';
type Outfit = 'bowtie' | 'tie' | 'cravat' | 'sweater' | 'open';
type Mouth = 'calm' | 'smirk' | 'flat' | 'smile';
type Brows = 'arched' | 'sharp' | 'heavy';

interface Look {
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  glasses: boolean;
  mustache: boolean;
  outfit: Outfit;
  mouth: Mouth;
  brows: Brows;
}

const INK = '#1d1a22';

// Un carácter por maestro del catálogo.
const KNOWN: Record<string, Look> = {
  // Claro y limpio: pelo peinado hacia atrás, pajarita, gesto sereno.
  capablanca: { skin: '#eab998', hair: '#2a1f1b', hairStyle: 'slick', glasses: false, mustache: false, outfit: 'bowtie', mouth: 'calm', brows: 'arched' },
  // Ataque y caos: pelo revuelto, cejas afiladas, media sonrisa, cuello abierto.
  tal: { skin: '#f0c9a8', hair: '#17141b', hairStyle: 'tousled', glasses: false, mustache: false, outfit: 'open', mouth: 'smirk', brows: 'sharp' },
  // Vera Menchik, la muralla: moño recogido, gafas redondas, corbata, gesto imperturbable.
  menchik: { skin: '#e8c09c', hair: '#5a4636', hairStyle: 'bun', glasses: true, mustache: false, outfit: 'tie', mouth: 'calm', brows: 'arched' },
  // Judit Polgár, la cazadora: melena larga, cejas afiladas, cuello abierto, media sonrisa.
  polgar: { skin: '#e9b98f', hair: '#241b16', hairStyle: 'long', glasses: false, mustache: false, outfit: 'open', mouth: 'smirk', brows: 'sharp' },
  // Seco y exacto: pelo muy corto, mandíbula firme, jersey liso, sin adornos.
  fischer: { skin: '#e6b693', hair: '#6a4a30', hairStyle: 'crop', glasses: false, mustache: false, outfit: 'sweater', mouth: 'flat', brows: 'sharp' },
};

const SKINS = ['#f2cfb0', '#eab998', '#d8a47f', '#b9815c', '#8f5f43'];
const HAIRS = ['#17141b', '#2a1f1b', '#4b3424', '#6a4a30', '#8d919b', '#a8552f'];
const STYLES: HairStyle[] = ['slick', 'tousled', 'receding', 'wavy', 'crop', 'long', 'bun'];
const OUTFITS: Outfit[] = ['bowtie', 'tie', 'cravat', 'sweater', 'open'];
const MOUTHS: Mouth[] = ['calm', 'smirk', 'flat', 'smile'];
const BROWS: Brows[] = ['arched', 'sharp', 'heavy'];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Un maestro que no está en la lista recibe siempre el mismo personaje, distinto de los demás. */
export function lookFor(masterId: string): Look {
  const known = KNOWN[masterId];
  if (known) return known;
  const h = hash(masterId);
  const pick = <T,>(items: T[], shift: number): T => items[(h >>> shift) % items.length]!;
  return {
    skin: pick(SKINS, 0),
    hair: pick(HAIRS, 3),
    hairStyle: pick(STYLES, 6),
    glasses: ((h >>> 9) & 3) === 0,
    mustache: ((h >>> 11) & 3) === 0,
    outfit: pick(OUTFITS, 13),
    mouth: pick(MOUTHS, 16),
    brows: pick(BROWS, 19),
  };
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(Math.max(0, Math.min(255, v + amount * (amount < 0 ? v : 255 - v))));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, '0')).join('')}`;
}

const HAIR_FRONT: Record<HairStyle, string> = {
  slick: 'M30.5 44 C28 25 40 17 52 17.5 C65 18 72 28 69.5 44 C68 36 63 31 57 29.5 C50 28 42 29 37 34 C33 37 31.5 40 30.5 44 Z',
  tousled: 'M30 44 C27 30 31 22 35 20 L36 13 L42 19 L46 11 L51 18 L57 11 L60 19 L66 15 L66.5 24 C71 29 71 38 69.5 44 C67 36 62 32 56 31 C50 30 43 31 38 35 C34 37 31.5 40 30 44 Z',
  receding: 'M30.5 46 C28 36 30 29 34 26 C32 32 33 38 34.5 44 Z M69.5 46 C72 36 70 29 66 26 C68 32 67 38 65.5 44 Z M36.5 27 C42 21.5 58 21.5 63.5 27 C58 24.5 42 24.5 36.5 27 Z',
  wavy: 'M29 49 C25 34 30 20 45 17.5 C58 15 72 22 71 40 C71 44 71.5 48 70 52 C68 46 67 41 65 38 C61 31 52 29 44 31 C38 33 34 38 33 46 C32 49 30.5 50.5 29 49 Z M26.5 53 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z M66.7 53 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 Z',
  crop: 'M30.5 42 C29 27 39 19.5 50 19.5 C61 19.5 71 27 69.5 42 C67 35 61 31 50 31 C39 31 33 35 30.5 42 Z',
  long: 'M30 50 C26 32 33 19 50 18 C67 19 74 32 70 50 L70 70 C68 66 67 58 66.5 48 C65 38 60 31 50 31 C40 31 35 38 33.5 48 C33 58 32 66 30 70 Z',
  bun: 'M30.5 44 C29 27 39 20 50 20 C61 20 71 27 69.5 44 C67 36 61 31 50 31 C39 31 33 36 30.5 44 Z M43.5 14.5 a6.5 6.5 0 1 0 13 0 a6.5 6.5 0 1 0 -13 0 Z',
};
/** Pelo que queda detrás de la cabeza. */
const HAIR_BACK: Partial<Record<HairStyle, string>> = {
  long: 'M29 52 C25 32 34 17 50 16.5 C66 17 75 32 71 52 L72 74 L28 74 Z',
};

const MOUTH_PATH: Record<Mouth, string> = {
  calm: 'M44.5 60 Q50 62.7 55.5 60',
  smirk: 'M44.5 60.8 Q50 62.2 56 58.6',
  flat: 'M45.2 60.6 H54.8',
  smile: 'M44 59.4 Q50 65 56 59.4',
};

const BROW_PATH: Record<Brows, [string, string]> = {
  arched: ['M37.5 39.6 Q42.5 36.4 47.2 39', 'M52.8 39 Q57.5 36.4 62.5 39.6'],
  sharp: ['M37.5 40.6 L47.2 37.4', 'M52.8 37.4 L62.5 40.6'],
  heavy: ['M37.5 39.2 L47.2 38.6', 'M52.8 38.6 L62.5 39.2'],
};

interface Props {
  masterId: string;
  hue: number;
}

/** El busto, en coordenadas de 100 x 100. Se inserta dentro de un SVG (el escudo o la vista previa). */
export function MasterAvatarArt({ masterId, hue }: Props) {
  const look = lookFor(masterId);
  const jacket = `hsl(${hue} 32% 22%)`;
  const jacketLight = `hsl(${hue} 30% 32%)`;
  const accent = `hsl(${hue} 72% 62%)`;
  const shirt = '#f3eee2';
  const skinShade = shade(look.skin, -0.16);
  const brow = shade(look.hair, look.hair === '#8d919b' ? -0.25 : 0.0);
  const [browL, browR] = BROW_PATH[look.brows];
  const browWidth = look.brows === 'heavy' ? 2.8 : 2.1;
  const sweater = look.outfit === 'sweater';

  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      {HAIR_BACK[look.hairStyle] && <path d={HAIR_BACK[look.hairStyle]} fill={look.hair} />}

      {/* Ropa */}
      <path d="M10 100 C12 84 26 75 41 72 L59 72 C74 75 88 84 90 100 Z" fill={sweater ? `hsl(${hue} 26% 27%)` : jacket} />
      {!sweater && <path d="M41 72 L46.5 98 M59 72 L53.5 98" stroke={jacketLight} strokeWidth="1.6" fill="none" />}

      {/* Cuello */}
      <path d="M42.5 60 H57.5 V73 Q50 79.5 42.5 73 Z" fill={skinShade} />

      {look.outfit === 'bowtie' && (
        <>
          <path d="M41 72 L50 90 L59 72 L55 71 L50 76.5 L45 71 Z" fill={shirt} />
          <path d="M50 76 L41.5 71.5 V80.5 Z M50 76 L58.5 71.5 V80.5 Z" fill={accent} />
          <circle cx="50" cy="76" r="2.2" fill={shade(accent, -0.3)} />
        </>
      )}
      {look.outfit === 'tie' && (
        <>
          <path d="M41 72 L50 88 L59 72 L55 71 L50 77 L45 71 Z" fill={shirt} />
          <path d="M47.6 76 H52.4 L54 92 L50 97 L46 92 Z" fill={accent} />
          <path d="M47.6 76 H52.4 L51.4 79.5 H48.6 Z" fill={shade(accent, -0.3)} />
        </>
      )}
      {look.outfit === 'cravat' && (
        <>
          <path d="M37 72 L43.5 65.5 L50 75 L56.5 65.5 L63 72 L60.5 80 L50 85 L39.5 80 Z" fill={shirt} />
          <path d="M50 77 L44 73.5 L44.5 81 Z M50 77 L56 73.5 L55.5 81 Z" fill={`hsl(${hue} 25% 16%)`} />
          <circle cx="50" cy="77.2" r="1.9" fill={`hsl(${hue} 25% 12%)`} />
        </>
      )}
      {look.outfit === 'open' && (
        <>
          <path d="M39 72 L50 93 L61 72 L56 70.5 L50 79 L44 70.5 Z" fill={shirt} />
          <path d="M44 70.5 L39 72 L43 76.5 Z M56 70.5 L61 72 L57 76.5 Z" fill="#e2dccb" />
        </>
      )}
      {sweater && <path d="M40.5 72 Q50 81.5 59.5 72" fill="none" stroke={`hsl(${hue} 24% 38%)`} strokeWidth="3.4" />}

      {/* Cabeza */}
      <circle cx="31.2" cy="47" r="3.8" fill={look.skin} />
      <circle cx="68.8" cy="47" r="3.8" fill={look.skin} />
      <ellipse cx="50" cy="45" rx="19" ry="22" fill={look.skin} />
      <path d="M33 56 C35 64 42 67.5 50 67.5 C58 67.5 65 64 67 56 C64 62 58 65 50 65 C42 65 36 62 33 56 Z" fill={skinShade} opacity="0.35" />

      {/* Pelo */}
      <path d={HAIR_FRONT[look.hairStyle]} fill={look.hair} fillRule="nonzero" />

      {/* Rostro */}
      <path d={browL} stroke={brow} strokeWidth={browWidth} fill="none" />
      <path d={browR} stroke={brow} strokeWidth={browWidth} fill="none" />
      <ellipse cx="42.5" cy="45.5" rx="1.9" ry="2.2" fill={INK} />
      <ellipse cx="57.5" cy="45.5" rx="1.9" ry="2.2" fill={INK} />
      <path d="M50 46.5 L47.8 54.5 Q50 56 52.2 54.5" stroke={skinShade} strokeWidth="1.5" fill="none" />
      {look.glasses && (
        <g fill="rgba(255,255,255,0.14)" stroke={INK} strokeWidth="1.7">
          <circle cx="42.5" cy="45.5" r="6.2" />
          <circle cx="57.5" cy="45.5" r="6.2" />
          <path d="M48.7 45 H51.3 M36.3 44 L31.5 42.8 M63.7 44 L68.5 42.8" fill="none" />
        </g>
      )}
      {look.mustache && <path d="M43 57.6 C45.5 55 48.5 56.4 50 57.4 C51.5 56.4 54.5 55 57 57.6 C54.5 59.2 51.5 58.8 50 58.1 C48.5 58.8 45.5 59.2 43 57.6 Z" fill={look.hair} />}
      <path d={MOUTH_PATH[look.mouth]} stroke="#7a3340" strokeWidth="1.9" fill="none" className="cb-avatar__mouth" />
      {/* Boca abierta: solo se ve mientras habla (ver master-crest.css). */}
      <ellipse cx="50" cy="61" rx="3.6" ry="2.5" fill="#5d2230" opacity="0" className="cb-avatar__talk" />
    </g>
  );
}

/** Avatar suelto (para la vista previa y las pruebas). */
export function MasterAvatar({ masterId, hue, size = 64 }: Props & { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden focusable="false">
      <rect width="100" height="100" fill={`hsl(${hue} 40% 30%)`} />
      <MasterAvatarArt masterId={masterId} hue={hue} />
    </svg>
  );
}
