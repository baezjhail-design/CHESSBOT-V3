// Comentarios de los maestros. No son estado de la partida: se derivan de los snapshots que
// publica el núcleo C++ (softwarerules §2.4: una sola fuente de verdad).
//
// Hay tres situaciones distintas y las tres suenan diferente:
//   1. Persona contra robot: habla solo el maestro, y solo comenta sus propias jugadas.
//   2. Robot contra robot con dos maestros: hablan los dos, se pinchan por turnos y existen
//      bromas escritas para esa pareja concreta (`rivalries`). El color decide quién habla:
//      blancas = masterId, negras = rivalMasterId.
//   3. Robot contra robot con el mismo maestro: sale el repertorio `duel.mirror`, que son
//      chistes sobre jugar contra uno mismo. Es el caso que el usuario pidió explícitamente.
//
// Todas las frases salen de una bolsa sin repetición (phrase-bag.ts), así que ni los chistes,
// ni los jaques ni los remates se repiten hasta agotar su lista, y el remate de una partida no
// se repite en la siguiente. Antes `win`/`lose`/`draw` eran un único string por maestro.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PhraseBag } from './phrase-bag.js';

interface DuelLines {
  opening: string[];
  barb: string[];
  mirror: string[];
  win: string[];
  lose: string[];
  draw: string[];
}

interface Lines {
  greeting: string[];
  open: string[];
  capture: string[];
  check: string[];
  joke: string[];
  win: string[];
  lose: string[];
  draw: string[];
  duel: DuelLines;
}

interface SnapshotLike {
  gameId: string;
  phase: string;
  mode: string;
  moves: Array<{ color: string; captured?: string | null; check?: boolean }>;
  humanColor: string | null;
  result: { winner: string } | null;
}

export interface Comment {
  id: string;
  /** Maestro que habla en este mensaje (en un duelo cambia de una jugada a otra). */
  masterId: string;
  text: string;
  at: number;
  /** Color del que habla. Lo usa la pantalla para elegir la voz y el ánimo del remate. */
  color: 'w' | 'b' | null;
}

interface Settings {
  masterId: string;
  rivalMasterId: string | null;
  commentary: boolean;
  mode: string;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Un maestro que no esté en el catálogo recibe las frases genéricas en un orden propio y estable. */
function rotated(items: string[], by: number): string[] {
  if (items.length < 2) return [...items];
  const n = ((by % items.length) + items.length) % items.length;
  return [...items.slice(n), ...items.slice(0, n)];
}

/** Sustituye {rival} y {self} por los nombres reales del catálogo. */
function fillNames(text: string, rival: string, self: string): string {
  return text.replace(/\{rival\}/g, rival).replace(/\{self\}/g, self);
}

export class Commentator {
  private lines: Record<string, Lines>;
  private generic: Lines;
  private rivalries: Record<string, string[]>;
  private names: Record<string, string> = {};
  private bag = new PhraseBag();
  private queued: Comment[] = [];
  private seq = 0;
  private gameId = '';
  private seen = 0;
  private finished = false;
  private settings: Settings = { masterId: 'capablanca', rivalMasterId: null, commentary: false, mode: 'human-vs-robot' };

  constructor(dataDir: string, private readonly rnd: () => number = Math.random) {
    const raw = JSON.parse(readFileSync(join(dataDir, 'commentary.json'), 'utf8')) as Record<string, unknown>;
    this.rivalries = (raw['rivalries'] ?? {}) as Record<string, string[]>;
    this.generic = raw['generic'] as Lines;
    this.lines = {};
    for (const [id, value] of Object.entries(raw)) {
      if (id === '_nota' || id === 'rivalries' || id === 'generic') continue;
      this.lines[id] = value as Lines;
    }
    // Los nombres se leen del mismo catálogo que sirve /api/v1/catalog: una sola fuente.
    // Si el archivo no existe (pruebas con un dataDir mínimo) se cae al id con mayúscula.
    try {
      const catalog = JSON.parse(readFileSync(join(dataDir, 'catalog.json'), 'utf8')) as { masters?: Array<{ id: string; name: string }> };
      for (const m of catalog.masters ?? []) this.names[m.id] = m.name;
    } catch {
      /* catálogo opcional aquí: solo aporta los nombres */
    }
  }

  /** La API recuerda lo que pidió la pantalla; el núcleo no necesita saber de comentarios. */
  newGame(req: { masterId: string; commentary: boolean; rivalMasterId?: string | null; mode?: string }): void {
    this.settings = {
      masterId: req.masterId,
      rivalMasterId: req.rivalMasterId ?? null,
      commentary: req.commentary,
      mode: req.mode ?? 'human-vs-robot',
    };
    this.gameId = '';
    this.seen = 0;
    this.finished = false;
    this.queued = [];
  }

  private name(id: string): string {
    return this.names[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
  }

  private for(id: string): Lines {
    const own = this.lines[id];
    if (own) return own;
    const by = hash(id) % 7;
    const g = this.generic;
    return {
      greeting: rotated(g.greeting, by),
      open: rotated(g.open, by),
      capture: rotated(g.capture, by),
      check: rotated(g.check, by),
      joke: rotated(g.joke, by),
      win: rotated(g.win, by),
      lose: rotated(g.lose, by),
      draw: rotated(g.draw, by),
      duel: {
        opening: rotated(g.duel.opening, by),
        barb: rotated(g.duel.barb, by),
        mirror: rotated(g.duel.mirror, by),
        win: rotated(g.duel.win, by),
        lose: rotated(g.duel.lose, by),
        draw: rotated(g.duel.draw, by),
      },
    };
  }

  private duelPair(): { white: string; black: string; self: boolean; key: string } {
    const white = this.settings.masterId;
    const black = this.settings.rivalMasterId ?? white;
    return { white, black, self: white === black, key: [white, black].sort().join('|') };
  }

  private make(speaker: string, color: 'w' | 'b' | null, text: string | null, moves: number): Comment | null {
    if (!text) return null;
    this.seq += 1;
    return { id: `c-${Date.now().toString(36)}-${moves}-${this.seq}`, masterId: speaker, text, at: Date.now(), color };
  }

  /** Presentación del duelo: dos mensajes, uno por maestro. El primero se devuelve ya; el otro espera en `drain()`. */
  private duelIntro(pair: { white: string; black: string; self: boolean; key: string }): Comment | null {
    const rivalry = this.rivalries[pair.key];
    const whiteLines = this.for(pair.white);
    const blackLines = this.for(pair.black);
    const whiteName = this.name(pair.white);
    const blackName = this.name(pair.black);
    let first: string;
    if (pair.self) {
      first = this.bag.pick(`mirror:${pair.white}`, whiteLines.duel.mirror, this.rnd);
    } else if (rivalry?.length) {
      // Una broma escrita a medida para esta pareja: es lo que hace único el cruce.
      first = this.bag.pick(`rivalry:${pair.key}`, rivalry, this.rnd);
    } else {
      first = fillNames(this.bag.pick(`duel:open:${pair.white}`, whiteLines.duel.opening, this.rnd), blackName, whiteName);
    }
    const secondPool = pair.self ? blackLines.duel.mirror : blackLines.duel.opening;
    const second = this.bag.pick(pair.self ? `mirror:${pair.black}` : `duel:open:${pair.black}`, secondPool, this.rnd);
    const reply = fillNames(second, whiteName, blackName);
    const head = this.make(pair.white, 'w', first, 0);
    const tail = this.make(pair.black, 'b', reply, 0);
    if (tail) this.queued.push(tail);
    return head;
  }

  onSnapshot(s: SnapshotLike): Comment | null {
    // Un snapshot de otra partida (o restaurada) no se comenta. En un duelo sí: es justo ahí
    // donde los dos maestros se presentan y se sueltan la primera broma.
    if (s.gameId !== this.gameId) {
      this.gameId = s.gameId;
      this.seen = s.moves.length;
      this.finished = s.phase === 'GAME_OVER';
      if (this.settings.commentary && s.mode === 'robot-demo') return this.duelIntro(this.duelPair());
      return null;
    }
    if (!this.settings.commentary || (s.mode !== 'human-vs-robot' && s.mode !== 'robot-demo')) {
      this.seen = s.moves.length;
      return null;
    }

    const duel = s.mode === 'robot-demo';
    const pair = this.duelPair();
    const robot = s.humanColor === 'w' ? 'b' : 'w';

    if (s.phase === 'GAME_OVER' && !this.finished && s.result) {
      this.finished = true;
      this.seen = s.moves.length;
      const winner = s.result.winner;
      if (duel) {
        const whiteWon = winner === 'w';
        const winnerId = whiteWon ? pair.white : pair.black;
        const loserId = whiteWon ? pair.black : pair.white;
        const winLines = this.for(winnerId).duel;
        const loseLines = this.for(loserId).duel;
        const winText = fillNames(this.bag.pick(`duel:win:${winnerId}`, winner === 'draw' ? winLines.draw : winLines.win, this.rnd), this.name(loserId), this.name(winnerId));
        const loseText = fillNames(this.bag.pick(`duel:lose:${loserId}`, winner === 'draw' ? loseLines.draw : loseLines.lose, this.rnd), this.name(winnerId), this.name(loserId));
        const reply = this.make(loserId, winner === 'draw' ? 'w' : whiteWon ? 'b' : 'w', loseText, s.moves.length);
        if (reply) this.queued.push(reply);
        return this.make(winnerId, winner === 'draw' ? 'w' : whiteWon ? 'w' : 'b', winText, s.moves.length);
      }
      const lines = this.for(this.settings.masterId);
      const pool = winner === 'draw' ? lines.draw : winner === robot ? lines.win : lines.lose;
      const text = this.bag.pick(`end:${this.settings.masterId}:${winner}`, pool, this.rnd);
      return this.make(this.settings.masterId, null, text, s.moves.length);
    }

    if (s.moves.length > this.seen) {
      const last = s.moves[s.moves.length - 1];
      // En humano contra robot solo habla el robot; en un duelo habla quien acaba de mover.
      const allowed = duel ? last?.color === 'w' || last?.color === 'b' : last?.color === robot;
      if (last && allowed) {
        const speaker = duel ? (last.color === 'w' ? pair.white : pair.black) : this.settings.masterId;
        const otherId = duel ? (last.color === 'w' ? pair.black : pair.white) : this.settings.masterId;
        const lines = this.for(speaker);
        let text: string | null = null;
        let pool: string[] = lines.open;
        let key = `${speaker}:open`;
        if (last.check) { pool = lines.check; key = `${speaker}:check`; }
        else if (last.captured) { pool = lines.capture; key = `${speaker}:capture`; }
        else if (s.moves.length >= 12) { pool = lines.joke; key = `${speaker}:joke`; }
        else if (this.rnd() < 0.35) { pool = lines.joke; key = `${speaker}:joke`; }

        // En un duelo, de vez en cuando se deja la descripción y entra el pique entre maestros,
        // o el chiste de espejo si juega contra sí mismo. Se alterna con las frases normales.
        // La bolsa se separa por hablante: dos maestros con repertorios distintos no deben
        // compartir bombo, o se reiniciaría en cada turno y volverían las repeticiones.
        if (duel && this.rnd() < 0.4) {
          const rivalry = this.rivalries[pair.key];
          const banter = pair.self ? lines.duel.mirror : rivalry?.length ? rivalry : lines.duel.barb;
          const banterKey = pair.self ? `mirror:${speaker}` : rivalry?.length ? `rivalry:${pair.key}` : `banter:${pair.key}:${speaker}`;
          text = fillNames(this.bag.pick(banterKey, banter, this.rnd), this.name(otherId), this.name(speaker));
        } else {
          text = this.bag.pick(key, pool, this.rnd);
        }
        // Antes las jugadas tranquilas de apertura solo se comentaban el 55% de las veces.
        // Con repertorios amplios ya no hace falta silenciarlas: hay personalidad de sobra.
        this.seen = s.moves.length;
        return this.make(speaker, duel ? (last.color as 'w' | 'b') : null, text, s.moves.length);
      }
    }
    this.seen = s.moves.length;
    return null;
  }

  /** Segundo mensaje de un duelo (la réplica). La API lo difunde justo después del principal. */
  drain(): Comment[] {
    const out = this.queued;
    this.queued = [];
    return out;
  }
}
