// Entrada por voz: graba del micrófono, lo pasa a PCM 16 kHz mono y lo manda al reconocedor local (scripts/stt, Vosk).
// El audio no sale del equipo. Si el servicio no está, el botón del micrófono no aparece.
import { create } from 'zustand';

const BASE: string = (import.meta.env.VITE_STT_URL as string | undefined) ?? '';
export const STT_RATE = 16000;
const HEALTH_TIMEOUT_MS = 1500;
const MAX_LISTEN_MS = 7000;
const SILENCE_AFTER_SPEECH_MS = 900;
const NO_SPEECH_TIMEOUT_MS = 4000;
const SPEECH_RMS = 0.02;
/** Se mide el ruido ambiente durante estos primeros milisegundos antes de fijar el umbral. */
const CALIBRATION_MS = 240;

export type SttState = 'checking' | 'ready' | 'down';
export const useSttStatus = create<{ state: SttState; listening: boolean }>(() => ({ state: 'checking', listening: false }));

/** Promedia las muestras de cada tramo al bajar la frecuencia (filtro sencillo contra el aliasing) y las pasa a enteros de 16 bits. */
export function toPcm16(input: Float32Array, inRate: number, outRate = STT_RATE): Int16Array {
  if (inRate < outRate) throw new Error('La frecuencia de entrada es menor que la de salida');
  const ratio = inRate / outRate;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.min(input.length, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j] ?? 0;
    const v = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
  }
  return out;
}

export const rms = (chunk: Float32Array): number => {
  let s = 0;
  for (const v of chunk) s += v * v;
  return Math.sqrt(s / Math.max(1, chunk.length));
};

/** Decide cuándo dejar de grabar: tras hablar y callar un momento, o si nunca se oyó nada. Es una máquina pura, fácil de probar. */
export class EndpointDetector {
  private speechSeen = false;
  private quietMs = 0;
  private elapsed = 0;
  private noiseFloor = 0;
  /** Ruido de fondo medido en los primeros instantes: sube el umbral en salas ruidosas. */
  setNoiseFloor(level: number): void {
    this.noiseFloor = Math.max(0, level);
  }
  push(level: number, chunkMs: number): 'continue' | 'stop' {
    this.elapsed += chunkMs;
    const threshold = Math.max(SPEECH_RMS, this.noiseFloor * 2.2);
    if (level >= threshold) {
      this.speechSeen = true;
      this.quietMs = 0;
    } else this.quietMs += chunkMs;
    if (this.elapsed >= MAX_LISTEN_MS) return 'stop';
    if (this.speechSeen && this.quietMs >= SILENCE_AFTER_SPEECH_MS) return 'stop';
    if (!this.speechSeen && this.elapsed >= NO_SPEECH_TIMEOUT_MS) return 'stop';
    return 'continue';
  }
  get heardSpeech(): boolean {
    return this.speechSeen;
  }
}

let verdict: { ok: boolean; at: number } | null = null;
export async function sttReady(force = false): Promise<boolean> {
  // El modelo Vosk puede estar descargándose en segundo plano durante el primer arranque:
  // un veredicto negativo se recuerda poco tiempo para que el micrófono aparezca solo.
  if (!force && verdict && Date.now() - verdict.at < (verdict.ok ? 30_000 : 6_000)) return verdict.ok;
  let ok = false;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    const res = await fetch(`${BASE}/stt/health`, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(t);
    const body: unknown = res.ok ? await res.json() : null;
    ok = typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === true;
  } catch {
    ok = false;
  }
  verdict = { ok, at: Date.now() };
  useSttStatus.setState({ state: ok ? 'ready' : 'down' });
  return ok;
}

export class SttError extends Error {
  constructor(readonly code: 'MIC_DENIED' | 'MIC_UNAVAILABLE' | 'STT_DOWN' | 'STT_FAILED') {
    super(code);
  }
}

/** Graba una orden y devuelve el texto reconocido ('' si no se oyó nada). `cancel()` corta sin reconocer. */
/** Devuelve las hipótesis del reconocedor, de la más probable a la menos (vacío si no se oyó nada). */
export function listenOnce(): { result: Promise<string[]>; cancel: () => void } {
  let cancelled = false;
  let stopNow = () => {};
  const controller = new AbortController();
  const result = (async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new SttError('MIC_UNAVAILABLE');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      throw new SttError((e as DOMException).name === 'NotAllowedError' ? 'MIC_DENIED' : 'MIC_UNAVAILABLE');
    }
    useSttStatus.setState({ listening: true });
    let ctx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let proc: ScriptProcessorNode | null = null;
    let mute: GainNode | null = null;
    try {
      ctx = new AudioContext();
      source = ctx.createMediaStreamSource(stream);
      proc = ctx.createScriptProcessor(4096, 1, 1);
      // NUNCA conectar el micrófono directo a ctx.destination: antes se oía uno mismo y
      // el acople ensuciaba el reconocimiento. Un nodo con ganancia 0 mantiene vivo el
      // grafo de audio (ScriptProcessor solo procesa si tiene salida) sin emitir sonido.
      mute = ctx.createGain();
      mute.gain.value = 0;
      const chunks: Float32Array[] = [];
      const detector = new EndpointDetector();
      let calibratedMs = 0;
      let calibrationMin = Number.POSITIVE_INFINITY;
      const done = new Promise<void>((resolve) => {
        stopNow = resolve;
        proc!.onaudioprocess = (ev) => {
          const data = new Float32Array(ev.inputBuffer.getChannelData(0));
          chunks.push(data);
          const chunkMs = (data.length / ctx!.sampleRate) * 1000;
          const level = rms(data);
          if (calibratedMs < CALIBRATION_MS) {
            calibratedMs += chunkMs;
            calibrationMin = Math.min(calibrationMin, level);
            if (calibratedMs >= CALIBRATION_MS) detector.setNoiseFloor(Number.isFinite(calibrationMin) ? calibrationMin : 0);
          }
          if (detector.push(level, chunkMs) === 'stop') resolve();
        };
      });
      source.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);
      await done;
      const rate = ctx.sampleRate;
      if (cancelled || !detector.heardSpeech) return [];
      const merged = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      const pcm = toPcm16(merged, rate);
      let res: Response;
      try {
        res = await fetch(`${BASE}/stt`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: pcm.buffer as ArrayBuffer,
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch {
        if (cancelled || controller.signal.aborted) return [];
        verdict = { ok: false, at: Date.now() };
        useSttStatus.setState({ state: 'down' });
        throw new SttError('STT_DOWN');
      }
      if (cancelled || controller.signal.aborted) return [];
      if (!res.ok) throw new SttError('STT_FAILED');
      const body = (await res.json()) as { text?: unknown; alternatives?: unknown };
      const alternatives = Array.isArray(body.alternatives) ? body.alternatives.filter((x): x is string => typeof x === 'string' && x !== '') : [];
      if (alternatives.length > 0) return alternatives;
      return typeof body.text === 'string' && body.text !== '' ? [body.text] : [];
    } finally {
      // Pase lo que pase, el micrófono se apaga y el grafo se desmonta. Antes, si el
      // AudioContext fallaba al crear, el stream quedaba abierto y el navegador seguía
      // mostrando el icono de grabación.
      try { proc?.disconnect(); } catch { /* ya desconectado */ }
      try { source?.disconnect(); } catch { /* ya desconectado */ }
      try { mute?.disconnect(); } catch { /* ya desconectado */ }
      stream.getTracks().forEach((t) => t.stop());
      if (ctx) void ctx.close();
    }
  })().finally(() => useSttStatus.setState({ listening: false }));
  return {
    result,
    cancel: () => {
      cancelled = true;
      controller.abort();
      stopNow();
    },
  };
}
