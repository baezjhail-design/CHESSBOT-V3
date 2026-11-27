// Reglas del ajedrez para el servidor. Usa chess.js (probado a fondo); el núcleo C++ del robot es la autoridad física,
// este servidor es la autoridad de la partida online. Las dos implementaciones se comparan en las pruebas de la API.
import { Chess } from 'chess.js';

export type Color = 'w' | 'b';
export type Promotion = 'q' | 'r' | 'b' | 'n';

export interface MoveRecord {
  san: string;
  uci: string;
  from: string;
  to: string;
  color: Color;
  piece: string;
  captured: string | null;
  promotion: string | null;
  check: boolean;
}

export type EndReason = 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty-move';

export class Rules {
  private chess = new Chess();

  get fen(): string {
    return this.chess.fen();
  }
  get turn(): Color {
    return this.chess.turn();
  }

  /** Jugada legal o `null`. No acepta jugadas sin pieza o ilegales. */
  play(from: string, to: string, promotion?: string): MoveRecord | null {
    try {
      const m = this.chess.move({ from, to, promotion });
      return {
        san: m.san,
        uci: `${m.from}${m.to}${m.promotion ?? ''}`,
        from: m.from,
        to: m.to,
        color: m.color,
        piece: m.piece,
        captured: m.captured ?? null,
        promotion: m.promotion ?? null,
        check: this.chess.inCheck(),
      };
    } catch {
      return null;
    }
  }

  /** ¿Esta jugada necesita elegir pieza de promoción? */
  needsPromotion(from: string, to: string): boolean {
    return this.chess.moves({ square: from as never, verbose: true }).some((m) => m.to === to && m.promotion);
  }

  legalTargets(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const m of this.chess.moves({ verbose: true })) {
      const list = (out[m.from] ??= []);
      if (!list.includes(m.to)) list.push(m.to);
    }
    return out;
  }

  /** Motivo de fin de partida o `null` si sigue. */
  ended(): { winner: Color | 'draw'; reason: EndReason } | null {
    if (this.chess.isCheckmate()) return { winner: this.chess.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
    if (this.chess.isStalemate()) return { winner: 'draw', reason: 'stalemate' };
    if (this.chess.isInsufficientMaterial()) return { winner: 'draw', reason: 'insufficient' };
    if (this.chess.isThreefoldRepetition()) return { winner: 'draw', reason: 'repetition' };
    if (this.chess.isDrawByFiftyMoves()) return { winner: 'draw', reason: 'fifty-move' };
    return null;
  }

  /** Reconstruye la partida desde jugadas UCI (para restaurar salas guardadas). */
  static replay(uci: string[]): Rules | null {
    const r = new Rules();
    for (const u of uci) if (!r.play(u.slice(0, 2), u.slice(2, 4), u.slice(4, 5) || undefined)) return null;
    return r;
  }
}
