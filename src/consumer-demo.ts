/**
 * Consumer demo — cómo un dev externo integraría la librería.
 *
 * - Una sola llamada a `startHandInteraction()` arma todo.
 * - Markup vanilla + atributos `data-hand-*` (zoomable, rotatable, draggable).
 * - Handlers nativos `onclick` / `oncontextmenu`.
 * - Como bonus visual, este archivo monta un canvas extra que dibuja un
 *   esqueleto estilizado tipo "robot" siguiendo las manos detectadas, para
 *   darle al usuario una referencia clara de qué mano está activa y qué
 *   gesto está haciendo (los segmentos del pinch se iluminan).
 *
 * El render del esqueleto NO es parte de la lib — es un ejemplo de cómo
 * extenderla suscribiéndose a `engine.addResultListener` para acceder a los
 * landmarks raw de MediaPipe.
 */

import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';

import { normalizedToScreen, startHandInteraction, type HandInteractionHandle } from './core';

// ─── Helpers de log y escena ────────────────────────────────────────────────

function makeLogger(): (text: string) => void {
  const log = document.getElementById('event-log');
  if (!log) return () => undefined;
  return (text: string) => {
    const t = new Date().toLocaleTimeString();
    const line = document.createElement('div');
    line.textContent = `[${t}] ${text}`;
    const empty = log.querySelector('.empty');
    if (empty) empty.remove();
    log.prepend(line);
    while (log.children.length > 12) log.removeChild(log.lastChild as Node);
  };
}

const BALL_GRADIENTS = [
  'radial-gradient(circle at 30% 30%, #ffd26a, #d77a0f)',
  'radial-gradient(circle at 30% 30%, #8affb4, #1f7a45)',
  'radial-gradient(circle at 30% 30%, #8bc9ff, #1d528c)',
  'radial-gradient(circle at 30% 30%, #ff9ec5, #a3266b)',
  'radial-gradient(circle at 30% 30%, #d0a0ff, #5a2d8c)',
];

function spawnBall(label?: string, color?: string, x?: number, y?: number): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'ball';
  el.id = `ball-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  el.textContent = label ?? String(document.querySelectorAll('.ball').length + 1);
  el.setAttribute('data-hand-draggable', 'true');
  el.style.background = color ?? BALL_GRADIENTS[Math.floor(Math.random() * BALL_GRADIENTS.length)];
  el.style.left = `${x ?? 80 + Math.random() * (window.innerWidth - 240)}px`;
  el.style.top = `${y ?? 200 + Math.random() * (window.innerHeight - 460)}px`;
  document.body.appendChild(el);
  return el;
}

function spawnInitialBalls(): void {
  document.querySelectorAll<HTMLElement>('.ball').forEach((b) => b.remove());
  const baseX = window.innerWidth / 2 - 220;
  const y = window.innerHeight / 2 + 30;
  for (let i = 0; i < 4; i++) {
    spawnBall(String(i + 1), BALL_GRADIENTS[i], baseX + i * 110, y);
  }
}

function isInsideDrop(x: number, y: number): boolean {
  const drop = document.getElementById('drop-zone');
  if (!drop) return false;
  const r = drop.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

// ─── Esqueleto robot (canvas) ───────────────────────────────────────────────

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],         // pulgar
  [0, 5], [5, 6], [6, 7], [7, 8],         // índice
  [5, 9], [9, 10], [10, 11], [11, 12],    // medio
  [9, 13], [13, 14], [14, 15], [15, 16],  // anular
  [13, 17], [17, 18], [18, 19], [19, 20], // meñique
  [0, 17],                                 // palma cerrada
];

const FINGER_TIPS = [4, 8, 12, 16, 20];
const WRIST = 0;
const MIDDLE_MCP = 9;
// (constantes solo usadas para el cálculo de halo de palma)

type HandColor = { core: string; glow: string; accent: string };
const COLOR_LEFT: HandColor = {
  core: '#7dff9b',
  glow: 'rgba(125, 255, 155, 0.55)',
  accent: '#c8ffd6',
};
const COLOR_RIGHT: HandColor = {
  core: '#7db8ff',
  glow: 'rgba(125, 184, 255, 0.55)',
  accent: '#cee0ff',
};
const PINCH_COLOR = '#ffd06a';
const MIDDLE_PINCH_COLOR = '#ff7eb3';
const SCROLL_COLOR = '#9affd0';

function createRobotCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '40',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo obtener contexto 2D del canvas robot');
  resizeCanvas(canvas, ctx);
  window.addEventListener('resize', () => resizeCanvas(canvas, ctx));
  return { canvas, ctx };
}

function resizeCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void {
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

interface RobotPinchState {
  isPinching: boolean;
  isMiddlePinching: boolean;
  isScrolling: boolean;
}

function drawRobotHand(
  ctx: CanvasRenderingContext2D,
  hand: HandLandmarkerResult['landmarks'][number],
  color: HandColor,
  width: number,
  height: number,
  pinchState: RobotPinchState,
): void {
  const pts = hand.map((lm) =>
    normalizedToScreen(lm.x, lm.y, { width, height, mirror: true }),
  );

  const { isPinching, isMiddlePinching, isScrolling } = pinchState;

  // ── 1. Halo de palma — círculo difuso bajo el wrist + middle_MCP ────────
  const palmCx = (pts[WRIST].x + pts[MIDDLE_MCP].x) / 2;
  const palmCy = (pts[WRIST].y + pts[MIDDLE_MCP].y) / 2;
  const palmR = Math.hypot(
    pts[WRIST].x - pts[MIDDLE_MCP].x,
    pts[WRIST].y - pts[MIDDLE_MCP].y,
  );
  const halo = ctx.createRadialGradient(palmCx, palmCy, 0, palmCx, palmCy, palmR * 1.6);
  halo.addColorStop(0, color.glow);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(palmCx, palmCy, palmR * 1.6, 0, Math.PI * 2);
  ctx.fill();

  // ── 2. Huesos: pasada base con glow + pasada highlight blanca encima ────
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.shadowColor = color.glow;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = color.core;
  ctx.lineWidth = 4.5;
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.beginPath();
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 1.4;
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.beginPath();
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
    ctx.stroke();
  }

  // ── 3. Link de pinch resaltado entre pulgar↔índice ──────────────────────
  if (isPinching) {
    drawGlowingLink(ctx, pts[4], pts[8], PINCH_COLOR);
  }
  // ── 4. Link de middle-pinch entre pulgar↔dedo medio ─────────────────────
  if (isMiddlePinching) {
    drawGlowingLink(ctx, pts[4], pts[12], MIDDLE_PINCH_COLOR);
  }
  // ── 4b. Modo scroll: resaltar índice↔medio (puntas pegadas) ────────────
  if (isScrolling) {
    drawGlowingLink(ctx, pts[8], pts[12], SCROLL_COLOR);
  }

  // ── 5. Articulaciones: anillo de color + núcleo blanco ──────────────────
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const isTip = FINGER_TIPS.includes(i);
    const isWrist = i === WRIST;
    const r = isWrist ? 8 : isTip ? 6.5 : 4.5;

    // glow halo en wrist y tips
    if (isWrist || isTip) {
      ctx.shadowColor = color.glow;
      ctx.shadowBlur = isWrist ? 18 : 12;
    } else {
      ctx.shadowBlur = 0;
    }

    ctx.fillStyle = color.core;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    // borde fino
    ctx.strokeStyle = color.accent;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // núcleo
    ctx.fillStyle = isTip || isWrist ? '#ffffff' : 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.shadowBlur = 0;
}

function drawGlowingLink(
  ctx: CanvasRenderingContext2D,
  a: { x: number; y: number },
  b: { x: number; y: number },
  color: string,
): void {
  ctx.shadowColor = color;
  ctx.shadowBlur = 18;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  // overlay blanco fino para que se sienta "encendido"
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

// ─── Entry ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const log = makeLogger();
  spawnInitialBalls();

  // — INTEGRACIÓN: una sola línea hace todo el trabajo. —
  let handle: HandInteractionHandle;
  try {
    handle = await startHandInteraction({
      numHands: 2,
      modelAssetPath: '/hand_landmarker.task',
      // Esqueleto debug oculto: en su lugar dibujamos nuestro robot.
      showSkeleton: false,
    });
  } catch (err) {
    log(`error al iniciar: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }

  log('listo: mostrá una mano a la cámara');

  // ── Render robot: canvas dedicado + listener al engine ──────────────────
  const { canvas, ctx } = createRobotCanvas();

  // Cacheamos el estado de pinch del recognizer para que el highlight visual
  // del segmento (línea amarilla / rosa) coincida exactamente con cuando
  // la lib considera que hay pinch — sin desfasaje entre lo que se ve y lo
  // que efectivamente engancha elementos.
  const pinchByHandedness = new Map<string, RobotPinchState>();
  handle.gesture.onHandMove((d) => {
    const key = d.handedness ?? `slot-${d.handIndex}`;
    pinchByHandedness.set(key, {
      isPinching: d.isPinching,
      isMiddlePinching: d.isMiddlePinching,
      isScrolling: d.isScrolling,
    });
  });
  handle.gesture.onHandGone((d) => {
    pinchByHandedness.delete(d.handedness ?? `slot-${d.handIndex}`);
  });

  handle.engine.addResultListener((result) => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    result.landmarks.forEach((hand, i) => {
      const handed = result.handednesses?.[i]?.[0]?.categoryName;
      const color: HandColor = handed === 'Left' ? COLOR_LEFT : COLOR_RIGHT;
      const state = pinchByHandedness.get(handed ?? `slot-${i}`) ??
        { isPinching: false, isMiddlePinching: false, isScrolling: false };
      drawRobotHand(ctx, hand, color, w, h, state);
    });
  });

  // ── Botones (handlers nativos `onclick`; tap = click sintético) ──────────
  document.addEventListener('click', (event) => {
    const action = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-demo-action]',
    )?.getAttribute('data-demo-action');
    if (!action) {
      const menu = document.getElementById('context-menu');
      if (menu?.classList.contains('open') && !menu.contains(event.target as Node)) {
        menu.classList.remove('open');
      }
      return;
    }
    if (action === 'saludar') log('👋 ¡hola!');
    else if (action === 'spawn') { spawnBall(); log('➕ bolita nueva'); }
    else if (action === 'reset') {
      spawnInitialBalls();
      const card = document.getElementById('zoom-card');
      if (card) card.style.transform = 'translateX(-50%)';
      log('🔄 reset');
    }
  });

  // ── Items del menú contextual ────────────────────────────────────────────
  document.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement | null)?.closest('#context-menu .item');
    if (!item) return;
    log(`📋 menú → ${item.textContent?.trim() ?? '?'}`);
    document.getElementById('context-menu')?.classList.remove('open');
  });

  // ── Click derecho sintético (pulgar+medio) → menú flotante ───────────────
  document.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const menu = document.getElementById('context-menu');
    if (!menu) return;
    const w = 200, h = 130;
    const left = Math.min(window.innerWidth - w - 8, Math.max(8, event.clientX + 8));
    const top = Math.min(window.innerHeight - h - 8, Math.max(8, event.clientY + 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.classList.add('open');
    log('🤌 click derecho (pulgar + medio)');
    clearTimeout((menu as unknown as { _t?: number })._t);
    (menu as unknown as { _t?: number })._t = window.setTimeout(
      () => menu.classList.remove('open'),
      4500,
    );
  });

  // ── Drop zone: feedback de hover y "festejo" al soltar ───────────────────
  handle.gesture.onHandMove((d) => {
    const drop = document.getElementById('drop-zone');
    if (!drop) return;
    const cursor = handle.cursorFor(d.handIndex);
    const dragging = cursor?.isDragging ?? false;
    const hot = dragging && isInsideDrop(d.x, d.y);
    if (hot) drop.classList.add('hot');
    else if (!handle.cursors.some((c) => c.isDragging)) drop.classList.remove('hot');
  });
  handle.cursors.forEach((cursor) => {
    cursor.addEventListener('dragend', (event) => {
      const detail = (event as CustomEvent<{ element: HTMLElement; x: number; y: number; handIndex: number }>).detail;
      if (isInsideDrop(detail.x, detail.y)) {
        log(`🎉 mano ${detail.handIndex} dropeó "${detail.element.id || detail.element.textContent?.trim()}"`);
        detail.element.style.transform = 'scale(1.4) rotate(15deg)';
        detail.element.style.opacity = '0';
        setTimeout(() => detail.element.remove(), 220);
      }
      document.getElementById('drop-zone')?.classList.remove('hot');
    });
  });

  // ── Open palm → reset ────────────────────────────────────────────────────
  handle.gesture.onOpenPalm(() => {
    log('🖐️ palma abierta → reset');
    spawnInitialBalls();
    const card = document.getElementById('zoom-card');
    if (card) card.style.transform = 'translateX(-50%)';
  });

  // ── Two-hand log ─────────────────────────────────────────────────────────
  handle.onTwoHandStart((d) => log(`🤲 zoom/rotate inicio en ${d.target.id || d.target.tagName}`));
  handle.onTwoHandEnd((d) =>
    log(`🤲 fin → ×${d.scale.toFixed(2)}, ${(d.rotation * 57.3).toFixed(0)}°`),
  );

  // ── Scroll + swipe logs ──────────────────────────────────────────────────
  handle.gesture.onScrollStart(() => log('📜 scroll inicio'));
  handle.gesture.onScrollEnd(() => log('📜 scroll fin'));
  handle.gesture.onSwipeLeft((d) => log(`⬅️ swipe izquierda (${Math.round(d.distance)}px) → history.back`));
  handle.gesture.onSwipeRight((d) => log(`➡️ swipe derecha (${Math.round(d.distance)}px) → history.forward`));

  // Cleanup
  const cleanup = (): void => handle.dispose();
  window.addEventListener('beforeunload', cleanup);
  window.addEventListener('pagehide', cleanup);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
});
