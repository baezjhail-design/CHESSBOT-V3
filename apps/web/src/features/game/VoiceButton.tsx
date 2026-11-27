import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Ui';
import { describeCommand, parseVoiceCommand, type VoiceCommand } from '../../services/voice/commands';
import { listenOnce, SttError, sttReady, useSttStatus } from '../../services/voice/stt';
import { useGame } from '../../state/game-store';
import { usePrefs } from '../../state/prefs-store';
import type { GameSnapshot } from '../../types/game';

const MESSAGES: Record<SttError['code'], string> = {
  MIC_DENIED: 'No hay permiso para usar el micrófono.',
  MIC_UNAVAILABLE: 'No se encontró un micrófono.',
  STT_DOWN: 'El reconocimiento de voz no responde.',
  STT_FAILED: 'El reconocimiento de voz falló. Inténtalo de nuevo.',
};

/** Botón de micrófono: se pulsa, se dice la jugada o la orden ("caballo efe tres", "enroque corto", "pausa") y se ejecuta. */
/** Una orden que la pantalla puede ejecutar (jugada, pausa, reanudar...). */
const isActionable = (c: VoiceCommand): boolean => c.kind === 'move' || c.kind === 'need-promotion' || c.kind === 'control';

export function VoiceButton({ snapshot, onResign }: { snapshot: GameSnapshot; onResign: () => void }) {
  const enabled = usePrefs((s) => s.voiceInput);
  const state = useSttStatus((s) => s.state);
  const listening = useSttStatus((s) => s.listening);
  const run = useGame((s) => s.run);
  const requestMove = useGame((s) => s.requestMove);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const handle = useRef<{ cancel: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (enabled) void sttReady();
  }, [enabled]);
  useEffect(
    () => () => {
      handle.current?.cancel();
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!enabled || state !== 'ready') return null;

  const say = (text: string) => {
    setNote(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(''), 5000);
  };

  const start = async () => {
    if (listening) {
      handle.current?.cancel();
      return;
    }
    setBusy(true);
    say('Te escucho…');
    try {
      const session = listenOnce();
      handle.current = session;
      const heard = await session.result;
      const context = { fen: snapshot.fen, legalTargets: snapshot.legalTargets };
      // El reconocedor da varias hipótesis, de la más probable a la menos. Se usa la primera que sea una
      // orden ejecutable; si ninguna lo es, se muestra la mejor para que la persona vea qué se oyó.
      let text = heard[0] ?? '';
      let command = parseVoiceCommand(text, context);
      for (const alternative of heard.slice(1)) {
        if (isActionable(command)) break;
        const next = parseVoiceCommand(alternative, context);
        if (isActionable(next)) {
          text = alternative;
          command = next;
        }
      }
      say(text ? `Oí: «${text}». ${describeCommand(command)}` : describeCommand(command));
      switch (command.kind) {
        case 'move':
          await requestMove({ from: command.from, to: command.to, promotion: command.promotion });
          break;
        case 'need-promotion':
          await requestMove({ from: command.from, to: command.to }); // el núcleo pide la pieza y la pantalla muestra el diálogo
          break;
        case 'control':
          if (command.name === 'pause') await run('pause', (g) => g.pause());
          else if (command.name === 'resume') await run('resume', (g) => g.resume());
          else if (command.name === 'verify') await run('verify', (g) => g.verifyBoard());
          else if (command.name === 'stop') await run('stop', (g) => g.stopMotion());
          else onResign(); // rendirse siempre pide confirmación en pantalla
          break;
        default:
          break;
      }
    } catch (e) {
      say(e instanceof SttError ? MESSAGES[e.code] : 'No pude escuchar. Inténtalo de nuevo.');
    } finally {
      handle.current = null;
      setBusy(false);
    }
  };

  return (
    <div className="cb-voice">
      <Button icon="mic" variant={listening ? 'primary' : 'ghost'} aria-pressed={listening} onClick={() => void start()} disabled={busy && !listening}>
        {listening ? 'Escuchando…' : busy ? 'Entendiendo…' : 'Hablar'}
      </Button>
      <p className="cb-voice__note" role="status" aria-live="polite">{note}</p>
    </div>
  );
}
