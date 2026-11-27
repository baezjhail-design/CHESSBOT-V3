// Puerto del motor de puzzles hacia el tablero físico. El motor no sabe si detrás hay el simulador o el
// núcleo C++ con sus ESP32: solo da órdenes y espera confirmaciones (softwarerules §2.5).
//
// Cada orden devuelve la disposición que el tablero CONFIRMA, no la que se esperaba. El motor compara las
// dos: si difieren, no se continúa (§2.6). Enviar una orden no es haberla ejecutado.
import type { Placement } from './placement.js';

export class PortError extends Error {
  constructor(
    /** MOTION_TIMEOUT, MOTION_FAILED, DEVICE_OFFLINE, BOARD_STATE_MISMATCH, BOARD_NOT_READY, CANCELLED… */
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'PortError';
  }
}

export interface BoardConfirmation {
  /** Disposición que el tablero confirma tras la orden. */
  placement: Placement;
}

export interface HumanMoveEvent {
  uci: string;
  /** Disposición observada tras la jugada, si el tablero la conoce. */
  placement?: Placement;
}

export interface PuzzleBoardPort {
  /** `true` si mueve piezas de verdad. El simulador no: puede convivir con una partida del núcleo. */
  readonly physical: boolean;
  /** Colocar las piezas en esta disposición, con la ruta más corta posible. */
  setup(target: Placement, signal: AbortSignal): Promise<BoardConfirmation>;
  /** El robot ejecuta una jugada (la del rival o la solución al agotarse el tiempo). */
  playMove(uci: string, signal: AbortSignal): Promise<BoardConfirmation>;
  /**
   * Devolver el tablero a una disposición anterior tras una jugada incorrecta. Es el mismo problema que
   * `setup`: el adaptador decide cómo restituir también una pieza capturada.
   */
  revert(target: Placement, signal: AbortSignal): Promise<BoardConfirmation>;
  /** Jugada hecha en pantalla. El tablero la refleja y, una vez reflejada, emite `onHumanMove`. */
  moveFromScreen(uci: string): void;
  /** Suscripción a jugadas hechas por la persona (en el tablero físico o reflejadas desde la pantalla). */
  onHumanMove(cb: (e: HumanMoveEvent) => void): () => void;
  /** Parada inmediata de lo que esté en curso. */
  cancel(): void;
}
