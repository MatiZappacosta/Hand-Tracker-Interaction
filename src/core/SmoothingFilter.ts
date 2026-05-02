/**
 * FASE 3.3 — Filtros de ruido para coordenadas 2D.
 *
 * La salida cruda de MediaPipe tiembla por latencia de cámara, cambios de luz
 * y el propio error del modelo. Estos filtros suavizan frame-a-frame para que
 * el cursor/UX no parezca epiléptico.
 */

export interface SmoothingFilter {
  /** Incorpora la nueva muestra y devuelve el valor filtrado. */
  apply(x: number, y: number): { x: number; y: number };
  reset(): void;
}

/**
 * Interpolación lineal hacia la muestra más reciente.
 * `alpha` alto → más responsivo, menos suave.
 * `alpha` bajo → más suave, con algo de lag.
 */
export class LerpFilter implements SmoothingFilter {
  private current: { x: number; y: number } | null = null;

  constructor(private readonly alpha: number = 0.35) {
    if (alpha <= 0 || alpha > 1) {
      throw new Error('LerpFilter: alpha debe estar en (0, 1]');
    }
  }

  apply(x: number, y: number): { x: number; y: number } {
    if (!this.current) {
      this.current = { x, y };
      return { ...this.current };
    }
    this.current = {
      x: this.current.x + (x - this.current.x) * this.alpha,
      y: this.current.y + (y - this.current.y) * this.alpha,
    };
    return { ...this.current };
  }

  reset(): void {
    this.current = null;
  }
}

/**
 * Media móvil sobre las últimas N muestras. Más estable que Lerp pero con
 * lag proporcional al tamaño de ventana.
 */
export class MovingAverageFilter implements SmoothingFilter {
  private readonly samples: Array<{ x: number; y: number }> = [];

  constructor(private readonly windowSize: number = 5) {
    if (windowSize < 1) {
      throw new Error('MovingAverageFilter: windowSize debe ser >= 1');
    }
  }

  apply(x: number, y: number): { x: number; y: number } {
    this.samples.push({ x, y });
    if (this.samples.length > this.windowSize) {
      this.samples.shift();
    }
    let sumX = 0;
    let sumY = 0;
    for (const sample of this.samples) {
      sumX += sample.x;
      sumY += sample.y;
    }
    const n = this.samples.length;
    return { x: sumX / n, y: sumY / n };
  }

  reset(): void {
    this.samples.length = 0;
  }
}
