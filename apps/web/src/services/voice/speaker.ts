// Voz de los maestros. Prefiere Piper (voz neuronal local, ver scripts/tts); si no está disponible o falla,
// usa la síntesis del navegador. En ambos casos cada frase lleva su tono, velocidad y pausa (ver `prosody`).
//
// Regla de oro que pidió Omega: un diálogo NO se corta porque llegue otro comentario. Los
// comentarios normales se encolan y suenan unos detrás de otros, enteros. Solo interrumpe
// algo verdaderamente importante (fin de partida: victoria, derrota o tablas), un cambio de
// partida o una acción explícita de la persona (apagar la voz, salir de la pantalla).
import { create } from 'zustand';
import { playBuffer, type Playback } from '../audio-core';
import { markPiperDown, piperParams, piperReady, synthesizePhrase } from './piper';
import { planSpeech, type Phrase } from './prosody';
import { profileFor } from './profiles';
import type { MasterRef, Mood } from './types';

/** Qué maestro está hablando ahora: su avatar se anima mientras tanto. */
export const useVoiceStatus = create<{ speaking: string | null }>(() => ({ speaking: null }));

/** Solo el remate de la partida justifica cortar una frase a medias. */
export type SpeechPriority = 'normal' | 'critical';

export interface SpeechRequest {
  text: string;
  master: MasterRef;
  mood: Mood;
  /** Deja sonar antes el sello del maestro. */
  delayMs?: number;
  /** 'critical' interrumpe lo que suene; cualquier otro valor espera su turno. */
  priority?: SpeechPriority;
}

/** Cuántos comentarios pueden esperar. Si llegan más, se descarta el más antiguo de los
 *  PENDIENTES (nunca el que ya está sonando): así la voz no va con minutos de retraso. */
const MAX_QUEUED = 3;

let token = 0;  // generación: al interrumpir se incrementa y todo lo anterior queda inválido
let active: { abort: AbortController; playback: Playback | null } | null = null;
let pending: SpeechRequest[] = [];
let workerRunning = false;
let voices: SpeechSynthesisVoice[] = [];
let listening = false;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const LANG_ORDER = ['es-es', 'es-mx', 'es-419', 'es-us', 'es-ar', 'es-co'];

function refreshVoices(): void {
  try {
    const es = window.speechSynthesis.getVoices().filter((v) => /^es([-_]|$)/i.test(v.lang));
    es.sort((a, b) => {
      if (a.localService !== b.localService) return a.localService ? -1 : 1;
      const rank = (v: SpeechSynthesisVoice) => {
        const i = LANG_ORDER.indexOf(v.lang.toLowerCase().replace('_', '-'));
        return i < 0 ? LANG_ORDER.length : i;
      };
      return rank(a) - rank(b) || a.name.localeCompare(b.name);
    });
    voices = es;
  } catch {
    voices = [];
  }
}

function pickVoice(slot: number): SpeechSynthesisVoice | null {
  if (!listening) {
    listening = true;
    try {
      window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    } catch {
      /* sin voces */
    }
  }
  if (voices.length === 0) refreshVoices();
  // Con varias voces en español, cada maestro usa una distinta.
  return voices.length ? (voices[slot % voices.length] ?? null) : null;
}

export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** Corta TODO lo que suena y vacía la cola. Solo para eventos críticos o acciones del usuario. */
function interrupt(): void {
  token += 1;
  pending = [];
  useVoiceStatus.setState({ speaking: null });
  const current = active;
  active = null;
  if (current) {
    current.abort.abort();
    current.playback?.stop();
  }
  try {
    if (speechAvailable()) window.speechSynthesis.cancel();
  } catch {
    /* sin voz */
  }
}

/** Apaga la voz: la usan la pantalla al salir, al desactivar la voz y al cambiar de partida. */
export function stopSpeaking(): void {
  interrupt();
}

/** Dice una frase con la voz de un maestro. Los comentarios normales se ENCOLAN; solo un
 *  evento crítico interrumpe. Devuelve enseguida: la reproducción corre en segundo plano. */
export function speakAs(request: SpeechRequest): void {
  if (request.priority === 'critical') {
    // El remate NO corta la frase que suena: espera a que termine. Solo descarta los comentarios que
    // esperaban en cola, que ya no tienen sentido cuando acaba la partida.
    pending = [request];
  } else {
    if (pending.length >= MAX_QUEUED) pending.shift();
    pending.push(request);
  }
  void drain();
}

/** Un único consumidor: saca los comentarios de la cola y los dice completos, en orden. */
async function drain(): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;
  try {
    for (;;) {
      const request = pending.shift();
      if (!request) break;
      const generation = token;
      await speakOne(request, generation);
      if (generation !== token) break;  // alguien interrumpió: el nuevo drenaje ya tiene el relevo
    }
  } finally {
    workerRunning = false;
    // Si llegó trabajo justo al cerrarse este drenaje, se reanuda sin perderlo.
    if (pending.length > 0) void drain();
  }
}

async function speakOne(request: SpeechRequest, generation: number): Promise<void> {
  const profile = profileFor(request.master);
  const phrases = planSpeech(request.text, profile, request.mood);
  if (phrases.length === 0) return;
  const abort = new AbortController();
  active = { abort, playback: null };
  const startAt = Date.now() + Math.max(0, request.delayMs ?? 0);
  const alive = () => generation === token;
  const finish = () => {
    if (alive()) {
      active = null;
      useVoiceStatus.setState({ speaking: null });
    }
  };

  let from = 0;
  if (await piperReady()) {
    if (!alive()) return;
    from = await speakWithPiper({ phrases, master: request.master, startAt, abort, alive });
    if (!alive()) return;
    if (from >= phrases.length) return finish();
  }
  // Sin Piper (o falló a mitad): las frases que faltan las dice la voz del sistema.
  if (!speechAvailable()) return finish();
  const wait = startAt - Date.now();
  if (from === 0 && wait > 0) await sleep(wait);
  if (!alive()) return;
  useVoiceStatus.setState({ speaking: request.master.id });
  await speakWithSystem(phrases.slice(from), profile.voiceSlot, alive, abort);
  finish();
}

interface PiperRun {
  phrases: Phrase[];
  master: MasterRef;
  startAt: number;
  abort: AbortController;
  alive: () => boolean;
}

/** Devuelve cuántas frases se dijeron (todas si salió bien; menos si Piper falló y hay que seguir con otra voz). */
async function speakWithPiper({ phrases, master, startAt, abort, alive }: PiperRun): Promise<number> {
  // Todas las frases de la línea se sintetizan ANTES de empezar a sonar, con un reintento por frase. Si alguna
  // falla, la línea entera la dice la voz del sistema: nunca se cambia de voz a mitad de frase, que suena a
  // dos personas distintas. Devuelve 0 en ese caso y `phrases.length` cuando Piper la dijo.
  const synthesize = async (phrase: Phrase): Promise<AudioBuffer> => {
    try {
      return await synthesizePhrase(master.id, phrase, abort.signal);
    } catch (error) {
      if (!alive() || abort.signal.aborted) throw error;
      return synthesizePhrase(master.id, phrase, abort.signal);
    }
  };
  let buffers: AudioBuffer[];
  try {
    buffers = await Promise.all(phrases.map(synthesize));
  } catch {
    if (!alive()) return phrases.length;
    markPiperDown();
    return 0;
  }
  if (!alive()) return phrases.length;
  const wait = startAt - Date.now();
  if (wait > 0) await sleep(wait);
  if (!alive()) return phrases.length;
  for (let i = 0; i < phrases.length; i++) {
    const phrase = phrases[i]!;
    const params = piperParams(phrase);
    const colour = profileFor(master).colour;
    const playback = playBuffer(buffers[i]!, { rate: params.playbackRate, gain: params.gain, echo: colour.echo, colour });
    if (active) active.playback = playback;
    void playback.started.then(() => {
      if (alive()) useVoiceStatus.setState({ speaking: master.id });
    });
    await playback.ended;
    if (!alive()) return phrases.length;
    if (i < phrases.length - 1) {
      await sleep(phrase.pauseAfter);
      if (!alive()) return phrases.length;
    }
  }
  return phrases.length;
}

function speakWithSystem(phrases: Phrase[], slot: number, alive: () => boolean, abort: AbortController): Promise<void> {
  const voice = pickVoice(slot);
  return new Promise<void>((resolve) => {
    let index = 0;
    let settled = false;
    let currentAdvance: (() => void) | null = null;
    // Al interrumpir (evento crítico o del usuario) el controlador se aborta: resolvemos enseguida
    // para que el drenaje suelte el turno y empiece la frase nueva sin esperar al motor de voz.
    const onAbort = () => currentAdvance?.();
    const settle = () => {
      if (settled) return;
      settled = true;
      abort.signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const next = () => {
      if (!alive()) return settle();
      const phrase = phrases[index++];
      if (!phrase) return settle();
      const u = new SpeechSynthesisUtterance(phrase.text);
      u.lang = voice?.lang ?? 'es-ES';
      if (voice) u.voice = voice;
      u.pitch = phrase.pitch;
      u.rate = phrase.rate;
      u.volume = phrase.volume;
      let advanced = false;
      // Algunos motores de voz de Linux no avisan al terminar: sin este plazo el maestro se quedaría callado a medias.
      const guard = setTimeout(() => advance(), Math.max(1800, (phrase.text.length * 150) / phrase.rate));
      const advance = () => {
        if (advanced || settled) return;
        advanced = true;
        clearTimeout(guard);
        if (!alive()) return settle();
        setTimeout(next, phrase.pauseAfter);
      };
      currentAdvance = advance;
      u.onend = advance;
      u.onerror = advance;
      try {
        window.speechSynthesis.speak(u);
      } catch {
        advance();
      }
    };
    abort.signal.addEventListener('abort', onAbort);
    // Un pequeño margen tras `cancel()`: Chromium a veces descarta la frase que se encola justo después.
    setTimeout(next, 40);
  });
}
