// Motor de puzzles: la máquina de estados de una sesión (preparar tablero → jugada del rival → turno del
// usuario → validar → completar). Orquesta; no decide nada sobre el ajedrez.
//
// - Acierto = la jugada está en `accepts[i]`, que ya trae la solución y los mates alternativos precalculados.
// - Ninguna orden física se da por hecha hasta que el tablero la confirma Y lo confirmado coincide con lo
//   esperado (softwarerules §2.5 y §2.6). Si no, la sesión pasa a FAILED_HARDWARE y no continúa sola.
// - El tiempo de resolución solo corre en USER_TURN. En Caza de Errores, al agotarse el tiempo el robot ejecuta
//   la solución completa y la sesión termina sin estrellas.
// - Modos: campaña (progreso y desbloqueo), Clásico (Elo del jugador), Setup Rápido (≤ 6 piezas, cercanía
//   física) y Caza de Errores (18 s). Los modos libres no tocan el progreso de campaña.
import { type BoardConfirmation, PortError, type PuzzleBoardPort } from './board-port.js';
import type { PuzzleCatalog } from './catalog.js';
import { applyUci, type Placement, PlacementError, parsePlacement, placementOf, setupDistance, squareIndex } from './placement.js';
import type { ProgressStore } from './progress.js';
import type { Puzzle } from './schemas.js';
import { hintForThemes, type LevelKind, levelKind, patternNames, worldDef } from './worlds.js';

export type StartSpec =
  | { mode: 'campaign'; world: number; level: number }
  | { mode: 'rated' }
  | { mode: 'quick' }
  | { mode: 'timed' };
export type SessionMode = StartSpec['mode'];

export type PuzzlePhase =
  | 'IDLE'
  | 'SETUP'
  | 'OPPONENT_MOVE'
  | 'USER_TURN'
  | 'VALIDATING'
  | 'REVERTING'
  | 'COMPLETED'
  | 'FAILED_HARDWARE';

export type PuzzleErrorCode =
  | 'SESSION_ACTIVE'
  | 'LEVEL_LOCKED'
  | 'LEVEL_NOT_FOUND'
  | 'NO_PUZZLE_AVAILABLE'
  | 'NO_SESSION'
  | 'NOT_USER_TURN'
  | 'HINTS_DISABLED'
  | 'NO_MORE_HINTS'
  | 'PROMOTION_REQUIRED'
  | 'INVALID_MOVE'
  | 'BOARD_UNAVAILABLE';

export class PuzzleError extends Error {
  constructor(
    readonly code: PuzzleErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'PuzzleError';
  }
}

export interface Timeouts {
  /** Preparar el tablero puede implicar reubicar muchas piezas. */
  setupMs: number;
  /** Una jugada del robot (coincide con el límite por paso del núcleo: 30 s). */
  moveMs: number;
  /** Devolver la pieza, a veces con una captura que restituir. */
  revertMs: number;
}

export const DEFAULT_TIMEOUTS: Timeouts = { setupMs: 180_000, moveMs: 30_000, revertMs: 120_000 };
/** Caza de Errores: segundos de reloj por puzzle. */
export const TIMED_LIMIT_MS = 18_000;
/** Clásico: margen de rating alrededor del Elo del jugador. */
export const RATED_WINDOW = 100;
/** Setup Rápido: máximo de piezas sobre el tablero. */
export const QUICK_MAX_PIECES = 6;
/** Cuántos candidatos se consideran si no hay ninguno dentro de la ventana de rating. */
const RATED_FALLBACK = 20;

export interface CompletionResult {
  mode: SessionMode;
  /** `timeout` = Caza de Errores agotada: el robot ejecutó la solución y no hay estrellas. */
  outcome: 'solved' | 'timeout';
  stars: number;
  timeMs: number;
  errors: number;
  hintsUsed: number;
  /** Nombres de los patrones tácticos del puzzle, que solo se revelan al terminar. */
  patterns: string[];
  /** Consejo táctico del mundo, al superar el nivel 10 (mini-jefe). */
  tip: string | null;
  /** Solo campaña. */
  improved: boolean;
  newBest: boolean;
  unlocked: { world: number; level: number } | null;
  persisted: boolean;
  /** Solo Clásico: Elo antes y después de la partida. */
  elo: { before: number; after: number } | null;
}

export interface PuzzleSnapshot {
  phase: PuzzlePhase;
  session: null | {
    mode: SessionMode;
    puzzleId: string;
    world: number | null;
    level: number | null;
    kind: LevelKind | null;
    userColor: 'w' | 'b';
    /** Jugadas que debe hacer el usuario en total y cuántas lleva acertadas. */
    userMoves: number;
    step: number;
    errors: number;
    hintsUsed: number;
    hintsAllowed: boolean;
    board: { placement: Placement | null; lastMove: { from: string; to: string } | null };
    failure: { code: string } | null;
    result: CompletionResult | null;
    /** Caza de Errores: tiempo restante en ms. `null` en el resto de modos. */
    timeLeftMs: number | null;
  };
  at: number;
}

export interface HintResult {
  level: 1 | 2;
  text: string;
  /** Solo en la pista 2: casilla de origen de la pieza correcta. */
  square?: string;
}

export interface EngineOptions {
  catalog: PuzzleCatalog;
  progress: ProgressStore;
  port: PuzzleBoardPort;
  emit: (type: string, data: unknown) => void;
  now?: () => number;
  timeouts?: Partial<Timeouts>;
  /** Número aleatorio en [0, 1). Inyectable para pruebas. */
  random?: () => number;
  /** Límite de Caza de Errores, en ms. */
  timedLimitMs?: number;
}

interface Session {
  mode: SessionMode;
  puzzle: Puzzle;
  gen: number;
  phase: PuzzlePhase;
  /** Índice de la jugada del usuario que se espera (0..userMoves-1). */
  userIdx: number;
  errors: number;
  hintsUsed: number;
  /** Pistas pedidas en la jugada actual (máximo 2). */
  stepHints: number;
  placement: Placement | null;
  lastMove: { from: string; to: string } | null;
  userMs: number;
  turnStart: number | null;
  limitMs: number | null;
  failure: { code: string } | null;
  result: CompletionResult | null;
}

/** Marca interna: el resultado pertenece a una sesión que ya no existe. */
class Stale extends Error {}

const BUSY: readonly PuzzlePhase[] = ['SETUP', 'OPPONENT_MOVE', 'REVERTING'];
const move = (uci: string) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4) });

export class PuzzleEngine {
  private session: Session | null = null;
  private gen = 0;
  private controller = new AbortController();
  private readonly unsubscribe: () => void;
  private readonly timeouts: Timeouts;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly timedLimitMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Última disposición física confirmada; `null` si no se sabe (avería, cancelación en pleno movimiento). */
  private known: Placement | null = null;

  constructor(private readonly o: EngineOptions) {
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...o.timeouts };
    this.now = o.now ?? Date.now;
    this.random = o.random ?? Math.random;
    this.timedLimitMs = o.timedLimitMs ?? TIMED_LIMIT_MS;
    this.unsubscribe = o.port.onHumanMove((e) => this.onHumanMove(e.uci, e.placement));
  }

  /** Disposición física confirmada más reciente. */
  get boardPlacement(): Placement | null {
    return this.known;
  }

  get active(): boolean {
    const s = this.session;
    return s !== null && s.phase !== 'COMPLETED' && s.phase !== 'FAILED_HARDWARE';
  }

  // ── Órdenes de la pantalla ────────────────────────────────────────────────

  start(spec: StartSpec): PuzzleSnapshot {
    if (this.active) throw new PuzzleError('SESSION_ACTIVE', 'Ya hay un puzzle en curso: termínalo o abandónalo');
    const puzzle = this.select(spec);

    this.gen += 1;
    this.cancelPending();
    this.clearTimer();
    const s: Session = {
      mode: spec.mode,
      puzzle,
      gen: this.gen,
      phase: 'SETUP',
      userIdx: 0,
      errors: 0,
      hintsUsed: 0,
      stepHints: 0,
      placement: null,
      lastMove: null,
      userMs: 0,
      turnStart: null,
      limitMs: spec.mode === 'timed' ? this.timedLimitMs : null,
      failure: null,
      result: null,
    };
    this.session = s;
    this.emitState();
    const target = placementOf(puzzle.fen);
    const first = puzzle.moves[0] as string;
    this.launch(s, async () => {
      await this.command(s, 'SETUP', target, (sig) => this.o.port.setup(target, sig), this.timeouts.setupMs);
      const afterFirst = applyUci(target, first);
      await this.command(s, 'OPPONENT_MOVE', afterFirst, (sig) => this.o.port.playMove(first, sig), this.timeouts.moveMs);
      s.lastMove = move(first);
      this.enterUserTurn(s);
    });
    return this.snapshot();
  }

  /** Jugada hecha en la pantalla. El tablero la refleja y la validación llega por `onHumanMove`. */
  moveFromScreen(from: string, to: string, promotion?: string): void {
    const s = this.requireSession();
    if (s.phase !== 'USER_TURN' || !s.placement) throw new PuzzleError('NOT_USER_TURN', 'Todavía no es tu turno');
    let piece: string | null | undefined;
    try {
      piece = parsePlacement(s.placement)[squareIndex(from)];
      squareIndex(to);
    } catch (e) {
      if (e instanceof PlacementError) throw new PuzzleError('INVALID_MOVE', 'Casilla no válida');
      throw e;
    }
    if (!piece) throw new PuzzleError('INVALID_MOVE', 'No hay ninguna pieza en esa casilla');
    const white = piece === piece.toUpperCase();
    if ((white ? 'w' : 'b') !== s.puzzle.userColor) throw new PuzzleError('INVALID_MOVE', 'Esa pieza no es tuya');
    const promotes = piece.toLowerCase() === 'p' && to[1] === (white ? '8' : '1');
    if (promotes && !promotion) throw new PuzzleError('PROMOTION_REQUIRED', 'Elige la pieza en que corona el peón');
    if (promotion && !promotes) throw new PuzzleError('INVALID_MOVE', 'Esa jugada no es una promoción');
    try {
      this.o.port.moveFromScreen(`${from}${to}${promotion ?? ''}`);
    } catch (e) {
      if (e instanceof PortError) throw new PuzzleError('BOARD_UNAVAILABLE', e.message);
      throw e;
    }
  }

  hint(): HintResult {
    const s = this.requireSession();
    if (s.phase !== 'USER_TURN') throw new PuzzleError('NOT_USER_TURN', 'Las pistas se piden en tu turno');
    if (!this.hintsAllowed(s)) throw new PuzzleError('HINTS_DISABLED', 'Este nivel es un reto sin pistas');
    if (s.stepHints >= 2) throw new PuzzleError('NO_MORE_HINTS', 'Ya usaste las dos pistas de esta jugada');
    s.stepHints += 1;
    s.hintsUsed += 1;
    const expected = s.puzzle.accepts[s.userIdx]?.[0] as string;
    const hint: HintResult =
      s.stepHints === 1
        ? { level: 1, text: hintForThemes(s.puzzle.themes) }
        : { level: 2, text: 'Fíjate en la pieza que está en esta casilla.', square: expected.slice(0, 2) };
    this.o.emit('puzzle.hint', hint);
    this.emitState();
    return hint;
  }

  /** Abandona la sesión (o descarta la ya terminada). Para al robot si estaba en movimiento. */
  abort(): PuzzleSnapshot {
    const s = this.session;
    if (s) {
      this.gen += 1;
      this.cancelPending();
      this.clearTimer();
      // Si se cortó en pleno movimiento no se sabe cómo quedó el tablero.
      if (BUSY.includes(s.phase)) this.known = null;
      this.session = null;
      this.emitState();
    }
    return this.snapshot();
  }

  close(): void {
    this.unsubscribe();
    this.gen += 1;
    this.cancelPending();
    this.clearTimer();
    this.session = null;
  }

  snapshot(): PuzzleSnapshot {
    const s = this.session;
    if (!s) return { phase: 'IDLE', session: null, at: this.now() };
    const p = s.puzzle;
    return {
      phase: s.phase,
      at: this.now(),
      session: {
        mode: s.mode,
        puzzleId: p.id,
        world: p.world,
        level: p.level,
        kind: p.level === null ? null : levelKind(p.level),
        userColor: p.userColor,
        userMoves: p.userMoves,
        step: s.userIdx,
        errors: s.errors,
        hintsUsed: s.hintsUsed,
        hintsAllowed: this.hintsAllowed(s),
        board: { placement: s.placement, lastMove: s.lastMove },
        failure: s.failure,
        result: s.result,
        timeLeftMs: this.timeLeft(s),
      },
    };
  }

  // ── Selección ─────────────────────────────────────────────────────────────

  private select(spec: StartSpec): Puzzle {
    if (spec.mode === 'campaign') {
      const puzzle = this.o.catalog.slot(spec.world, spec.level);
      if (!puzzle) throw new PuzzleError('LEVEL_NOT_FOUND', 'Ese nivel no tiene puzzle todavía');
      if (!this.o.progress.isUnlocked(spec.world, spec.level)) throw new PuzzleError('LEVEL_LOCKED', 'Ese nivel está bloqueado');
      return puzzle;
    }
    const pool = this.o.catalog.pool;
    if (pool.length === 0) throw new PuzzleError('NO_PUZZLE_AVAILABLE', 'No hay puzzles para este modo todavía');

    if (spec.mode === 'rated') {
      const elo = this.o.progress.player.elo;
      let candidates = pool.filter((p) => Math.abs(p.rating - elo) <= RATED_WINDOW);
      if (candidates.length === 0) {
        candidates = [...pool].sort((a, b) => Math.abs(a.rating - elo) - Math.abs(b.rating - elo)).slice(0, RATED_FALLBACK);
      }
      return this.pick(candidates);
    }

    if (spec.mode === 'quick') {
      const small = pool.filter((p) => p.pieceCount <= QUICK_MAX_PIECES);
      if (small.length === 0) throw new PuzzleError('NO_PUZZLE_AVAILABLE', 'No hay puzzles de pocas piezas todavía');
      const from = this.known;
      if (!from) return this.pick(small);
      // Cercanía física: el puzzle que menos hay que reorganizar desde la disposición real del tablero.
      const dist = (p: Puzzle) => setupDistance(from, placementOf(p.fen));
      const best = Math.min(...small.map(dist));
      return this.pick(small.filter((p) => dist(p) === best));
    }

    return this.pick(pool); // timed
  }

  private pick(list: readonly Puzzle[]): Puzzle {
    const i = Math.min(list.length - 1, Math.floor(this.random() * list.length));
    return list[i] as Puzzle;
  }

  // ── Interno ───────────────────────────────────────────────────────────────

  private requireSession(): Session {
    if (!this.session) throw new PuzzleError('NO_SESSION', 'No hay ningún puzzle en curso');
    return this.session;
  }

  /** El nivel 20 es "reto táctico sin pistas". Los puzzles libres sí admiten pistas. */
  private hintsAllowed(s: Session): boolean {
    return !(s.puzzle.world !== null && s.puzzle.level === 20);
  }

  private timeLeft(s: Session): number | null {
    if (s.limitMs === null) return null;
    const running = s.phase === 'USER_TURN' && s.turnStart !== null ? this.now() - s.turnStart : 0;
    return Math.max(0, s.limitMs - s.userMs - running);
  }

  private emitState(): void {
    this.o.emit('puzzle.state', this.snapshot());
  }

  private setPhase(s: Session, phase: PuzzlePhase): void {
    s.phase = phase;
    this.emitState();
  }

  private assertAlive(s: Session): void {
    if (this.session !== s || s.gen !== this.gen) throw new Stale();
  }

  /** Corta lo que el tablero tenga en curso y prepara un controlador limpio para la siguiente orden. */
  private cancelPending(): void {
    this.controller.abort();
    this.controller = new AbortController();
    this.o.port.cancel();
  }

  private launch(s: Session, job: () => Promise<void>): void {
    void job().catch((e) => this.fail(s, e));
  }

  private withTimeout(p: Promise<BoardConfirmation>, ms: number): Promise<BoardConfirmation> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.cancelPending();
        reject(new PortError('MOTION_TIMEOUT', 'El tablero no confirmó a tiempo'));
      }, ms);
      p.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e: unknown) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  }

  /** Una orden física completa: enviar, esperar confirmación y comprobar que coincide con lo esperado. */
  private async command(
    s: Session,
    phase: PuzzlePhase,
    expected: Placement,
    send: (signal: AbortSignal) => Promise<BoardConfirmation>,
    timeoutMs: number,
  ): Promise<void> {
    this.assertAlive(s);
    this.setPhase(s, phase);
    let res: BoardConfirmation;
    try {
      res = await this.withTimeout(send(this.controller.signal), timeoutMs);
    } catch (e) {
      this.assertAlive(s);
      throw e;
    }
    this.assertAlive(s);
    this.known = res.placement;
    if (res.placement !== expected) throw new PortError('BOARD_STATE_MISMATCH', 'El tablero no coincide con la posición esperada');
    s.placement = expected;
  }

  private enterUserTurn(s: Session): void {
    this.assertAlive(s);
    s.turnStart = this.now();
    this.setPhase(s, 'USER_TURN');
    this.armTimer(s);
  }

  private pauseTurnClock(s: Session): void {
    this.clearTimer();
    if (s.turnStart !== null) s.userMs += Math.max(0, this.now() - s.turnStart);
    s.turnStart = null;
  }

  // ── Reloj de Caza de Errores ──────────────────────────────────────────────

  private armTimer(s: Session): void {
    this.clearTimer();
    if (s.limitMs === null) return;
    const remaining = Math.max(0, s.limitMs - s.userMs);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onTimeLimit(s);
    }, remaining);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private onTimeLimit(s: Session): void {
    if (this.session !== s || s.gen !== this.gen || s.phase !== 'USER_TURN') return;
    this.pauseTurnClock(s);
    this.setPhase(s, 'OPPONENT_MOVE');
    this.launch(s, () => this.playSolution(s));
  }

  /** El robot juega la solución completa desde el paso actual y la sesión termina sin estrellas. */
  private async playSolution(s: Session): Promise<void> {
    for (let i = s.userIdx; i < s.puzzle.userMoves; i++) {
      const best = (s.puzzle.accepts[i] as string[])[0] as string;
      await this.command(s, 'OPPONENT_MOVE', applyUci(s.placement as Placement, best), (sig) => this.o.port.playMove(best, sig), this.timeouts.moveMs);
      s.lastMove = move(best);
      if (i < s.puzzle.userMoves - 1) {
        const reply = s.puzzle.moves[2 * i + 2] as string;
        await this.command(s, 'OPPONENT_MOVE', applyUci(s.placement as Placement, reply), (sig) => this.o.port.playMove(reply, sig), this.timeouts.moveMs);
        s.lastMove = move(reply);
      }
    }
    this.finish(s, 'timeout');
  }

  private fail(s: Session, e: unknown): void {
    if (e instanceof Stale || this.session !== s || s.gen !== this.gen) return;
    this.pauseTurnClock(s);
    let code = 'INTERNAL';
    if (e instanceof PortError) code = e.code;
    else if (e instanceof PlacementError) code = 'BOARD_STATE_MISMATCH';
    else console.error('[puzzles] error inesperado:', e);
    this.cancelPending();
    // Tras una avería no se asume nada del tablero: la próxima sesión parte de una preparación completa.
    if (code !== 'BOARD_STATE_MISMATCH') this.known = null;
    s.failure = { code };
    this.setPhase(s, 'FAILED_HARDWARE');
    this.o.emit('puzzle.failed', { code });
  }

  /** Jugada hecha por la persona (en el tablero físico o reflejada desde la pantalla). */
  private onHumanMove(uci: string, observed?: Placement): void {
    const s = this.session;
    if (!s || s.phase !== 'USER_TURN' || !s.placement) {
      this.o.emit('puzzle.ignored-move', { uci, phase: s?.phase ?? 'IDLE' });
      return;
    }
    const before = s.placement;
    let after: Placement;
    try {
      after = applyUci(before, uci);
    } catch {
      this.o.emit('puzzle.ignored-move', { uci, phase: s.phase });
      return;
    }
    if (observed !== undefined && observed !== after) {
      this.fail(s, new PortError('BOARD_STATE_MISMATCH', 'El tablero no coincide con la jugada'));
      return;
    }
    this.pauseTurnClock(s);
    this.setPhase(s, 'VALIDATING');
    const accepted = s.puzzle.accepts[s.userIdx] ?? [];
    if (accepted.includes(uci)) this.accept(s, uci, after);
    else this.reject(s, uci, before, after);
  }

  private accept(s: Session, uci: string, after: Placement): void {
    s.placement = after;
    this.known = after;
    s.lastMove = move(uci);
    const isMainLine = uci === s.puzzle.moves[2 * s.userIdx + 1];
    const last = s.userIdx === s.puzzle.userMoves - 1;
    // Un mate alternativo (acepta[i] distinto de la línea principal) termina el puzzle igual que la última jugada.
    if (last || !isMainLine) {
      this.finish(s, 'solved');
      return;
    }
    const reply = s.puzzle.moves[2 * s.userIdx + 2] as string;
    const expected = applyUci(after, reply);
    this.launch(s, async () => {
      await this.command(s, 'OPPONENT_MOVE', expected, (sig) => this.o.port.playMove(reply, sig), this.timeouts.moveMs);
      s.lastMove = move(reply);
      s.userIdx += 1;
      s.stepHints = 0;
      this.enterUserTurn(s);
    });
  }

  private reject(s: Session, uci: string, before: Placement, after: Placement): void {
    s.errors += 1;
    const previousMove = s.lastMove;
    s.placement = after;
    this.known = after;
    s.lastMove = move(uci);
    this.o.emit('puzzle.wrong-move', { uci, errors: s.errors });
    this.launch(s, async () => {
      await this.command(s, 'REVERTING', before, (sig) => this.o.port.revert(before, sig), this.timeouts.revertMs);
      s.lastMove = previousMove;
      this.enterUserTurn(s);
    });
  }

  private finish(s: Session, outcome: 'solved' | 'timeout'): void {
    this.pauseTurnClock(s);
    const p = s.puzzle;
    const stars = outcome === 'timeout' ? 0 : s.errors > 0 ? 1 : Math.max(1, 3 - s.hintsUsed);

    let improved = false;
    let newBest = false;
    let unlocked: CompletionResult['unlocked'] = null;
    let persisted = true;
    let elo: CompletionResult['elo'] = null;

    if (s.mode === 'campaign' && p.world !== null && p.level !== null) {
      const o = this.o.progress.complete(p.world, p.level, stars, s.userMs);
      ({ improved, newBest, unlocked, persisted } = o);
    } else if (s.mode === 'rated' && outcome === 'solved') {
      // Score del Elo: 1 sin errores ni pistas, 0,5 con pistas, 0 con algún error.
      const score = s.errors > 0 ? 0 : s.hintsUsed > 0 ? 0.5 : 1;
      const r = this.o.progress.rate(p.rating, score);
      elo = { before: r.before, after: r.after };
      persisted = r.persisted;
    }

    s.result = {
      mode: s.mode,
      outcome,
      stars,
      timeMs: s.userMs,
      errors: s.errors,
      hintsUsed: s.hintsUsed,
      patterns: patternNames(p.themes),
      tip: p.level === 10 && p.world !== null ? (worldDef(p.world)?.tip ?? null) : null,
      improved,
      newBest,
      unlocked,
      persisted,
      elo,
    };
    this.setPhase(s, 'COMPLETED');
    this.o.emit('puzzle.completed', s.result);
  }
}
