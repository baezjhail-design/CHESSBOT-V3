import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sintetizador de voz simulado: guarda lo que se le pide y deja al test decidir cuándo "termina" cada frase.
class FakeUtterance {
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  voice: unknown = null;
  lang = '';
  pitch = 1;
  rate = 1;
  volume = 1;
  constructor(readonly text: string) {}
}

describe('voz del sistema (sin Piper): encadenado de frases', () => {
  const spoken: FakeUtterance[] = [];
  const cancel = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    spoken.length = 0;
    cancel.mockClear();
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    vi.stubGlobal('window', {
      speechSynthesis: { speak: (u: FakeUtterance) => spoken.push(u), cancel, getVoices: () => [], addEventListener: () => undefined },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const load = () => {
    vi.doMock('../src/services/voice/piper', async (orig) => ({ ...(await orig<typeof import('../src/services/voice/piper')>()), piperReady: () => Promise.resolve(false) }));
    return import('../src/services/voice/speaker');
  };
  const master = { id: 'tal', hue: 8, emblem: 'n' as const };

  it('dice las frases en orden, una tras otra, y marca quién habla', async () => {
    const { speakAs, useVoiceStatus } = await load();
    speakAs({ text: '¡Jaque! Esto apenas empieza.', master, mood: 'check' });
    await vi.advanceTimersByTimeAsync(100);
    // La puntuación viaja hasta el sintetizador: es lo que le da entonación.
    expect(spoken.map((u) => u.text)).toEqual(['¡Jaque!']);
    expect(useVoiceStatus.getState().speaking).toBe('tal');
    spoken[0]!.onend?.();
    await vi.advanceTimersByTimeAsync(1200);
    expect(spoken.map((u) => u.text)).toEqual(['¡Jaque!', 'Esto apenas empieza.']);
    spoken[1]!.onend?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(useVoiceStatus.getState().speaking).toBeNull();
  });

  it('cada frase lleva su propio tono y velocidad', async () => {
    const { speakAs } = await load();
    speakAs({ text: '¿Seguro? Sí.', master, mood: 'neutral' });
    await vi.advanceTimersByTimeAsync(100);
    spoken[0]!.onend?.();
    await vi.advanceTimersByTimeAsync(1200);
    expect(spoken).toHaveLength(2);
    expect(spoken[0]!.pitch).toBeGreaterThan(spoken[1]!.pitch);
  });

  it('si el sistema no avisa al terminar, sigue igualmente y no se queda mudo', async () => {
    const { speakAs, useVoiceStatus } = await load();
    speakAs({ text: 'Uno. Dos.', master, mood: 'neutral' });
    await vi.advanceTimersByTimeAsync(100);
    expect(spoken).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4000); // sin onend
    expect(spoken).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(useVoiceStatus.getState().speaking).toBeNull();
  });

  it('un comentario nuevo ESPERA a que el diálogo anterior termine en vez de cortarlo', async () => {
    const { speakAs, stopSpeaking, useVoiceStatus } = await load();
    speakAs({ text: 'Primera. Segunda.', master, mood: 'neutral' });
    await vi.advanceTimersByTimeAsync(100);
    const first = spoken[0]!;
    speakAs({ text: 'Nueva.', master, mood: 'neutral' });
    expect(cancel).not.toHaveBeenCalled();
    first.onend?.();
    await vi.advanceTimersByTimeAsync(1200);
    spoken[1]!.onend?.();
    await vi.advanceTimersByTimeAsync(1200);
    expect(spoken.map((u) => u.text)).toEqual(['Primera.', 'Segunda.', 'Nueva.']);
    stopSpeaking();
    expect(useVoiceStatus.getState().speaking).toBeNull();
  });

  it('el remate NO corta la frase que suena: espera a que termine y luego se dice', async () => {
    const { speakAs } = await load();
    speakAs({ text: 'Primera. Segunda.', master, mood: 'neutral' });
    await vi.advanceTimersByTimeAsync(100);
    speakAs({ text: 'Se acabó.', master, mood: 'win', priority: 'critical' });
    expect(cancel).not.toHaveBeenCalled();
    spoken[0]!.onend?.();
    await vi.advanceTimersByTimeAsync(1200);
    spoken[1]!.onend?.();
    await vi.advanceTimersByTimeAsync(1500);
    expect(spoken.map((u) => u.text)).toEqual(['Primera.', 'Segunda.', 'Se acabó.']);
  });
});

describe('voz con Piper', () => {
  const spoken: FakeUtterance[] = [];
  const synth: Array<{ text: string; resolve: (b: AudioBuffer) => void; reject: (e: Error) => void }> = [];
  const plays: Array<{ end: () => void; stop: ReturnType<typeof vi.fn>; opts: { rate?: number; gain?: number } }> = [];
  const markDown = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    spoken.length = 0;
    synth.length = 0;
    plays.length = 0;
    markDown.mockClear();
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    vi.stubGlobal('window', { speechSynthesis: { speak: (u: FakeUtterance) => spoken.push(u), cancel: () => undefined, getVoices: () => [], addEventListener: () => undefined } });
    vi.doMock('../src/services/voice/piper', async (orig) => ({
      ...(await orig<typeof import('../src/services/voice/piper')>()),
      piperReady: () => Promise.resolve(true),
      markPiperDown: markDown,
      synthesizePhrase: (_id: string, phrase: { text: string }) => new Promise<AudioBuffer>((resolve, reject) => synth.push({ text: phrase.text, resolve, reject })),
    }));
    vi.doMock('../src/services/audio-core', () => ({
      playBuffer: (_b: AudioBuffer, opts: { rate?: number; gain?: number }) => {
        let end: () => void = () => undefined;
        const ended = new Promise<void>((r) => (end = r));
        const stop = vi.fn(() => end());
        plays.push({ end, stop, opts });
        return { ended, started: Promise.resolve(), stop };
      },
      decodeAudio: () => Promise.resolve(null),
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('../src/services/voice/piper');
    vi.doUnmock('../src/services/audio-core');
    vi.resetModules();
  });

  const master = { id: 'tal', hue: 8, emblem: 'n' as const };
  const buf = {} as AudioBuffer;
  const load = () => import('../src/services/voice/speaker');

  it('sintetiza todas las frases antes de sonar y no usa la voz del sistema', async () => {
    const { speakAs, useVoiceStatus } = await load();
    speakAs({ text: '¡Jaque! Esto apenas empieza.', master, mood: 'check' });
    await vi.advanceTimersByTimeAsync(10);
    expect(synth.map((s) => s.text)).toEqual(['¡Jaque!', 'Esto apenas empieza.']);
    expect(plays).toHaveLength(0);  // nada suena hasta tener la línea entera
    synth[0]!.resolve(buf);
    synth[1]!.resolve(buf);
    await vi.advanceTimersByTimeAsync(10);
    expect(plays).toHaveLength(1);
    expect(useVoiceStatus.getState().speaking).toBe('tal');
    plays[0]!.end();
    await vi.advanceTimersByTimeAsync(1200);
    expect(plays).toHaveLength(2);
    plays[1]!.end();
    await vi.advanceTimersByTimeAsync(20);
    expect(useVoiceStatus.getState().speaking).toBeNull();
    expect(spoken).toHaveLength(0);
  });

  it('la voz entra cuando termina el sello del maestro, no antes', async () => {
    const { speakAs } = await load();
    speakAs({ text: 'Hola.', master, mood: 'greet', delayMs: 1500 });
    await vi.advanceTimersByTimeAsync(10);
    synth[0]!.resolve(buf); // la síntesis acabó pronto, durante el sello
    await vi.advanceTimersByTimeAsync(1000);
    expect(plays).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(plays).toHaveLength(1);
  });

  it('si Piper falla en una frase (tras un reintento), la línea ENTERA la dice la voz del sistema', async () => {
    const { speakAs } = await load();
    speakAs({ text: 'Uno. Dos. Tres.', master, mood: 'neutral' });
    await vi.advanceTimersByTimeAsync(10);
    expect(synth.map((s) => s.text)).toEqual(['Uno.', 'Dos.', 'Tres.']);
    synth[0]!.resolve(buf);
    synth[2]!.resolve(buf);
    synth[1]!.reject(new Error('Piper 500'));
    await vi.advanceTimersByTimeAsync(10);
    expect(synth).toHaveLength(4);  // el reintento de la frase que falló
    synth[3]!.reject(new Error('Piper 500'));
    await vi.advanceTimersByTimeAsync(10);
    expect(plays).toHaveLength(0);  // nada sonó con Piper: no hay cambio a mitad
    expect(markDown).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(spoken.map((u) => u.text)).toEqual(['Uno.', 'Dos.', 'Tres.']);
  });

  it('stopSpeaking corta la reproducción y no deja nada pendiente', async () => {
    const { speakAs, stopSpeaking, useVoiceStatus } = await load();
    speakAs({ text: 'Primera. Segunda.', master, mood: 'neutral' });
    await vi.advanceTimersByTimeAsync(10);
    synth[0]!.resolve(buf);
    synth[1]!.resolve(buf);
    await vi.advanceTimersByTimeAsync(10);
    expect(plays).toHaveLength(1);
    stopSpeaking();
    expect(plays[0]!.stop).toHaveBeenCalled();
    synth[1]?.resolve(buf);
    await vi.advanceTimersByTimeAsync(3000);
    expect(plays).toHaveLength(1);
    expect(useVoiceStatus.getState().speaking).toBeNull();
  });
});
