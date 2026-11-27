// Disposición de piezas sobre el tablero (primer campo de una FEN).
//
// Es geometría, no reglas: la API no decide si una jugada es legal (eso es del núcleo C++).
// Aquí solo se sabe dónde hay qué pieza, cuánto trabajo físico separa dos posiciones y qué
// piezas se desplazan cuando se ejecuta una jugada UCI (enroque, al paso, promoción).

/** Primer campo de una FEN, p. ej. `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR`. */
export type Placement = string;

/** Casillas en el orden de la FEN: índice 0 = a8, índice 7 = h8, índice 63 = h1. */
export type Cells = (string | null)[];

const PIECE = /^[pnbrqkPNBRQK]$/;
const SQUARE = /^[a-h][1-8]$/;

export class PlacementError extends Error {
  constructor(
    readonly code: 'PLACEMENT_INVALID' | 'NO_PIECE' | 'BAD_UCI',
    message: string,
  ) {
    super(message);
    this.name = 'PlacementError';
  }
}

/** Índice (0..63) de una casilla algebraica. */
export function squareIndex(sq: string): number {
  if (!SQUARE.test(sq)) throw new PlacementError('BAD_UCI', `Casilla no válida: ${sq}`);
  const file = sq.charCodeAt(0) - 97;
  const rank = sq.charCodeAt(1) - 48;
  return (8 - rank) * 8 + file;
}

/** Primer campo de una FEN completa (o de una disposición ya sola), validado. */
export function placementOf(fenOrPlacement: string): Placement {
  const p = fenOrPlacement.trim().split(/\s+/)[0] ?? '';
  parsePlacement(p); // lanza si no es válida
  return p;
}

export function parsePlacement(p: Placement): Cells {
  const ranks = p.split('/');
  if (ranks.length !== 8) throw new PlacementError('PLACEMENT_INVALID', 'La disposición debe tener 8 filas');
  const cells: Cells = [];
  for (const rank of ranks) {
    let width = 0;
    for (const ch of rank) {
      if (ch >= '1' && ch <= '8') {
        for (let i = 0; i < Number(ch); i++) cells.push(null);
        width += Number(ch);
      } else if (PIECE.test(ch)) {
        cells.push(ch);
        width += 1;
      } else {
        throw new PlacementError('PLACEMENT_INVALID', `Carácter no válido en la disposición: ${ch}`);
      }
    }
    if (width !== 8) throw new PlacementError('PLACEMENT_INVALID', 'Cada fila debe sumar 8 casillas');
  }
  return cells;
}

export function serializePlacement(cells: Cells): Placement {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const c = cells[r * 8 + f];
      if (c) {
        if (empty) row += String(empty);
        empty = 0;
        row += c;
      } else {
        empty += 1;
      }
    }
    if (empty) row += String(empty);
    rows.push(row);
  }
  return rows.join('/');
}

/** Número de piezas sobre el tablero. */
export function pieceCount(p: Placement): number {
  return parsePlacement(p).filter((c) => c !== null).length;
}

/**
 * Trabajo físico aproximado entre dos posiciones: casillas cuyo contenido (pieza y color) difiere.
 * Con piezas identificadas por etiqueta no basta la ocupación: cambiar un caballo por un alfil en la
 * misma casilla también es una operación física. Es una aproximación del número de movimientos reales.
 */
export function setupDistance(a: Placement, b: Placement): number {
  const ca = parsePlacement(a);
  const cb = parsePlacement(b);
  let d = 0;
  for (let i = 0; i < 64; i++) if (ca[i] !== cb[i]) d++;
  return d;
}

/**
 * Efecto mecánico de una jugada UCI sobre la disposición. NO valida legalidad: mueve lo que la
 * jugada mueve. Solo reconoce tres particularidades geométricas:
 *  - enroque: un rey que avanza dos columnas arrastra su torre;
 *  - captura al paso: un peón que cambia de columna hacia una casilla vacía retira el peón que pasa;
 *  - promoción: el sufijo UCI sustituye al peón.
 */
export function applyUci(placement: Placement, uci: string): Placement {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn]?)$/.exec(uci);
  if (!m) throw new PlacementError('BAD_UCI', `Jugada UCI mal formada: ${uci}`);
  const [, from, to, promo] = m as unknown as [string, string, string, string];
  const cells = parsePlacement(placement);
  const fi = squareIndex(from);
  const ti = squareIndex(to);
  let piece = cells[fi] ?? null;
  if (!piece) throw new PlacementError('NO_PIECE', `No hay pieza en ${from}`);

  const white = piece === piece.toUpperCase();
  const kind = piece.toLowerCase();
  const fromFile = fi % 8;
  const toFile = ti % 8;
  const fromRow = Math.floor(fi / 8);

  if (kind === 'k' && Math.abs(toFile - fromFile) === 2 && Math.floor(ti / 8) === fromRow) {
    const rookFrom = fromRow * 8 + (toFile > fromFile ? 7 : 0);
    const rookTo = fromRow * 8 + (toFile > fromFile ? 5 : 3);
    const rook = cells[rookFrom];
    if (rook && rook.toLowerCase() === 'r' && (rook === rook.toUpperCase()) === white) {
      cells[rookTo] = rook;
      cells[rookFrom] = null;
    }
  }
  if (kind === 'p' && toFile !== fromFile && cells[ti] === null) {
    cells[fromRow * 8 + toFile] = null; // el peón capturado está en la fila de salida, columna de destino
  }
  if (promo) piece = white ? promo.toUpperCase() : promo.toLowerCase();

  cells[ti] = piece;
  cells[fi] = null;
  return serializePlacement(cells);
}
