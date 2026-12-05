import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Focus, Minus, Plus, RotateCcw } from 'lucide-react';
import type { CompanionObjectSummary } from './protocol';
import type { CompanionMeshPreview } from './meshPreview';

interface CompanionViewport3DProps {
  objects: CompanionObjectSummary[];
  previews: Map<string, CompanionMeshPreview>;
  selectedObjectId: string | null;
}

interface PreviewObjectRoot {
  preview: CompanionMeshPreview;
  root: THREE.Group;
}

function disposeObjectRoot(root: THREE.Group) {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      const materials = Array.isArray(child.material)
        ? child.material
        : [child.material];
      materials.forEach((material) => material.dispose());
    }
  });
}

export function CompanionViewport3D({
  objects,
  previews,
  selectedObjectId,
}: CompanionViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const rootRef = useRef<THREE.Group | null>(null);
  const objectRootsRef = useRef(new Map<string, PreviewObjectRoot>());
  const meshCountRef = useRef(0);
  const [rendererError, setRendererError] = useState<string | null>(null);
  const [hasMesh, setHasMesh] = useState(false);
  const [meshCount, setMeshCount] = useState(0);
  const [triangleCount, setTriangleCount] = useState(0);
  const selectedObject = objects.find((object) => object.id === selectedObjectId);
  const selectedObjectName = selectedObject?.name;

  const focusObject = useCallback(() => {
    const root = rootRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!root || !camera || !controls) return;

    root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(root);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const distance = Math.max(sphere.radius * 2.8, 1);
    controls.target.copy(sphere.center);
    camera.position.set(
      sphere.center.x + distance * 0.75,
      sphere.center.y + distance * 0.6,
      sphere.center.z + distance,
    );
    camera.near = Math.max(distance / 1000, 0.001);
    camera.far = Math.max(distance * 100, 1000);
    camera.updateProjectionMatrix();
    controls.update();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch (error) {
      setRendererError(
        error instanceof Error
          ? `No se pudo iniciar WebGL: ${error.message}`
          : 'Este navegador no pudo iniciar WebGL.',
      );
      return;
    }

    setRendererError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x111317, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 1000);
    camera.position.set(3.5, 2.8, 4.5);
    cameraRef.current = camera;

    scene.add(new THREE.HemisphereLight(0xdde8ff, 0x27303b, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 3.2);
    keyLight.position.set(4, 6, 5);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x8db8ff, 1.1);
    fillLight.position.set(-4, 2, -3);
    scene.add(fillLight);

    const grid = new THREE.GridHelper(10, 20, 0x46505c, 0x29303a);
    grid.position.y = -0.002;
    scene.add(grid);
    const root = new THREE.Group();
    scene.add(root);
    rootRef.current = root;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controlsRef.current = controls;

    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    resizeObserver?.observe(container);
    if (!resizeObserver) window.addEventListener('resize', resize);
    resize();

    let animationFrame = 0;
    const render = () => {
      controls.update();
      renderer.render(scene, camera);
      animationFrame = window.requestAnimationFrame(render);
    };
    render();

    return () => {
      window.cancelAnimationFrame(animationFrame);
      resizeObserver?.disconnect();
      if (!resizeObserver) window.removeEventListener('resize', resize);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      objectRootsRef.current.forEach(({ root: objectRoot }) =>
        disposeObjectRoot(objectRoot),
      );
      objectRootsRef.current.clear();
      scene.clear();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      rootRef.current = null;
      meshCountRef.current = 0;
    };
  }, []);

  useEffect(() => {
    const sceneRoot = rootRef.current;
    if (!sceneRoot) return;

    const visibleObjects = objects.filter(
      (object) => object.objectType === 'mesh' && object.visible,
    );
    const visibleObjectIds = new Set(visibleObjects.map((object) => object.id));
    let currentTriangleCount = 0;

    for (const [objectId, entry] of objectRootsRef.current) {
      if (!visibleObjectIds.has(objectId)) {
        sceneRoot.remove(entry.root);
        disposeObjectRoot(entry.root);
        objectRootsRef.current.delete(objectId);
      }
    }

    for (const object of visibleObjects) {
      const preview = previews.get(object.id);
      if (!preview || preview.positions.length === 0) continue;

      let entry = objectRootsRef.current.get(object.id);
      if (!entry || entry.preview !== preview) {
        if (entry) {
          sceneRoot.remove(entry.root);
          disposeObjectRoot(entry.root);
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          'position',
          new THREE.BufferAttribute(preview.positions, 3, true),
        );
        geometry.setAttribute(
          'normal',
          new THREE.BufferAttribute(preview.normals, 3, true),
        );
        geometry.computeBoundingSphere();

        const shape = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            color: 0xb9c5d2,
            roughness: 0.72,
            metalness: 0.04,
            side: THREE.DoubleSide,
          }),
        );
        const boundsGroup = new THREE.Group();
        boundsGroup.position.set(...preview.boundsMin);
        boundsGroup.scale.set(
          Math.max(preview.boundsMax[0] - preview.boundsMin[0], 1e-5),
          Math.max(preview.boundsMax[1] - preview.boundsMin[1], 1e-5),
          Math.max(preview.boundsMax[2] - preview.boundsMin[2], 1e-5),
        );
        boundsGroup.add(shape);

        const objectRoot = new THREE.Group();
        objectRoot.add(boundsGroup);
        entry = { preview, root: objectRoot };
        objectRootsRef.current.set(object.id, entry);
        sceneRoot.add(objectRoot);
      }

      entry.root.position.set(...object.transform.position);
      entry.root.rotation.set(...object.transform.rotation, 'XYZ');
      entry.root.scale.set(...object.transform.scale);
      currentTriangleCount += preview.triangleCount;
    }

    const currentMeshCount = [...objectRootsRef.current.keys()].filter((id) =>
      visibleObjectIds.has(id),
    ).length;
    const meshCountChanged = meshCountRef.current !== currentMeshCount;
    meshCountRef.current = currentMeshCount;
    setMeshCount(currentMeshCount);
    setTriangleCount(currentTriangleCount);
    setHasMesh(currentMeshCount > 0);
    if (meshCountChanged && currentMeshCount > 0) {
      focusObject();
    }
  }, [focusObject, objects, previews]);

  const zoom = (factor: number) => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.object.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
    controls.update();
  };

  return (
    <section
      data-testid="companion-viewport-3d"
      className="relative min-h-[280px] h-[min(48dvh,460px)] overflow-hidden rounded-xl border border-[#2b2e36] bg-[#111317]"
    >
      <div ref={containerRef} className="absolute inset-0 touch-none" />
      <div className="pointer-events-none absolute left-3 top-3 max-w-[70%] rounded-lg border border-[#343a47] bg-[#181a1f]/90 px-2.5 py-1.5">
        <div className="truncate text-xs font-semibold text-white">
          {selectedObjectName ?? 'Escena completa'}
        </div>
        <div className="text-[10px] text-[#8e95a2]">
          {hasMesh
            ? `${meshCount.toLocaleString()} mallas · ${triangleCount.toLocaleString()} triángulos`
            : 'Esperando mallas de la escena'}
        </div>
      </div>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <button
          type="button"
          aria-label="Enfocar objeto"
          onClick={focusObject}
          disabled={!hasMesh}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#343a47] bg-[#181a1f]/90 text-[#e4e6eb] disabled:opacity-40"
        >
          <Focus className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Acercar"
          onClick={() => zoom(0.82)}
          disabled={!hasMesh}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#343a47] bg-[#181a1f]/90 text-[#e4e6eb] disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Alejar"
          onClick={() => zoom(1.22)}
          disabled={!hasMesh}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#343a47] bg-[#181a1f]/90 text-[#e4e6eb] disabled:opacity-40"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Restablecer vista"
          onClick={focusObject}
          disabled={!hasMesh}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#343a47] bg-[#181a1f]/90 text-[#e4e6eb] disabled:opacity-40"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>
      {rendererError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#111317]/95 p-5 text-center text-xs text-[#fca5a5]">
          {rendererError}
        </div>
      )}
      {!rendererError && !hasMesh && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-16 text-center text-xs text-[#8e95a2]">
          El visor muestra las mallas visibles de la escena. Usa dos dedos para orbitar y pellizca para acercar o alejar.
        </div>
      )}
    </section>
  );
}
