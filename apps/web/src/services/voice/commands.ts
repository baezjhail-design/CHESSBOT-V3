// Órdenes por voz: convierte lo que se oyó ("caballo efe tres", "e dos e cuatro", "enroque corto", "pausa") en una orden.
// Es solo traducción: nunca decide si una jugada es legal. Usa `legalTargets` del núcleo para elegir entre candidatos y,
// si la jugada no está entre las legales, no hace nada. La orden resultante pasa por la misma API que un clic en el tablero.
import { parsePlacement } from '../../features/board/piece-tracker';
import type { PieceType, PromotionPiece, Square } from '../../types/game';

export type VoiceCommand =
  | { kind: 'move'; from: Square; to: Square; promotion?: PromotionPiece }
  | { kind: 'need-promotion'; from: Square; to: Square }
  | { kind: 'control'; name: 'pause' | 'resume' | 'resign' | 'verify' | 'stop' }
  | { kind: 'ambiguous'; options: string[] }
  | { kind: 'none'; reason: 'empty' | 'unknown' | 'not-your-turn' | 'illegal' };

export interface VoiceContext {
  fen: string;
  /** Casillas de destino legales por casilla de origen; vacío cuando no es el turno de la persona. */
  legalTargets: Record<string, string[]>;
}

const FILE_WORDS: Record<string, string> = {
  a: 'a', be: 'b', b: 'b', ve: 'b', ce: 'c', c: 'c', se: 'c', de: 'd', d: 'd', e: 'e', efe: 'f', f: 'f', ge: 'g', g: 'g', je: 'g', hache: 'h', h: 'h', ache: 'h',
};
const RANK_WORDS: Record<string, string> = {
  uno: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8',
  '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8',
};
const PIECE_WORDS: Record<string, PieceType> = {
  peon: 'p', peones: 'p', caballo: 'n', alfil: 'b', torre: 'r', dama: 'q', reina: 'q', rey: 'k',
  // Plurales: "caballos e5", "torres"... se oyen cuando alguien dice la pieza en plural.
  caballos: 'n', alfiles: 'b', torres: 'r', damas: 'q', reinas: 'q', reyes: 'k',
};
const PIECE_NAME: Record<PieceType, string> = { p: 'peón', n: 'caballo', b: 'alfil', r: 'torre', q: 'dama', k: 'rey' };

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Divide "e4", "e2e4", "g1f3" en tokens sueltos antes de buscar casillas. */
function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of normalize(text).split(' ')) {
    if (!raw) continue;
    const squares = raw.match(/^([a-h][1-8])+$/);
    if (squares) out.push(...(raw.match(/[a-h][1-8]/g) ?? []));
    else out.push(raw);
  }
  return out;
}

const has = (t: string, ...words: string[]) => words.some((w) => new RegExp(`(^| )${w}( |$)`).test(t));

export function parseVoiceCommand(transcript: string, ctx: VoiceContext): VoiceCommand {
  const text = normalize(transcript);
  if (!text) return { kind: 'none', reason: 'empty' };

  // Órdenes de control: frases enteras, para que "parar" no se confunda con una casilla.
  if (has(text, 'parada de emergencia', 'emergencia', 'detener', 'detente', 'parar', 'alto')) return { kind: 'control', name: 'stop' };
  if (has(text, 'pausa', 'pausar', 'pausar partida', 'en pausa')) return { kind: 'control', name: 'pause' };
  if (has(text, 'reanudar', 'continuar', 'seguir', 'reanuda')) return { kind: 'control', name: 'resume' };
  if (has(text, 'me rindo', 'rendirse', 'rendirme', 'abandonar', 'abandono')) return { kind: 'control', name: 'resign' };
  if (has(text, 'verificar', 'verifica', 'revisar tablero', 'verificar tablero')) return { kind: 'control', name: 'verify' };

  const movable = Object.keys(ctx.legalTargets).length > 0;
  const placement = parsePlacement(ctx.fen);
  const tokens = tokenize(text);

  // Enroque.
  if (tokens.includes('enroque') || has(text, 'enrocar', 'enrocarse')) {
    const long = has(text, 'largo', 'grande', 'dama');
    const short = has(text, 'corto', 'pequeno', 'rey');
    if (!movable) return { kind: 'none', reason: 'not-your-turn' };
    const kings = [...placement].filter(([sq, p]) => p.type === 'k' && ctx.legalTargets[sq]);
    const options: Array<{ from: Square; to: Square; side: 'corto' | 'largo' }> = [];
    for (const [sq] of kings) {
      for (const to of ctx.legalTargets[sq] ?? []) {
        if (Math.abs(to.charCodeAt(0) - sq.charCodeAt(0)) === 2) options.push({ from: sq, to: to as Square, side: to[0] === 'g' ? 'corto' : 'largo' });
      }
    }
    const wanted = long && !short ? 'largo' : short && !long ? 'corto' : null;
    const pick = options.filter((o) => !wanted || o.side === wanted);
    if (pick.length === 1 && pick[0]) return { kind: 'move', from: pick[0].from, to: pick[0].to };
    if (pick.length === 0) return { kind: 'none', reason: 'illegal' };
    return { kind: 'ambiguous', options: pick.map((o) => `enroque ${o.side}`) };
  }

  // Piezas, casillas y promoción.
  let piece: PieceType | null = null;
  let promotion: PromotionPiece | null = null;
  const squares: Square[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    const p = PIECE_WORDS[t];
    if (p) {
      const prev = tokens[i - 1] ?? '';
      if (squares.length > 0 && p !== 'p' && p !== 'k' && /^(corona|coronar|promociona|promocion|a|en|por)$/.test(prev)) promotion = p;
      else if (squares.length > 0 && p !== 'p' && p !== 'k' && tokens.slice(0, i).some((x) => /^(corona|coronar|promociona|promocion)$/.test(x))) promotion = p;
      else if (piece === null && squares.length === 0) piece = p;
      continue;
    }
    if (/^[a-h][1-8]$/.test(t)) {
      squares.push(t as Square);
      continue;
    }
    const file = FILE_WORDS[t];
    const rank = RANK_WORDS[tokens[i + 1] ?? ''];
    if (file && rank) {
      squares.push(`${file}${rank}` as Square);
      i += 1;
    }
  }
  if (squares.length === 0) return { kind: 'none', reason: 'unknown' };
  if (!movable) return { kind: 'none', reason: 'not-your-turn' };

  const finish = (from: Square, to: Square): VoiceCommand => {
    const mover = placement.get(from);
    const lastRank = to[1] === '8' || to[1] === '1';
    if (mover?.type === 'p' && lastRank) return promotion ? { kind: 'move', from, to, promotion } : { kind: 'need-promotion', from, to };
    return { kind: 'move', from, to };
  };

  if (squares.length >= 2) {
    const [from, to] = [squares[0] as Square, squares[1] as Square];
    return ctx.legalTargets[from]?.includes(to) ? finish(from, to) : { kind: 'none', reason: 'illegal' };
  }

  // Una sola casilla: es el destino; el origen se deduce de las jugadas legales.
  const to = squares[0] as Square;
  let candidates = Object.entries(ctx.legalTargets)
    .filter(([, targets]) => targets.includes(to))
    .map(([from]) => from as Square);
  if (piece) candidates = candidates.filter((from) => placement.get(from)?.type === piece);
  else if (candidates.some((from) => placement.get(from)?.type === 'p')) candidates = candidates.filter((from) => placement.get(from)?.type === 'p');
  if (candidates.length === 0) return { kind: 'none', reason: 'illegal' };
  if (candidates.length === 1 && candidates[0]) return finish(candidates[0], to);
  return {
    kind: 'ambiguous',
    options: candidates.map((from) => `${PIECE_NAME[placement.get(from)?.type ?? 'p']} de ${from} a ${to}`),
  };
}

/** Texto corto para mostrar lo que se entendió. */
export function describeCommand(c: VoiceCommand): string {
  switch (c.kind) {
    case 'move': return `${c.from} → ${c.to}${c.promotion ? ` (${PIECE_NAME[c.promotion]})` : ''}`;
    case 'need-promotion': return `${c.from} → ${c.to}: ¿en qué pieza coronas?`;
    case 'control': return { pause: 'Pausa', resume: 'Reanudar', resign: 'Rendirse', verify: 'Verificar tablero', stop: 'Parada de emergencia' }[c.name];
    case 'ambiguous': return `Hay varias opciones: ${c.options.join('; ')}. Di el origen y el destino.`;
    case 'none': return { empty: 'No oí nada.', unknown: 'No entendí la orden.', 'not-your-turn': 'No es tu turno.', illegal: 'Esa jugada no es legal.' }[c.reason];
  }
}

/**
 * Vocabulario que se le da al reconocedor. Debe cubrir TODO lo que `parseVoiceCommand`
 * acepta: antes faltaban variantes como "detente", "reanuda" o "enrocar", así que el
 * parser las entendía pero la gramática cerrada impedía que Vosk las dijera jamás.
 * También se añaden palabras de relleno ("mueve el caballo a...") para que una frase
 * natural no se rompa en el reconocedor. Se deduplica: antes había dos 'a'.
 * `scripts/stt/grammar.json` se genera desde aquí y un test comprueba que coinciden.
 */
export const VOICE_GRAMMAR: string[] = [...new Set([
  // Letras y números, con las dos formas de decir cada letra ambigua.
  ...Object.keys(FILE_WORDS),
  ...Object.keys(RANK_WORDS),
  // Piezas.
  ...Object.keys(PIECE_WORDS),
  // Enroque y coronación.
  'enroque', 'enrocar', 'enrocarse', 'corto', 'largo', 'grande', 'pequeno',
  'corona', 'coronar', 'promociona', 'promocion',
  // Órdenes de control: todas las variantes que acepta `has()`.
  'pausa', 'pausar', 'reanudar', 'reanuda', 'continuar', 'seguir',
  'me', 'rindo', 'rendirse', 'rendirme', 'abandonar', 'abandono',
  'verificar', 'verifica', 'revisar', 'tablero',
  'parar', 'parada', 'detener', 'detente', 'emergencia', 'alto',
  // Relleno natural que el parser ignora pero que no debe romper la transcripción.
  'mueve', 'mover', 'el', 'la', 'al', 'hacia', 'de', 'en', 'por', 'con', 'que', 'vamos',
  // Captura y jaque: el parser los ignora, pero no deben perderse en la transcripción.
  'come', 'captura', 'toma', 'x', 'jaque', 'mate',
  '[unk]',
])];
