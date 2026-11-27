import type { Color, GameResult, GameSnapshot, MoveRecord, PieceType } from '../../types/game';
import { parsePlacement } from '../board/piece-tracker';
import type { Square } from '../../types/game';

const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ORDER: PieceType[] = ['q', 'r', 'b', 'n', 'p'];

/** Piezas capturadas por cada bando y diferencia de material. Es presentación derivada del historial. */
export function capturedBy(moves: MoveRecord[]): { w: PieceType[]; b: PieceType[]; diff: number } {
  const w: PieceType[] = [];
  const b: PieceType[] = [];
  for (const m of moves) if (m.captured) (m.color === 'w' ? w : b).push(m.captured);
  const sort = (list: PieceType[]) => list.sort((x, y) => ORDER.indexOf(x) - ORDER.indexOf(y));
  const sum = (list: PieceType[]) => list.reduce((t, p) => t + VALUE[p], 0);
  return { w: sort(w), b: sort(b), diff: sum(w) - sum(b) };
}

export function kingSquare(fen: string, color: Color): Square | null {
  for (const [sq, piece] of parsePlacement(fen)) if (piece.type === 'k' && piece.color === color) return sq;
  return null;
}

const REASON: Record<GameResult['reason'], string> = {
  checkmate: 'por jaque mate',
  stalemate: 'por ahogado',
  timeout: 'por tiempo',
  resignation: 'por abandono',
  insufficient: 'por material insuficiente',
  repetition: 'por repetición de posición',
  'fifty-move': 'por la regla de las 50 jugadas',
  agreement: 'de común acuerdo',
  abandonment: 'porque el rival abandonó la partida',
};

/** ¿Hay un maestro (robot con nombre y nivel) en esta partida? En dos personas y online no. */
export const hasMaster = (mode: GameSnapshot['mode']): boolean => mode === 'human-vs-robot' || mode === 'robot-demo';

/**
 * Elige una frase de forma estable para una partida concreta. Se usa en vez de un sorteo con
 * `Math.random()` porque `resultText` se llama en cada repintado: una frase al azar cambiaría
 * mientras el usuario lee el diálogo. El hash del id de partida reparte los textos entre
 * partidas y mantiene uno fijo dentro de la misma. Así las conclusiones no se repiten tanto.
 */
function stablePick(pool: readonly string[], seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return pool[(h >>> 0) % pool.length] ?? pool[0]!;
}

const WON: readonly string[] = [
  'Ganaste {reason}.',
  'Victoria {reason}. El tablero quedó de tu lado.',
  'Te llevas el punto {reason}. Buena partida.',
  'Cerraste la partida {reason}. Sin discusión posible.',
  'Punto para ti {reason}. El maestro ya está pidiendo revancha.',
];
const LOST: readonly string[] = [
  'Perdiste {reason}.',
  'El rival se llevó la partida {reason}.',
  'Derrota {reason}. La próxima cambia el guion.',
  'Se acabó {reason}. Hay material para la revancha.',
  'Punto para el robot {reason}. Revisa dónde se torció.',
];
const DRAWN: readonly string[] = [
  'La partida terminó en tablas {reason}.',
  'Tablas {reason}. Nadie encontró la rendija.',
  'Empate {reason}. Medio punto y a por otra.',
  'Tablas {reason}. La posición no daba para más.',
];
const ROBOT_END: readonly string[] = [
  'La partida terminó {reason}.',
  'Los dos maestros se despiden {reason}.',
  'Fin del duelo {reason}. Ya están pidiendo otra.',
  'Se acabó {reason}. El tablero se queda en paz.',
];
const ONLINE_LOST: readonly string[] = [
  'Ganó {peer} {reason}.',
  '{peer} se llevó el punto {reason}.',
  'Derrota {reason}. {peer} estuvo más fino.',
];
const THINKING: readonly string[] = [
  '{name} está eligiendo jugada.',
  '{name} revisa el tablero antes de tocar nada.',
  '{name} calcula y, de paso, prepara un comentario.',
  '{name} mira el reloj y finge que no le importa.',
];

export function resultText(result: GameResult, snapshot: GameSnapshot): { title: string; detail: string } {
  const reason = REASON[result.reason];
  const seed = `${snapshot.gameId}:${result.winner}:${result.reason}`;
  const withReason = (text: string) => text.replace(/\{reason\}/g, reason);
  if (result.winner === 'draw') return { title: 'Tablas', detail: withReason(stablePick(DRAWN, seed)) };
  const side = result.winner === 'w' ? 'las blancas' : 'las negras';
  if (snapshot.humanColor && snapshot.mode === 'online') {
    const peer = snapshot.peer?.name ?? 'Tu rival';
    return result.winner === snapshot.humanColor
      ? { title: 'Ganaste', detail: withReason(stablePick(WON, seed)) }
      : { title: 'Perdiste', detail: withReason(stablePick(ONLINE_LOST, seed)).replace(/\{peer\}/g, peer) };
  }
  if (snapshot.humanColor && snapshot.mode === 'human-vs-robot') {
    return result.winner === snapshot.humanColor
      ? { title: 'Ganaste', detail: withReason(stablePick(WON, seed)) }
      : { title: 'Perdiste', detail: withReason(stablePick(LOST, seed)) };
  }
  return { title: `Ganan ${side}`, detail: withReason(stablePick(ROBOT_END, seed)) };
}

export function phaseCopy(snapshot: GameSnapshot, masterName: string, levelLabel: string | null): { title: string; detail: string; step: number | null } {
  const side = snapshot.turn === 'w' ? 'blancas' : 'negras';
  const robotGame = hasMaster(snapshot.mode);
  const peer = snapshot.peer?.name ?? 'Tu rival';
  switch (snapshot.phase) {
    case 'READY':
      return { title: 'Preparando el tablero', detail: 'Los sensores confirman la posición inicial.', step: null };
    case 'WAITING_FOR_HUMAN':
      return snapshot.mode === 'two-humans' || snapshot.mode === 'online'
        ? { title: `Juegan las ${side}`, detail: 'Mueve una pieza en el tablero físico o arrástrala aquí.', step: null }
        : { title: 'Tu turno', detail: 'Mueve una pieza en el tablero físico o arrástrala aquí.', step: 0 };
    case 'VALIDATING_HUMAN_MOVE':
      return { title: 'Comprobando tu jugada', detail: 'Se valida antes de mover nada.', step: 0 };
    case 'THINKING': {
      if (snapshot.mode === 'online') return { title: `Juega ${peer}`, detail: 'Esperando su jugada. El reloj corre en el servidor.', step: null };
      // El detalle cambia con la jugada y con el maestro: antes era el mismo «Nivel X» las
      // veinte veces que aparecía en una partida. Sigue siendo estable dentro del repintado.
      const thinking = stablePick(THINKING, `${snapshot.gameId}:${snapshot.moves.length}:${masterName}`).replace(/\{name\}/g, masterName);
      return { title: `${masterName} está pensando`, detail: `${levelLabel ? `Nivel ${levelLabel}. ` : ''}${thinking}`, step: 1 };
    }
    case 'PLANNING_ROBOT_MOVE':
      return { title: 'Planificando la ruta', detail: 'Calcula el camino del imán por los pasillos del tablero.', step: 2 };
    case 'EXECUTING_ROBOT_MOVE':
      if (snapshot.mode === 'online') return { title: `Moviendo la jugada de ${peer}`, detail: 'Tu reloj espera mientras el robot mueve la pieza.', step: null };
      return { title: 'Moviendo la pieza', detail: 'Se da por hecha cuando los sensores la ven en su casilla.', step: 3 };
    case 'RECOVERY_REQUIRED':
      return { title: 'Hace falta tu ayuda', detail: 'La partida automática está detenida.', step: null };
    case 'PAUSED':
      return { title: 'Partida en pausa', detail: 'El reloj está detenido.', step: null };
    case 'GAME_OVER':
      return { title: 'Partida terminada', detail: '', step: null };
    default:
      return { title: robotGame ? 'Sin partida' : 'Sin partida', detail: '', step: null };
  }
}
