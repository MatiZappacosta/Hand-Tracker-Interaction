# Hand-Tracker-Interaction — Project Blueprint

> Librería de interacción manos-libres para la web. Detecta la mano por cámara,
> reconoce gestos (pinch, move, drag) y permite "hacer click" en el DOM o
> controlar escenas 3D sin tocar el teclado ni el mouse.

---

## Stack Tecnológico

| Pieza | Elección | Motivo |
|---|---|---|
| Lenguaje | **TypeScript (strict)** | 21 landmarks por mano → tipado fuerte es innegociable |
| Bundler | **Vite** | Modo "Library" para la build final + modo app para el playground |
| Motor IA | **@mediapipe/tasks-vision** | Oficial de Google, corre en WASM en el navegador |
| Modelo | `hand_landmarker.task` (pre-entrenado, en `/public`) | Detección de manos lista para producción |
| Playground | App React al lado de la librería | Testing visual en vivo mientras se desarrolla |
| Integración 3D (fase final) | `three` + `@react-three/fiber` | Raycaster para interacción 3D |

---

## Arquitectura (Objetivo)

```
/src
  /core                 <- lógica vanilla TS, sin React
    CameraManager.ts
    HandTrackerEngine.ts
    CoordinateMapper.ts
    DebugRenderer.ts
    GestureRecognizer.ts
    CursorLayer.ts
    events/             <- EventTarget-based pub/sub
    index.ts            <- barrel
  /react                <- wrappers React sobre /core
    useHandTracker.ts
    HandTrackerProvider.tsx
    index.ts            <- barrel
  index.ts              <- barrel raíz: re-exporta /core y /react
/public
  hand_landmarker.task  <- modelo pre-entrenado
/playground             <- app de pruebas en vivo (React + Vite)
```

**Regla de oro:** `/core` no importa React. `/react` importa `/core`. Así la
librería funciona en vanilla, Vue, Svelte, etc. sin acoplarse a React.

---

## Plan por Fases

Avanzar secuencialmente. No pasar a la siguiente fase hasta que la actual esté
funcionando a la perfección.

### FASE 0 — Cimiento ✅
- [x] 0.1 Proyecto Vite + Vanilla TS (scaffold manual, no `create-vite`)
- [x] 0.2 `vite.config.ts` con `build.lib` apuntando a `src/core/index.ts` (ES + UMD)
- [x] 0.3 `@mediapipe/tasks-vision` instalado + `hand_landmarker.task` en `/public` (git-ignorado; `npm run fetch:model` lo re-descarga)
- [x] 0.4 `index.html` con `<video>` (opacidad 0.35 para validación visual) y `<canvas>` overlay

### FASE 1 — Adquisición de Video (Los Ojos) ✅
- [x] 1.1 Clase `CameraManager` (`src/core/CameraManager.ts`)
- [x] 1.2 `navigator.mediaDevices.getUserMedia({ video: true, audio: false })`
- [x] 1.3 Stream → `<video>` + `video.play()` en `start()`; `stop()` libera tracks y srcObject
- [x] 1.4 `transform: scaleX(-1)` aplicado vía CSS en `index.html`

### FASE 2 — El Cerebro ✅
- [x] 2.1 Clase `HandTrackerEngine` (`src/core/HandTrackerEngine.ts`)
- [x] 2.2 `FilesetResolver.forVisionTasks(CDN)` — WASM desde jsdelivr
- [x] 2.3 `HandLandmarker` con `numHands: 2`, `runningMode: "VIDEO"`, delegate GPU
- [x] 2.4 Loop `requestAnimationFrame` con guard de `video.currentTime` (evita reprocesar mismo frame)
- [x] 2.5 Log de la punta del índice (punto 8) cada ~30 frames en consola

### FASE 3 — Normalización + Debug (El Esqueleto) ✅ (hasta 3.3)
- [x] 3.1 `CoordinateMapper`: `normalizedToScreen`, `normalizedToNDC` (para Three.js), `distance2D`
- [x] 3.2 `DebugRenderer`: canvas 2D DPR-aware, esqueleto (21 landmarks + conexiones), dot rojo en punta cruda
- [x] 3.3 Filtros en `SmoothingFilter.ts`: **LerpFilter** (default α=0.35) y **MovingAverageFilter**; DebugRenderer dibuja dot verde suavizado al lado del rojo crudo para que la diferencia sea visible a simple vista

### FASE 4 — Reconocimiento de Gestos (El Intérprete) ✅
- [x] 4.1 Clase `GestureRecognizer` (`src/core/GestureRecognizer.ts`) — extiende `EventTarget`
- [x] 4.2 Distancia euclidiana entre landmark 4 (pulgar) y landmark 8 (índice), **normalizada por el tamaño de mano** (dist wrist→middle_MCP) para ser scale-invariant
- [x] 4.3 Umbrales de pinch con **hysteresis**: `start=0.35` / `end=0.55` del ratio → evita flicker
- [x] 4.4 Helpers tipados `onHandMove`, `onPinchStart`, `onPinchEnd` (devuelven función de unsubscribe)

### FASE 5 — Interacción con el DOM (El Cursor Fantasma) ✅
- [x] 5.1 `CursorLayer` crea un `<div>` absoluto (`pointer-events:none; z-index:9999`) que sigue las coords suavizadas
- [x] 5.2 `document.elementFromPoint(x, y)` con el cursor oculto temporalmente (si no, elementFromPoint devolvería el propio cursor)
- [x] 5.3 `MouseEvent('click', { bubbles: true, clientX, clientY })` → handlers nativos de `onclick` / React `onClick` lo reciben sin cambios
- [x] 5.4 Drag & Drop via atributo `[data-hand-draggable]`: en pinchStart captura el elemento, en moveTo actualiza `left`/`top`, pinchEnd suelta

### FASE 6 — Librería React (Empaquetado Final) ✅
- [x] 6.1 Toda la lógica vanilla vive en `/src/core`
- [x] 6.2 `/src/react` con barrel `index.ts`
- [x] 6.3 `useHandTracker(options)`: devuelve `{ videoRef, canvasRef, x, y, isPinching, handsVisible, ready, error }`. Inicializa camera + engine en `useEffect`; **cleanup libera cámara y cierra landmarker** — clave para no dejar el LED prendido entre re-renders
- [x] 6.4 `<HandTrackerProvider>` + `useHandTrackerContext()` — monta video+canvas overlay automáticamente y provee el estado por Context
- [x] Vite configurado en modo lib con dos entradas: `core` y `react` (ES only)

### FASE 7 — Integración 3D ✅
- [x] 7.1 `three` + `@react-three/fiber` instalados como devDeps del playground (no son dependencias del core)
- [x] 7.2 `src/react-demo.tsx` convierte `(x, y)` de viewport a NDC `[-1, 1]` (Y invertida) usando el `size` del canvas 3D
- [x] 7.3 `THREE.Raycaster.setFromCamera(ndc, camera)` + `intersectObjects(scene.children)` → resalta icosaedro apuntado; con pinch activo, rota rápido y cambia color

---

## Reglas del Proyecto

- TypeScript **strict** (`noImplicitAny`, `strictNullChecks`, etc.). Cero `any`.
- Archivos < 300 líneas. Si crece, partir por responsabilidad.
- Barrel exports (`index.ts`) en cada carpeta pública.
- Tests: unitarios con Vitest o Jest + Testing Library. E2E opcional con Playwright (la cámara hace E2E tricky — mockear stream).
- Commits pequeños por fase/paso: `feat(core): add CameraManager`, `feat(gesture): detect pinch`, etc.
- `/core` **no** depende de React ni del DOM más allá de lo mínimo (video/canvas).

---

## Estado Actual

**Blueprint completo ✅** — Fases 0 a 7 implementadas. Listo para consumir como librería o para construir apps encima del playground.

### FASE 8 — Robustez + Gestos extendidos ✅ (post-blueprint)

Paquete de mejoras pedido tras las primeras pruebas end-to-end (la sesión se
trababa ocasionalmente y hacía falta distinguir entre "tocar" y "agarrar").

- **Robustez en `HandTrackerEngine`**
  - Fallback automático GPU → CPU si falla `HandLandmarker.createFromOptions`.
  - `detectForVideo` envuelto en try/catch: un frame corrupto no rompe el loop.
  - Opción `pauseWhenHidden` (default `true`): usa `visibilitychange` para
    pausar la inferencia cuando el tab no está visible (evita freeze al volver).
- **Gestos nuevos en `GestureRecognizer`**
  - `tap` — pinch corto (`≤ 250 ms` y `≤ 30 px` de desplazamiento).
  - `grabstart` / `grabmove` / `grabend` — pinch sostenido por tiempo o movimiento.
  - `openpalm` / `fist` — transiciones de gesto estático.
  - `handmove.fingerStates` — boolean por dedo (`thumb/index/middle/ring/pinky`)
    calculado con heurística wrist→tip > wrist→pip × 1.05 (orientación-agnóstico).
  - `handmove.staticGesture` — clasificación `openpalm | fist | point | peace | none`.
- **`CursorLayer` ahora extiende `EventTarget`**
  - Emite `dragstart` y `dragend` con `{ element, x, y }` para detectar drop-zones.
  - Expone `onDragEnd`, `onDragStart`, `isDragging`, `dragTarget`.
- **Escena demo en `index.html` + `src/main.ts`**
  - Panel de "Dedos extendidos" con badge de gesto estático en vivo.
  - 5 bolitas iniciales con `data-hand-draggable` + botón "Spawn bolita".
  - Papelera (`#trash-zone`): resalta al pasar una bolita agarrada, la elimina al soltar.
  - Botones disparan tanto con tap (pinch corto) como con mouse.
  - Open-palm resetea el fondo y respawnea las bolitas iniciales.

**Cómo probar:**
```bash
cd Hand-Tracker-Interaction
npm run dev
# → http://localhost:5173            (playground vanilla: skeleton + cursor + click + drag)
# → http://localhost:5173/react-demo.html  (demo React + Three.js con Raycaster)
# (si falta el modelo: npm run fetch:model)
```

### Qué validar en cada pantalla

**Playground vanilla (`/`):**
- Skeleton azul + dot rojo (crudo) + dot verde (suavizado) — confirma Fases 2-3.
- Cursor verde que sigue el índice; se achica y se pone naranja al hacer pinch (pulgar+índice) — Fase 5.
- Pinch sobre los botones del panel derecho → dispara `onclick` y aparece entrada en el log — Fase 5.3.
- Pinch sobre la card morada (abajo-izquierda) y mover la mano → la card se arrastra con el cursor — Fase 5.4.

**Demo React+3D (`/react-demo.html`):**
- 5 icosaedros girando lento. Apuntar con el índice → el apuntado se resalta (glow violeta + crece) — Raycaster de Fase 7.
- Mantener pinch mientras apuntás → el icosaedro rota rápido y se pone naranja.

### Estructura final

```
src/
├── core/                          ← librería sin React
│   ├── CameraManager.ts           Fase 1
│   ├── HandTrackerEngine.ts       Fase 2
│   ├── CoordinateMapper.ts        Fase 3.1
│   ├── SmoothingFilter.ts         Fase 3.3
│   ├── DebugRenderer.ts           Fase 3.2
│   ├── GestureRecognizer.ts       Fase 4
│   ├── CursorLayer.ts             Fase 5
│   └── index.ts                   barrel
├── react/                         ← wrappers React (peer dep opcional)
│   ├── useHandTracker.ts          Fase 6.3
│   ├── HandTrackerProvider.tsx    Fase 6.4
│   └── index.ts                   barrel
├── main.ts                        playground vanilla (entry de index.html)
└── react-demo.tsx                 playground React+3D (entry de react-demo.html)
```

### FASE 9 — Plug & play + dos manos + gestos UI completos ✅

Pedido del usuario: que la librería sea "plug and play" y que la interacción
con el DOM se sienta como una pantalla touch — click, drag, click derecho,
zoom y rotación con dos manos.

- **`GestureRecognizer` actualizado**:
  - `longpress`: pinch quieto durante `longPressMs` (default 700ms) sobre un
    elemento. Suprime el `tap` si ya disparó.
  - Promoción a `grabstart` ahora es **solo por movimiento** (no por tiempo),
    para que pinch-quieto pueda derivar en longpress sin colisionar.
- **`CursorLayer` multi-mano**:
  - `handIndex` y `label` (ej: "L"/"R") por instancia.
  - `hide()`/`show()` para cuando una mano sale del frame.
  - Ya NO sintetiza `click` en `pinchStart` (lo hace el orquestador desde
    `tap` para evitar clicks prematuros).
  - `dragstart`/`dragend` incluyen `handIndex` en el detalle.
- **`HandInteraction` (nuevo orquestador)**:
  - `startHandInteraction(opts)` → cablea cámara + engine + recognizer +
    cursor-por-mano en una sola llamada. Retorna un handle con `dispose()`.
  - **API atributo-driven** (no hace falta JS para casos comunes):
    - `data-hand-draggable` → drag & drop con una mano.
    - `data-hand-zoomable` → escala con gesto a dos manos.
    - `data-hand-rotatable` → rota con gesto a dos manos.
    - `data-hand-context` → click derecho (longpress) → evento `contextmenu`.
    - Cualquier `<button>` o elemento con `onclick` recibe `MouseEvent('click')`
      sintético al hacer un tap.
  - **Two-hand state machine**: cuando ambas manos pinchan, busca el target
    bajo el centroid, cachea su transform base, y aplica
    `translate + rotate + scale` sobre la `style.transform` del elemento
    (con `transform-origin: center`). Emite `twohandstart/move/end` con
    `{ scale, rotation, distance, centroid }`.
- **React**: `<HandInteraction>` + `useHandInteraction()` exponen el handle
  por contexto. Plug & play simétrico al vanilla.

**Atajos para devs externos:**

```ts
// vanilla
import { startHandInteraction } from 'hand-tracker-interaction';
const handle = await startHandInteraction({ numHands: 2 });
// markup:
//   <button onclick="...">Saludar</button>
//   <div data-hand-draggable>Bolita</div>
//   <div data-hand-zoomable data-hand-rotatable>Card</div>
//   <div data-hand-context oncontextmenu="...">Long press me</div>
```

```tsx
// react
import { HandInteraction } from 'hand-tracker-interaction/react';
<HandInteraction numHands={2}>
  <button onClick={...}>Saludar</button>
  <div data-hand-draggable>Bolita</div>
  ...
</HandInteraction>
```

### Posibles siguientes pasos (fuera del blueprint)

- Tests: Vitest para `SmoothingFilter`, `CoordinateMapper`, `GestureRecognizer` (se pueden hacer con fixtures sintéticos sin cámara).
- Publicar la librería a npm (agregar `files`, `exports` multi-entrada apuntando a `dist/`).
- Gestos adicionales (swipe, número de dedos extendidos) con la misma arquitectura de eventos.
- Integración con un framework de UI (Vue, Svelte) — `/core` ya es agnóstico, solo hay que agregar `/vue`, `/svelte`.

> Al retomar el proyecto, actualizar esta sección con el último trabajo o dirección nueva.
