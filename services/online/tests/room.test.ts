import { describe, expect, it } from 'vitest';
import { ABANDON_MS, HOLD_MAX_MS, Room } from '../src/room';
import { cleanName, issueToken, verifyToken } from '../src/auth';

const host = { id: 'a'.repeat(16), name: 'Ana' };
const guest = { id: 'b'.repeat(16), name: 'Beto' };
const mk = (minutes: number | null = 5, inc = 0, color: 'w' | 'b' = 'w') => {
  const r = new Room('ABC234', { hostColor: color, minutes, incrementSeconds: inc }, host, 0);
  r.setConnected(host.id, true, 0);
  return r;
};
const start = (r: Room, t = 0) => { expect(r.join(guest, t)).toBe('ok'); r.setConnected(guest.id, true, t); };

describe('Room', () => {
  it('empieza al entrar el segundo jugador y rechaza un tercero', () => {
    const r = mk();
    expect(r.status).toBe('waiting');
    start(r, 100);
    expect(r.status).toBe('playing');
    expect(r.join({ id: 'c'.repeat(16), name: 'Cris' }, 200)).toBe('full');
    expect(r.join(host, 200)).toBe('rejoin');
  });

  it('valida turno, legalidad y desfase de jugadas', () => {
    const r = mk();
    start(r);
    expect(r.move(guest.id, { from: 'e7', to: 'e5' }, 0, 10)).toEqual({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(r.move(host.id, { from: 'e2', to: 'e5' }, 0, 10)).toEqual({ ok: false, code: 'ILLEGAL_MOVE' });
    expect(r.move(host.id, { from: 'e2', to: 'e4' }, 0, 10).ok).toBe(true);
    expect(r.move(host.id, { from: 'd2', to: 'd4' }, 1, 20)).toEqual({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(r.move(guest.id, { from: 'e7', to: 'e5' }, 0, 30)).toEqual({ ok: false, code: 'STALE_MOVE' }); // ya hay 1 jugada
    expect(r.move(guest.id, { from: 'e7', to: 'e5' }, 1, 30).ok).toBe(true);
    expect(r.move({ id: 'z'.repeat(16) } as never, { from: 'a2', to: 'a3' }, 2, 40)).toEqual({ ok: false, code: 'NOT_A_PLAYER' });
  });

  it('el reloj corre para quien mueve, suma incremento y cae por tiempo', () => {
    const r = mk(1, 2); // 60 s + 2 s
    start(r, 0);
    r.move(host.id, { from: 'e2', to: 'e4' }, 0, 10_000);
    expect(r.view(10_000, 'w').clocks.w).toBe(52_000); // 60 − 10 + 2
    expect(r.view(15_000, 'w').clocks.b).toBe(55_000);
    expect(r.tick(69_000)).toBe(false); // negras empezaron en 10 s con 60 s
    expect(r.tick(70_001)).toBe(true);
    expect(r.result?.reason).toBe('timeout');
  });

  it('pierde por tiempo cuando se acaba', () => {
    const r = mk(1, 0);
    start(r, 0);
    expect(r.tick(59_000)).toBe(false);
    expect(r.tick(60_001)).toBe(true);
    expect(r.result).toEqual({ winner: 'b', reason: 'timeout' });
    expect(r.status).toBe('over');
  });

  it('una jugada que llega con el tiempo agotado no se acepta', () => {
    const r = mk(1, 0);
    start(r, 0);
    expect(r.move(host.id, { from: 'e2', to: 'e4' }, 0, 61_000)).toEqual({ ok: false, code: 'NOT_PLAYING' });
    expect(r.result?.reason).toBe('timeout');
  });

  it('mate del loco y promoción obligatoria', () => {
    const r = mk(null);
    start(r);
    for (const [who, from, to] of [[host, 'f2', 'f3'], [guest, 'e7', 'e5'], [host, 'g2', 'g4'], [guest, 'd8', 'h4']] as const) {
      expect(r.move(who.id, { from, to }, undefined, 1).ok).toBe(true);
    }
    expect(r.result).toEqual({ winner: 'b', reason: 'checkmate' });
    const p = mk(null);
    start(p);
    for (const [who, from, to] of [[host, 'a2', 'a4'], [guest, 'b7', 'b5'], [host, 'a4', 'b5'], [guest, 'a7', 'a6'], [host, 'b5', 'a6'], [guest, 'c8', 'b7'], [host, 'a6', 'b7'], [guest, 'b8', 'c6']] as const) p.move(who.id, { from, to }, undefined, 1);
    expect(p.move(host.id, { from: 'b7', to: 'a8' }, undefined, 2)).toEqual({ ok: false, code: 'PROMOTION_REQUIRED' });
    const ok = p.move(host.id, { from: 'b7', to: 'a8', promotion: 'q' }, undefined, 3);
    expect(ok.ok && ok.record.san).toBe('bxa8=Q');
  });

  it('rendirse y abandono por desconexión', () => {
    const r = mk(null);
    start(r, 0);
    expect(r.resign(guest.id, 5)).toBe(true);
    expect(r.result).toEqual({ winner: 'w', reason: 'resignation' });
    const a = mk(null);
    start(a, 0);
    a.setConnected(guest.id, false, 1000);
    expect(a.tick(1000 + ABANDON_MS - 1)).toBe(false);
    expect(a.tick(1000 + ABANDON_MS + 1)).toBe(true);
    expect(a.result).toEqual({ winner: 'w', reason: 'abandonment' });
    const b = mk(null);
    start(b, 0);
    b.setConnected(guest.id, false, 1000);
    b.setConnected(guest.id, true, 50_000); // vuelve a tiempo
    expect(b.tick(1000 + ABANDON_MS + 1)).toBe(false);
  });

  it('el anfitrión puede detener su reloj mientras su robot mueve, con tope', () => {
    const r = mk(1, 0, 'b'); // anfitrión con negras
    start(r, 0);
    r.move(guest.id, { from: 'e2', to: 'e4' }, 0, 1000); // el rival (blancas) mueve; ahora corre el reloj del anfitrión
    expect(r.setHold(guest.id, true, 1000)).toBe(false); // solo el anfitrión
    expect(r.setHold(host.id, true, 1000)).toBe(true);
    expect(r.view(11_000, 'b').clocks.b).toBe(60_000); // quieto durante el “hold”
    r.setHold(host.id, false, 11_000);
    expect(r.view(13_000, 'b').clocks.b).toBe(58_000);
    r.setHold(host.id, true, 13_000);
    r.tick(13_000 + HOLD_MAX_MS + 1); // el tope lo suelta
    expect(r.view(13_000 + HOLD_MAX_MS + 3000, 'b').clocks.b).toBeLessThan(58_000);
  });

  it('se guarda y se restaura sin cobrar el tiempo caído', () => {
    const r = mk(5);
    start(r, 0);
    r.move(host.id, { from: 'e2', to: 'e4' }, 0, 1000);
    const copy = Room.fromJSON(JSON.parse(JSON.stringify(r.toJSON())))!;
    copy.rebase(500_000);
    expect(copy.moves).toHaveLength(1);
    expect(copy.view(500_000, 'b').clocks.b).toBe(300_000 - 0 - 0 - (0)); // negras no gastaron nada aún: 5 min
    expect(copy.turn).toBe('b');
  });
});

describe('auth', () => {
  it('firma y verifica, y rechaza manipulaciones', () => {
    const { token, id, name } = issueToken('s'.repeat(32), 'Ana María');
    expect(verifyToken('s'.repeat(32), token)).toEqual({ id, name });
    expect(verifyToken('x'.repeat(32), token)).toBeNull();
    const [p, m] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ id, name: 'Otro' })).toString('base64url');
    expect(verifyToken('s'.repeat(32), `${forged}.${m}`)).toBeNull();
    expect(verifyToken('s'.repeat(32), `${p}.`)).toBeNull();
    expect(verifyToken('s'.repeat(32), 12)).toBeNull();
  });
  it('valida nombres', () => {
    expect(cleanName(' Ana  María ')).toBe('Ana María');
    for (const bad of ['', 'a', 'x'.repeat(21), '<script>', '  ', '😀😀', null, 5]) expect(cleanName(bad)).toBeNull();
  });
});
