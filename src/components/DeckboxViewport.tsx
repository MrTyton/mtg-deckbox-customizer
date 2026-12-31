import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Loader2, Grid3x3, Box, Package, ScanLine, Maximize2 } from 'lucide-react';
import { buildAssembledTransforms, buildPrintPlateTransforms } from '../engine';
import type { IndexedMesh, PaintedDeckboxResult } from '../engine';

export type ViewId = 'lid' | 'assembled' | '3d' | 'plate';

interface DeckboxViewportProps {
  result: PaintedDeckboxResult | null;
  /** Show spinner (model loading or imprinting running) */
  busy: boolean;
  busyLabel?: string;
}

const FOV = 30;

/** Non-indexed geometry with per-triangle vertex colours (linear working space) and crisp flat normals. */
export function meshToGeometry(mesh: IndexedMesh, palette: string[]): THREE.BufferGeometry {
  const triCount = Math.floor(mesh.triangles.length / 3);
  const pos = new Float32Array(triCount * 9);
  const col = new Float32Array(triCount * 9);
  const lin = palette.map((hex) => {
    const c = new THREE.Color(hex); // sRGB hex -> linear working space (ColorManagement)
    return [c.r, c.g, c.b];
  });
  const fallback = lin[0] ?? [0.5, 0.5, 0.5];
  for (let t = 0; t < triCount; t++) {
    const ci = mesh.triangleColors ? mesh.triangleColors[t] : 0;
    const c = lin[ci] ?? fallback;
    for (let k = 0; k < 3; k++) {
      const vi = mesh.triangles[t * 3 + k] * 3;
      const o = t * 9 + k * 3;
      pos[o] = mesh.vertices[vi];
      pos[o + 1] = mesh.vertices[vi + 1];
      pos[o + 2] = mesh.vertices[vi + 2];
      col[o] = c[0];
      col[o + 1] = c[1];
      col[o + 2] = c[2];
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals(); // non-indexed => per-face (flat) normals
  g.computeBoundingBox();
  return g;
}

interface Tween {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  start: number;
  duration: number;
}

interface Ctx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  lidGroup: THREE.Group;
  assembledRoot: THREE.Group;
  assembledGroup: THREE.Group;
  assembledGrid: THREE.GridHelper;
  plateGroup: THREE.Group;
  grid: THREE.GridHelper;
  material: THREE.MeshStandardMaterial;
  geometries: THREE.BufferGeometry[];
  tween: Tween | null;
  raf: number;
}

function fitDistance(width: number, height: number, aspect: number): number {
  const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const dv = height / 2 / t;
  const dh = width / 2 / t / aspect;
  return Math.max(dv, dh);
}

export default function DeckboxViewport({ result, busy, busyLabel }: DeckboxViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<Ctx | null>(null);
  const [view, setView] = useState<ViewId>('lid');
  const viewRef = useRef<ViewId>('lid');
  const needsFitRef = useRef(true);
  const lastModelRef = useRef<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // ---- mount: renderer, scene, lights, controls ----
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      setWebglError('WebGL is not available in this browser.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    host.appendChild(renderer.domElement);
    renderer.domElement.className = 'viewport-canvas';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#10101a');

    const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 4000);
    camera.up.set(0, 1, 0);
    camera.position.set(0, 0, -220);
    scene.add(camera);

    // Studio lighting rig attached to the camera so the artwork is always lit from the viewer's side.
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8aa0, 0.95);
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(-120, 160, 90);
    const fill = new THREE.DirectionalLight(0xdfe6ff, 0.5);
    fill.position.set(150, -60, 60);
    const rim = new THREE.DirectionalLight(0xb9a8ff, 0.45);
    rim.position.set(0, 90, -200);
    // Light directions in camera space: camera looks along -Z local, so "toward the scene" is -Z.
    const rig = new THREE.Group();
    key.position.set(-80, 110, 60);
    fill.position.set(110, -40, 40);
    rim.position.set(30, 80, -120);
    const targetObj = new THREE.Object3D();
    targetObj.position.set(0, 0, -250);
    rig.add(hemi, key, fill, rim, targetObj);
    key.target = targetObj;
    fill.target = targetObj;
    rim.target = targetObj;
    camera.add(rig);

    // 256 mm Bambu-style bed centred at (128, 128) — the export places parts around the bed centre.
    const grid = new THREE.GridHelper(256, 25, 0x3a3a54, 0x20202e);
    grid.rotation.x = Math.PI / 2; // lay in XY plane (Z is the build axis)
    grid.position.set(128, 128, -0.05);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.7;
    grid.visible = false;
    scene.add(grid);

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.05,
    });

    // Rotate lidGroup 180° about Z so default (flipLid180: false, +X right / -Y up on raw -Z face)
    // displays upright and left-to-right in Lid Top & 3D View while keeping camera.up = (0, 1, 0) for OrbitControls.
    const lidGroup = new THREE.Group();
    lidGroup.rotation.z = Math.PI;
    const plateGroup = new THREE.Group();
    plateGroup.visible = false;

    // Assembled box rotated -90° about X so model +Z (up) aligns with scene +Y for natural OrbitControls,
    // and model -Y (Card Window) faces +Z toward the viewer.
    const assembledRoot = new THREE.Group();
    assembledRoot.visible = false;
    const assembledGroup = new THREE.Group();
    assembledGroup.rotation.x = -Math.PI / 2;
    const assembledGrid = new THREE.GridHelper(260, 26, 0x3a3a54, 0x20202e);
    assembledGrid.position.set(0, -0.05, 0);
    (assembledGrid.material as THREE.Material).transparent = true;
    (assembledGrid.material as THREE.Material).opacity = 0.55;
    assembledRoot.add(assembledGroup, assembledGrid);

    scene.add(lidGroup, assembledRoot, plateGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.screenSpacePanning = true;
    controls.minDistance = 20;
    controls.maxDistance = 1500;
    controls.target.set(0, 0, -12.5);

    const ctx: Ctx = {
      renderer,
      scene,
      camera,
      controls,
      lidGroup,
      assembledRoot,
      assembledGroup,
      assembledGrid,
      plateGroup,
      grid,
      material,
      geometries: [],
      tween: null,
      raf: 0,
    };
    ctxRef.current = ctx;

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const ease = (t: number) => 1 - Math.pow(1 - t, 3);
    const loop = (now: number) => {
      ctx.raf = requestAnimationFrame(loop);
      const tw = ctx.tween;
      if (tw) {
        const k = Math.min(1, (now - tw.start) / tw.duration);
        const e = ease(k);
        camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
        controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
        if (k >= 1) ctx.tween = null;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    ctx.raf = requestAnimationFrame(loop);
    controls.addEventListener('start', () => {
      ctx.tween = null;
    });

    return () => {
      cancelAnimationFrame(ctx.raf);
      ro.disconnect();
      controls.dispose();
      for (const g of ctx.geometries) g.dispose();
      ctx.geometries = [];
      material.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      assembledGrid.geometry.dispose();
      (assembledGrid.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
      ctxRef.current = null;
    };
  }, []);

  // ---- camera presets ----
  const applyView = (id: ViewId, animate: boolean) => {
    const ctx = ctxRef.current;
    const host = hostRef.current;
    if (!ctx || !host) return;
    const aspect = (host.clientWidth || 1) / (host.clientHeight || 1);
    const lidBox = new THREE.Box3();
    ctx.lidGroup.updateMatrixWorld(true);
    if (ctx.lidGroup.children.length > 0) {
      lidBox.setFromObject(ctx.lidGroup);
    } else {
      lidBox.set(new THREE.Vector3(-50, -50, -12.5), new THREE.Vector3(50, 50, 0));
    }
    const size = lidBox.getSize(new THREE.Vector3());
    const c = lidBox.getCenter(new THREE.Vector3());

    let toPos: THREE.Vector3;
    let toTarget: THREE.Vector3;
    if (id === 'lid') {
      // Looking at the outer -Z face from -Z with +Y up (viewer u = -worldX, v = +worldY).
      const d = Math.max(fitDistance(size.x * 1.12, size.y * 1.12, aspect), 60);
      toTarget = new THREE.Vector3(c.x, c.y, lidBox.min.z);
      toPos = new THREE.Vector3(c.x, c.y, lidBox.min.z - d);
    } else if (id === 'assembled') {
      // Box is in assembledRoot with model +Z -> scene +Y and model -Y (Card Window) -> scene +Z.
      const box = new THREE.Box3();
      ctx.assembledGroup.updateMatrixWorld(true);
      box.setFromObject(ctx.assembledGroup);
      if (box.isEmpty()) box.set(new THREE.Vector3(-85, 0, -28), new THREE.Vector3(85, 100, 28));
      const s = box.getSize(new THREE.Vector3());
      const ac = box.getCenter(new THREE.Vector3());
      const d = Math.max(fitDistance(s.x * 1.28, s.y * 1.65, aspect), 230);
      toTarget = new THREE.Vector3(ac.x, ac.y, ac.z);
      // Front-top 3/4 view from the Card Window (+Z scene = -Y model) with slight -X angle to show the clasp
      const dir = new THREE.Vector3(-0.22, 0.64, 0.74).normalize();
      toPos = toTarget.clone().addScaledVector(dir, d);
    } else if (id === '3d') {
      const d = Math.max(fitDistance(size.x * 1.35, size.y * 1.35, aspect), 90);
      toTarget = new THREE.Vector3(c.x, c.y, c.z);
      const dir = new THREE.Vector3(0.55, -0.62, -0.95).normalize();
      toPos = toTarget.clone().addScaledVector(dir, d * 1.05);
    } else {
      const box = new THREE.Box3();
      ctx.plateGroup.updateMatrixWorld(true);
      for (const ch of ctx.plateGroup.children) {
        const m = ch as THREE.Mesh;
        const b = m.geometry.boundingBox!.clone().translate(m.position);
        box.union(b);
      }
      if (box.isEmpty()) box.set(new THREE.Vector3(-60, -100, 0), new THREE.Vector3(60, 100, 20));
      const s = box.getSize(new THREE.Vector3());
      const pc = box.getCenter(new THREE.Vector3());
      const d = Math.max(fitDistance(s.x * 1.4, s.y * 1.4, aspect), 120);
      toTarget = pc.clone();
      toPos = new THREE.Vector3(pc.x, pc.y - d * 0.35, pc.z + d * 0.95);
    }
    if (animate) {
      ctx.tween = {
        fromPos: ctx.camera.position.clone(),
        toPos,
        fromTarget: ctx.controls.target.clone(),
        toTarget,
        start: performance.now(),
        duration: 650,
      };
    } else {
      ctx.tween = null;
      ctx.camera.position.copy(toPos);
      ctx.controls.target.copy(toTarget);
      ctx.camera.up.set(0, 1, 0);
      ctx.controls.update();
    }
  };

  const syncVisibility = (ctx: Ctx, id: ViewId) => {
    ctx.lidGroup.visible = id === 'lid' || id === '3d';
    ctx.assembledRoot.visible = id === 'assembled';
    ctx.plateGroup.visible = id === 'plate';
    ctx.grid.visible = id === 'plate';
  };

  const changeView = (id: ViewId) => {
    viewRef.current = id;
    setView(id);
    const ctx = ctxRef.current;
    if (ctx) syncVisibility(ctx, id);
    applyView(id, true);
  };

  // ---- (re)build meshes when the imprinted result changes ----
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx || !result) return;
    // dispose previous
    for (const g of ctx.geometries) g.dispose();
    ctx.geometries = [];
    ctx.lidGroup.clear();
    ctx.assembledGroup.clear();
    ctx.plateGroup.clear();

    const lidGeo = meshToGeometry(result.lid, result.palette);
    ctx.geometries.push(lidGeo);
    ctx.lidGroup.add(new THREE.Mesh(lidGeo, ctx.material));

    try {
      for (const item of buildAssembledTransforms(result)) {
        const g = meshToGeometry(item.mesh, result.palette);
        ctx.geometries.push(g);
        const m = new THREE.Mesh(g, ctx.material);
        m.name = item.name;
        m.position.set(item.tx, item.ty, item.tz);
        ctx.assembledGroup.add(m);
      }
    } catch (e) {
      console.warn('Could not build assembled preview', e);
    }

    try {
      for (const item of buildPrintPlateTransforms(result)) {
        const g = meshToGeometry(item.mesh, result.palette);
        ctx.geometries.push(g);
        const m = new THREE.Mesh(g, ctx.material);
        m.name = item.name;
        m.position.set(item.tx, item.ty, item.tz);
        ctx.plateGroup.add(m);
      }
    } catch (e) {
      console.warn('Could not build print plate preview', e);
    }

    const id = viewRef.current;
    syncVisibility(ctx, id);
    if (needsFitRef.current || lastModelRef.current !== result.modelId) {
      needsFitRef.current = false;
      lastModelRef.current = result.modelId;
      applyView(id, false);
    }
  }, [result]);

  const views: Array<{ id: ViewId; label: string; icon: JSX.Element }> = [
    { id: 'lid', label: 'Lid Top', icon: <ScanLine size={15} /> },
    { id: 'assembled', label: 'Assembled', icon: <Package size={15} /> },
    { id: '3d', label: '3D View', icon: <Box size={15} /> },
    { id: 'plate', label: 'Print Plate', icon: <Grid3x3 size={15} /> },
  ];

  return (
    <div className="viewport">
      <div ref={hostRef} className="viewport-host" />
      <div className="viewport-views" role="tablist" aria-label="Camera view">
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={view === v.id}
            className={`view-btn${view === v.id ? ' active' : ''}`}
            onClick={() => changeView(v.id)}
          >
            {v.icon}
            {v.label}
          </button>
        ))}
        <button type="button" className="view-btn icon-only" title="Reset camera" onClick={() => applyView(view, true)}>
          <Maximize2 size={15} />
        </button>
      </div>
      <div className="viewport-hint">Drag to orbit · Right-drag to pan · Scroll to zoom</div>
      {(busy || !result) && !webglError && (
        <div className="viewport-loading">
          <Loader2 size={16} className="spin" />
          <span>{busyLabel ?? (result ? 'Imprinting…' : 'Loading model…')}</span>
        </div>
      )}
      {webglError && <div className="viewport-error">{webglError}</div>}
    </div>
  );
}
