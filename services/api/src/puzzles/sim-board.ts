// Tablero simulado para el motor de puzzles: sin hardware y sin reglas de ajedrez.
// Es el "simulador de eventos de hardware" del plan. Permite inyectar averías para probar los caminos de fallo.
import { type BoardConfirmation, type HumanMoveEvent, PortError, type PuzzleBoardPort } from './board-port.js';
import { applyUci, type Placement } from './placement.js';

export interface SimBoardOptions {
  /** Retardo de cada orden, en ms (el robot real tarda segundos). 0 = inmediato. */
  delayMs?: number;
  /** Disposición con la que empieza el tablero; `null` = desconocida hasta el primer `setup`. */
  initial?: Placement | null;
}

type Fault = { kind: 'fail'; code: string } | { kind: 'hang' } | { kind: 'mismatch'; placement: Placement };

export class SimBoard implements PuzzleBoardPort {
  readonly physical = false;
  placement: Placement | null;
  private readonly delayMs: number;
  private readonly listeners = new Set<(e: HumanMoveEvent) => void>();
  private fault: Fault | null = null;
  private readonly pending = new Set<() => void>();

  constructor(opts: SimBoardOptions = {}) {
    this.delayMs = opts.delayMs ?? 0;
    this.placement = opts.initial ?? null;
  }

  // ── Averías, para pruebas ──
  /** La próxima orden termina con error. */
  failNext(code = 'MOTION_FAILED'): void {
    this.fault = { kind: 'fail', code };
  }
  /** La próxima orden no termina nunca (hasta cancelar o agotar el tiempo). */
  hangNext(): void {
    this.fault = { kind: 'hang' };
  }
  /** La próxima orden "termina" pero el tablero confirma otra disposición. */
  mismatchNext(placement: Placement): void {
    this.fault = { kind: 'mismatch', placement };
  }

  /** Simula que una persona mueve una pieza sobre el tablero físico. */
  human(uci: string): void {
    this.moveFromScreen(uci);
  }

  // ── Puerto ──
  async setup(target: Placement, signal: AbortSignal): Promise<BoardConfirmation> {
    return this.run(signal, () => target);
  }

  async playMove(uci: string, signal: AbortSignal): Promise<BoardConfirmation> {
    return this.run(signal, () => {
      if (!this.placement) throw new PortError('BOARD_NOT_READY', 'El tablero no está preparado');
      return applyUci(this.placement, uci);
    });
  }

  async revert(target: Placement, signal: AbortSignal): Promise<BoardConfirmation> {
    return this.run(signal, () => target);
  }

  moveFromScreen(uci: string): void {
    if (!this.placement) throw new PortError('BOARD_NOT_READY', 'El tablero no está preparado');
    this.placement = applyUci(this.placement, uci);
    for (const cb of [...this.listeners]) cb({ uci, placement: this.placement });
  }

  onHumanMove(cb: (e: HumanMoveEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  cancel(): void {
    for (const release of [...this.pending]) release();
  }

  // ── Interno ──
  private async run(signal: AbortSignal, compute: () => Placement): Promise<BoardConfirmation> {
    const fault = this.fault;
    this.fault = null;
    await this.wait(signal, fault?.kind === 'hang');
    if (fault?.kind === 'fail') throw new PortError(fault.code);
    const next = compute();
    if (fault?.kind === 'mismatch') {
      this.placement = fault.placement;
      return { placement: fault.placement };
    }
    this.placement = next;
    return { placement: next };
  }

  /** Espera el retardo del robot. Una orden "colgada" solo termina cancelándola. */
  private wait(signal: AbortSignal, forever: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (err?: PortError) => {
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        this.pending.delete(onAbort);
        if (err) reject(err);
        else resolve();
      };
      const onAbort = () => finish(new PortError('CANCELLED', 'Orden cancelada'));
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort);
      this.pending.add(onAbort);
      if (!forever) timer = setTimeout(() => finish(), this.delayMs);
    });
  }
}
