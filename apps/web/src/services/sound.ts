// Sonidos de las jugadas, sintetizados (sin archivos). Todo es opcional y falla en silencio.
// Los sellos y la voz de cada maestro viven en `./voice`.
import { withAudio } from './audio-core';

export type SoundKind = 'move' | 'capture' | 'check' | 'end';

interface Tone {
  freq: number;
  duration: number;
  gain: number;
  type: OscillatorType;
  delay?: number;
}

const SOUNDS: Record<SoundKind, Tone[]> = {
  move: [{ freq: 190, duration: 0.09, gain: 0.22, type: 'triangle' }],
  capture: [
    { freq: 150, duration: 0.14, gain: 0.3, type: 'triangle' },
    { freq: 320, duration: 0.06, gain: 0.12, type: 'square', delay: 0.01 },
  ],
  check: [
    { freq: 420, duration: 0.1, gain: 0.18, type: 'sine' },
    { freq: 560, duration: 0.16, gain: 0.18, type: 'sine', delay: 0.1 },
  ],
  end: [
    { freq: 330, duration: 0.3, gain: 0.2, type: 'sine' },
    { freq: 220, duration: 0.5, gain: 0.2, type: 'sine', delay: 0.2 },
  ],
};

export function playSound(kind: SoundKind): void {
  withAudio((c, bus) => {
    for (const t of SOUNDS[kind]) {
      const t0 = c.currentTime + 0.01 + (t.delay ?? 0);
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, t0);
      osc.frequency.exponentialRampToValueAtTime(t.freq * 0.55, t0 + t.duration);
      g.gain.setValueAtTime(t.gain, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + t.duration);
      osc.connect(g).connect(bus.input);
      osc.start(t0);
      osc.stop(t0 + t.duration + 0.02);
    }
  });
}
