import { describe, expect, it } from 'vitest';
import { hasMaster, phaseCopy, resultText } from '../src/features/game/game-helpers';
import { gameSnapshotSchema } from '../src/types/game';
import { errorCopy } from '../src/types/errors';

const base = { schemaVersion: 1, gameId: 'g', revision: 1, phase: 'THINKING', mode: 'online', fen: 'x', turn: 'b', humanColor: 'w', moves: [], clocks: { w: null, b: null, running: null, at: 0 }, opponent: null, peer: { name: 'Ana' }, legalTargets: {}, promotionRequired: null, result: null, errorCode: null };

describe('modo online en la pantalla', () => {
  it('el contrato acepta modo online y rival; sin peer queda en null', () => {
    const s = gameSnapshotSchema.parse(base);
    expect(s.peer?.name).toBe('Ana');
    const { peer: _p, ...noPeer } = base;
    expect(gameSnapshotSchema.parse({ ...noPeer, mode: 'human-vs-robot' }).peer).toBeNull();
  });
  it('online no tiene maestro', () => {
    expect(hasMaster('online')).toBe(false);
    expect(hasMaster('human-vs-robot')).toBe(true);
  });
  it('textos con el nombre del rival y abandono', () => {
    const s = gameSnapshotSchema.parse(base);
    expect(phaseCopy(s, 'M', null).title).toBe('Juega Ana');
    expect(resultText({ winner: 'w', reason: 'abandonment' }, s).title).toBe('Ganaste');
    expect(resultText({ winner: 'b', reason: 'timeout' }, s).detail).toContain('Ana');
  });
  it('errores online con explicación', () => {
    for (const c of ['ONLINE_UNAVAILABLE', 'ROOM_NOT_FOUND', 'ROOM_FULL', 'ONLINE_DESYNC']) expect(errorCopy(c).title).not.toMatch(/desconocido/i);
  });
});
