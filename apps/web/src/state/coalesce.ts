import type { ServerMessage } from '../types/events';

/**
 * Reduce una ráfaga de mensajes a los que cambian algo, conservando el orden.
 * El robot informa su posición varias veces por fotograma y los sensores se repiten: aplicar cada uno
 * obligaría a la pantalla a repintarse por datos que ya quedaron viejos antes de verse.
 *
 * Se descarta un mensaje solo si uno posterior de la ráfaga lo reemplaza por completo:
 * - `game.snapshot`: otro de la misma partida con revisión mayor, o igual y posterior.
 * - `motion.progress`: otro del mismo comando (el último trae la posición y el estado más recientes).
 * - `devices.status` y `sensors.observation`: son el estado completo, el último basta.
 * Los comentarios y los errores nunca se descartan.
 */
export function coalesce(batch: ServerMessage[]): ServerMessage[] {
  if (batch.length < 2) return batch;
  const keep: boolean[] = new Array<boolean>(batch.length).fill(true);
  const seen = new Set<string>();
  // Revisión más alta de cada partida en la ráfaga: solo sobrevive el último snapshot que la trae.
  const highest = new Map<string, number>();
  for (const m of batch) if (m.type === 'game.snapshot') highest.set(m.data.gameId, Math.max(highest.get(m.data.gameId) ?? -1, m.data.revision));
  const taken = new Set<string>();
  for (let i = batch.length - 1; i >= 0; i--) {
    const m = batch[i]!;
    switch (m.type) {
      case 'game.snapshot': {
        if (m.data.revision < (highest.get(m.data.gameId) ?? 0) || taken.has(m.data.gameId)) keep[i] = false;
        else taken.add(m.data.gameId);
        break;
      }
      case 'motion.progress': {
        const key = `motion:${m.data.commandId}`;
        if (seen.has(key)) keep[i] = false;
        else seen.add(key);
        break;
      }
      case 'devices.status':
      case 'sensors.observation': {
        if (seen.has(m.type)) keep[i] = false;
        else seen.add(m.type);
        break;
      }
      default:
        break;
    }
  }
  return batch.filter((_, i) => keep[i]);
}
