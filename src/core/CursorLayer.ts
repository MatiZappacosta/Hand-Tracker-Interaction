/**
 * FASE 5 — Cursor Fantasma e interacción con el DOM.
 *
 * Renderiza un div absoluto que sigue la punta del índice suavizada.
 *   - En `pinchStart` sobre un elemento con `[data-hand-draggable]` → engancha
 *     el elemento para arrastrarlo (el movimiento real se hace en `moveTo`).
 *   - En `pinchEnd` con drag activo → suelta el elemento.
 *   - Durante un drag, emite eventos `dragstart` y `dragend` (CustomEvent)
 *     para que consumers externos detecten drop zones.
 *
 * Las síntesis de `click` (tap) y `contextmenu` (long press) ya NO viven aquí
 * — las maneja `HandInteraction` para que reaccionen a la intención correcta
 * en lugar de a cualquier pinchStart.
 */

export interface CursorLayerOptions {
  size?: number;
  idleColor?: string;
  pinchColor?: string;
  /** Etiqueta opcional dentro del cursor (ej: "L"/"R" para distinguir manos). */
  label?: string;
  /** Identificador de mano que produjo este cursor. Default 0. */
  handIndex?: number;
  appendToBody?: boolean;
}

interface DragState {
  element: HTMLElement;
  offsetX: number;
  offsetY: number;
  originalPosition: string;
}

export interface DragEndDetail {
  element: HTMLElement;
  handIndex: number;
  x: number;
  y: number;
}

type CursorEventMap = {
  dragstart: CustomEvent<DragEndDetail>;
  dragend: CustomEvent<DragEndDetail>;
};

export class CursorLayer extends EventTarget {
  private readonly element: HTMLDivElement;
  private readonly idleColor: string;
  private readonly pinchColor: string;
  private readonly handIndex: number;
  private drag: DragState | null = null;
  private disposed = false;

  constructor(options: CursorLayerOptions = {}) {
    super();
    const size = options.size ?? 28;
    this.idleColor = options.idleColor ?? 'rgba(80, 255, 120, 0.55)';
    this.pinchColor = options.pinchColor ?? 'rgba(255, 180, 80, 0.9)';
    this.handIndex = options.handIndex ?? 0;

    this.element = document.createElement('div');
    this.element.setAttribute('data-hand-cursor', String(this.handIndex));
    Object.assign(this.element.style, {
      position: 'fixed',
      left: '-100px',
      top: '-100px',
      width: `${size}px`,
      height: `${size}px`,
      marginLeft: `${-size / 2}px`,
      marginTop: `${-size / 2}px`,
      borderRadius: '50%',
      background: this.idleColor,
      border: '2px solid rgba(255,255,255,0.95)',
      boxShadow: '0 0 12px rgba(0,0,0,0.45)',
      pointerEvents: 'none',
      zIndex: '9999',
      transition: 'background 120ms ease, transform 90ms ease',
      transform: 'scale(1)',
      willChange: 'left, top, transform',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: 'rgba(255,255,255,0.95)',
      fontSize: `${Math.max(10, Math.round(size * 0.42))}px`,
      fontFamily: 'ui-monospace, Menlo, monospace',
      fontWeight: '700',
    } satisfies Partial<CSSStyleDeclaration>);
    if (options.label) this.element.textContent = options.label;

    if (options.appendToBody !== false) {
      document.body.appendChild(this.element);
    }
  }

  /** Oculta el cursor (ej: cuando la mano sale del frame). */
  hide(): void {
    if (this.disposed) return;
    this.element.style.display = 'none';
  }

  /** Muestra el cursor de nuevo. */
  show(): void {
    if (this.disposed) return;
    this.element.style.display = 'flex';
  }

  moveTo(x: number, y: number): void {
    if (this.disposed) return;
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;

    if (this.drag) {
      this.drag.element.style.left = `${x - this.drag.offsetX}px`;
      this.drag.element.style.top = `${y - this.drag.offsetY}px`;
    }
  }

  /** Cambia solo el feedback visual del cursor (pinch / idle). Sin hit-test. */
  setPinching(active: boolean): void {
    if (this.disposed) return;
    this.element.style.background = active ? this.pinchColor : this.idleColor;
    this.element.style.transform = active ? 'scale(0.72)' : 'scale(1)';
  }

  /** Engancha el drag a un elemento específico. Lo decide el orquestador. */
  beginDragOn(element: HTMLElement, x: number, y: number): void {
    if (this.disposed) return;
    this.beginDrag(element, x, y);
  }

  /** Termina el drag (si había) emitiendo `dragend`. No toca visuales. */
  endDrag(x: number, y: number): void {
    if (this.disposed) return;
    if (this.drag) {
      const element = this.drag.element;
      this.drag = null;
      this.emit('dragend', { element, handIndex: this.handIndex, x, y });
    }
  }

  /**
   * Compat: combinación setPinching(true) + auto-hit-test bajo el cursor.
   * El orquestador no usa esto (hace su propio hit-test sobre el segmento
   * pulgar↔índice), pero queda disponible para consumers que usen
   * CursorLayer standalone.
   */
  pinchStart(x: number, y: number): void {
    if (this.disposed) return;
    this.setPinching(true);
    const target = this.elementUnder(x, y);
    if (!target) return;
    const draggable = target.closest<HTMLElement>('[data-hand-draggable]');
    if (draggable) this.beginDrag(draggable, x, y);
  }

  /** Compat: setPinching(false) + endDrag. */
  pinchEnd(x: number, y: number): void {
    if (this.disposed) return;
    this.setPinching(false);
    this.endDrag(x, y);
  }

  /** Devuelve el primer elemento con un selector dado bajo la coordenada, ocultando el cursor temporalmente. */
  elementMatchingUnder<T extends Element = HTMLElement>(
    x: number,
    y: number,
    selector?: string,
  ): T | null {
    const target = this.elementUnder(x, y);
    if (!target) return null;
    if (!selector) return target as T;
    return target.closest<T>(selector);
  }

  onDragStart(cb: (detail: DragEndDetail) => void): () => void {
    return this.subscribe('dragstart', cb);
  }

  onDragEnd(cb: (detail: DragEndDetail) => void): () => void {
    return this.subscribe('dragend', cb);
  }

  get isDragging(): boolean {
    return this.drag !== null;
  }

  get dragTarget(): HTMLElement | null {
    return this.drag?.element ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.drag) {
      this.drag.element.style.position = this.drag.originalPosition;
      this.drag = null;
    }
    this.element.remove();
  }

  // ─── internals ──────────────────────────────────────────────────────────
  private elementUnder(x: number, y: number): Element | null {
    const prev = this.element.style.display;
    this.element.style.display = 'none';
    const target = document.elementFromPoint(x, y);
    this.element.style.display = prev;
    return target;
  }

  private beginDrag(element: HTMLElement, x: number, y: number): void {
    const rect = element.getBoundingClientRect();
    const computed = window.getComputedStyle(element);
    const originalPosition = element.style.position;
    if (computed.position === 'static') {
      element.style.position = 'absolute';
    }
    if (!element.style.left) element.style.left = `${rect.left}px`;
    if (!element.style.top) element.style.top = `${rect.top}px`;

    this.drag = {
      element,
      offsetX: x - rect.left,
      offsetY: y - rect.top,
      originalPosition,
    };
    this.emit('dragstart', { element, handIndex: this.handIndex, x, y });
  }

  private subscribe<K extends keyof CursorEventMap>(
    type: K,
    cb: (detail: CursorEventMap[K]['detail']) => void,
  ): () => void {
    const handler = (event: Event): void => {
      cb((event as CursorEventMap[K]).detail);
    };
    this.addEventListener(type, handler);
    return () => this.removeEventListener(type, handler);
  }

  private emit<K extends keyof CursorEventMap>(
    type: K,
    detail: CursorEventMap[K]['detail'],
  ): void {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
