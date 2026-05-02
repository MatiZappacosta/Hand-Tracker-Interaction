/**
 * Wrapper React del orquestador `startHandInteraction`.
 *
 * Uso:
 *
 *   <HandInteraction>
 *     <button onClick={...}>Click</button>
 *     <div data-hand-draggable>Drag me</div>
 *     <div data-hand-zoomable data-hand-rotatable>Zoom & rotate</div>
 *     <div data-hand-context onContextMenu={...}>Long press me</div>
 *   </HandInteraction>
 *
 * El componente monta el video, canvas y cursores; los hijos solo declaran
 * markup con atributos `data-hand-*` y handlers nativos (`onClick`,
 * `onContextMenu`). `useHandInteraction()` devuelve el handle activo para
 * suscribirse a `onTwoHandStart/Move/End` o acceder al engine subyacente.
 */

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  startHandInteraction,
  type HandInteractionHandle,
  type HandInteractionOptions,
} from '../core';

const HandInteractionContext = createContext<HandInteractionHandle | null>(null);

export interface HandInteractionProps extends HandInteractionOptions {
  children?: ReactNode;
  /** Callback cuando el orquestador ya está listo (cámara + modelo cargados). */
  onReady?: (handle: HandInteractionHandle) => void;
  /** Callback si la inicialización falla. */
  onError?: (error: Error) => void;
}

export function HandInteraction({
  children,
  onReady,
  onError,
  ...options
}: HandInteractionProps): JSX.Element {
  const [handle, setHandle] = useState<HandInteractionHandle | null>(null);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  onReadyRef.current = onReady;
  onErrorRef.current = onError;

  // Estabilizamos las opciones — el efecto solo debe correr al cambiar las
  // que importan al runtime (numHands, modelAssetPath…), no por re-render.
  const stable = useMemo(
    () => ({
      numHands: options.numHands,
      modelAssetPath: options.modelAssetPath,
      showVideo: options.showVideo,
      showSkeleton: options.showSkeleton,
      showCursors: options.showCursors,
      handMissingGraceMs: options.handMissingGraceMs,
      pinchStartThreshold: options.pinchStartThreshold,
      pinchEndThreshold: options.pinchEndThreshold,
    }),
    [
      options.numHands,
      options.modelAssetPath,
      options.showVideo,
      options.showSkeleton,
      options.showCursors,
      options.handMissingGraceMs,
      options.pinchStartThreshold,
      options.pinchEndThreshold,
    ],
  );

  useEffect(() => {
    let cancelled = false;
    let active: HandInteractionHandle | null = null;

    startHandInteraction(stable)
      .then((h) => {
        if (cancelled) {
          h.dispose();
          return;
        }
        active = h;
        setHandle(h);
        onReadyRef.current?.(h);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const e = err instanceof Error ? err : new Error(String(err));
        onErrorRef.current?.(e);
      });

    return () => {
      cancelled = true;
      active?.dispose();
      setHandle(null);
    };
  }, [stable]);

  return (
    <HandInteractionContext.Provider value={handle}>
      {children}
    </HandInteractionContext.Provider>
  );
}

/** Devuelve el handle activo. Null antes de que la cámara y el modelo carguen. */
export function useHandInteraction(): HandInteractionHandle | null {
  return useContext(HandInteractionContext);
}
