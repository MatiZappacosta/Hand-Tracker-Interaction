/**
 * FASE 2 — El Cerebro.
 *
 * Envuelve MediaPipe `HandLandmarker` en modo VIDEO y corre un loop de
 * inferencia sobre `requestAnimationFrame`. Expone un sistema mínimo de
 * suscripción para que el renderer/gestos consuman los resultados.
 *
 * Robustez:
 *   - Si la inicialización con delegate GPU falla, reintenta con CPU.
 *   - `detectForVideo` va envuelto en try/catch: un frame corrupto no
 *     rompe el loop, solo se saltea.
 *   - Page Visibility: mientras el tab está oculto, el loop sigue pero
 *     saltea la inferencia (evita freezes al volver al tab).
 */

import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerResult,
} from '@mediapipe/tasks-vision';

export interface HandTrackerEngineOptions {
  /** Ruta al archivo `hand_landmarker.task` (servido desde /public). */
  modelAssetPath: string;
  /** Base URL del runtime WASM de MediaPipe (CDN por defecto). */
  wasmBaseUrl?: string;
  numHands?: 1 | 2;
  minHandDetectionConfidence?: number;
  minHandPresenceConfidence?: number;
  minTrackingConfidence?: number;
  /** 'GPU' es más rápido; si falla, auto-fallback a 'CPU'. Default 'GPU'. */
  delegate?: 'GPU' | 'CPU';
  /** Pausar la inferencia cuando el tab está oculto. Default true. */
  pauseWhenHidden?: boolean;
}

export type HandResultListener = (
  result: HandLandmarkerResult,
  timestampMs: number,
) => void;

const DEFAULT_WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm';

export class HandTrackerEngine {
  private landmarker: HandLandmarker | null = null;
  private rafHandle: number | null = null;
  private running = false;
  private paused = false;
  private lastVideoTime = -1;
  private readonly listeners = new Set<HandResultListener>();
  private visibilityAttached = false;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly options: HandTrackerEngineOptions,
  ) {}

  async init(): Promise<void> {
    const wasmBaseUrl = this.options.wasmBaseUrl ?? DEFAULT_WASM_CDN;
    const fileset = await FilesetResolver.forVisionTasks(wasmBaseUrl);
    const preferredDelegate = this.options.delegate ?? 'GPU';

    try {
      this.landmarker = await this.createLandmarker(fileset, preferredDelegate);
    } catch (err) {
      if (preferredDelegate === 'GPU') {
        // eslint-disable-next-line no-console
        console.warn(
          '[HandTrackerEngine] inicialización GPU falló, reintentando con CPU:',
          err,
        );
        this.landmarker = await this.createLandmarker(fileset, 'CPU');
      } else {
        throw err;
      }
    }
  }

  addResultListener(listener: HandResultListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.running) return;
    if (!this.landmarker) {
      throw new Error('HandTrackerEngine.init() debe llamarse antes de start()');
    }
    this.running = true;
    this.paused = document.hidden;

    if (!this.visibilityAttached && (this.options.pauseWhenHidden ?? true)) {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      this.visibilityAttached = true;
    }

    this.rafHandle = requestAnimationFrame(this.loop);
  }

  stop(): void {
    this.running = false;
    if (this.rafHandle !== null) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
    if (this.visibilityAttached) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.visibilityAttached = false;
    }
  }

  close(): void {
    this.stop();
    this.landmarker?.close();
    this.landmarker = null;
    this.listeners.clear();
  }

  // ─── internals ──────────────────────────────────────────────────────────

  private createLandmarker(
    fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
    delegate: 'GPU' | 'CPU',
  ): Promise<HandLandmarker> {
    return HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: this.options.modelAssetPath,
        delegate,
      },
      numHands: this.options.numHands ?? 1,
      runningMode: 'VIDEO',
      minHandDetectionConfidence: this.options.minHandDetectionConfidence ?? 0.5,
      minHandPresenceConfidence: this.options.minHandPresenceConfidence ?? 0.5,
      minTrackingConfidence: this.options.minTrackingConfidence ?? 0.5,
    });
  }

  private readonly loop = (): void => {
    if (!this.running) return;
    if (!this.paused) this.detectFrame();
    this.rafHandle = requestAnimationFrame(this.loop);
  };

  private detectFrame(): void {
    const landmarker = this.landmarker;
    if (!landmarker) return;
    // HAVE_CURRENT_DATA = 2
    if (this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;

    try {
      const timestampMs = performance.now();
      const result = landmarker.detectForVideo(this.video, timestampMs);
      this.listeners.forEach((listener) => listener(result, timestampMs));
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[HandTrackerEngine] detectForVideo falló, salteando frame:', err);
    }
  }

  private readonly onVisibilityChange = (): void => {
    this.paused = document.hidden;
    // Al volver a visible, forzar recálculo del próximo frame.
    if (!this.paused) this.lastVideoTime = -1;
  };
}
