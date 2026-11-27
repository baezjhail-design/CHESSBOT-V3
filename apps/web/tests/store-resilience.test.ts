import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameGateway } from '../src/services/gateway';
import type { GameSnapshot } from '../src/types/game';
import type { ServerMessage } from '../src/types/events';

const base: GameSnapshot = {
  schemaVersion: 1, gameId: 'g1', revision: 4, phase: 'WAITING_FOR_HUMAN', mode: 'human-vs-robot',
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', turn: 'w', humanColor: 'w', moves: [],
  clocks: { w: null, b: null, running: null, at: 1 }, opponent: { masterId: 'tal', elo: 2400 },
  legalTargets: {}, promotionRequired: null, result: null, errorCode: null, peer: null,
};
const snap = (patch: Partial<GameSnapshot>): ServerMessage => ({ type: 'game.snapshot', data: { ...base, ...patch } });

function fakeGateway(overrides: Partial<GameGateway>): GameGateway {
  const nope = () => Promise.resolve();
  return {
    kind: 'real', connect: () => () => undefined, retry: () => undefined, getCatalog: () => Promise.reject(new Error('x')), getGame: () => Promise.resolve(null),
    createGame: nope, pause: nope, resume: nope, reset: nope, resign: nope, stopMotion: nope, requestMove: nope, verifyBoard: nope, home: nope, ...overrides,
  };
}

describe('almacén ante una API lenta (Stockfish pensando)', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const fresh = async () => {
    // Tras `resetModules` el almacén usa su propia copia de ApiError: el error de la prueba debe salir de la misma.
    const { useGame } = await import('../src/state/game-store');
    const { ApiError } = await import('../src/services/api-client');
    useGame.setState({ snapshot: base, snapshotAt: Date.now(), errors: [], log: [], pending: null });
    return { useGame, ApiError };
  };

  it('una orden que agota el tiempo pero que sí se aplicó NO se da por fallida', async () => {
    const { useGame, ApiError } = await fresh();
    const gateway = fakeGateway({
      requestMove: () => Promise.reject(new ApiError('tarde', 0, 'TIMEOUT')),
      // El motor terminó mientras tanto: la partida avanzó.
      getGame: () => Promise.resolve({ ...base, revision: 6, phase: 'THINKING' }),
    });
    useGame.setState({ gateway });
    const ok = await useGame.getState().requestMove({ from: 'e2', to: 'e4' });
    expect(ok).toBe(true);
    expect(useGame.getState().errors).toHaveLength(0);
    expect(useGame.getState().snapshot?.revision).toBe(6);
  });

  it('una orden que agota el tiempo y no cambió nada sí se informa como fallo', async () => {
    const { useGame, ApiError } = await fresh();
    const gateway = fakeGateway({
      requestMove: () => Promise.reject(new ApiError('tarde', 0, 'TIMEOUT')),
      getGame: () => Promise.resolve({ ...base }),
    });
    useGame.setState({ gateway });
    expect(await useGame.getState().requestMove({ from: 'e2', to: 'e4' })).toBe(false);
    expect(useGame.getState().errors[0]?.code).toBe('DEVICE_OFFLINE');
    expect(useGame.getState().pending).toBeNull();
  });

  it('un rechazo de la API (jugada ilegal) no consulta nada y muestra su código', async () => {
    const { useGame, ApiError } = await fresh();
    const getGame = vi.fn(() => Promise.resolve(null));
    useGame.setState({ gateway: fakeGateway({ requestMove: () => Promise.reject(new ApiError('no', 422, 'INVALID_MOVE')), getGame }) });
    expect(await useGame.getState().requestMove({ from: 'e2', to: 'e5' })).toBe(false);
    expect(getGame).not.toHaveBeenCalled();
    expect(useGame.getState().errors[0]?.code).toBe('INVALID_MOVE');
  });

  it('un snapshot repetido o lecturas idénticas de sensores no repintan la pantalla', async () => {
    const { useGame } = await fresh();
    const listener = vi.fn();
    const unsubscribe = useGame.subscribe(listener);
    const reading: ServerMessage = { type: 'sensors.observation', data: { occupied: ['e2', 'e4'], lifted: null, mismatches: [], at: 1 } };
    useGame.getState().dispatchMany([reading]);
    expect(listener).toHaveBeenCalledTimes(1);
    // Misma lectura (solo cambia la marca de hora): ni una notificación.
    useGame.getState().dispatchMany([{ type: 'sensors.observation', data: { occupied: ['e4', 'e2'], lifted: null, mismatches: [], at: 2 } }]);
    useGame.getState().dispatch({ type: 'sensors.observation', data: { occupied: ['e2', 'e4'], lifted: null, mismatches: [], at: 3 } });
    expect(listener).toHaveBeenCalledTimes(1);
    // El mismo snapshot con otra marca de hora del servidor: el objeto del estado no cambia, así que la partida no se repinta.
    const before = useGame.getState().snapshot;
    useGame.getState().dispatch(snap({ clocks: { w: null, b: null, running: null, at: 999 } }));
    expect(useGame.getState().snapshot).toBe(before);
    const calls = listener.mock.calls.length;
    // Un cambio real sí.
    useGame.getState().dispatch({ type: 'sensors.observation', data: { occupied: ['e2'], lifted: 'e4', mismatches: [], at: 4 } });
    expect(listener.mock.calls.length).toBe(calls + 1);
    unsubscribe();
  });

  it('una ráfaga entera se aplica con una sola notificación', async () => {
    const { useGame } = await fresh();
    const listener = vi.fn();
    const unsubscribe = useGame.subscribe(listener);
    const motion = (x: number): ServerMessage => ({ type: 'motion.progress', data: { commandId: 'c', status: 'running', from: 'e2', to: 'e4', phase: 'carrying', waypoints: [], position: [x, 1], magnet: true, errorCode: null } });
    useGame.getState().dispatchMany([motion(1), motion(2), snap({ revision: 5, phase: 'EXECUTING_ROBOT_MOVE' }), motion(3)]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(useGame.getState().motion?.position).toEqual([3, 1]);
    expect(useGame.getState().snapshot?.revision).toBe(5);
    unsubscribe();
  });

  it('un snapshot con revisión vieja nunca pisa uno nuevo', async () => {
    const { useGame } = await fresh();
    useGame.getState().dispatch(snap({ revision: 3, fen: 'viejo' }));
    expect(useGame.getState().snapshot?.revision).toBe(4);
    expect(useGame.getState().snapshot?.fen).not.toBe('viejo');
  });
});
