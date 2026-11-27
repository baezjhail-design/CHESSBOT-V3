// Un solo AudioContext para toda la aplicación. Pensado para equipos modestos (Raspberry Pi):
// - `latencyHint: 'playback'` usa buffers grandes y despierta menos veces a la CPU.
// - Se suspende a los pocos segundos de silencio: un contexto activo mantiene el hilo de audio girando aunque no suene nada.
// - Todo pasa por un compresor: varios sonidos a la vez no saturan los altavoces del tablero.

export interface AudioBus {
  /** Entrada principal: va al compresor. */
  input: GainNode;
  /** Envío a un eco corto y oscuro, que da cuerpo a los sellos de los maestros. */
  echo: GainNode;
}

const IDLE_MS = 6000;

let ctx: AudioContext | null = null;
let bus: AudioBus | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let noiseBuf: AudioBuffer | null = null;

function create(): AudioContext | null {
  try {
    const c = new AudioContext({ latencyHint: 'playback' });
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    const master = c.createGain();
    master.gain.value = 1;
    comp.connect(master).connect(c.destination);

    const input = c.createGain();
    input.connect(comp);

    const echo = c.createGain();
    const delay = c.createDelay(0.5);
    delay.delayTime.value = 0.13;
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2600;
    const feedback = c.createGain();
    feedback.gain.value = 0.28;
    echo.connect(delay);
    delay.connect(tone);
    tone.connect(feedback).connect(delay);
    tone.connect(comp);

    bus = { input, echo };
    return c;
  } catch {
    return null;
  }
}

function touch(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    void ctx?.suspend().catch(() => undefined);
  }, IDLE_MS);
}

/**
 * Ejecuta `play` con el contexto en marcha. Los tiempos se calculan dentro, con `c.currentTime`,
 * para que sean correctos aunque el contexto estuviera suspendido.
 */
export function withAudio(play: (c: AudioContext, bus: AudioBus) => void, onUnavailable?: () => void): void {
  ctx ??= create();
  const c = ctx;
  if (!c || !bus) return onUnavailable?.();
  touch();
  const b = bus;
  if (c.state === 'running') {
    play(c, b);
  } else if (c.state === 'suspended') {
    c.resume().then(() => play(c, b)).catch(() => onUnavailable?.());
  } else {
    onUnavailable?.();
  }
}

/** Ruido blanco de medio segundo, creado una vez y compartido. */
export function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * 0.5), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

/**
 * Los navegadores no dejan sonar nada hasta que la persona toca la pantalla. Con el primer toque se deja el contexto listo,
 * para que la primera jugada ya suene sin retraso.
 */
export function unlockAudioOnFirstGesture(): void {
  const unlock = () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
    ctx ??= create();
    if (ctx) {
      void ctx.resume().catch(() => undefined);
      touch();
    }
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

/** Decodifica un WAV (u otro formato) con el contexto compartido. Devuelve `null` si no hay audio o el archivo no vale. */
export async function decodeAudio(data: ArrayBuffer): Promise<AudioBuffer | null> {
  ctx ??= create();
  if (!ctx) return null;
  try {
    // Decodificar no requiere que el contexto esté en marcha.
    return await ctx.decodeAudioData(data);
  } catch {
    return null;
  }
}

export interface Playback {
  /** Se cumple al terminar (o al cortarse). Nunca se rechaza. */
  ended: Promise<void>;
  /** Se cumple cuando empieza a sonar de verdad (el contexto puede tardar en despertar). */
  started: Promise<void>;
  stop: () => void;
}

/**
 * Reproduce un audio ya decodificado. `rate` cambia la altura (y la velocidad) a la vez: quien lo llama
 * compensa la velocidad en la síntesis. `echo` (0 a 1) mezcla un poco del eco compartido.
 */
/** Color sonoro de un maestro: graves, presencia (2,5 kHz), agudos (dB) y cuánta sala (0 a 1). */
export interface VoiceColour {
  low: number;
  mid: number;
  high: number;
  echo: number;
}

/** Encadena las tres bandas de EQ que no sean cero. Devuelve el último nodo de la cadena. */
function colourChain(c: AudioContext, input: AudioNode, colour?: VoiceColour): AudioNode {
  if (!colour) return input;
  const bands: Array<[BiquadFilterType, number, number, number]> = [
    ['lowshelf', 220, 0.7, colour.low],
    ['peaking', 2500, 0.9, colour.mid],
    ['highshelf', 6000, 0.7, colour.high],
  ];
  let node: AudioNode = input;
  for (const [type, freq, q, gain] of bands) {
    if (!gain) continue;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    f.gain.value = gain;
    node.connect(f);
    node = f;
  }
  return node;
}

/**
 * `colour` aplica el carácter del maestro (EQ y sala); `echo` mezcla eco compartido. Sin `colour` se
 * reproduce tal cual, como antes.
 */
export function playBuffer(buffer: AudioBuffer, options: { rate?: number; gain?: number; echo?: number; colour?: VoiceColour } = {}): Playback {
  let stopNow: () => void = () => undefined;
  let stopped = false;
  let markStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const ended = new Promise<void>((resolve) => {
    stopNow = () => {
      stopped = true;
      resolve();
    };
    withAudio((c, bus) => {
      if (stopped) return resolve();
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = options.rate ?? 1;
      const g = c.createGain();
      g.gain.value = options.gain ?? 1;
      src.connect(g);
      const tail = colourChain(c, g, options.colour);
      tail.connect(bus.input);
      if (options.echo) {
        const send = c.createGain();
        send.gain.value = options.echo;
        tail.connect(send).connect(bus.echo);
      }
      src.onended = () => resolve();
      stopNow = () => {
        stopped = true;
        try {
          src.stop();
        } catch {
          /* ya había terminado */
        }
        resolve();
      };
      src.start();
      markStarted();
    }, () => resolve()); // sin audio disponible: no se queda esperando para siempre
  });
  void ended.then(markStarted);
  return { ended, started, stop: () => stopNow() };
}
