/**
 * FASE 6.3 — Hook `useHandTracker`.
 *
 * Maneja el ciclo de vida completo: crea los elementos <video>/<canvas>,
 * arranca la cámara, carga MediaPipe, corre el recognizer y limpia todo
 * en el unmount (libera la cámara y cierra el landmarker).
 *
 * Estado expuesto:
 *   - `x`, `y`: coord. suavizadas del índice de la primera mano (px de viewport)
 *   - `isPinching`: pinch activo de la primera mano
 *   - `handsVisible`: cantidad de manos detectadas en el frame actual
 *   - `ready`: `true` cuando el motor ya cargó y empezó
 *   - `error`: mensaje de error si algo falló en init
 */

import { useEffect, useRef, useState } from 'react';

import {
  CameraManager,
  DebugRenderer,
  GestureRecognizer,
  HandTrackerEngine,
  type HandTrackerEngineOptions,
} from '../core';

export interface UseHandTrackerOptions {
  /** Ruta al modelo MediaPipe. Default `/hand_landmarker.task`. */
  modelAssetPath?: string;
  numHands?: 1 | 2;
  /** Si `true`, dibuja el esqueleto sobre el canvas devuelto. Default true. */
  drawDebug?: boolean;
  /** Umbral de inicio de pinch (ratio). Default 0.35. */
  pinchStartThreshold?: number;
  /** Umbral de fin de pinch (ratio). Default 0.55. */
  pinchEndThreshold?: number;
}

export interface HandTrackerState {
  /** Ref del <video> que consume el stream de cámara (adjuntar al DOM). */
  videoRef: React.RefObject<HTMLVideoElement>;
  /** Ref del <canvas> donde se dibuja el esqueleto de debug (opcional). */
  canvasRef: React.RefObject<HTMLCanvasElement>;
  x: number;
  y: number;
  isPinching: boolean;
  handsVisible: number;
  ready: boolean;
  error: string | null;
}

const DEFAULT_MODEL = '/hand_landmarker.task';

export function useHandTracker(
  options: UseHandTrackerOptions = {},
): HandTrackerState {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pose, setPose] = useState({ x: 0, y: 0, isPinching: false, handsVisible: 0 });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      setError('useHandTracker: videoRef no está adjunto a un <video>');
      return;
    }

    const engineOptions: HandTrackerEngineOptions = {
      modelAssetPath: options.modelAssetPath ?? DEFAULT_MODEL,
      numHands: options.numHands ?? 1,
    };

    let cancelled = false;
    const camera = new CameraManager({ videoElement: video });
    const engine = new HandTrackerEngine(video, engineOptions);
    const gesture = new GestureRecognizer({
      pinchStartThreshold: options.pinchStartThreshold,
      pinchEndThreshold: options.pinchEndThreshold,
    });
    const drawDebug = options.drawDebug ?? true;
    let renderer: DebugRenderer | null = null;

    let isPinchingLocal = false;

    const unsubMove = gesture.onHandMove(({ handIndex, x, y, isPinching }) => {
      if (handIndex !== 0) return;
      isPinchingLocal = isPinching;
      setPose((prev) => {
        if (prev.x === x && prev.y === y && prev.isPinching === isPinching) {
          return prev;
        }
        return { ...prev, x, y, isPinching };
      });
    });
    const unsubStart = gesture.onPinchStart(() => {
      isPinchingLocal = true;
    });
    const unsubEnd = gesture.onPinchEnd(() => {
      isPinchingLocal = false;
    });

    (async () => {
      try {
        await camera.start();
        if (cancelled) return;
        await engine.init();
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (drawDebug && canvas) {
          renderer = new DebugRenderer(canvas);
        }

        engine.addResultListener((result) => {
          if (renderer) renderer.draw(result);
          gesture.update(result, window.innerWidth, window.innerHeight);
          const handsVisible = result.landmarks.length;
          setPose((prev) =>
            prev.handsVisible === handsVisible
              ? prev
              : { ...prev, handsVisible, isPinching: isPinchingLocal && handsVisible > 0 },
          );
        });

        engine.start();
        setReady(true);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
      }
    })();

    return () => {
      cancelled = true;
      unsubMove();
      unsubStart();
      unsubEnd();
      engine.close();
      camera.stop();
      renderer?.dispose();
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    options.modelAssetPath,
    options.numHands,
    options.drawDebug,
    options.pinchStartThreshold,
    options.pinchEndThreshold,
  ]);

  return {
    videoRef,
    canvasRef,
    x: pose.x,
    y: pose.y,
    isPinching: pose.isPinching,
    handsVisible: pose.handsVisible,
    ready,
    error,
  };
}
