import { describe, expect, it } from 'vitest';
import { EndpointDetector, rms, toPcm16 } from '../src/services/voice/stt';

describe('audio de la entrada por voz', () => {
  it('baja de 48 kHz a 16 kHz y convierte a enteros de 16 bits', () => {
    const input = new Float32Array(480).fill(0.5);
    const out = toPcm16(input, 48000);
    expect(out.length).toBe(160);
    expect(out[0]).toBe(Math.round(0.5 * 0x7fff));
    expect(toPcm16(new Float32Array([1, 1, 1, -1, -1, -1]), 48000)).toEqual(new Int16Array([0x7fff, -0x8000]));
  });

  it('recorta lo que se sale de rango', () => {
    expect(toPcm16(new Float32Array([3, 3, 3]), 48000)[0]).toBe(0x7fff);
  });

  it('rms de silencio y de señal', () => {
    expect(rms(new Float32Array(100))).toBe(0);
    expect(rms(new Float32Array(100).fill(0.5))).toBeCloseTo(0.5);
  });

  it('detecta el fin de la frase: habla, calla y para', () => {
    const d = new EndpointDetector();
    expect(d.push(0.001, 250)).toBe('continue');
    expect(d.push(0.1, 250)).toBe('continue');
    expect(d.push(0.001, 400)).toBe('continue');
    expect(d.push(0.001, 600)).toBe('stop');
    expect(d.heardSpeech).toBe(true);
  });

  it('si nadie habla, para sin enviar nada', () => {
    const d = new EndpointDetector();
    let r: 'continue' | 'stop' = 'continue';
    for (let i = 0; i < 20 && r === 'continue'; i++) r = d.push(0.001, 250);
    expect(r).toBe('stop');
    expect(d.heardSpeech).toBe(false);
  });

  it('nunca graba más del máximo', () => {
    const d = new EndpointDetector();
    let r: 'continue' | 'stop' = 'continue';
    for (let i = 0; i < 100 && r === 'continue'; i++) r = d.push(0.2, 250);
    expect(r).toBe('stop');
  });
});
