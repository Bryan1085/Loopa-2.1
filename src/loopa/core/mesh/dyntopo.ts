/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { EditableMesh, MeshFace, Vec2 } from './EditableMesh';
import { SculptDyntopoSettings, SculptSymmetryAxes } from '../project/types';
import { computeWorldSphereLocalBox, SculptMeshAccelerator } from './sculptAcceleration';

export interface DyntopoStepResult {
  modified: boolean;
  splitCount: number;
  collapseCount: number;
  hitBudgetLimit: boolean;
}

function getMirrorAxes(symmetry: SculptSymmetryAxes): [number, number, number][] {
  const xs = symmetry.x ? [1, -1] : [1];
  const ys = symmetry.y ? [1, -1] : [1];
  const zs = symmetry.z ? [1, -1] : [1];
  const out: [number, number, number][] = [];
  for (const sx of xs) {
    for (const sy of ys) {
      for (const sz of zs) {
        out.push([sx, sy, sz]);
      }
    }
  }
  return out;
}

function lerpUv(a: Vec2 | undefined, b: Vec2 | undefined): Vec2 | undefined {
  if (!a || !b) return undefined;
  return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
}

/**
 * Triangulates any quad/n-gon faces near the brush sphere so Dyntopo edge splits
 * and collapses maintain closed triangle topology without T-junctions.
 */
function ensureLocalFacesTriangulated(
  mesh: EditableMesh,
  candidateFaceIds: Set<string>,
  candidateEdgeIds: Set<string>,
): boolean {
  const toReplace: MeshFace[] = [];
  for (const fid of candidateFaceIds) {
    const face = mesh.getFace(fid);
    if (face && face.vertexIds.length > 3) {
      toReplace.push(face);
    }
  }
  if (toReplace.length === 0) return false;

  const replacements: Array<{
    vids: string[];
    matId?: string;
    uvs?: Vec2[];
  }> = [];

  for (const face of toReplace) {
    const tris = mesh.triangulateFaceLocalIndices(face);
    const hasFaceUvs =
      Array.isArray(face.uvs) && face.uvs.length === face.vertexIds.length;
    for (const [i0, i1, i2] of tris) {
      const vids = [face.vertexIds[i0], face.vertexIds[i1], face.vertexIds[i2]];
      const uvs: Vec2[] | undefined = hasFaceUvs
        ? [
            [face.uvs![i0][0], face.uvs![i0][1]],
            [face.uvs![i1][0], face.uvs![i1][1]],
            [face.uvs![i2][0], face.uvs![i2][1]],
          ]
        : undefined;
      replacements.push({ vids, matId: face.materialId, uvs });
    }
    mesh.unlinkFaceIncremental(face.id);
    candidateFaceIds.delete(face.id);
  }

  for (const item of replacements) {
    const created = mesh.addFace(item.vids, item.matId);
    if (created) {
      if (item.uvs) created.uvs = item.uvs;
      candidateFaceIds.add(created.id);
      for (const eid of mesh.getEdgesForFace(created.id)) {
        candidateEdgeIds.add(eid);
      }
    }
  }
  return true;
}

/**
 * Splits edge (v0, v1) incrementally in O(degree) by inserting midpoint vertex `vm`
 * and subdividing adjacent faces without scanning/rebuilding the whole mesh.
 */
function splitMeshEdgeIncremental(
  mesh: EditableMesh,
  edgeId: string,
  candidateEdgeIds: Set<string>,
): boolean {
  const edge = mesh.getEdge(edgeId);
  if (!edge) return false;
  const v0 = mesh.getVertex(edge.v0);
  const v1 = mesh.getVertex(edge.v1);
  if (!v0 || !v1) return false;

  const adjFaceIds = mesh.getFacesForEdge(edgeId);
  if (adjFaceIds.length === 0) return false;

  const mx = (v0.position[0] + v1.position[0]) * 0.5;
  const my = (v0.position[1] + v1.position[1]) * 0.5;
  const mz = (v0.position[2] + v1.position[2]) * 0.5;
  const vm = mesh.addVertex(mx, my, mz);
  if (v0.uv && v1.uv) {
    vm.uv = [(v0.uv[0] + v1.uv[0]) * 0.5, (v0.uv[1] + v1.uv[1]) * 0.5];
  }

  const wasSeam = Boolean(edge.isSeam);
  const facesToAdd: Array<{
    vids: string[];
    matId?: string;
    uvs?: Vec2[];
  }> = [];

  for (const fid of adjFaceIds) {
    const face = mesh.getFace(fid);
    if (!face) continue;
    const n = face.vertexIds.length;
    const hasUvs = Array.isArray(face.uvs) && face.uvs.length === n;

    let idxA = -1;
    let idxB = -1;
    for (let i = 0; i < n; i++) {
      const a = face.vertexIds[i];
      const b = face.vertexIds[(i + 1) % n];
      if ((a === edge.v0 && b === edge.v1) || (a === edge.v1 && b === edge.v0)) {
        idxA = i;
        idxB = (i + 1) % n;
        break;
      }
    }
    if (idxA === -1) continue;

    if (n === 3) {
      const idxC = (idxB + 1) % 3;
      const va = face.vertexIds[idxA];
      const vb = face.vertexIds[idxB];
      const vc = face.vertexIds[idxC];
      const uvA = hasUvs ? face.uvs![idxA] : undefined;
      const uvB = hasUvs ? face.uvs![idxB] : undefined;
      const uvC = hasUvs ? face.uvs![idxC] : undefined;
      const uvM = lerpUv(uvA, uvB);

      facesToAdd.push({
        vids: [va, vm.id, vc],
        matId: face.materialId,
        uvs: uvA && uvM && uvC ? [[uvA[0], uvA[1]], uvM, [uvC[0], uvC[1]]] : undefined,
      });
      facesToAdd.push({
        vids: [vm.id, vb, vc],
        matId: face.materialId,
        uvs: uvM && uvB && uvC ? [uvM, [uvB[0], uvB[1]], [uvC[0], uvC[1]]] : undefined,
      });
    } else {
      const nextVids: string[] = [];
      const nextUvs: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        nextVids.push(face.vertexIds[i]);
        if (hasUvs) nextUvs.push([face.uvs![i][0], face.uvs![i][1]]);
        if (i === idxA) {
          nextVids.push(vm.id);
          if (hasUvs) {
            const mUv = lerpUv(face.uvs![idxA], face.uvs![idxB]);
            if (mUv) nextUvs.push(mUv);
          }
        }
      }
      facesToAdd.push({
        vids: nextVids,
        matId: face.materialId,
        uvs: hasUvs && nextUvs.length === nextVids.length ? nextUvs : undefined,
      });
    }

    mesh.unlinkFaceIncremental(fid);
  }

  mesh.unlinkEdgeIncremental(edgeId);
  candidateEdgeIds.delete(edgeId);

  for (const item of facesToAdd) {
    const created = mesh.addFace(item.vids, item.matId);
    if (created) {
      if (item.uvs) created.uvs = item.uvs;
      for (const eid of mesh.getEdgesForFace(created.id)) {
        candidateEdgeIds.add(eid);
      }
    }
  }

  if (wasSeam) {
    const eA = mesh.findEdgeId(edge.v0, vm.id);
    const eB = mesh.findEdgeId(vm.id, edge.v1);
    if (eA) {
      const refA = mesh.getEdge(eA);
      if (refA) refA.isSeam = true;
    }
    if (eB) {
      const refB = mesh.getEdge(eB);
      if (refB) refB.isSeam = true;
    }
  }

  return true;
}

/**
 * Safely collapses a short manifold triangle edge in O(degree) by welding `v1` into `v0`
 * at their midpoint while maintaining exact topological link invariants.
 */
function tryCollapseMeshEdgeIncremental(
  mesh: EditableMesh,
  edgeId: string,
  candidateEdgeIds: Set<string>,
): boolean {
  const edge = mesh.getEdge(edgeId);
  if (!edge || edge.isSeam) return false;

  const v0 = mesh.getVertex(edge.v0);
  const v1 = mesh.getVertex(edge.v1);
  if (!v0 || !v1) return false;

  const adjFaces = mesh.getFacesForEdge(edgeId);
  if (adjFaces.length === 0 || adjFaces.length > 2) return false;

  const neighbors0 = new Set(mesh.getConnectedVertices(v0.id));
  const neighbors1 = new Set(mesh.getConnectedVertices(v1.id));
  let commonNeighbors = 0;
  for (const n of neighbors0) {
    if (n !== v1.id && neighbors1.has(n)) commonNeighbors++;
  }
  if (adjFaces.length === 2 && commonNeighbors !== 2) return false;
  if (adjFaces.length === 1 && commonNeighbors !== 1) return false;

  const v0Faces = mesh.getFacesForVertex(v0.id);
  const v1Faces = mesh.getFacesForVertex(v1.id);
  if (v0Faces.length + v1Faces.length < 3) return false;

  const adjFaceSet = new Set(adjFaces);
  const rewireFaces: Array<{
    vids: string[];
    matId?: string;
    uvs?: Vec2[];
  }> = [];

  for (const fid of v1Faces) {
    if (adjFaceSet.has(fid)) continue;
    const face = mesh.getFace(fid);
    if (!face || face.vertexIds.length !== 3) return false;
    if (face.vertexIds.includes(v0.id)) return false;
    const hasUvs = Array.isArray(face.uvs) && face.uvs.length === face.vertexIds.length;
    rewireFaces.push({
      vids: face.vertexIds.map((vid) => (vid === v1.id ? v0.id : vid)),
      matId: face.materialId,
      uvs: hasUvs ? face.uvs!.map((uv) => [uv[0], uv[1]] as Vec2) : undefined,
    });
  }

  // Move v0 to midpoint
  v0.position[0] = (v0.position[0] + v1.position[0]) * 0.5;
  v0.position[1] = (v0.position[1] + v1.position[1]) * 0.5;
  v0.position[2] = (v0.position[2] + v1.position[2]) * 0.5;
  if (v0.uv && v1.uv) {
    v0.uv = [(v0.uv[0] + v1.uv[0]) * 0.5, (v0.uv[1] + v1.uv[1]) * 0.5];
  }

  // Unlink all faces incident to v1, remove all edges incident to v1, remove v1
  for (const fid of v1Faces) {
    mesh.unlinkFaceIncremental(fid);
  }
  const v1Edges = mesh.getEdgesForVertex(v1.id);
  for (const eid of v1Edges) {
    mesh.unlinkEdgeIncremental(eid);
    candidateEdgeIds.delete(eid);
  }
  mesh.unlinkVertexIncremental(v1.id);

  for (const item of rewireFaces) {
    const created = mesh.addFace(item.vids, item.matId);
    if (created) {
      if (item.uvs) created.uvs = item.uvs;
      for (const eid of mesh.getEdgesForFace(created.id)) {
        candidateEdgeIds.add(eid);
      }
    }
  }

  return true;
}

/**
 * Performs local Dynamic Topology (Dyntopo) subdivision & optional collapse around a sculpt brush hit.
 * Uses BVH local spatial pruning and incremental topology updates so high-density meshes stay fast.
 */
export function applyDyntopoAroundWorldPoint(params: {
  mesh: EditableMesh;
  matrixWorld: THREE.Matrix4;
  matrixWorldInv: THREE.Matrix4;
  worldHit: THREE.Vector3;
  brushRadius: number;
  symmetry: SculptSymmetryAxes;
  dyntopo: SculptDyntopoSettings;
  maxFaces: number;
  accelerator?: SculptMeshAccelerator | null;
}): DyntopoStepResult {
  const {
    mesh,
    matrixWorld,
    matrixWorldInv,
    worldHit,
    brushRadius,
    symmetry,
    dyntopo,
    maxFaces,
    accelerator,
  } = params;
  if (!dyntopo.enabled) {
    return { modified: false, splitCount: 0, collapseCount: 0, hitBudgetLimit: false };
  }

  const detailSize = Math.max(0.015, Math.min(2.0, dyntopo.detailSize));
  const splitThreshold = detailSize * 1.35;
  const collapseThreshold = detailSize * 0.42;
  const effectRadius = Math.max(detailSize * 1.5, brushRadius * 1.08);
  const effectRadiusSq = effectRadius * effectRadius;

  const localHit = worldHit.clone().applyMatrix4(matrixWorldInv);
  const axes = getMirrorAxes(symmetry);
  const mirrorCenters = axes.map(([sx, sy, sz]) =>
    new THREE.Vector3(localHit.x * sx, localHit.y * sy, localHit.z * sz).applyMatrix4(
      matrixWorld,
    ),
  );

  const p0World = new THREE.Vector3();
  const p1World = new THREE.Vector3();
  const midWorld = new THREE.Vector3();

  // 1. Collect candidate local faces and edges within brush influence (BVH-accelerated when available)
  const localFaceIds = new Set<string>();
  const candidateEdgeIds = new Set<string>();
  if (accelerator && accelerator.vertexCount === mesh.vertices.length) {
    const mInvEl = matrixWorldInv.elements;
    const searchRadius = effectRadius + splitThreshold * 2.2;
    const boxIndices = accelerator.queryIndicesScratch;
    for (let m = 0; m < axes.length; m++) {
      const [sx, sy, sz] = axes[m];
      const [minX, minY, minZ, maxX, maxY, maxZ] = computeWorldSphereLocalBox(
        localHit.x * sx,
        localHit.y * sy,
        localHit.z * sz,
        searchRadius,
        mInvEl,
      );
      const count = accelerator.vertexBvh.queryLocalBox(
        minX,
        minY,
        minZ,
        maxX,
        maxY,
        maxZ,
        accelerator.positions,
        boxIndices,
      );
      const center = mirrorCenters[m];
      for (let i = 0; i < count; i++) {
        const v = mesh.vertices[boxIndices[i]];
        if (!v) continue;
        p0World.set(v.position[0], v.position[1], v.position[2]).applyMatrix4(matrixWorld);
        const dSq = p0World.distanceToSquared(center);
        if (dSq <= effectRadiusSq) {
          for (const fid of mesh.getFacesForVertex(v.id)) {
            localFaceIds.add(fid);
          }
        }
        for (const eid of mesh.getEdgesForVertex(v.id)) {
          candidateEdgeIds.add(eid);
        }
      }
    }
  } else {
    for (const v of mesh.vertices) {
      p0World.set(v.position[0], v.position[1], v.position[2]).applyMatrix4(matrixWorld);
      for (const center of mirrorCenters) {
        if (p0World.distanceToSquared(center) <= effectRadiusSq) {
          for (const fid of mesh.getFacesForVertex(v.id)) {
            localFaceIds.add(fid);
          }
          for (const eid of mesh.getEdgesForVertex(v.id)) {
            candidateEdgeIds.add(eid);
          }
          break;
        }
      }
    }
  }

  let modified = ensureLocalFacesTriangulated(mesh, localFaceIds, candidateEdgeIds);
  let splitCount = 0;
  let collapseCount = 0;
  let hitBudgetLimit = mesh.faces.length >= maxFaces;

  // 2. Local adaptive subdivision along longest candidate edges within brush radius
  if (dyntopo.subdivide && !hitBudgetLimit && candidateEdgeIds.size > 0) {
    const maxSplitsPerStep = 28;
    for (let iter = 0; iter < maxSplitsPerStep; iter++) {
      if (mesh.getStats().faces + 2 > maxFaces) {
        hitBudgetLimit = true;
        break;
      }
      let bestEdgeId: string | null = null;
      let bestLen = splitThreshold;

      for (const edgeId of candidateEdgeIds) {
        const edge = mesh.getEdge(edgeId);
        if (!edge) continue;
        const va = mesh.getVertex(edge.v0);
        const vb = mesh.getVertex(edge.v1);
        if (!va || !vb) continue;
        p0World.set(va.position[0], va.position[1], va.position[2]).applyMatrix4(matrixWorld);
        p1World.set(vb.position[0], vb.position[1], vb.position[2]).applyMatrix4(matrixWorld);
        const len = p0World.distanceTo(p1World);
        if (len <= bestLen) continue;

        midWorld.addVectors(p0World, p1World).multiplyScalar(0.5);
        let inBrush = false;
        for (let c = 0; c < mirrorCenters.length; c++) {
          const center = mirrorCenters[c];
          if (
            midWorld.distanceToSquared(center) <= effectRadiusSq ||
            p0World.distanceToSquared(center) <= effectRadiusSq ||
            p1World.distanceToSquared(center) <= effectRadiusSq
          ) {
            inBrush = true;
            break;
          }
        }
        if (inBrush) {
          bestLen = len;
          bestEdgeId = edge.id;
        }
      }

      if (!bestEdgeId) break;
      if (splitMeshEdgeIncremental(mesh, bestEdgeId, candidateEdgeIds)) {
        splitCount++;
        modified = true;
      } else {
        break;
      }
    }
  }

  // 3. Optional local edge collapse for over-dense slivers
  if (dyntopo.collapse && collapseThreshold > 1e-4 && candidateEdgeIds.size > 0) {
    const maxCollapsesPerStep = 14;
    for (let iter = 0; iter < maxCollapsesPerStep; iter++) {
      let shortestEdgeId: string | null = null;
      let shortestLen = collapseThreshold;

      for (const edgeId of candidateEdgeIds) {
        const edge = mesh.getEdge(edgeId);
        if (!edge || edge.isSeam) continue;
        const va = mesh.getVertex(edge.v0);
        const vb = mesh.getVertex(edge.v1);
        if (!va || !vb) continue;
        p0World.set(va.position[0], va.position[1], va.position[2]).applyMatrix4(matrixWorld);
        p1World.set(vb.position[0], vb.position[1], vb.position[2]).applyMatrix4(matrixWorld);
        const len = p0World.distanceTo(p1World);
        if (len >= shortestLen) continue;

        midWorld.addVectors(p0World, p1World).multiplyScalar(0.5);
        let inBrush = false;
        for (let c = 0; c < mirrorCenters.length; c++) {
          if (midWorld.distanceToSquared(mirrorCenters[c]) <= effectRadiusSq) {
            inBrush = true;
            break;
          }
        }
        if (inBrush) {
          shortestLen = len;
          shortestEdgeId = edge.id;
        }
      }

      if (!shortestEdgeId) break;
      if (tryCollapseMeshEdgeIncremental(mesh, shortestEdgeId, candidateEdgeIds)) {
        collapseCount++;
        modified = true;
      } else {
        break;
      }
    }
  }

  if (modified) {
    mesh.compactIncrementalDeletions();
    mesh.clearCustomNormals();
  }
  return { modified, splitCount, collapseCount, hitBudgetLimit };
}
