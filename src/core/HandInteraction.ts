/**
 * Orquestador "plug & play".
 *
 * Cablea CameraManager + HandTrackerEngine + GestureRecognizer + CursorLayer
 * y traduce los eventos de gestos a interacciones DOM intuitivas, basadas en
 * atributos `data-hand-*` que el desarrollador puede poner en su markup
 * existente sin tocar JS:
 *
 *   data-hand-draggable      → drag & drop con una sola mano
 *   data-hand-zoomable       → escala con gesto de dos manos
 *   data-hand-rotatable      → rota con gesto de dos manos
 *
 * Eventos sintéticos:
 *   - tap (pinch breve)         → MouseEvent('click') sobre el elemento bajo el cursor.
 *   - middle-pinch (pulgar+medio) → MouseEvent('contextmenu') sobre el elemento bajo
 *     el cursor — equivalente a click derecho. NO requiere ningún atributo en el
 *     markup; funciona en cualquier parte de la pantalla.
 *
 * Soporta hasta dos manos a la vez: cada mano tiene su propio cursor con
 * estado de drag independiente, así dos personas pueden mover dos bolitas
 * simultáneamente — o la misma persona puede combinar las dos manos para
 * zoom/rotación.
 *
 * Uso mínimo:
 *
 *   import { startHandInteraction } from 'hand-tracker-interaction';
 *   const handle = await startHandInteraction();
 *   // ... más tarde:
 *   handle.dispose();
 */

import { CameraManager } from './CameraManager';
import { CursorLayer } from './CursorLayer';
import { DebugRenderer } from './DebugRenderer';
import { GestureRecognizer, type HandMoveDetail } from './GestureRecognizer';
import { HandTrackerEngine } from './HandTrackerEngine';

const DEFAULT_MODEL_PATH = '/hand_landmarker.task';

const DEFAULT_PALETTE: ReadonlyArray<{ idle: string; pinch: string; label: string }> = [
  { idle: 'rgba(80, 255, 120, 0.55)', pinch: 'rgba(255, 180, 80, 0.95)', label: 'L' },
  { idle: 'rgba(120, 200, 255, 0.55)', pinch: 'rgba(255, 110, 200, 0.95)', label: 'R' },
];

export interface HandInteractionOptions {
  /** Ruta al modelo MediaPipe. Default `/hand_landmarker.task`. */
  modelAssetPath?: string;
  /** Cuántas manos seguir simultáneamente. Default 2. */
  numHands?: 1 | 2;
  /** `<video>` existente; si no se pasa, el orquestador crea uno y lo monta full-screen. */
  videoElement?: HTMLVideoElement;
  /** `<canvas>` existente para el debug overlay; si no se pasa, se crea. */
  canvasElement?: HTMLCanvasElement;
  /** Si `true`, muestra el video de fondo (mirroreado, opacidad baja). Default true. */
  showVideo?: boolean;
  /** Si `true`, dibuja el esqueleto encima del video. Default true. */
  showSkeleton?: boolean;
  /** Si `true`, agrega un cursor visible por mano. Default true. */
  showCursors?: boolean;
  /** Umbral inicio de pinch. Default 0.35. */
  pinchStartThreshold?: number;
  /** Umbral fin de pinch. Default 0.55. */
  pinchEndThreshold?: number;
  /**
   * Tolerancia (ms) cuando MediaPipe pierde la mano por motion blur antes
   * de soltar un drag. Default 220.
   */
  handMissingGraceMs?: number;
  /**
   * Si `true` (default), un swipe horizontal con la palma abierta llama a
   * `history.back()` o `history.forward()`. Para vetar el comportamiento,
   * los devs pueden hacer `event.preventDefault()` sobre los swipeleft /
   * swiperight del recognizer.
   */
  historyNavigation?: boolean;
  /**
   * Multiplicador del scroll de dos dedos (delta hand → delta scroll).
   * Default 2. Más alto = scroll más rápido.
   */
  scrollSpeed?: number;
  /**
   * Si `true`, invierte el sentido del scroll (estilo touch: dedo abajo →
   * contenido baja, scrollY disminuye). Default false.
   */
  scrollInverted?: boolean;
}

export interface TwoHandGestureDetail {
  target: HTMLElement;
  centroidX: number;
  centroidY: number;
  /** Escala acumulada respecto al inicio del gesto (1 = sin cambio). */
  scale: number;
  /** Rotación acumulada en radianes respecto al inicio del gesto. */
  rotation: number;
  /** Distancia entre las dos manos en píxeles. */
  distance: number;
}

type TwoHandEventMap = {
  twohandstart: CustomEvent<TwoHandGestureDetail>;
  twohandmove: CustomEvent<TwoHandGestureDetail>;
  twohandend: CustomEvent<TwoHandGestureDetail>;
};

interface HandSlot {
  cursor: CursorLayer;
  x: number;
  y: number;
  isPinching: boolean;
  visible: boolean;
}

interface TwoHandSession {
  target: HTMLElement;
  startCentroidX: number;
  startCentroidY: number;
  startDistance: number;
  startAngle: number;
  baseTransform: string;
  baseTransformOrigin: string;
  appliesScale: boolean;
  appliesRotation: boolean;
}

export interface HandInteractionHandle extends EventTarget {
  readonly engine: HandTrackerEngine;
  readonly gesture: GestureRecognizer;
  readonly cursors: ReadonlyArray<CursorLayer>;
  /** Devuelve el cursor correspondiente a la mano con el índice dado. */
  cursorFor(handIndex: number): CursorLayer | null;
  /** Suscripción tipada al gesto a dos manos. */
  onTwoHandStart(cb: (d: TwoHandGestureDetail) => void): () => void;
  onTwoHandMove(cb: (d: TwoHandGestureDetail) => void): () => void;
  onTwoHandEnd(cb: (d: TwoHandGestureDetail) => void): () => void;
  dispose(): void;
}

export async function startHandInteraction(
  options: HandInteractionOptions = {},
): Promise<HandInteractionHandle> {
  const numHands = options.numHands ?? 2;
  const showVideo = options.showVideo ?? true;
  const showSkeleton = options.showSkeleton ?? true;
  const showCursors = options.showCursors ?? true;

  const { video, owned: ownedVideo } = ensureVideo(options.videoElement, showVideo);
  const { canvas, owned: ownedCanvas } = ensureCanvas(options.canvasElement, showSkeleton);

  const camera = new CameraManager({ videoElement: video });
  await camera.start();

  const engine = new HandTrackerEngine(video, {
    modelAssetPath: options.modelAssetPath ?? DEFAULT_MODEL_PATH,
    numHands,
  });
  await engine.init();

  const gesture = new GestureRecognizer({
    pinchStartThreshold: options.pinchStartThreshold,
    pinchEndThreshold: options.pinchEndThreshold,
    handMissingGraceMs: options.handMissingGraceMs,
    maxSlots: numHands,
  });

  const renderer = showSkeleton ? new DebugRenderer(canvas) : null;

  const slots: HandSlot[] = [];
  const ensureSlot = (handIndex: number): HandSlot => {
    let slot = slots[handIndex];
    if (!slot) {
      const palette = DEFAULT_PALETTE[handIndex % DEFAULT_PALETTE.length];
      const cursor = new CursorLayer({
        idleColor: palette.idle,
        pinchColor: palette.pinch,
        label: numHands > 1 ? palette.label : undefined,
        handIndex,
      });
      if (!showCursors) cursor.hide();
      slot = { cursor, x: 0, y: 0, isPinching: false, visible: false };
      slots[handIndex] = slot;
    }
    return slot;
  };

  const handle = new EventTarget() as HandInteractionHandle;

  let twoHandSession: TwoHandSession | null = null;

  const computeTwoHandGesture = (
    a: HandSlot,
    b: HandSlot,
  ): { centroidX: number; centroidY: number; distance: number; angle: number } => {
    const centroidX = (a.x + b.x) / 2;
    const centroidY = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    return { centroidX, centroidY, distance, angle };
  };

  const beginTwoHand = (a: HandSlot, b: HandSlot): void => {
    const { centroidX, centroidY, distance, angle } = computeTwoHandGesture(a, b);
    const target = pickTwoHandTarget(centroidX, centroidY);
    if (!target) return;
    const computed = window.getComputedStyle(target);
    twoHandSession = {
      target,
      startCentroidX: centroidX,
      startCentroidY: centroidY,
      startDistance: distance,
      startAngle: angle,
      baseTransform: target.style.transform || '',
      baseTransformOrigin: target.style.transformOrigin || computed.transformOrigin,
      appliesScale: target.hasAttribute('data-hand-zoomable'),
      appliesRotation: target.hasAttribute('data-hand-rotatable'),
    };
    target.style.transformOrigin = 'center center';
    target.classList.add('hand-twohand-active');
    emitTwoHand('twohandstart', target, centroidX, centroidY, distance, 1, 0);
  };

  const updateTwoHand = (a: HandSlot, b: HandSlot): void => {
    if (!twoHandSession) return;
    const { centroidX, centroidY, distance, angle } = computeTwoHandGesture(a, b);
    const scale = twoHandSession.appliesScale
      ? distance / Math.max(twoHandSession.startDistance, 1)
      : 1;
    const rotation = twoHandSession.appliesRotation
      ? angle - twoHandSession.startAngle
      : 0;
    const dCx = centroidX - twoHandSession.startCentroidX;
    const dCy = centroidY - twoHandSession.startCentroidY;

    const t = twoHandSession.target;
    // CSS aplica de derecha a izquierda → primero el transform original
    // (placement del elemento), después el transform del gesto encima.
    t.style.transform =
      `translate(${dCx}px, ${dCy}px) rotate(${rotation}rad) scale(${scale}) ${twoHandSession.baseTransform}`.trim();

    emitTwoHand('twohandmove', t, centroidX, centroidY, distance, scale, rotation);
  };

  const endTwoHand = (): void => {
    if (!twoHandSession) return;
    const session = twoHandSession;
    twoHandSession = null;
    session.target.classList.remove('hand-twohand-active');
    // El transform queda commiteado (el último valor aplicado en updateTwoHand).
    // Si el dev quiere resetear, puede escuchar `twohandend` y limpiar.
    const last = session.target.style.transform;
    emitTwoHand(
      'twohandend',
      session.target,
      session.startCentroidX,
      session.startCentroidY,
      session.startDistance,
      extractScale(last),
      extractRotation(last),
    );
  };

  const emitTwoHand = (
    type: keyof TwoHandEventMap,
    target: HTMLElement,
    centroidX: number,
    centroidY: number,
    distance: number,
    scale: number,
    rotation: number,
  ): void => {
    const detail: TwoHandGestureDetail = {
      target,
      centroidX,
      centroidY,
      distance,
      scale,
      rotation,
    };
    // Bubbleable en el DOM → consumers pueden hacer `el.addEventListener('twohandmove', …)`.
    target.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }));
    // Directo en el handle → suscripciones globales vía onTwoHandStart/Move/End.
    handle.dispatchEvent(new CustomEvent(type, { detail }));
  };

  // Suscripciones del recognizer ─────────────────────────────────────────
  const unsubMove = gesture.onHandMove((d: HandMoveDetail) => {
    if (d.handIndex >= numHands) return;
    const slot = ensureSlot(d.handIndex);
    slot.x = d.x;
    slot.y = d.y;
    slot.isPinching = d.isPinching;
    slot.visible = true;
    slot.cursor.show();
    slot.cursor.moveTo(d.x, d.y);

    // Two-hand state machine
    const a = slots[0];
    const b = slots[1];
    const bothPinching =
      numHands === 2 && a?.visible && b?.visible && a.isPinching && b.isPinching;

    if (bothPinching && !twoHandSession) {
      beginTwoHand(a!, b!);
    } else if (bothPinching && twoHandSession) {
      updateTwoHand(a!, b!);
    } else if (!bothPinching && twoHandSession) {
      endTwoHand();
    }
  });

  const unsubPinchStart = gesture.onPinchStart((d) => {
    if (d.handIndex >= numHands) return;
    const cursor = ensureSlot(d.handIndex).cursor;
    cursor.setPinching(true);
    // Hit-test sobre el segmento pulgar↔índice (no solo en la punta) →
    // el "scope de agarre" es toda la línea entre los dedos, exactamente
    // lo que se ve resaltado en el render robot.
    const target = findInteractiveTarget(
      d.thumbX, d.thumbY,
      d.indexX, d.indexY,
      '[data-hand-draggable]',
    );
    if (target) {
      cursor.beginDragOn(target, d.x, d.y);
    }
  });

  const unsubPinchEnd = gesture.onPinchEnd((d) => {
    if (d.handIndex >= numHands) return;
    const cursor = ensureSlot(d.handIndex).cursor;
    cursor.setPinching(false);
    cursor.endDrag(d.x, d.y);
  });

  const unsubTap = gesture.onTap((d) => {
    if (d.handIndex >= numHands) return;
    if (twoHandSession) return;
    const cursor = ensureSlot(d.handIndex).cursor;
    if (cursor.isDragging) return;
    // Tap también busca a lo largo del segmento — más permisivo que
    // requerir que el index tip caiga exactamente sobre el botón.
    const el = findInteractiveTarget(d.thumbX, d.thumbY, d.indexX, d.indexY);
    if (!el) return;
    el.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: d.x,
        clientY: d.y,
      }),
    );
  });

  const unsubMiddle = gesture.onMiddlePinchStart((d) => {
    if (d.handIndex >= numHands) return;
    if (twoHandSession) return;
    const cursor = ensureSlot(d.handIndex).cursor;
    if (cursor.isDragging) return;
    // Para middle-pinch el segmento relevante es pulgar↔medio.
    const el =
      findInteractiveTarget(d.thumbX, d.thumbY, d.middleX, d.middleY) ??
      document.elementFromPoint(d.x, d.y);
    if (!el) return;
    (el as Element).dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: d.x,
        clientY: d.y,
        button: 2,
      }),
    );
  });

  const unsubGone = gesture.onHandGone(({ handIndex }) => {
    const slot = slots[handIndex];
    if (!slot) return;
    slot.visible = false;
    slot.isPinching = false;
    slot.cursor.hide();
  });

  // ── Scroll de dos dedos ─────────────────────────────────────────────────
  const scrollSpeed = options.scrollSpeed ?? 2;
  const scrollInverted = options.scrollInverted ?? false;
  // Recordamos el target scrollable elegido en scrollstart para mantener
  // continuidad durante todo el gesto (no re-buscamos cada frame).
  let scrollTarget: HTMLElement | Window | null = null;

  const unsubScrollStart = gesture.onScrollStart((d) => {
    if (twoHandSession) return;
    scrollTarget = findScrollableAncestor(document.elementFromPoint(d.x, d.y)) ?? window;
  });
  const unsubScrollMove = gesture.onScrollMove((d) => {
    if (twoHandSession || !scrollTarget) return;
    const sign = scrollInverted ? -1 : 1;
    const dx = d.dx * scrollSpeed * sign;
    const dy = d.dy * scrollSpeed * sign;
    if (scrollTarget instanceof Window) {
      scrollTarget.scrollBy(dx, dy);
    } else {
      scrollTarget.scrollLeft += dx;
      scrollTarget.scrollTop += dy;
    }
  });
  const unsubScrollEnd = gesture.onScrollEnd(() => {
    scrollTarget = null;
  });

  // ── Swipe horizontal → history navigation ──────────────────────────────
  // Registramos los listeners directamente para tener acceso al evento
  // (necesitamos chequear defaultPrevented antes de history.back/forward).
  const historyNavigation = options.historyNavigation ?? true;
  const swipeLeftHandler = (event: Event): void => {
    if (!historyNavigation) return;
    const ce = event as CustomEvent;
    // Microtask: deja que listeners externos sync ya hayan corrido y
    // posiblemente llamado preventDefault para vetar el comportamiento.
    queueMicrotask(() => {
      if (!ce.defaultPrevented) history.back();
    });
  };
  const swipeRightHandler = (event: Event): void => {
    if (!historyNavigation) return;
    const ce = event as CustomEvent;
    queueMicrotask(() => {
      if (!ce.defaultPrevented) history.forward();
    });
  };
  gesture.addEventListener('swipeleft', swipeLeftHandler);
  gesture.addEventListener('swiperight', swipeRightHandler);

  // ── Frame loop ──────────────────────────────────────────────────────────
  // El recognizer maneja por sí mismo el grace period y dispara `handgone`
  // cuando una mano deja de aparecer; acá solo dibujamos el debug y
  // delegamos en gesture.update.
  const unsubResult = engine.addResultListener((result) => {
    if (renderer) renderer.draw(result);
    gesture.update(result, window.innerWidth, window.innerHeight);

    if (twoHandSession) {
      const a = slots[0];
      const b = slots[1];
      if (!a?.visible || !b?.visible || !a.isPinching || !b.isPinching) {
        endTwoHand();
      }
    }
  });
  engine.start();

  // ── Devolver handle ─────────────────────────────────────────────────────
  Object.defineProperties(handle, {
    engine: { value: engine, enumerable: true },
    gesture: { value: gesture, enumerable: true },
    cursors: {
      get: () => slots.filter(Boolean).map((s) => s.cursor),
      enumerable: true,
    },
  });
  handle.cursorFor = (handIndex: number): CursorLayer | null =>
    slots[handIndex]?.cursor ?? null;
  handle.onTwoHandStart = (cb) => subscribeOn(handle, 'twohandstart', cb);
  handle.onTwoHandMove = (cb) => subscribeOn(handle, 'twohandmove', cb);
  handle.onTwoHandEnd = (cb) => subscribeOn(handle, 'twohandend', cb);

  handle.dispose = (): void => {
    if (twoHandSession) endTwoHand();
    unsubMove();
    unsubPinchStart();
    unsubPinchEnd();
    unsubTap();
    unsubMiddle();
    unsubGone();
    unsubScrollStart();
    unsubScrollMove();
    unsubScrollEnd();
    gesture.removeEventListener('swipeleft', swipeLeftHandler);
    gesture.removeEventListener('swiperight', swipeRightHandler);
    unsubResult();
    engine.close();
    camera.stop();
    renderer?.dispose();
    slots.forEach((s) => s?.cursor.dispose());
    slots.length = 0;
    if (ownedVideo) video.remove();
    if (ownedCanvas) canvas.remove();
  };

  return handle;
}

// ─── helpers ───────────────────────────────────────────────────────────────

/**
 * Hit-test a lo largo del segmento entre dos dedos (típicamente pulgar
 * y otro dedo). Muestrea N puntos priorizando el midpoint — eso es lo
 * que el render robot dibuja como "línea brillante" durante un pinch,
 * y por eso es lo que el usuario percibe como "el área de agarre".
 *
 * Retorna el primer elemento que matchea `selector` (o cualquier elemento
 * si selector se omite). Oculta los cursores temporalmente para que
 * `elementFromPoint` no los devuelva.
 */
function findInteractiveTarget<T extends Element = HTMLElement>(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  selector?: string,
): T | null {
  // Orden: midpoint primero, luego cuartos, luego extremos.
  // Si el dev quiere más sensibilidad, sumar más puntos acá.
  const ts = [0.5, 0.35, 0.65, 0.2, 0.8, 0, 1];

  const cursors = document.querySelectorAll<HTMLElement>('[data-hand-cursor]');
  const prevDisplays: string[] = [];
  cursors.forEach((c, i) => {
    prevDisplays[i] = c.style.display;
    c.style.display = 'none';
  });

  let found: T | null = null;
  for (const t of ts) {
    const x = ax + (bx - ax) * t;
    const y = ay + (by - ay) * t;
    const at = document.elementFromPoint(x, y);
    if (!at) continue;
    const match = selector ? at.closest<T>(selector) : (at as unknown as T);
    if (match) {
      found = match;
      break;
    }
  }

  cursors.forEach((c, i) => {
    c.style.display = prevDisplays[i] ?? '';
  });
  return found;
}

/**
 * Sube por el árbol DOM buscando el primer ancestro scrollable. Si nadie
 * tiene overflow + contenido suficiente, devuelve `window` (scroll global).
 */
function findScrollableAncestor(el: Element | null): HTMLElement | Window {
  let cur = el as HTMLElement | null;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const s = window.getComputedStyle(cur);
    const oy = s.overflowY;
    const ox = s.overflowX;
    const scrollableY = (oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight;
    const scrollableX = (ox === 'auto' || ox === 'scroll') && cur.scrollWidth > cur.clientWidth;
    if (scrollableY || scrollableX) return cur;
    cur = cur.parentElement;
  }
  return window;
}

function pickTwoHandTarget(x: number, y: number): HTMLElement | null {
  // Ocultar TODOS los cursores temporalmente para que elementFromPoint
  // devuelva el elemento real bajo el centroid (los cursores tienen
  // pointer-events:none pero algunos navegadores aún los reportan).
  const cursors = document.querySelectorAll<HTMLElement>('[data-hand-cursor]');
  const prevDisplays: string[] = [];
  cursors.forEach((c, i) => {
    prevDisplays[i] = c.style.display;
    c.style.display = 'none';
  });
  const at = document.elementFromPoint(x, y);
  cursors.forEach((c, i) => {
    c.style.display = prevDisplays[i] ?? '';
  });
  if (!at) return null;
  return at.closest<HTMLElement>('[data-hand-zoomable], [data-hand-rotatable]');
}

function extractScale(transform: string): number {
  const m = /scale\(([-0-9.]+)\)/.exec(transform);
  return m ? Number(m[1]) : 1;
}

function extractRotation(transform: string): number {
  const m = /rotate\(([-0-9.]+)rad\)/.exec(transform);
  return m ? Number(m[1]) : 0;
}

function ensureVideo(
  existing: HTMLVideoElement | undefined,
  showVideo: boolean,
): { video: HTMLVideoElement; owned: boolean } {
  if (existing) return { video: existing, owned: false };
  const v = document.createElement('video');
  v.autoplay = true;
  v.playsInline = true;
  v.muted = true;
  Object.assign(v.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    transform: 'scaleX(-1)',
    zIndex: '0',
    opacity: showVideo ? '0.3' : '0',
    pointerEvents: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.prepend(v);
  return { video: v, owned: true };
}

function ensureCanvas(
  existing: HTMLCanvasElement | undefined,
  show: boolean,
): { canvas: HTMLCanvasElement; owned: boolean } {
  if (existing) return { canvas: existing, owned: false };
  const c = document.createElement('canvas');
  Object.assign(c.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '1',
    pointerEvents: 'none',
    display: show ? 'block' : 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.prepend(c);
  return { canvas: c, owned: true };
}

function subscribeOn(
  target: EventTarget,
  type: string,
  cb: (detail: TwoHandGestureDetail) => void,
): () => void {
  const handler = (event: Event): void => {
    cb((event as CustomEvent<TwoHandGestureDetail>).detail);
  };
  target.addEventListener(type, handler);
  return () => target.removeEventListener(type, handler);
}
