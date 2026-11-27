/**
 * Códigos de error de softwarerules §11 traducidos a lo que la persona puede hacer.
 * Un error explica qué pasó y cómo seguir; no pide perdón ni es vago.
 */
export interface ErrorCopy {
  title: string;
  fix: string;
  /** `true` si la partida automática está detenida hasta que alguien intervenga. */
  blocking: boolean;
}

const COPY: Record<string, ErrorCopy> = {
  SENSOR_READ_FAILED: {
    title: 'No se pudo leer el tablero',
    fix: 'Revisa el cable de los sensores y que la ESP32 del tablero tenga corriente.',
    blocking: true,
  },
  BOARD_STATE_MISMATCH: {
    title: 'Las piezas no coinciden con la partida',
    fix: 'Coloca las piezas marcadas en su casilla y pulsa Verificar tablero.',
    blocking: true,
  },
  INVALID_MOVE: {
    title: 'Jugada no válida',
    fix: 'Devuelve la pieza a su casilla y elige otra jugada.',
    blocking: false,
  },
  ENGINE_UNAVAILABLE: {
    title: 'El motor de ajedrez no responde',
    fix: 'Espera unos segundos. Si sigue igual, reinicia el servicio del motor.',
    blocking: true,
  },
  MOTION_COMMAND_REJECTED: {
    title: 'El robot rechazó el movimiento',
    fix: 'Comprueba que no haya piezas fuera de lugar y vuelve a intentarlo.',
    blocking: true,
  },
  MOTION_TIMEOUT: {
    title: 'El robot tardó demasiado en mover',
    fix: 'Revisa que el carro se mueva libre y verifica el tablero antes de seguir.',
    blocking: true,
  },
  DEVICE_OFFLINE: {
    title: 'Un dispositivo está desconectado',
    fix: 'Abre Diagnóstico para ver cuál y comprueba su alimentación.',
    blocking: true,
  },
  MQTT_DISCONNECTED: {
    title: 'Se perdió la conexión con el broker',
    fix: 'La API reconecta sola. Si pasa de un minuto, reinicia el broker.',
    blocking: false,
  },
  OVERHEAT_WARNING: { title: 'El equipo se está calentando', fix: 'Revisa los ventiladores y que las rejillas no estén tapadas. La partida sigue.', blocking: false },
  OVERHEAT: { title: 'Sobrecalentamiento: partida en pausa', fix: 'Deja enfriar el equipo, revisa la ventilación y reanuda cuando baje la temperatura.', blocking: true },
  CALIBRATION_MISSING_PIECES: { title: 'Faltan piezas o antenas sin lectura', fix: 'Coloca las 32 piezas en la posición inicial y repite la calibración.', blocking: false },
  CALIBRATION_DUPLICATE_TAG: { title: 'Dos piezas tienen la misma etiqueta', fix: 'Cambia una de las etiquetas y repite la calibración.', blocking: false },
  CALIBRATION_WRONG_POSITION: { title: 'Hay una pieza fuera de su casilla inicial', fix: 'Deja las piezas en la posición inicial exacta.', blocking: false },
  CALIBRATION_PIECES_OUTSIDE: { title: 'Hay piezas en las zonas de captura', fix: 'Retíralas antes de calibrar.', blocking: false },
  ONLINE_UNAVAILABLE: {
    title: 'No se pudo llegar al servidor online',
    fix: 'Comprueba la conexión a internet del equipo y la dirección del servidor (CHESSBOT_ONLINE_URL).',
    blocking: false,
  },
  ROOM_NOT_FOUND: { title: 'Esa sala no existe', fix: 'Revisa el código de 6 letras; las salas sin rival caducan a los 30 minutos.', blocking: false },
  ROOM_FULL: { title: 'La sala ya está llena', fix: 'Pide un código nuevo a quien creó la sala.', blocking: false },
  ROOM_EXPIRED: { title: 'La sala caducó', fix: 'Crea una sala nueva.', blocking: false },
  REPLACED: { title: 'Te conectaste desde otro sitio', fix: 'Solo puede haber una conexión por jugador. Crea o únete a otra sala.', blocking: false },
  ONLINE_DESYNC: {
    title: 'La partida online y el tablero se separaron',
    fix: 'Pulsa Verificar tablero; si sigue igual, abandona la partida y crea una sala nueva.',
    blocking: true,
  },
  EMERGENCY_STOP_ACTIVE: {
    title: 'Parada de emergencia activa',
    fix: 'Libera el botón de parada del tablero y verifica las piezas antes de reanudar.',
    blocking: true,
  },
};

export function errorCopy(code: string): ErrorCopy {
  return (
    COPY[code] ?? {
      title: 'Error del sistema',
      fix: `Código ${code}. Anótalo y revisa Diagnóstico.`,
      blocking: false,
    }
  );
}
