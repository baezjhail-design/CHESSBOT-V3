import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Segmented } from '../../components/Ui';
import * as api from '../../services/api-client';
import { errorCopy } from '../../types/errors';

const TIMES = [
  { value: 'none', label: 'Sin reloj', minutes: null, inc: 0 },
  { value: '5', label: '5 min', minutes: 5, inc: 0 },
  { value: '10', label: '10 min', minutes: 10, inc: 0 },
  { value: '15+10', label: '15 + 10', minutes: 15, inc: 10 },
] as const;

const NAME_KEY = 'chessbot.online.name';
const readName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

/** Crear o unirse a una sala: el tablero físico contra una persona que juega desde el navegador (o desde otro tablero). */
export function OnlinePanel() {
  const navigate = useNavigate();
  const [name, setName] = useState(readName);
  const [color, setColor] = useState<'w' | 'b' | 'random'>('w');
  const [time, setTime] = useState<(typeof TIMES)[number]['value']>('10');
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<api.OnlineStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const poll = () => api.getOnline().then((s) => alive.current && setStatus(s)).catch(() => undefined);
    void poll();
    const t = setInterval(poll, 1000);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (status?.phase === 'playing') navigate('/partida');
  }, [status?.phase, navigate]);

  const remember = () => {
    try {
      localStorage.setItem(NAME_KEY, name.trim());
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
  };
  const act = async (fn: () => Promise<api.OnlineStatus>) => {
    setBusy(true);
    setError(null);
    remember();
    try {
      setStatus(await fn());
    } catch (e) {
      setError(e instanceof api.ApiError ? (e.code ?? 'ONLINE_UNAVAILABLE') : 'ONLINE_UNAVAILABLE');
    } finally {
      setBusy(false);
    }
  };
  const valid = name.trim().length > 0;
  const t = TIMES.find((x) => x.value === time)!;
  const inRoom = status && ['connecting', 'waiting', 'reconnecting', 'playing'].includes(status.phase);
  const shown = error ?? (status?.phase === 'error' ? status.error : null);
  const copy = shown ? errorCopy(shown) : null;

  if (status && status.enabled === false) {
    return <p className="cb-field__note">El modo online no está activado en este equipo. Falta configurar la dirección del servidor de partidas.</p>;
  }

  return (
    <div className="cb-online">
      {inRoom ? (
        <div className="cb-field">
          <span className="cb-field__label">Sala</span>
          <p className="cb-online__code" aria-live="polite">{status.code}</p>
          <p className="cb-field__note">
            {status.phase === 'reconnecting' ? 'Reconectando con el servidor…' : status.peer ? `Juegas contra ${status.peer}.` : 'Esperando a que el rival entre. Pásale el código o el enlace.'}
          </p>
          {status.joinUrl && (
            <Button
              variant="ghost"
              onClick={() => {
                void navigator.clipboard?.writeText(status.joinUrl!).then(() => setCopied(true), () => undefined);
              }}
            >
              {copied ? '¡Enlace copiado!' : 'Copiar enlace'}
            </Button>
          )}
          <Button variant="ghost" onClick={() => void act(api.onlineLeave)}>Cancelar sala</Button>
        </div>
      ) : (
        <>
          <div className="cb-field">
            <label className="cb-field__label" htmlFor="online-name">Tu nombre</label>
            <input id="online-name" className="cb-input" value={name} maxLength={24} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="Como te verá tu rival" />
          </div>
          <div className="cb-field">
            <span className="cb-field__label">Juegas con</span>
            <Segmented label="Color" value={color} options={[{ value: 'w', label: 'Blancas' }, { value: 'b', label: 'Negras' }, { value: 'random', label: 'Al azar' }]} onChange={setColor} />
          </div>
          <div className="cb-field">
            <span className="cb-field__label">Tiempo por jugador</span>
            <Segmented label="Tiempo" value={time} options={TIMES.map((x) => ({ value: x.value, label: x.label }))} onChange={setTime} />
          </div>
          <Button variant="primary" size="big" disabled={!valid || busy} onClick={() => void act(() => api.onlineHost({ name: name.trim(), color, minutes: t.minutes, incrementSeconds: t.inc }))}>
            {busy ? 'Creando sala…' : 'Crear sala'}
          </Button>
          <div className="cb-field">
            <label className="cb-field__label" htmlFor="online-code">¿Te han dado un código?</label>
            <div className="cb-online__join">
              <input id="online-code" className="cb-input cb-input--code" value={code} maxLength={6} autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABC234" />
              <Button disabled={!valid || code.length !== 6 || busy} onClick={() => void act(() => api.onlineJoin({ name: name.trim(), code }))}>Unirme</Button>
            </div>
          </div>
        </>
      )}
      {copy && (
        <p className="cb-field__note" role="alert">
          <strong>{copy.title}.</strong> {copy.fix}
        </p>
      )}
    </div>
  );
}
