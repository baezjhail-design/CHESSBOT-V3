import { describe, expect, it } from 'vitest';
import { coalesce } from '../src/state/coalesce';
import type { ServerMessage } from '../src/types/events';
import type { GameSnapshot } from '../src/types/game';

const snap = (gameId: string, revision: number): ServerMessage => ({
  type: 'game.snapshot',
  data: { schemaVersion: 1, gameId, revision, phase: 'WAITING_FOR_HUMAN', mode: 'human-vs-robot', fen: 'x', turn: 'w', humanColor: 'w', moves: [], clocks: { w: null, b: null, running: null, at: 0 }, opponent: null, legalTargets: {}, promotionRequired: null, result: null, errorCode: null, peer: null } as GameSnapshot,
});
const motion = (commandId: string, x: number): ServerMessage => ({ type: 'motion.progress', data: { commandId, status: 'running', from: 'e2', to: 'e4', phase: 'carrying', waypoints: [], position: [x, 0], magnet: true, errorCode: null } });
const sensors = (n: number): ServerMessage => ({ type: 'sensors.observation', data: { occupied: [], lifted: null, mismatches: [], at: n } });
const error = (at: number): ServerMessage => ({ type: 'system.error', data: { code: 'X', severity: 'error', correlationId: null, at } });

describe('coalesce', () => {
  it('deja solo el último avance del mismo comando', () => {
    const out = coalesce([motion('a', 1), motion('a', 2), motion('a', 3)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ data: { position: [3, 0] } });
  });
  it('no mezcla comandos distintos', () => {
    expect(coalesce([motion('a', 1), motion('b', 1), motion('a', 2)])).toHaveLength(2);
  });
  it('conserva el snapshot más reciente de cada partida y descarta los viejos', () => {
    const out = coalesce([snap('g1', 3), snap('g1', 5), snap('g1', 4), snap('g2', 1)]);
    expect(out.map((m) => (m.type === 'game.snapshot' ? `${m.data.gameId}:${m.data.revision}` : ''))).toEqual(['g1:5', 'g2:1']);
  });
  it('mantiene el orden relativo y no pierde ningún error', () => {
    const out = coalesce([error(1), sensors(1), error(2), sensors(2), motion('a', 1)]);
    expect(out.map((m) => m.type)).toEqual(['system.error', 'system.error', 'sensors.observation', 'motion.progress']);
  });
  it('una ráfaga de un solo mensaje pasa intacta', () => {
    const batch = [sensors(1)];
    expect(coalesce(batch)).toBe(batch);
  });
});
