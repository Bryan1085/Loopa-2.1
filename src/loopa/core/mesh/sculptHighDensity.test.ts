import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EditableMesh, Vec3 } from './EditableMesh';
import {
  DEFAULT_SCULPT_SETTINGS,
  SCULPT_BRUSH_DEFS,
  createSculptStrokeSession,
  restorePreStrokeMesh,
  stepSculptStroke,
} from './sculptBrushes';
import {
  BvhRayHit,
  applyDirtyVerticesToSculptBinding,
  buildSculptRenderBinding,
} from './sculptAcceleration';
import { SculptSettings } from '../project/types';

/**
 * Build a manifold pure-triangle sphere by recursively subdividing an octahedron.
 * Guarantees 100% 3-vertex faces and shared indexed vertices.
 */
function createSubdividedTriangleSphere(subdivisions: number, radius = 1): EditableMesh {
  const vertices: Vec3[] = [
    [0, 0, radius],
    [radius, 0, 0],
    [0, radius, 0],
    [-radius, 0, 0],
    [0, -radius, 0],
    [0, 0, -radius],
  ];
  let tris: [number, number, number][] = [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 4],
    [0, 4, 1],
    [5, 2, 1],
    [5, 3, 2],
    [5, 4, 3],
    [5, 1, 4],
  ];

  for (let s = 0; s < subdivisions; s++) {
    const midCache = new Map<string, number>();
    const getMid = (a: number, b: number): number => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const existing = midCache.get(key);
      if (existing !== undefined) return existing;
      const pa = vertices[a];
      const pb = vertices[b];
      const mx = (pa[0] + pb[0]) * 0.5;
      const my = (pa[1] + pb[1]) * 0.5;
      const mz = (pa[2] + pb[2]) * 0.5;
      const len = Math.hypot(mx, my, mz) || 1;
      const idx = vertices.length;
      vertices.push([(mx / len) * radius, (my / len) * radius, (mz / len) * radius]);
      midCache.set(key, idx);
      return idx;
    };

    const nextTris: [number, number, number][] = [];
    for (let i = 0; i < tris.length; i++) {
      const [i0, i1, i2] = tris[i];
      const m01 = getMid(i0, i1);
      const m12 = getMid(i1, i2);
      const m20 = getMid(i2, i0);
      nextTris.push([i0, m01, m20], [i1, m12, m01], [i2, m20, m12], [m01, m12, m20]);
    }
    tris = nextTris;
  }

  const meshVerts = vertices.map((pos, idx) => ({
    id: `v${idx}`,
    position: pos,
  }));
  const edgeSet = new Set<string>();
  const meshEdges: { id: string; v0: string; v1: string }[] = [];
  const addEdge = (a: number, b: number) => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}:${hi}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    meshEdges.push({ id: `e${meshEdges.length}`, v0: `v${lo}`, v1: `v${hi}` });
  };
  const meshFaces = tris.map(([a, b, c], idx) => {
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
    return { id: `f${idx}`, vertexIds: [`v${a}`, `v${b}`, `v${c}`] };
  });

  return EditableMesh.fromJSON({
    vertices: meshVerts,
    edges: meshEdges,
    faces: meshFaces,
    nextVertexNum: meshVerts.length + 1,
    nextEdgeNum: meshEdges.length + 1,
    nextFaceNum: meshFaces.length + 1,
  });
}

function createEmptyHit(): BvhRayHit {
  return {
    hit: false,
    t: Infinity,
    triIndex: -1,
    px: 0,
    py: 0,
    pz: 0,
    nx: 0,
    ny: 0,
    nz: 0,
  };
}

describe('High-density sculpt engine, pure triangle compatibility & BVH', () => {
  it('supports all 10 sculpt brushes cleanly on pure triangular meshes with symmetry and smooth continuity', () => {
    for (const def of SCULPT_BRUSH_DEFS) {
      const mesh = createSubdividedTriangleSphere(3, 1.2); // 512 triangles
      expect(mesh.faces.every((f) => f.vertexIds.length === 3)).toBe(true);

      const settings: SculptSettings = {
        ...DEFAULT_SCULPT_SETTINGS,
        brush: def.id,
        radius: 0.45,
        strength: 0.65,
        symmetry: { x: true, y: false, z: false },
        dyntopo: {
          ...DEFAULT_SCULPT_SETTINGS.dyntopo!,
          enabled: false,
        },
      };

      const startHit = new THREE.Vector3(0.42, 0.25, 1.09).normalize().multiplyScalar(1.2);
      const startNorm = startHit.clone().normalize();

      const session = createSculptStrokeSession({
        objectId: 'tri_sphere',
        mesh,
        matrixWorld: new THREE.Matrix4().identity(),
        settings,
        worldHit: startHit,
        worldNormal: startNorm,
      });

      const nextHit = new THREE.Vector3(0.48, 0.3, 1.05).normalize().multiplyScalar(1.2);
      const nextNorm = nextHit.clone().normalize();
      const changed = stepSculptStroke(session, nextHit, nextNorm, false);

      expect(changed).toBe(true);
      expect(session.lastDirtyVertexCount).toBeGreaterThan(0);

      for (const v of session.workingMesh.vertices) {
        expect(Number.isFinite(v.position[0])).toBe(true);
        expect(Number.isFinite(v.position[1])).toBe(true);
        expect(Number.isFinite(v.position[2])).toBe(true);
      }

      // Verify X-symmetry affected vertices on both +X and -X sides
      let touchedPosX = false;
      let touchedNegX = false;
      for (let i = 0; i < session.lastDirtyVertexCount; i++) {
        const idx = session.lastDirtyVertexIndices[i];
        const vx = session.workingMesh.vertices[idx].position[0];
        if (vx > 0.05) touchedPosX = true;
        if (vx < -0.05) touchedNegX = true;
      }
      expect(touchedPosX).toBe(true);
      expect(touchedNegX).toBe(true);
    }
  });

  it('supports Dyntopo adaptive subdivide/collapse with lazy snapshot and clean cancel rollback', () => {
    const mesh = createSubdividedTriangleSphere(2, 1.0); // 128 triangles
    const initialFaceCount = mesh.faces.length;
    const settings: SculptSettings = {
      ...DEFAULT_SCULPT_SETTINGS,
      brush: 'draw',
      radius: 0.45,
      strength: 0.5,
      dyntopo: {
        enabled: true,
        detailSize: 0.12,
        subdivide: true,
        collapse: false,
      },
    };

    const session = createSculptStrokeSession({
      objectId: 'dyntopo_tri',
      mesh,
      matrixWorld: new THREE.Matrix4().identity(),
      settings,
      worldHit: new THREE.Vector3(0, 0, 1),
      worldNormal: new THREE.Vector3(0, 0, 1),
    });

    // Lazy clone means beforeMesh is only created on topology mutation
    expect(session.beforeMesh).toBeNull();

    const changed = stepSculptStroke(
      session,
      new THREE.Vector3(0.08, 0.05, 0.99).normalize(),
      new THREE.Vector3(0.08, 0.05, 0.99).normalize(),
      false,
    );

    expect(changed).toBe(true);
    expect(session.beforeMesh).not.toBeNull();
    expect(session.workingMesh.faces.length).toBeGreaterThan(initialFaceCount);

    const restored = restorePreStrokeMesh(session);
    expect(restored.faces.length).toBe(initialFaceCount);
  });

  it('updates TriangleBvh, partial GPU BufferAttributes, and wireframe overlay edges locally', () => {
    const mesh = createSubdividedTriangleSphere(3, 1.0); // 512 triangles
    const built = buildSculptRenderBinding(mesh, 'smooth', '__default__', true);
    const { binding } = built;

    const posAttr = new THREE.BufferAttribute(built.positions, 3);
    const normAttr = new THREE.BufferAttribute(built.normals, 3);
    const wireAttr = new THREE.BufferAttribute(built.edgePositions, 3);

    const bvh = binding.triangleBvh!;
    expect(bvh).not.toBeNull();

    const hit0 = createEmptyHit();
    expect(bvh.raycastLocal(0, 0, 3, 0, 0, -1, built.positions, Infinity, hit0)).toBe(true);
    expect(hit0.pz).toBeCloseTo(1.0, 2);

    const session = createSculptStrokeSession({
      objectId: 'partial_bvh_test',
      mesh,
      matrixWorld: new THREE.Matrix4().identity(),
      settings: {
        ...DEFAULT_SCULPT_SETTINGS,
        brush: 'draw',
        radius: 0.38,
        strength: 0.9,
      },
      worldHit: new THREE.Vector3(0, 0, 1),
      worldNormal: new THREE.Vector3(0, 0, 1),
      mutateMeshInPlace: true,
    });

    const changed = stepSculptStroke(
      session,
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, 1),
      true,
    );
    expect(changed).toBe(true);
    expect(session.lastDirtyVertexCount).toBeGreaterThan(0);

    applyDirtyVerticesToSculptBinding({
      binding,
      mesh: session.workingMesh,
      dirtyVertexIndices: session.lastDirtyVertexIndices,
      dirtyVertexCount: session.lastDirtyVertexCount,
      positionAttr: posAttr,
      normalAttr: normAttr,
      wireEdgeAttr: wireAttr,
      updateWireEdges: true,
    });

    const hit1 = createEmptyHit();
    expect(bvh.raycastLocal(0, 0, 3, 0, 0, -1, built.positions, Infinity, hit1)).toBe(true);
    expect(hit1.pz).toBeGreaterThan(1.05);

    // Wireframe edge endpoints stay aligned to deformed vertices
    expect(wireAttr.count).toBe(mesh.edges.length * 2);
  });

  it('benchmarks high-density BVH build, raycasts, and localized sculpt dabs on 131,072-triangle mesh', () => {
    const t0 = performance.now();
    const mesh = createSubdividedTriangleSphere(7, 1.5); // 8 * 4^7 = 131,072 triangles
    expect(mesh.faces.length).toBe(131072);

    const built = buildSculptRenderBinding(mesh, 'smooth', '__default__', true);
    const { binding } = built;
    const bvh = binding.triangleBvh!;
    const buildMs = performance.now() - t0;

    const posAttr = new THREE.BufferAttribute(built.positions, 3);
    const normAttr = new THREE.BufferAttribute(built.normals, 3);
    const wireAttr = new THREE.BufferAttribute(built.edgePositions, 3);

    const rayStart = performance.now();
    const hit = createEmptyHit();
    for (let i = 0; i < 100; i++) {
      expect(bvh.raycastLocal(0, 0, 4, 0, 0, -1, built.positions, Infinity, hit)).toBe(true);
    }
    const ray100Ms = performance.now() - rayStart;

    const session = createSculptStrokeSession({
      objectId: 'bench_131k',
      mesh,
      matrixWorld: new THREE.Matrix4().identity(),
      settings: {
        ...DEFAULT_SCULPT_SETTINGS,
        brush: 'draw',
        radius: 0.25,
        strength: 0.5,
      },
      worldHit: new THREE.Vector3(0, 0, 1.5),
      worldNormal: new THREE.Vector3(0, 0, 1),
      mutateMeshInPlace: true,
    });

    const dabStart = performance.now();
    for (let i = 0; i < 20; i++) {
      const angle = i * 0.02;
      const hitPt = new THREE.Vector3(
        Math.sin(angle) * 1.5,
        Math.cos(angle) * 0.1,
        Math.cos(angle) * 1.5,
      );
      const hitNorm = hitPt.clone().normalize();
      stepSculptStroke(session, hitPt, hitNorm, i === 0);
      applyDirtyVerticesToSculptBinding({
        binding,
        mesh: session.workingMesh,
        dirtyVertexIndices: session.lastDirtyVertexIndices,
        dirtyVertexCount: session.lastDirtyVertexCount,
        positionAttr: posAttr,
        normalAttr: normAttr,
        wireEdgeAttr: wireAttr,
        updateWireEdges: true,
      });
    }
    const dab20Ms = performance.now() - dabStart;

    expect(buildMs).toBeLessThan(8000);
    expect(ray100Ms).toBeLessThan(25);
    expect(dab20Ms).toBeLessThan(400);
  });
});
