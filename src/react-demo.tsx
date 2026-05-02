/**
 * FASE 7 — Demo React + Three.js.
 *
 * Usa `<HandTrackerProvider>` para exponer el estado de la mano y
 * `@react-three/fiber` para renderizar una escena 3D. Un Raycaster
 * convierte la coordenada normalizada de la mano en intersecciones con
 * las mallas, resaltando aquella que el usuario está apuntando.
 * Con pinch activo, la malla apuntada rota y cambia de color.
 */

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { StrictMode, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as THREE from 'three';

import { HandTrackerProvider, useHandTrackerContext } from './react';

function InteractiveMesh({
  position,
  color,
  isHovered,
  isPinching,
}: {
  position: [number, number, number];
  color: string;
  isHovered: boolean;
  isPinching: boolean;
}): JSX.Element {
  const meshRef = useRef<THREE.Mesh>(null);

  useFrame((_state, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const targetScale = isHovered ? 1.35 : 1;
    mesh.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.15);
    if (isHovered && isPinching) {
      mesh.rotation.x += delta * 1.8;
      mesh.rotation.y += delta * 2.4;
    } else {
      mesh.rotation.x += delta * 0.3;
      mesh.rotation.y += delta * 0.4;
    }
  });

  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: isPinching && isHovered ? '#ffb84d' : color,
        emissive: isHovered ? '#3a3a8a' : '#000000',
        emissiveIntensity: isHovered ? 0.45 : 0,
        roughness: 0.35,
        metalness: 0.2,
      }),
    [color, isHovered, isPinching],
  );

  return (
    <mesh ref={meshRef} position={position} material={material}>
      <icosahedronGeometry args={[0.6, 0]} />
    </mesh>
  );
}

const MESH_CONFIGS: Array<{ id: string; position: [number, number, number]; color: string }> = [
  { id: 'a', position: [-1.8, 0.6, 0], color: '#5d7dff' },
  { id: 'b', position: [0, 0.6, 0], color: '#ff5d9b' },
  { id: 'c', position: [1.8, 0.6, 0], color: '#5dffb7' },
  { id: 'd', position: [-0.9, -0.9, 0.4], color: '#c15dff' },
  { id: 'e', position: [0.9, -0.9, 0.4], color: '#ffd65d' },
];

function HandRaycaster({
  onHover,
}: {
  onHover: (id: string | null) => void;
}): JSX.Element {
  const { x, y, handsVisible } = useHandTrackerContext();
  const { scene, camera, size } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);

  useFrame(() => {
    if (handsVisible === 0 || size.width === 0 || size.height === 0) {
      onHover(null);
      return;
    }
    // Pasar de coords de viewport (px) al NDC [-1, 1] que espera el Raycaster.
    const ndc = new THREE.Vector2(
      (x / size.width) * 2 - 1,
      -((y / size.height) * 2 - 1),
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(scene.children, true);
    const target = hits.find((h) => (h.object as THREE.Mesh).isMesh);
    const id = target?.object.userData.id as string | undefined;
    onHover(id ?? null);
  });

  return <></>;
}

function Scene(): JSX.Element {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const { isPinching } = useHandTrackerContext();

  return (
    <Canvas camera={{ position: [0, 0, 5], fov: 50 }}>
      <color attach="background" args={['#0b0b10']} />
      <ambientLight intensity={0.4} />
      <directionalLight position={[4, 4, 5]} intensity={1.2} />
      <directionalLight position={[-3, -2, 2]} intensity={0.5} color="#88a" />

      {MESH_CONFIGS.map((cfg) => (
        <group key={cfg.id} userData={{ id: cfg.id }}>
          <mesh userData={{ id: cfg.id }} position={cfg.position} visible={false}>
            <icosahedronGeometry args={[0.6, 0]} />
          </mesh>
          <InteractiveMesh
            position={cfg.position}
            color={cfg.color}
            isHovered={hoveredId === cfg.id}
            isPinching={isPinching}
          />
        </group>
      ))}

      <HandRaycaster onHover={setHoveredId} />
    </Canvas>
  );
}

function Hud(): JSX.Element {
  const { x, y, isPinching, handsVisible, ready, error } = useHandTrackerContext();
  return (
    <div
      style={{
        position: 'fixed',
        top: 12,
        left: 12,
        zIndex: 10,
        padding: '10px 14px',
        background: 'rgba(0,0,0,0.6)',
        borderRadius: 8,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 13,
        lineHeight: 1.5,
        whiteSpace: 'pre',
        pointerEvents: 'none',
      }}
    >
      {error
        ? `error: ${error}`
        : !ready
          ? 'inicializando…'
          : `manos: ${handsVisible}\nx: ${x.toFixed(0)}  y: ${y.toFixed(0)}\npinch: ${isPinching ? '✊ SI' : '—'}`}
    </div>
  );
}

function HandCursorDot(): JSX.Element | null {
  const { x, y, isPinching, handsVisible, ready } = useHandTrackerContext();
  if (!ready || handsVisible === 0) return null;
  const size = 24;
  return (
    <div
      aria-hidden
      style={{
        position: 'fixed',
        left: x,
        top: y,
        width: size,
        height: size,
        marginLeft: -size / 2,
        marginTop: -size / 2,
        borderRadius: '50%',
        background: isPinching ? 'rgba(255, 180, 80, 0.9)' : 'rgba(80, 255, 120, 0.55)',
        border: '2px solid rgba(255,255,255,0.95)',
        boxShadow: '0 0 12px rgba(0,0,0,0.45)',
        pointerEvents: 'none',
        zIndex: 9999,
        transform: isPinching ? 'scale(0.72)' : 'scale(1)',
        transition: 'background 120ms, transform 90ms',
      }}
    />
  );
}

function NavBar(): JSX.Element {
  const linkBase: React.CSSProperties = {
    padding: '6px 12px',
    color: '#cdd0e0',
    textDecoration: 'none',
    borderRadius: 7,
    fontSize: 12,
  };
  const active: React.CSSProperties = { ...linkBase, background: '#5e3dff', color: '#fff' };
  return (
    <nav
      style={{
        position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)',
        zIndex: 20, display: 'flex', gap: 6, padding: 4,
        background: 'rgba(20, 20, 30, 0.75)', borderRadius: 10,
        border: '1px solid rgba(255,255,255,0.1)', backdropFilter: 'blur(6px)',
      }}
    >
      <a href="/" style={linkBase}>Vanilla</a>
      <a href="/consumer-demo.html" style={linkBase}>Consumer demo</a>
      <a href="/react-demo.html" style={active}>React + 3D</a>
    </nav>
  );
}

function App(): JSX.Element {
  return (
    <HandTrackerProvider numHands={1}>
      <Scene />
      <Hud />
      <HandCursorDot />
      <NavBar />
      <div
        style={{
          position: 'fixed',
          bottom: 12,
          left: 12,
          zIndex: 10,
          padding: '10px 14px',
          background: 'rgba(0,0,0,0.55)',
          borderRadius: 8,
          fontSize: 12,
          lineHeight: 1.6,
          maxWidth: 340,
          pointerEvents: 'none',
        }}
      >
        Apuntá con el índice a cualquier icosaedro para resaltarlo.
        <br />
        Hacé pinch (pulgar + índice) mientras apuntás para que rote rápido y cambie de color.
      </div>
    </HandTrackerProvider>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('#root no encontrado en react-demo.html');

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
