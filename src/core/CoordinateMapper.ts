/**
 * FASE 3.1 — Normalización de coordenadas.
 *
 * MediaPipe devuelve landmarks en espacio normalizado [0, 1].
 * Aquí los traducimos al espacio del viewport (píxeles) y, opcionalmente,
 * al espacio del Raycaster de Three.js (centrado en [-1, 1], Y invertida).
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface ScreenMapOptions {
  width: number;
  height: number;
  /**
   * Si `true` (default), invierte X para compensar el espejado visual del video.
   * MediaPipe procesa el stream crudo (no espejado); el usuario ve el video
   * con `scaleX(-1)` — flipear X aquí alinea los landmarks con lo que ve.
   */
  mirror?: boolean;
}

export function normalizedToScreen(
  nx: number,
  ny: number,
  opts: ScreenMapOptions,
): Point2D {
  const mirror = opts.mirror ?? true;
  return {
    x: (mirror ? 1 - nx : nx) * opts.width,
    y: ny * opts.height,
  };
}

/**
 * Espacio del Raycaster de Three.js: X en [-1, 1] (izq a der),
 * Y en [-1, 1] (abajo a arriba, invertida respecto a pantalla).
 */
export function normalizedToNDC(nx: number, ny: number, mirror = true): Point2D {
  return {
    x: (mirror ? 1 - nx : nx) * 2 - 1,
    y: -(ny * 2 - 1),
  };
}

export function distance2D(a: Point2D, b: Point2D): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
