/**
 * FASE 3.2 + 3.3 — Renderer de debug en canvas 2D.
 *
 * Dibuja:
 *  - El esqueleto de cada mano (21 landmarks + conexiones).
 *  - La punta del índice cruda (rojo, chico).
 *  - La punta del índice suavizada (verde, grande) — FASE 3.3.
 *
 * El DPR-aware resize garantiza nitidez en pantallas Retina.
 */

import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';

import { normalizedToScreen, type Point2D } from './CoordinateMapper';
import { LerpFilter, type SmoothingFilter } from './SmoothingFilter';

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // pulgar
  [0, 1], [1, 2], [2, 3], [3, 4],
  // índice
  [0, 5], [5, 6], [6, 7], [7, 8],
  // medio
  [5, 9], [9, 10], [10, 11], [11, 12],
  // anular
  [9, 13], [13, 14], [14, 15], [15, 16],
  // meñique
  [13, 17], [17, 18], [18, 19], [19, 20],
  // palma
  [0, 17],
];

const INDEX_TIP = 8;

export interface DebugRendererOptions {
  /** Factory para crear el filtro por mano. Default: LerpFilter(0.35). */
  createSmoother?: () => SmoothingFilter;
  /** Si `true`, invierte X igual que el video espejado. Default: true. */
  mirror?: boolean;
}

export interface DebugFrameSummary {
  /** Punta del índice suavizada (pixeles de pantalla) por cada mano detectada. */
  smoothedIndexTips: Point2D[];
}

export class DebugRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly indexFilters: SmoothingFilter[] = [];
  private readonly createSmoother: () => SmoothingFilter;
  private readonly mirror: boolean;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: DebugRendererOptions = {},
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo obtener el contexto 2D del canvas');
    this.ctx = ctx;
    this.createSmoother = options.createSmoother ?? (() => new LerpFilter(0.35));
    this.mirror = options.mirror ?? true;
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  draw(result: HandLandmarkerResult): DebugFrameSummary {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.ctx.clearRect(0, 0, width, height);

    const smoothedIndexTips: Point2D[] = [];

    result.landmarks.forEach((hand, handIdx) => {
      this.drawSkeleton(hand, width, height);
      this.drawLandmarks(hand, width, height);

      const rawTip = normalizedToScreen(hand[INDEX_TIP].x, hand[INDEX_TIP].y, {
        width,
        height,
        mirror: this.mirror,
      });

      if (!this.indexFilters[handIdx]) {
        this.indexFilters[handIdx] = this.createSmoother();
      }
      const filter = this.indexFilters[handIdx];
      const smooth = filter.apply(rawTip.x, rawTip.y);
      smoothedIndexTips.push(smooth);

      this.drawTip(rawTip, 'rgba(255, 80, 80, 0.9)', 5);
      this.drawTip(smooth, 'rgba(80, 255, 120, 0.95)', 10, 'rgba(255,255,255,0.9)');
    });

    // Si dejó de haber manos, liberar filtros sobrantes para resetear estado.
    if (this.indexFilters.length > result.landmarks.length) {
      this.indexFilters.length = result.landmarks.length;
    }

    return { smoothedIndexTips };
  }

  dispose(): void {
    window.removeEventListener('resize', this.resize);
  }

  private drawSkeleton(
    hand: HandLandmarkerResult['landmarks'][number],
    width: number,
    height: number,
  ): void {
    this.ctx.strokeStyle = 'rgba(120, 200, 255, 0.85)';
    this.ctx.lineWidth = 2;
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = normalizedToScreen(hand[a].x, hand[a].y, { width, height, mirror: this.mirror });
      const pb = normalizedToScreen(hand[b].x, hand[b].y, { width, height, mirror: this.mirror });
      this.ctx.beginPath();
      this.ctx.moveTo(pa.x, pa.y);
      this.ctx.lineTo(pb.x, pb.y);
      this.ctx.stroke();
    }
  }

  private drawLandmarks(
    hand: HandLandmarkerResult['landmarks'][number],
    width: number,
    height: number,
  ): void {
    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (const lm of hand) {
      const p = normalizedToScreen(lm.x, lm.y, { width, height, mirror: this.mirror });
      this.ctx.beginPath();
      this.ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      this.ctx.fill();
    }
  }

  private drawTip(
    p: Point2D,
    fill: string,
    radius: number,
    stroke?: string,
  ): void {
    this.ctx.fillStyle = fill;
    this.ctx.beginPath();
    this.ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    this.ctx.fill();
    if (stroke) {
      this.ctx.strokeStyle = stroke;
      this.ctx.lineWidth = 2;
      this.ctx.stroke();
    }
  }

  private resize = (): void => {
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
}
