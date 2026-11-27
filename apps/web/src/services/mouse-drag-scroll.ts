// Arrastrar con el ratón (o con una pantalla táctil que lo emule) para desplazar la página y
// los contenedores con scroll, en vertical y en horizontal, igual que con un dedo: el contenido
// sigue al puntero y, al soltar en movimiento, conserva impulso y se frena poco a poco.
//
// - El toque nativo del navegador se deja intacto (no se duplica el desplazamiento).
// - No actúa sobre el tablero ni sobre campos de formulario, para no quitar clics ni arrastres de piezas.
// - Botones y enlaces sí se arrastran cuando hay algo desplazable: un clic sin movimiento sigue siendo clic.
// - Se desplaza el contenedor más interior que pueda moverse en esa dirección; al llegar a su
//   límite, el resto pasa al contenedor de fuera (como hace el navegador).

const FORM_SKIP = 'input, textarea, select, label, [role="slider"], .cb-board, .cb-board *';
const CLICK_THRESHOLD = 6;        // px que hay que recorrer antes de considerarlo arrastre
const FRICTION_PER_FRAME = 0.92;  // factor de frenado por cada ~16,7 ms de inercia
const MIN_SPEED = 0.02;           // px/ms: por debajo de esto la inercia se detiene
const FLING_MAX_IDLE_MS = 100;    // si el puntero estuvo quieto más que esto, no hay impulso
const SCROLLABLE_OVERFLOW = /^(auto|scroll|overlay)$/;

type Axis = 'x' | 'y';
interface Scroller { el: HTMLElement; axis: Axis; }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Contenedores desplazables desde `start` hacia fuera, el más interior primero. */
function scrollersFrom(start: Element, root: HTMLElement): Scroller[] {
  const out: Scroller[] = [];
  let el: Element | null = start;
  while (el && el !== root) {
    if (el instanceof HTMLElement) {
      const cs = getComputedStyle(el);
      if (SCROLLABLE_OVERFLOW.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) out.push({ el, axis: 'y' });
      if (SCROLLABLE_OVERFLOW.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) out.push({ el, axis: 'x' });
    }
    el = el.parentElement;
  }
  // La página entera, siempre al final de la cadena.
  const doc = (document.scrollingElement ?? document.documentElement) as HTMLElement;
  if (doc.scrollHeight > doc.clientHeight + 1) out.push({ el: doc, axis: 'y' });
  if (doc.scrollWidth > doc.clientWidth + 1) out.push({ el: doc, axis: 'x' });
  return out;
}

/** Desplaza `delta` px en un eje encadenando por la lista. Devuelve lo que nadie pudo mover. */
function scrollChain(list: Scroller[], axis: Axis, delta: number): number {
  let rest = delta;
  for (const s of list) {
    if (s.axis !== axis) continue;
    if (Math.abs(rest) < 0.01) break;
    const el = s.el;
    const current = axis === 'y' ? el.scrollTop : el.scrollLeft;
    const max = axis === 'y' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    const target = clamp(current + rest, 0, max);
    const applied = target - current;
    if (Math.abs(applied) < 0.01) continue;
    if (axis === 'y') el.scrollTop = target; else el.scrollLeft = target;
    rest -= applied;
  }
  return rest;
}

export function installMouseDragScroll(root: HTMLElement = document.documentElement): () => void {
  // Estado del gesto actual
  let active = false;          // botón pulsado
  let moved = false;           // ya superó el umbral: es un arrastre, no un clic
  let startX = 0, startY = 0;
  let lastX = 0, lastY = 0;
  let lastT = 0;
  let vx = 0, vy = 0;          // velocidad suavizada, px/ms
  let scrollers: Scroller[] = [];
  const savedSnap = new Map<HTMLElement, string>();

  // Escrituras de scroll agrupadas por frame
  let pendX = 0, pendY = 0;
  let frame = 0;
  let flinging = 0;

  const flush = () => {
    if (pendX === 0 && pendY === 0) return;
    const dx = pendX, dy = pendY;
    pendX = 0; pendY = 0;
    const restX = scrollChain(scrollers, 'x', dx);
    const restY = scrollChain(scrollers, 'y', dy);
    // Si nadie pudo absorber el movimiento en ese eje, esa velocidad ya no tiene sentido.
    if (Math.abs(restX) > 0.5) vx = 0;
    if (Math.abs(restY) > 0.5) vy = 0;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; flush(); });
  };

  const stopFling = () => {
    if (flinging) cancelAnimationFrame(flinging);
    flinging = 0;
  };

  // Mientras se arrastra, el "imán" de scroll-snap estorba: se quita y se devuelve al soltar.
  const beginDrag = () => {
    for (const s of scrollers) {
      if (savedSnap.has(s.el)) continue;
      savedSnap.set(s.el, s.el.style.scrollSnapType);
      s.el.style.scrollSnapType = 'none';
    }
    document.body.style.userSelect = 'none';
  };
  const restoreSnap = () => {
    for (const [el, value] of savedSnap) el.style.scrollSnapType = value;
    savedSnap.clear();
    document.body.style.userSelect = '';
  };

  const startFling = () => {
    let prev = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, now - prev);
      prev = now;
      const f = Math.pow(FRICTION_PER_FRAME, dt / 16.7);
      vx *= f;
      vy *= f;
      const restX = scrollChain(scrollers, 'x', vx * dt);
      const restY = scrollChain(scrollers, 'y', vy * dt);
      if (Math.abs(restX) > 0.5) vx = 0;
      if (Math.abs(restY) > 0.5) vy = 0;
      if (Math.abs(vx) < MIN_SPEED && Math.abs(vy) < MIN_SPEED) {
        flinging = 0;
        restoreSnap();
        return;
      }
      flinging = requestAnimationFrame(step);
    };
    flinging = requestAnimationFrame(step);
  };

  const endGesture = () => {
    if (!active) return;
    active = false;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    flush();

    if (moved) {
      const idle = performance.now() - lastT;
      const hasSpeed = Math.abs(vx) >= MIN_SPEED || Math.abs(vy) >= MIN_SPEED;
      if (hasSpeed && idle <= FLING_MAX_IDLE_MS) startFling();
      else restoreSnap();
    } else {
      restoreSnap();
    }
    // El clic que sigue a un arrastre se ignora, pero solo ese: si el puntero se soltó fuera
    // de la página no llega clic, y la bandera no debe quedarse puesta para el siguiente.
    setTimeout(() => { moved = false; }, 0);
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const t = e.target as Element | null;
    if (!t || t.closest(FORM_SKIP)) return;

    stopFling();
    scrollers = scrollersFrom(t, root);
    if (scrollers.length === 0) return;   // nada que desplazar: no interferir con clics normales

    active = true;
    moved = false;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    lastT = performance.now();
    vx = vy = 0;
  };

  const onMove = (e: PointerEvent) => {
    if (!active) return;
    // Si el botón ya no está pulsado (se soltó fuera de la ventana), termina el gesto.
    if ((e.buttons & 1) === 0) { endGesture(); return; }

    const x = e.clientX, y = e.clientY;
    if (!moved) {
      if (Math.hypot(x - startX, y - startY) < CLICK_THRESHOLD) return;
      moved = true;
      lastX = startX;  // aplicar desde el origen para no perder el primer tramo
      lastY = startY;
      beginDrag();
    }

    const dx = x - lastX;
    const dy = y - lastY;
    lastX = x;
    lastY = y;

    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    lastT = now;
    // Velocidad en sentido del scroll (lo contrario al movimiento del puntero).
    vx = 0.6 * (-dx / dt) + 0.4 * vx;
    vy = 0.6 * (-dy / dt) + 0.4 * vy;

    // El scroll se aplica una vez por frame, no una vez por evento.
    pendX -= dx;
    pendY -= dy;
    schedule();
  };

  // Tras arrastrar, el clic que sigue no debe activar un botón por error
  const onClick = (e: MouseEvent) => {
    if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; }
  };
  // Arrastrar un enlace o una imagen no debe lanzar el arrastre nativo del navegador
  const onDragStart = (e: DragEvent) => {
    if (active || moved) e.preventDefault();
  };

  root.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', endGesture);
  window.addEventListener('pointercancel', endGesture);
  window.addEventListener('click', onClick, true);
  window.addEventListener('dragstart', onDragStart, true);
  return () => {
    stopFling();
    if (frame) cancelAnimationFrame(frame);
    restoreSnap();
    root.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', endGesture);
    window.removeEventListener('pointercancel', endGesture);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('dragstart', onDragStart, true);
  };
}
