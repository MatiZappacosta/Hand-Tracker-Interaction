/**
 * FASE 6.4 — Provider de Context que expone el estado del tracker.
 *
 * Uso:
 *   <HandTrackerProvider numHands={1} drawDebug>
 *     <App />
 *   </HandTrackerProvider>
 *
 * Cualquier hijo puede llamar `useHandTrackerContext()` para leer
 * { x, y, isPinching, handsVisible, ready, error }.
 *
 * El provider también renderiza el <video> + <canvas> ocultos/overlay;
 * no hace falta montarlos manualmente.
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react';

import { useHandTracker, type UseHandTrackerOptions } from './useHandTracker';

interface HandTrackerContextValue {
  x: number;
  y: number;
  isPinching: boolean;
  handsVisible: number;
  ready: boolean;
  error: string | null;
}

const HandTrackerContext = createContext<HandTrackerContextValue | null>(null);

export interface HandTrackerProviderProps extends UseHandTrackerOptions {
  children: ReactNode;
  /** Si `true`, el canvas de debug queda visible por encima del contenido. Default true. */
  showDebugOverlay?: boolean;
  /** Si `true`, el video queda visible (espejado, opacidad baja). Default true. */
  showVideoBackground?: boolean;
}

export function HandTrackerProvider({
  children,
  showDebugOverlay = true,
  showVideoBackground = true,
  ...options
}: HandTrackerProviderProps): JSX.Element {
  const tracker = useHandTracker(options);

  const value = useMemo<HandTrackerContextValue>(
    () => ({
      x: tracker.x,
      y: tracker.y,
      isPinching: tracker.isPinching,
      handsVisible: tracker.handsVisible,
      ready: tracker.ready,
      error: tracker.error,
    }),
    [tracker.x, tracker.y, tracker.isPinching, tracker.handsVisible, tracker.ready, tracker.error],
  );

  return (
    <HandTrackerContext.Provider value={value}>
      <video
        ref={tracker.videoRef}
        autoPlay
        playsInline
        muted
        style={{
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: 'scaleX(-1)',
          zIndex: 0,
          opacity: showVideoBackground ? 0.35 : 0,
          pointerEvents: 'none',
        }}
      />
      <canvas
        ref={tracker.canvasRef}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1,
          pointerEvents: 'none',
          display: showDebugOverlay ? 'block' : 'none',
        }}
      />
      {children}
    </HandTrackerContext.Provider>
  );
}

export function useHandTrackerContext(): HandTrackerContextValue {
  const ctx = useContext(HandTrackerContext);
  if (!ctx) {
    throw new Error('useHandTrackerContext debe usarse dentro de <HandTrackerProvider>');
  }
  return ctx;
}
