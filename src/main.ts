/**
 * Playground vanilla — usa la API plug & play `startHandInteraction()`.
 *
 * Todo el cableado (cámara, MediaPipe, recognizer, cursores, click/contextmenu
 * sintéticos, drag, gesto a dos manos para zoom + rotate) ocurre adentro del
 * orquestador. Acá nos limitamos a:
 *   - escribir markup con `data-hand-*`
 *   - reaccionar a eventos `click` / `contextmenu` con handlers normales
 *   - escuchar `dragend` para drop-zones (papelera)
 */

import { startHandInteraction } from './core';

// ─── Escena: bolitas + papelera ─────────────────────────────────────────────

interface BallSpec {
  id: string;
  label: string;
  color: string;
  x: number;
  y: number;
}

const BALL_COLORS = [
  'radial-gradient(circle at 30% 30%, #ffd26a, #d77a0f)',
  'radial-gradient(circle at 30% 30%, #8affb4, #1f7a45)',
  'radial-gradient(circle at 30% 30%, #8bc9ff, #1d528c)',
  'radial-gradient(circle at 30% 30%, #ff9ec5, #a3266b)',
  'radial-gradient(circle at 30% 30%, #d0a0ff, #5a2d8c)',
  'radial-gradient(circle at 30% 30%, #ffb380, #8c4a1d)',
];

function initialBalls(): BallSpec[] {
  const centerY = Math.round(window.innerHeight / 2 - 36);
  const baseX = Math.round(window.innerWidth / 2 - 250);
  return [0, 1, 2, 3, 4].map((i) => ({
    id: `ball-${i}`,
    label: String(i + 1),
    color: BALL_COLORS[i % BALL_COLORS.length],
    x: baseX + i * 110,
    y: centerY,
  }));
}

function createBall(spec: BallSpec): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'ball';
  el.id = spec.id;
  el.textContent = spec.label;
  el.setAttribute('data-hand-draggable', 'true');
  el.style.background = spec.color;
  el.style.left = `${spec.x}px`;
  el.style.top = `${spec.y}px`;
  return el;
}

function clearBalls(): void {
  document.querySelectorAll<HTMLElement>('.ball').forEach((b) => b.remove());
}

function spawnInitialBalls(): void {
  initialBalls().forEach((spec) => document.body.appendChild(createBall(spec)));
}

function spawnRandomBall(): void {
  const id = `ball-${Date.now()}`;
  const color = BALL_COLORS[Math.floor(Math.random() * BALL_COLORS.length)];
  const x = 80 + Math.random() * (window.innerWidth - 240);
  const y = 120 + Math.random() * (window.innerHeight - 320);
  const label = String(document.querySelectorAll('.ball').length + 1);
  document.body.appendChild(createBall({ id, label, color, x, y }));
}

function isInsideTrash(x: number, y: number): boolean {
  const trash = document.getElementById('trash-zone');
  if (!trash) return false;
  const rect = trash.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function makeLogger(): (text: string) => void {
  const log = document.getElementById('click-log');
  if (!log) return () => undefined;
  return (text: string) => {
    const now = new Date().toLocaleTimeString();
    const line = document.createElement('div');
    line.textContent = `[${now}] ${text}`;
    if (log.textContent === '(sin eventos todavía)') log.textContent = '';
    log.prepend(line);
    while (log.children.length > 8) log.removeChild(log.lastChild as Node);
  };
}

function installDemoHandlers(appendLog: (t: string) => void): void {
  const palette = ['#4a2e7a', '#2e5a8c', '#8c2e4a', '#2e8c5a', '#8c752e'];
  let paletteIndex = 0;

  // Click handlers: funcionan tanto con mouse real como con tap (la lib
  // dispara MouseEvent('click') sintético sobre el elemento bajo el cursor).
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const action = target?.closest<HTMLElement>('[data-demo-action]')
      ?.getAttribute('data-demo-action');
    if (!action) return;

    if (action === 'saludar') appendLog('👋 ¡hola!');
    else if (action === 'color') {
      paletteIndex = (paletteIndex + 1) % palette.length;
      document.body.style.background = palette[paletteIndex];
      appendLog(`🎨 fondo → ${palette[paletteIndex]}`);
    } else if (action === 'spawn') {
      spawnRandomBall();
      appendLog('➕ spawn bolita');
    } else if (action === 'reset') {
      document.body.style.background = '#0b0b10';
      clearBalls();
      spawnInitialBalls();
      const card = document.getElementById('zoom-card');
      if (card) card.style.transform = '';
      appendLog('🔄 reset');
    }
  });

  // Click derecho sintético: pulgar+medio dispara `contextmenu` desde la lib.
  // Lo abrimos donde está el cursor (event.clientX/Y), no anclado a un elemento.
  document.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const menu = document.getElementById('context-menu');
    if (!menu) return;
    const x = event.clientX;
    const y = event.clientY;
    const w = 200;
    const h = 130;
    const left = Math.min(window.innerWidth - w - 8, Math.max(8, x + 8));
    const top = Math.min(window.innerHeight - h - 8, Math.max(8, y + 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.classList.add('open');
    appendLog('🖱️ contextmenu (pulgar + medio)');
    clearTimeout((menu as unknown as { _hideT?: number })._hideT);
    (menu as unknown as { _hideT?: number })._hideT = window.setTimeout(
      () => menu.classList.remove('open'),
      3500,
    );
  });

  // Click fuera del menú lo cierra (incluye taps sintéticos).
  // Click sobre un item del menú: log + cerrar.
  document.addEventListener('click', (event) => {
    const menu = document.getElementById('context-menu');
    if (!menu || !menu.classList.contains('open')) return;
    const target = event.target as HTMLElement | null;
    const item = target?.closest('#context-menu .item');
    if (item) {
      appendLog(`📋 menú → ${item.textContent?.trim() ?? '?'}`);
      menu.classList.remove('open');
      return;
    }
    if (!target || !menu.contains(target)) {
      menu.classList.remove('open');
    }
  });
}

// ─── Entry ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const hud = document.getElementById('hud');
  const appendLog = makeLogger();
  installDemoHandlers(appendLog);
  spawnInitialBalls();

  if (hud) hud.textContent = 'pidiendo cámara y modelo…';

  const existingVideo = document.getElementById('video');
  const existingCanvas = document.getElementById('canvas');
  const handle = await startHandInteraction({
    numHands: 2,
    modelAssetPath: '/hand_landmarker.task',
    videoElement: existingVideo instanceof HTMLVideoElement ? existingVideo : undefined,
    canvasElement: existingCanvas instanceof HTMLCanvasElement ? existingCanvas : undefined,
  });

  if (hud) hud.textContent = 'listo — pellizca con una o dos manos';

  // Drop en papelera (un solo handler, vale para ambas manos).
  handle.cursors.forEach((cursor) => {
    cursor.addEventListener('dragend', (event) => {
      const detail = (event as CustomEvent<{ element: HTMLElement; x: number; y: number; handIndex: number }>).detail;
      if (isInsideTrash(detail.x, detail.y)) {
        detail.element.remove();
        appendLog(`🗑️ mano ${detail.handIndex} eliminó ${detail.element.id || 'bolita'}`);
      }
      document.getElementById('trash-zone')?.classList.remove('hot');
    });
    cursor.addEventListener('dragstart', () => {
      // (opcional: feedback visual al iniciar drag)
    });
  });

  // Hover de papelera durante el drag (escuchamos handmove del recognizer).
  handle.gesture.onHandMove((d) => {
    const trash = document.getElementById('trash-zone');
    if (!trash) return;
    const cursor = handle.cursorFor(d.handIndex);
    const dragging = cursor?.isDragging ?? false;
    const hot = dragging && isInsideTrash(d.x, d.y);
    if (hot) trash.classList.add('hot');
    else if (!handle.cursors.some((c) => c.isDragging)) trash.classList.remove('hot');
  });

  // Open-palm de cualquier mano → reset de escena.
  handle.gesture.onOpenPalm(() => {
    document.body.style.background = '#0b0b10';
    clearBalls();
    spawnInitialBalls();
    const card = document.getElementById('zoom-card');
    if (card) card.style.transform = '';
    appendLog('🖐️ open-palm → reset');
  });

  // Two-hand → log para visibilidad
  handle.onTwoHandStart((d) => appendLog(`🤲 zoom/rotate inicio → ${d.target.id}`));
  handle.onTwoHandEnd((d) =>
    appendLog(`🤲 fin → scale=${d.scale.toFixed(2)} rot=${(d.rotation * 57.3).toFixed(0)}°`),
  );

  // Cleanup al cerrar la pestaña
  const cleanup = (): void => handle.dispose();
  window.addEventListener('beforeunload', cleanup);
  window.addEventListener('pagehide', cleanup);
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err);
  const hud = document.getElementById('hud');
  if (hud) {
    const message = err instanceof Error ? err.message : String(err);
    hud.textContent = `error: ${message}`;
  }
});
