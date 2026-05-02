// Barrel público del módulo core.
// Consumidores (playground, capa /react, libs externas) deben importar
// exclusivamente desde aquí, no desde archivos internos.

export { CameraManager } from './CameraManager';
export type { CameraManagerOptions } from './CameraManager';

export { HandTrackerEngine } from './HandTrackerEngine';
export type {
  HandTrackerEngineOptions,
  HandResultListener,
} from './HandTrackerEngine';

export {
  normalizedToScreen,
  normalizedToNDC,
  distance2D,
} from './CoordinateMapper';
export type { Point2D, ScreenMapOptions } from './CoordinateMapper';

export { LerpFilter, MovingAverageFilter } from './SmoothingFilter';
export type { SmoothingFilter } from './SmoothingFilter';

export { DebugRenderer } from './DebugRenderer';
export type { DebugRendererOptions, DebugFrameSummary } from './DebugRenderer';

export { GestureRecognizer } from './GestureRecognizer';
export type {
  GestureRecognizerOptions,
  HandMoveDetail,
  PinchDetail,
  TapDetail,
  GrabDetail,
  MiddlePinchDetail,
  HandGoneDetail,
  StaticGestureDetail,
  StaticGesture,
  FingerStates,
  Handedness,
  ScrollDetail,
  SwipeDetail,
  SwipeDirection,
} from './GestureRecognizer';

export { CursorLayer } from './CursorLayer';
export type { CursorLayerOptions, DragEndDetail } from './CursorLayer';

export { startHandInteraction } from './HandInteraction';
export type {
  HandInteractionOptions,
  HandInteractionHandle,
  TwoHandGestureDetail,
} from './HandInteraction';
