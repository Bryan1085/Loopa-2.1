import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RotateCcw } from 'lucide-react';
import { EditableMesh, type SerializedEditableMesh } from '../core/mesh/EditableMesh';

interface CustomNodePreview3DProps {
  mesh: SerializedEditableMesh | null;
  emptyLabel?: string;
}

export const CustomNodePreview3D: React.FC<CustomNodePreview3DProps> = ({
  mesh,
  emptyLabel = 'Ejecuta una prueba para previsualizar la geometría 3D generada.',
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const orbitRef = useRef({
    yaw: 0.72,
    pitch: 0.48,
    distance: 6.2,
    target: new THREE.Vector3(0, 0, 0.5),
  });
  const resetCameraFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'default',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(200, container.clientWidth || 320);
    const height = Math.max(160, container.clientHeight || 220);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x11141a, 1);

    container.replaceChildren(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 500);
    camera.up.set(0, 0, 1);

    // 3-point lighting matching LOOPA Viewport3D
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e2430, 0.75);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
    keyLight.position.set(5, -6, 8);
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    fillLight.position.set(-6, 5, 4);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.25);
    rimLight.position.set(0, 6, -4);
    scene.add(hemi, keyLight, fillLight, rimLight);

    const grid = new THREE.GridHelper(12, 12, 0x3b4252, 0x222733);
    grid.rotation.x = Math.PI / 2;
    scene.add(grid);

    const meshGroup = new THREE.Group();
    scene.add(meshGroup);

    if (mesh && mesh.vertices.length > 0 && mesh.faces.length > 0) {
      const editable = EditableMesh.fromJSON(mesh);
      const vertPosMap = new Map<string, [number, number, number]>();
      for (const v of editable.vertices) {
        vertPosMap.set(v.id, v.position);
      }

      const positions: number[] = [];
      for (const face of editable.faces) {
        if (face.vertexIds.length < 3) continue;
        const p0 = vertPosMap.get(face.vertexIds[0]);
        if (!p0) continue;
        for (let i = 1; i < face.vertexIds.length - 1; i++) {
          const p1 = vertPosMap.get(face.vertexIds[i]);
          const p2 = vertPosMap.get(face.vertexIds[i + 1]);
          if (!p1 || !p2) continue;
          positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
        }
      }

      if (positions.length > 0) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geom.computeVertexNormals();
        geom.computeBoundingBox();

        const solidMat = new THREE.MeshStandardMaterial({
          color: 0x7dd3fc,
          roughness: 0.42,
          metalness: 0.12,
          flatShading: true,
          side: THREE.DoubleSide,
        });
        const solidMesh = new THREE.Mesh(geom, solidMat);
        meshGroup.add(solidMesh);

        const edgeLines = new THREE.LineSegments(
          new THREE.EdgesGeometry(geom, 24),
          new THREE.LineBasicMaterial({ color: 0x164e63, transparent: true, opacity: 0.65 }),
        );
        meshGroup.add(edgeLines);

        if (geom.boundingBox) {
          const center = new THREE.Vector3();
          const size = new THREE.Vector3();
          geom.boundingBox.getCenter(center);
          geom.boundingBox.getSize(size);
          const radius = Math.max(0.8, size.length() * 0.5);
          orbitRef.current.target.copy(center);
          orbitRef.current.distance = Math.max(2.6, radius * 2.4);
        }
      }
    }

    const updateCameraAndRender = () => {
      const { yaw, pitch, distance, target } = orbitRef.current;
      const cosP = Math.cos(pitch);
      camera.position.set(
        target.x + distance * cosP * Math.cos(yaw),
        target.y - distance * cosP * Math.sin(yaw),
        target.z + distance * Math.sin(pitch),
      );
      camera.lookAt(target);
      renderer.render(scene, camera);
    };

    resetCameraFnRef.current = () => {
      orbitRef.current.yaw = 0.72;
      orbitRef.current.pitch = 0.48;
      updateCameraAndRender();
    };

    updateCameraAndRender();

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      updateCameraAndRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    let dragStart: { x: number; y: number; yaw: number; pitch: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      e.stopPropagation();
      dragStart = {
        x: e.clientX,
        y: e.clientY,
        yaw: orbitRef.current.yaw,
        pitch: orbitRef.current.pitch,
      };
      renderer.domElement.setPointerCapture?.(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragStart) return;
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      orbitRef.current.yaw = dragStart.yaw - dx * 0.01;
      orbitRef.current.pitch = Math.max(-1.45, Math.min(1.45, dragStart.pitch + dy * 0.01));
      updateCameraAndRender();
    };
    const onPointerUp = (e: PointerEvent) => {
      dragStart = null;
      renderer.domElement.releasePointerCapture?.(e.pointerId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY > 0 ? 1.1 : 0.9;
      orbitRef.current.distance = Math.max(1.2, Math.min(40, orbitRef.current.distance * factor));
      updateCameraAndRender();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (!rect || rect.width < 10 || rect.height < 10) return;
            camera.aspect = rect.width / rect.height;
            camera.updateProjectionMatrix();
            renderer.setSize(rect.width, rect.height);
            updateCameraAndRender();
          })
        : null;
    resizeObserver?.observe(container);

    return () => {
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
      renderer.dispose();
    };
  }, [mesh]);

  return (
    <div
      data-testid="custom-node-preview-3d"
      className="relative h-48 w-full overflow-hidden rounded-lg border border-[#2b303c] bg-[#11141a]"
    >
      {webglUnavailable ? (
        <div className="flex h-full items-center justify-center p-4 text-center text-[11px] text-[#94a3b8]">
          {mesh
            ? `Vista 3D simplificada: ${mesh.vertices.length} vértices · ${mesh.faces.length} caras`
            : emptyLabel}
        </div>
      ) : (
        <div ref={hostRef} className="h-full w-full touch-none" />
      )}

      {!mesh && !webglUnavailable && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#11141a]/70 p-4 text-center text-[11px] text-[#94a3b8]">
          {emptyLabel}
        </div>
      )}

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#11141a]/90 text-[11px] text-[#fde68a]">
          Contexto WebGL pausado… restaurando vista 3D.
        </div>
      )}

      <button
        type="button"
        title="Restablecer cámara de vista previa"
        onClick={() => resetCameraFnRef.current?.()}
        className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded border border-[#2f3440] bg-[#161920]/90 text-[#94a3b8] hover:border-[#38bdf8] hover:text-white"
      >
        <RotateCcw className="h-3 w-3" />
      </button>
    </div>
  );
};
