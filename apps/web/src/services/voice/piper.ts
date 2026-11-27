// Cliente de la voz Piper (scripts/tts/piper_tts_server.py). Si el servicio no está o falla, `speaker` usa la voz del sistema.
import { create } from 'zustand';
import { decodeAudio } from '../audio-core';
import type { Phrase } from './prosody';

/** Mismo origen por defecto: el proxy de Vite (`/tts`) lleva la petición al servicio local. */
const BASE: string = (import.meta.env.VITE_TTS_URL as string | undefined) ?? '';

const HEALTH_TIMEOUT_MS = 1500;
/** Una frase de Piper en una Raspberry tarda de décimas a un par de segundos; más que esto es que algo va mal. */
const SYNTH_TIMEOUT_MS = 15_000;
const READY_FOR_MS = 60_000;
/** Si Piper aún no está (se está descargando en segundo plano), se vuelve a preguntar pronto. */
const DOWN_FOR_MS = 5_000;

export type PiperState = 'checking' | 'ready' | 'down';
export const usePiperStatus = create<{ state: PiperState }>(() => ({ state: 'checking' }));

let verdict: { ok: boolean; at: number } | null = null;
let inflight: Promise<boolean> | null = null;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

async function timedFetch(url: string, init: RequestInit, ms: number, outer?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onOuter = () => controller.abort();
  outer?.addEventListener('abort', onOuter, { once: true });
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuter);
  }
}

/** ¿Hay Piper? La respuesta se recuerda: no se pregunta antes de cada frase. */
export function piperReady(force = false): Promise<boolean> {
  const now = Date.now();
  if (!force && verdict && now - verdict.at < (verdict.ok ? READY_FOR_MS : DOWN_FOR_MS)) return Promise.resolve(verdict.ok);
  if (inflight) return inflight;
  usePiperStatus.setState({ state: verdict?.ok ? 'ready' : 'checking' });
  inflight = (async () => {
    let ok = false;
    try {
      const res = await timedFetch(`${BASE}/tts/health`, {}, HEALTH_TIMEOUT_MS);
      const body: unknown = res.ok ? await res.json() : null;
      ok = typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === true;
    } catch {
      ok = false;
    }
    verdict = { ok, at: Date.now() };
    usePiperStatus.setState({ state: ok ? 'ready' : 'down' });
    inflight = null;
    return ok;
  })();
  return inflight;
}

/** Algo falló al sintetizar: durante unos segundos se usa la voz del sistema sin volver a intentarlo. */
export function markPiperDown(): void {
  verdict = { ok: false, at: Date.now() };
  usePiperStatus.setState({ state: 'down' });
}

export interface PiperParams {
  /** Velocidad de la síntesis (menor = más rápido). */
  lengthScale: number;
  noiseScale: number;
  noiseW: number;
  /** Altura de la voz al reproducir. Cambia también la velocidad, y `lengthScale` ya lo compensa. */
  playbackRate: number;
  gain: number;
}

/**
 * Traduce tono y velocidad de una frase a lo que Piper puede hacer. Piper no tiene mando de
 * tono: antes se forzaba la velocidad de reproducción hasta un 16 % para simularlo, lo que
 * desplazaba el timbre y dejaba una voz metálica, poco natural. Ahora el timbre lo pone el
 * modelo (dos voces 'high' y dos hablantes distintos) y la entonación la puntuación, que
 * `planSpeech` ya conserva. La variación de altura se queda en un rango casi imperceptible.
 */
export function piperParams(phrase: Pick<Phrase, 'pitch' | 'rate' | 'volume' | 'energy'>): PiperParams {
  const playbackRate = clamp(1 + (phrase.pitch - 1) * 0.18, 0.97, 1.05);
  return {
    // Duración final = longitud sintetizada / playbackRate; se busca que sea 1 / phrase.rate.
    lengthScale: clamp(playbackRate / phrase.rate, 0.7, 1.45),
    // Valores cercanos a los que usa Piper por defecto: demasiado ruido suena a borrador.
    noiseScale: 0.6 + 0.18 * phrase.energy,
    noiseW: 0.72 + 0.18 * phrase.energy,
    playbackRate,
    gain: clamp(phrase.volume, 0.4, 1),
  };
}

/** Sintetiza una frase con la voz del maestro. Lanza si el servicio falla o la respuesta no es audio. */
export async function synthesizePhrase(masterId: string, phrase: Phrase, signal: AbortSignal): Promise<AudioBuffer> {
  const p = piperParams(phrase);
  const res = await timedFetch(
    `${BASE}/tts`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ masterId, text: phrase.text, lengthScale: p.lengthScale, noiseScale: p.noiseScale, noiseW: p.noiseW }) },
    SYNTH_TIMEOUT_MS,
    signal,
  );
  if (!res.ok) throw new Error(`Piper ${res.status}`);
  const buffer = await decodeAudio(await res.arrayBuffer());
  if (!buffer) throw new Error('Audio no válido');
  return buffer;
}
