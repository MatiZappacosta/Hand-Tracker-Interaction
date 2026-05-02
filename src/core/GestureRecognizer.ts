/**
 * FASE 4 — Reconocimiento de gestos.
 *
 * Consume resultados crudos de MediaPipe y emite eventos de alto nivel:
 *
 *   Bajo nivel (estado continuo):
 *     - handmove        cada frame con mano visible (coords suavizadas + fingerStates)
 *     - pinchstart      pulgar + índice se juntan
 *     - pinchend        pulgar + índice se separan (o la mano desapareció definitivamente)
 *     - middlepinchstart pulgar + dedo medio se juntan
 *     - middlepinchend   pulgar + dedo medio se separan
 *     - handgone        la mano salió del frame y se agotó el grace period
 *
 *   Alto nivel (intención):
 *     - tap        pinch breve y sin moverse → equivalente a "click"
 *     - grabstart  pinch que SE MUEVE más de tapMaxDistance → "agarrar"
 *     - grabmove   cada frame durante un grab (coords del cursor)
 *     - grabend    soltó el pinch mientras estaba agarrando → "soltar"
 *     - openpalm   transición a "5 dedos extendidos"
 *     - fist       transición a "0 dedos extendidos"
 *     - scrollstart/move/end  índice + medio extendidos y pegados → mover
 *       la mano se traduce en delta de scroll (vertical y horizontal).
 *     - swipeleft / swiperight  con la palma abierta, swipe horizontal rápido.
 *       Eventos `cancelable` — preventDefault en el handler evita el
 *       comportamiento default del orquestador (history.back / forward).
 *
 * Mapeo estable por handedness:
 *     MediaPipe puede devolver las dos manos en distinto orden frame-a-frame.
 *     Acá se usa `handednesses[i][0].categoryName` ("Left"/"Right") para
 *     mapear cada mano a un slot fijo (0 = Left, 1 = Right). Así el cursor
 *     "verde" queda con la misma mano siempre y un drag no se transfiere
 *     de mano por accidente.
 *
 * Grace period:
 *     Cuando MediaPipe pierde la mano por motion blur (1-3 frames), antes
 *     era cleanup inmediato → drag se soltaba. Ahora cada slot mantiene su
 *     estado por `handMissingGraceMs` (default 220 ms). Si la mano vuelve
 *     antes, continúa sin glitch. Si no vuelve, recién ahí se emite
 *     `pinchend`/`grabend`/`handgone` y se libera el slot.
 *
 * Detección scale-invariant de pinch:
 *     ratio = distance(L4, L8) / distance(L0, L9)
 * con hysteresis (start=0.35, end=0.55) para evitar flicker.
 */

import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';

import { normalizedToScreen } from './CoordinateMapper';
import { LerpFilter, type SmoothingFilter } from './SmoothingFilter';

const THUMB_TIP = 4;
const THUMB_IP = 3;
const INDEX_TIP = 8;
const INDEX_PIP = 6;
const MIDDLE_TIP = 12;
const MIDDLE_PIP = 10;
const RING_TIP = 16;
const RING_PIP = 14;
const PINKY_TIP = 20;
const PINKY_PIP = 18;
const WRIST = 0;
const MIDDLE_MCP = 9;

export interface FingerStates {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
}

export type StaticGesture = 'openpalm' | 'fist' | 'point' | 'peace' | 'none';

export type Handedness = 'Left' | 'Right';

export interface GestureRecognizerOptions {
  /** Ratio por debajo del cual se considera que el pinch comenzó. Default 0.25. */
  pinchStartThreshold?: number;
  /** Ratio por encima del cual se considera que el pinch terminó. Default 0.45. */
  pinchEndThreshold?: number;
  /** Duración máxima (ms) para que un pinch cuente como tap. Default 250. */
  tapMaxDurationMs?: number;
  /** Distancia máxima (px) que puede moverse durante un tap. Default 30. */
  tapMaxDistancePx?: number;
  /**
   * Tiempo (ms) que el slot conserva su estado cuando la mano desaparece
   * del frame. Evita que un drag se suelte por un blink de motion blur.
   * Default 220.
   */
  handMissingGraceMs?: number;
  /**
   * Cantidad de slots disponibles. Default 2 (Left=0, Right=1). Si se
   * configura en 1, todas las manos detectadas se rutean al slot 0
   * sin importar su handedness.
   */
  maxSlots?: 1 | 2;
  /** Si `true`, invierte X (consistente con video espejado). Default true. */
  mirror?: boolean;
  /** Factory del filtro por mano. Default: LerpFilter(0.35). */
  createSmoother?: () => SmoothingFilter;
  /**
   * Ratio dist(INDEX_TIP, MIDDLE_TIP) / handSize por debajo del cual la
   * shape de scroll (índice + medio extendidos y pegados) cuenta como
   * activa. Default 0.20.
   */
  scrollStartThreshold?: number;
  /** Idem para terminar el scroll. Default 0.32. */
  scrollEndThreshold?: number;
  /** Distancia mínima horizontal (px) para detectar swipe. Default 220. */
  swipeMinDistancePx?: number;
  /** Drift vertical máximo (px) durante un swipe. Default 100. */
  swipeMaxVerticalDriftPx?: number;
  /** Ventana temporal (ms) en la que medir el swipe. Default 400. */
  swipeWindowMs?: number;
  /** Cooldown (ms) entre swipes consecutivos para evitar disparos repetidos. Default 800. */
  swipeCooldownMs?: number;
}

export interface HandMoveDetail {
  handIndex: number;
  handedness: Handedness | null;
  /**
   * "Active point" en píxeles de viewport — el punto más útil para colocar
   * el cursor: durante un pinch es el midpoint pulgar↔índice (el centro
   * de la pinza); durante un middle-pinch es pulgar↔medio; sino es la
   * punta del índice.
   */
  x: number;
  y: number;
  /** Coordenadas normalizadas [0,1] ya con mirror aplicado (índice). */
  nx: number;
  ny: number;
  /** Punta del pulgar suavizada (px). */
  thumbX: number;
  thumbY: number;
  /** Punta del índice suavizada (px). */
  indexX: number;
  indexY: number;
  /** Punta del dedo medio suavizada (px). */
  middleX: number;
  middleY: number;
  isPinching: boolean;
  isGrabbing: boolean;
  isMiddlePinching: boolean;
  isScrolling: boolean;
  pinchRatio: number;
  fingerStates: FingerStates;
  staticGesture: StaticGesture;
}

export interface PinchDetail {
  handIndex: number;
  handedness: Handedness | null;
  /** Active point (midpoint del pinch correspondiente, o index tip si idle). */
  x: number;
  y: number;
  thumbX: number;
  thumbY: number;
  indexX: number;
  indexY: number;
  middleX: number;
  middleY: number;
}

export type TapDetail = PinchDetail;
export type GrabDetail = PinchDetail;
export type MiddlePinchDetail = PinchDetail;
export type HandGoneDetail = { handIndex: number; handedness: Handedness | null };
export type StaticGestureDetail = {
  handIndex: number;
  handedness: Handedness | null;
  x: number;
  y: number;
  gesture: StaticGesture;
};

export interface ScrollDetail {
  handIndex: number;
  handedness: Handedness | null;
  /** Posición actual del midpoint índice↔medio. */
  x: number;
  y: number;
  /** Delta desde el frame anterior (0 en scrollstart). */
  dx: number;
  dy: number;
}

export type SwipeDirection = 'left' | 'right';
export interface SwipeDetail {
  handIndex: number;
  handedness: Handedness | null;
  direction: SwipeDirection;
  /** Desplazamiento horizontal medido en la ventana del swipe. */
  distance: number;
  /** Duración del gesto desde el primer sample considerado. */
  durationMs: number;
}

type GestureEventMap = {
  handmove: CustomEvent<HandMoveDetail>;
  pinchstart: CustomEvent<PinchDetail>;
  pinchend: CustomEvent<PinchDetail>;
  tap: CustomEvent<TapDetail>;
  grabstart: CustomEvent<GrabDetail>;
  grabmove: CustomEvent<GrabDetail>;
  grabend: CustomEvent<GrabDetail>;
  middlepinchstart: CustomEvent<MiddlePinchDetail>;
  middlepinchend: CustomEvent<MiddlePinchDetail>;
  handgone: CustomEvent<HandGoneDetail>;
  openpalm: CustomEvent<StaticGestureDetail>;
  fist: CustomEvent<StaticGestureDetail>;
  scrollstart: CustomEvent<ScrollDetail>;
  scrollmove: CustomEvent<ScrollDetail>;
  scrollend: CustomEvent<ScrollDetail>;
  swipeleft: CustomEvent<SwipeDetail>;
  swiperight: CustomEvent<SwipeDetail>;
};

interface HandState {
  handIndex: number;
  handedness: Handedness | null;
  thumbSmoother: SmoothingFilter;
  indexSmoother: SmoothingFilter;
  middleSmoother: SmoothingFilter;
  lastSeenMs: number;
  /** Última posición del "active point" (cursor sigue esta). */
  lastX: number;
  lastY: number;
  /** Última posición smoothed del pulgar. */
  lastThumbX: number;
  lastThumbY: number;
  /** Última posición smoothed del índice. */
  lastIndexX: number;
  lastIndexY: number;
  /** Última posición smoothed del medio. */
  lastMiddleX: number;
  lastMiddleY: number;
  isPinching: boolean;
  pinchStartTimeMs: number;
  pinchStartX: number;
  pinchStartY: number;
  isGrabbing: boolean;
  isMiddlePinching: boolean;
  lastStaticGesture: StaticGesture;
  /** Estado scroll de dos dedos. */
  isScrolling: boolean;
  scrollLastX: number;
  scrollLastY: number;
  /** Buffer de samples de la palma abierta para detección de swipe. */
  palmSamples: { t: number; x: number; y: number }[];
  lastSwipeMs: number;
}

export class GestureRecognizer extends EventTarget {
  private readonly slots: (HandState | null)[];
  private readonly maxSlots: 1 | 2;

  private readonly pinchStartThreshold: number;
  private readonly pinchEndThreshold: number;
  private readonly tapMaxDurationMs: number;
  private readonly tapMaxDistancePx: number;
  private readonly handMissingGraceMs: number;
  private readonly mirror: boolean;
  private readonly createSmoother: () => SmoothingFilter;
  private readonly scrollStartThreshold: number;
  private readonly scrollEndThreshold: number;
  private readonly swipeMinDistancePx: number;
  private readonly swipeMaxVerticalDriftPx: number;
  private readonly swipeWindowMs: number;
  private readonly swipeCooldownMs: number;

  constructor(options: GestureRecognizerOptions = {}) {
    super();
    this.pinchStartThreshold = options.pinchStartThreshold ?? 0.25;
    this.pinchEndThreshold = options.pinchEndThreshold ?? 0.45;
    if (this.pinchStartThreshold >= this.pinchEndThreshold) {
      throw new Error('pinchStartThreshold debe ser menor que pinchEndThreshold');
    }
    this.tapMaxDurationMs = options.tapMaxDurationMs ?? 250;
    this.tapMaxDistancePx = options.tapMaxDistancePx ?? 30;
    this.handMissingGraceMs = options.handMissingGraceMs ?? 220;
    this.maxSlots = options.maxSlots ?? 2;
    this.slots = this.maxSlots === 1 ? [null] : [null, null];
    this.mirror = options.mirror ?? true;
    this.createSmoother = options.createSmoother ?? (() => new LerpFilter(0.35));
    this.scrollStartThreshold = options.scrollStartThreshold ?? 0.20;
    this.scrollEndThreshold = options.scrollEndThreshold ?? 0.32;
    if (this.scrollStartThreshold >= this.scrollEndThreshold) {
      throw new Error('scrollStartThreshold debe ser menor que scrollEndThreshold');
    }
    this.swipeMinDistancePx = options.swipeMinDistancePx ?? 220;
    this.swipeMaxVerticalDriftPx = options.swipeMaxVerticalDriftPx ?? 100;
    this.swipeWindowMs = options.swipeWindowMs ?? 400;
    this.swipeCooldownMs = options.swipeCooldownMs ?? 800;
  }

  update(result: HandLandmarkerResult, width: number, height: number): void {
    const now = performance.now();
    const seen: boolean[] = [false, false];

    result.landmarks.forEach((hand, rawIdx) => {
      // Como el video se muestra espejado, lo que MediaPipe etiqueta como
      // "Left" se lee en pantalla a la izquierda del usuario. Mapeamos:
      //   "Left"  → slot 0
      //   "Right" → slot 1
      // Si MediaPipe no etiqueta (caso raro), usamos rawIdx como fallback
      // y reclamamos el primer slot libre.
      const handedness = readHandedness(result, rawIdx);
      const slotIndex = pickSlotForHandedness(handedness, rawIdx, seen, this.maxSlots);
      if (slotIndex < 0) return; // todos los slots ocupados, descartamos
      seen[slotIndex] = true;

      const pinchRatio = computePinchRatio(hand, THUMB_TIP, INDEX_TIP);
      const middleRatio = computePinchRatio(hand, THUMB_TIP, MIDDLE_TIP);
      const scrollTipsRatio = computePinchRatio(hand, INDEX_TIP, MIDDLE_TIP);

      const slot = this.ensureSlot(slotIndex, handedness);
      const wasScrolling = slot.isScrolling;

      // Shape de scroll: índice + medio extendidos, anular y meñique cerrados,
      // y las dos puntas pegadas. Excluye accidentalmente el peace abierto.
      const fingerStates = computeFingerStates(hand);
      const scrollShape =
        fingerStates.index && fingerStates.middle &&
        !fingerStates.ring && !fingerStates.pinky;
      const isScrolling = wasScrolling
        ? scrollShape && scrollTipsRatio <= this.scrollEndThreshold
        : scrollShape && scrollTipsRatio < this.scrollStartThreshold;

      const wasPinching = slot.isPinching;
      // Si está en modo scroll, supresión total de pinch para evitar
      // que un cambio de gesto raro dispare drag/click no deseado.
      const isPinching = isScrolling
        ? false
        : wasPinching
          ? pinchRatio <= this.pinchEndThreshold
          : pinchRatio < this.pinchStartThreshold;

      const wasMiddle = slot.isMiddlePinching;
      const isMiddle = isScrolling
        ? false
        : wasMiddle
          ? middleRatio <= this.pinchEndThreshold
          : middleRatio < this.pinchStartThreshold;

      slot.isPinching = isPinching;
      slot.isMiddlePinching = isMiddle;
      slot.isScrolling = isScrolling;
      slot.handedness = handedness ?? slot.handedness;
      slot.lastSeenMs = now;

      // ── Smoothing independiente para los 3 dedos relevantes ─────────
      const thumbRaw = normalizedToScreen(hand[THUMB_TIP].x, hand[THUMB_TIP].y, {
        width, height, mirror: this.mirror,
      });
      const indexRaw = normalizedToScreen(hand[INDEX_TIP].x, hand[INDEX_TIP].y, {
        width, height, mirror: this.mirror,
      });
      const middleRaw = normalizedToScreen(hand[MIDDLE_TIP].x, hand[MIDDLE_TIP].y, {
        width, height, mirror: this.mirror,
      });
      const thumbS = slot.thumbSmoother.apply(thumbRaw.x, thumbRaw.y);
      const indexS = slot.indexSmoother.apply(indexRaw.x, indexRaw.y);
      const middleS = slot.middleSmoother.apply(middleRaw.x, middleRaw.y);
      slot.lastThumbX = thumbS.x; slot.lastThumbY = thumbS.y;
      slot.lastIndexX = indexS.x; slot.lastIndexY = indexS.y;
      slot.lastMiddleX = middleS.x; slot.lastMiddleY = middleS.y;

      // Active point: cuando hay pinch, el cursor se mete en el centro de
      // la pinza (igual que el highlight en el render). Sin pinch, el
      // index tip sigue siendo el punto de apuntado preciso. En modo
      // scroll usamos el midpoint índice↔medio.
      let activeX = indexS.x;
      let activeY = indexS.y;
      if (isScrolling) {
        activeX = (indexS.x + middleS.x) / 2;
        activeY = (indexS.y + middleS.y) / 2;
      } else if (isPinching) {
        activeX = (thumbS.x + indexS.x) / 2;
        activeY = (thumbS.y + indexS.y) / 2;
      } else if (isMiddle) {
        activeX = (thumbS.x + middleS.x) / 2;
        activeY = (thumbS.y + middleS.y) / 2;
      }
      slot.lastX = activeX;
      slot.lastY = activeY;
      const smooth = { x: activeX, y: activeY };

      const staticGesture = classifyStaticGesture(fingerStates);

      // ── Pinch transitions ─────────────────────────────────────────────
      if (isPinching && !wasPinching) {
        slot.pinchStartTimeMs = now;
        slot.pinchStartX = smooth.x;
        slot.pinchStartY = smooth.y;
        slot.isGrabbing = false;
        this.emitPinchEvent('pinchstart', slot);
      } else if (!isPinching && wasPinching) {
        const duration = now - slot.pinchStartTimeMs;
        const dist = Math.hypot(
          smooth.x - slot.pinchStartX,
          smooth.y - slot.pinchStartY,
        );
        if (slot.isGrabbing) {
          this.emitPinchEvent('grabend', slot);
        } else if (
          duration <= this.tapMaxDurationMs &&
          dist <= this.tapMaxDistancePx
        ) {
          this.emitPinchEvent('tap', slot);
        }
        slot.isGrabbing = false;
        this.emitPinchEvent('pinchend', slot);
      }

      // ── Grab promotion: solo por movimiento ──────────────────────────
      if (isPinching && !slot.isGrabbing) {
        const dist = Math.hypot(
          smooth.x - slot.pinchStartX,
          smooth.y - slot.pinchStartY,
        );
        if (dist > this.tapMaxDistancePx) {
          slot.isGrabbing = true;
          // grabstart reporta la posición ORIGINAL del pinch para que los
          // consumers calculen offsets, pero los thumb/index/middle son los
          // actuales (smoothed) — así el orquestador puede hit-testear el
          // segmento real.
          this.dispatchEvent(
            new CustomEvent('grabstart', {
              detail: {
                ...this.buildPinchDetail(slot),
                x: slot.pinchStartX,
                y: slot.pinchStartY,
              } satisfies PinchDetail,
            }),
          );
        }
      }

      // ── grabmove continuo mientras grabbing ──────────────────────────
      if (slot.isGrabbing) {
        this.emitPinchEvent('grabmove', slot);
      }

      // ── middle-pinch (pulgar + dedo medio) → "abrir opciones" ────────
      if (isMiddle && !wasMiddle) {
        this.emitPinchEvent('middlepinchstart', slot);
      } else if (!isMiddle && wasMiddle) {
        this.emitPinchEvent('middlepinchend', slot);
      }

      // ── Gestos estáticos (transiciones) ──────────────────────────────
      if (staticGesture !== slot.lastStaticGesture) {
        if (staticGesture === 'openpalm' || staticGesture === 'fist') {
          this.dispatchEvent(
            new CustomEvent(staticGesture, {
              detail: {
                handIndex: slot.handIndex,
                handedness: slot.handedness,
                x: smooth.x,
                y: smooth.y,
                gesture: staticGesture,
              },
            }),
          );
        }
        slot.lastStaticGesture = staticGesture;
        // Reset palm tracking cuando salimos de openpalm — evita
        // detectar un swipe cruzando entradas/salidas del gesto.
        if (staticGesture !== 'openpalm') slot.palmSamples.length = 0;
      }

      // ── Scroll de dos dedos: emitir start / move / end ────────────────
      if (isScrolling && !wasScrolling) {
        slot.scrollLastX = smooth.x;
        slot.scrollLastY = smooth.y;
        this.dispatchEvent(
          new CustomEvent('scrollstart', {
            detail: {
              handIndex: slot.handIndex,
              handedness: slot.handedness,
              x: smooth.x, y: smooth.y, dx: 0, dy: 0,
            } satisfies ScrollDetail,
          }),
        );
      } else if (isScrolling && wasScrolling) {
        const dx = smooth.x - slot.scrollLastX;
        const dy = smooth.y - slot.scrollLastY;
        slot.scrollLastX = smooth.x;
        slot.scrollLastY = smooth.y;
        if (dx !== 0 || dy !== 0) {
          this.dispatchEvent(
            new CustomEvent('scrollmove', {
              detail: {
                handIndex: slot.handIndex,
                handedness: slot.handedness,
                x: smooth.x, y: smooth.y, dx, dy,
              } satisfies ScrollDetail,
            }),
          );
        }
      } else if (!isScrolling && wasScrolling) {
        this.dispatchEvent(
          new CustomEvent('scrollend', {
            detail: {
              handIndex: slot.handIndex,
              handedness: slot.handedness,
              x: smooth.x, y: smooth.y, dx: 0, dy: 0,
            } satisfies ScrollDetail,
          }),
        );
      }

      // ── Swipe horizontal con palma abierta ────────────────────────────
      if (staticGesture === 'openpalm') {
        slot.palmSamples.push({ t: now, x: smooth.x, y: smooth.y });
        // Tirar samples viejos.
        const cutoff = now - this.swipeWindowMs;
        while (slot.palmSamples.length > 0 && slot.palmSamples[0].t < cutoff) {
          slot.palmSamples.shift();
        }
        if (
          slot.palmSamples.length >= 4 &&
          now - slot.lastSwipeMs >= this.swipeCooldownMs
        ) {
          const first = slot.palmSamples[0];
          const last = slot.palmSamples[slot.palmSamples.length - 1];
          const dx = last.x - first.x;
          const dy = last.y - first.y;
          if (
            Math.abs(dx) >= this.swipeMinDistancePx &&
            Math.abs(dy) <= this.swipeMaxVerticalDriftPx
          ) {
            slot.lastSwipeMs = now;
            slot.palmSamples.length = 0;
            const dir: SwipeDirection = dx > 0 ? 'right' : 'left';
            this.dispatchEvent(
              new CustomEvent(dir === 'left' ? 'swipeleft' : 'swiperight', {
                cancelable: true,
                detail: {
                  handIndex: slot.handIndex,
                  handedness: slot.handedness,
                  direction: dir,
                  distance: Math.abs(dx),
                  durationMs: last.t - first.t,
                } satisfies SwipeDetail,
              }),
            );
          }
        }
      }

      // ── handmove (siempre) ────────────────────────────────────────────
      const moveDetail: HandMoveDetail = {
        handIndex: slot.handIndex,
        handedness: slot.handedness,
        x: smooth.x,
        y: smooth.y,
        nx: this.mirror ? 1 - hand[INDEX_TIP].x : hand[INDEX_TIP].x,
        ny: hand[INDEX_TIP].y,
        thumbX: thumbS.x, thumbY: thumbS.y,
        indexX: indexS.x, indexY: indexS.y,
        middleX: middleS.x, middleY: middleS.y,
        isPinching,
        isGrabbing: slot.isGrabbing,
        isMiddlePinching: isMiddle,
        isScrolling,
        pinchRatio,
        fingerStates,
        staticGesture,
      };
      this.dispatchEvent(new CustomEvent('handmove', { detail: moveDetail }));
    });

    // ── Slots no vistos este frame: aplicar grace period ────────────────
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot || seen[i]) continue;
      const missingFor = now - slot.lastSeenMs;
      if (missingFor < this.handMissingGraceMs) {
        // Mantener el estado vivo. Re-emitimos handmove con la última
        // posición conocida — los consumers (cursor, drag) siguen actuando
        // como si la mano estuviera ahí, evitando que un drag se suelte.
        this.dispatchEvent(
          new CustomEvent('handmove', {
            detail: {
              handIndex: slot.handIndex,
              handedness: slot.handedness,
              x: slot.lastX,
              y: slot.lastY,
              nx: 0,
              ny: 0,
              thumbX: slot.lastThumbX, thumbY: slot.lastThumbY,
              indexX: slot.lastIndexX, indexY: slot.lastIndexY,
              middleX: slot.lastMiddleX, middleY: slot.lastMiddleY,
              isPinching: slot.isPinching,
              isGrabbing: slot.isGrabbing,
              isMiddlePinching: slot.isMiddlePinching,
              isScrolling: slot.isScrolling,
              pinchRatio: 0,
              fingerStates: { thumb: false, index: false, middle: false, ring: false, pinky: false },
              staticGesture: 'none',
            } satisfies HandMoveDetail,
          }),
        );
        continue;
      }
      // Pasó el grace period → cleanup ordenado.
      if (slot.isGrabbing) this.emitPinchEvent('grabend', slot);
      if (slot.isPinching) this.emitPinchEvent('pinchend', slot);
      if (slot.isMiddlePinching) this.emitPinchEvent('middlepinchend', slot);
      if (slot.isScrolling) {
        this.dispatchEvent(
          new CustomEvent('scrollend', {
            detail: {
              handIndex: slot.handIndex,
              handedness: slot.handedness,
              x: slot.lastX, y: slot.lastY, dx: 0, dy: 0,
            } satisfies ScrollDetail,
          }),
        );
      }
      this.dispatchEvent(
        new CustomEvent('handgone', {
          detail: { handIndex: slot.handIndex, handedness: slot.handedness },
        }),
      );
      this.slots[i] = null;
    }
  }

  reset(): void {
    for (let i = 0; i < this.slots.length; i++) this.slots[i] = null;
  }

  // ─── Helpers tipados ────────────────────────────────────────────────────
  onHandMove(cb: (d: HandMoveDetail) => void): () => void {
    return this.subscribe('handmove', cb);
  }
  onPinchStart(cb: (d: PinchDetail) => void): () => void {
    return this.subscribe('pinchstart', cb);
  }
  onPinchEnd(cb: (d: PinchDetail) => void): () => void {
    return this.subscribe('pinchend', cb);
  }
  onTap(cb: (d: TapDetail) => void): () => void {
    return this.subscribe('tap', cb);
  }
  onGrabStart(cb: (d: GrabDetail) => void): () => void {
    return this.subscribe('grabstart', cb);
  }
  onGrabMove(cb: (d: GrabDetail) => void): () => void {
    return this.subscribe('grabmove', cb);
  }
  onGrabEnd(cb: (d: GrabDetail) => void): () => void {
    return this.subscribe('grabend', cb);
  }
  onMiddlePinchStart(cb: (d: MiddlePinchDetail) => void): () => void {
    return this.subscribe('middlepinchstart', cb);
  }
  onMiddlePinchEnd(cb: (d: MiddlePinchDetail) => void): () => void {
    return this.subscribe('middlepinchend', cb);
  }
  onHandGone(cb: (d: HandGoneDetail) => void): () => void {
    return this.subscribe('handgone', cb);
  }
  onOpenPalm(cb: (d: StaticGestureDetail) => void): () => void {
    return this.subscribe('openpalm', cb);
  }
  onFist(cb: (d: StaticGestureDetail) => void): () => void {
    return this.subscribe('fist', cb);
  }
  onScrollStart(cb: (d: ScrollDetail) => void): () => void {
    return this.subscribe('scrollstart', cb);
  }
  onScrollMove(cb: (d: ScrollDetail) => void): () => void {
    return this.subscribe('scrollmove', cb);
  }
  onScrollEnd(cb: (d: ScrollDetail) => void): () => void {
    return this.subscribe('scrollend', cb);
  }
  onSwipeLeft(cb: (d: SwipeDetail) => void): () => void {
    return this.subscribe('swipeleft', cb);
  }
  onSwipeRight(cb: (d: SwipeDetail) => void): () => void {
    return this.subscribe('swiperight', cb);
  }

  // ─── internals ──────────────────────────────────────────────────────────
  private subscribe<K extends keyof GestureEventMap>(
    type: K,
    cb: (detail: GestureEventMap[K]['detail']) => void,
  ): () => void {
    const handler = (event: Event): void => {
      cb((event as GestureEventMap[K]).detail);
    };
    this.addEventListener(type, handler);
    return () => this.removeEventListener(type, handler);
  }

  private emitPinchEvent(
    type: 'pinchstart' | 'pinchend' | 'tap' | 'grabmove' | 'grabend' | 'middlepinchstart' | 'middlepinchend',
    slot: HandState,
  ): void {
    this.dispatchEvent(
      new CustomEvent(type, { detail: this.buildPinchDetail(slot) }),
    );
  }

  private buildPinchDetail(slot: HandState): PinchDetail {
    return {
      handIndex: slot.handIndex,
      handedness: slot.handedness,
      x: slot.lastX,
      y: slot.lastY,
      thumbX: slot.lastThumbX,
      thumbY: slot.lastThumbY,
      indexX: slot.lastIndexX,
      indexY: slot.lastIndexY,
      middleX: slot.lastMiddleX,
      middleY: slot.lastMiddleY,
    };
  }

  private ensureSlot(slotIndex: number, handedness: Handedness | null): HandState {
    let slot = this.slots[slotIndex];
    if (!slot) {
      slot = {
        handIndex: slotIndex,
        handedness,
        thumbSmoother: this.createSmoother(),
        indexSmoother: this.createSmoother(),
        middleSmoother: this.createSmoother(),
        lastSeenMs: 0,
        lastX: 0,
        lastY: 0,
        lastThumbX: 0, lastThumbY: 0,
        lastIndexX: 0, lastIndexY: 0,
        lastMiddleX: 0, lastMiddleY: 0,
        isPinching: false,
        pinchStartTimeMs: 0,
        pinchStartX: 0,
        pinchStartY: 0,
        isGrabbing: false,
        isMiddlePinching: false,
        lastStaticGesture: 'none',
        isScrolling: false,
        scrollLastX: 0,
        scrollLastY: 0,
        palmSamples: [],
        lastSwipeMs: 0,
      };
      this.slots[slotIndex] = slot;
    }
    return slot;
  }
}

// ─── helpers libres ────────────────────────────────────────────────────────

function readHandedness(
  result: HandLandmarkerResult,
  i: number,
): Handedness | null {
  const cat = result.handednesses?.[i]?.[0]?.categoryName;
  if (cat === 'Left' || cat === 'Right') return cat;
  return null;
}

function pickSlotForHandedness(
  h: Handedness | null,
  rawIdx: number,
  taken: boolean[],
  maxSlots: 1 | 2,
): number {
  // Modo single-slot: todo va al 0 sin importar handedness.
  if (maxSlots === 1) return taken[0] ? -1 : 0;

  if (h === 'Left' && !taken[0]) return 0;
  if (h === 'Right' && !taken[1]) return 1;
  // Fallback: handedness ausente o slot ocupado por la otra mano (raro):
  // tomamos el primer slot libre, prefiriendo el rawIdx si coincide.
  if (rawIdx === 0 && !taken[0]) return 0;
  if (rawIdx === 1 && !taken[1]) return 1;
  if (!taken[0]) return 0;
  if (!taken[1]) return 1;
  return -1;
}

function computePinchRatio(
  hand: HandLandmarkerResult['landmarks'][number],
  tipA: number,
  tipB: number,
): number {
  const dist = Math.hypot(hand[tipA].x - hand[tipB].x, hand[tipA].y - hand[tipB].y);
  const handSize = Math.hypot(
    hand[WRIST].x - hand[MIDDLE_MCP].x,
    hand[WRIST].y - hand[MIDDLE_MCP].y,
  );
  return handSize > 1e-6 ? dist / handSize : Number.POSITIVE_INFINITY;
}

function computeFingerStates(
  hand: HandLandmarkerResult['landmarks'][number],
): FingerStates {
  const wrist = hand[WRIST];
  const isExtended = (tipIdx: number, pipIdx: number): boolean => {
    const dTip = Math.hypot(hand[tipIdx].x - wrist.x, hand[tipIdx].y - wrist.y);
    const dPip = Math.hypot(hand[pipIdx].x - wrist.x, hand[pipIdx].y - wrist.y);
    return dTip > dPip * 1.05;
  };
  return {
    thumb: isExtended(THUMB_TIP, THUMB_IP),
    index: isExtended(INDEX_TIP, INDEX_PIP),
    middle: isExtended(MIDDLE_TIP, MIDDLE_PIP),
    ring: isExtended(RING_TIP, RING_PIP),
    pinky: isExtended(PINKY_TIP, PINKY_PIP),
  };
}

function classifyStaticGesture(fs: FingerStates): StaticGesture {
  const extendedCount =
    Number(fs.thumb) + Number(fs.index) + Number(fs.middle) + Number(fs.ring) + Number(fs.pinky);
  if (extendedCount === 5) return 'openpalm';
  if (extendedCount === 0) return 'fist';
  if (fs.index && !fs.middle && !fs.ring && !fs.pinky) return 'point';
  if (fs.index && fs.middle && !fs.ring && !fs.pinky) return 'peace';
  return 'none';
}
