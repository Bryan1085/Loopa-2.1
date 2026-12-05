/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { EditableMesh, Vec3 } from './EditableMesh';
import { SculptBrushType, SculptSettings, SculptSymmetryAxes } from '../project/types';
import { applyDyntopoAroundWorldPoint } from './dyntopo';
import {
  computeWorldSphereLocalBox,
  SculptMeshAccelerator,
} from './sculptAcceleration';

export interface SculptBrushDescriptor {
  id: SculptBrushType;
  label: string;
  shortLabel: string;
  description: string;
  accentColor: string;
}

export const SCULPT_BRUSH_DEFS: SculptBrushDescriptor[] = [
  {
    id: 'draw',
    label: 'Draw (Dibujar)',
    shortLabel: 'Draw',
    description: 'Eleva o hunde la superficie suavemente siguiendo la normal.',
    accentColor: '#5ecd6e',
  },
  {
    id: 'smooth',
    label: 'Smooth (Suavizar)',
    shortLabel: 'Smooth',
    description: 'Relaja y suaviza irregularidades promediando vértices vecinos.',
    accentColor: '#38bdf8',
  },
  {
    id: 'grab',
    label: 'Grab (Agarrar)',
    shortLabel: 'Grab',
    description: 'Arrastra y deforma zonas de la malla libremente en el espacio.',
    accentColor: '#f59e0b',
  },
  {
    id: 'clay',
    label: 'Clay (Arcilla)',
    shortLabel: 'Clay',
    description: 'Rellena cavidades y añade volumen nivelado hacia un plano.',
    accentColor: '#fb7185',
  },
  {
    id: 'inflate',
    label: 'Inflate (Inflar)',
    shortLabel: 'Inflate',
    description: 'Expande o contrae cada vértice a lo largo de su normal propia.',
    accentColor: '#a78bfa',
  },
  {
    id: 'crease',
    label: 'Crease (Pliegue)',
    shortLabel: 'Crease',
    description: 'Marca surcos profundos y pellizca bordes hacia el centro.',
    accentColor: '#f43f5e',
  },
  {
    id: 'flatten',
    label: 'Flatten (Aplanar)',
    shortLabel: 'Flatten',
    description: 'Nivela la geometría proyectándola sobre el plano tangente.',
    accentColor: '#2dd4bf',
  },
  {
    id: 'pinch',
    label: 'Pinch (Pellizcar)',
    shortLabel: 'Pinch',
    description: 'Atrae vértices tangencialmente para afilar aristas y pliegues.',
    accentColor: '#fbbf24',
  },
  {
    id: 'draw_sharp',
    label: 'Draw Sharp (Trazo afilado)',
    shortLabel: 'Sharp',
    description: 'Esculpe crestas o hendiduras estrechas de perfil marcado.',
    accentColor: '#818cf8',
  },
  {
    id: 'clay_strips',
    label: 'Clay Strips (Tiras)',
    shortLabel: 'Strips',
    description: 'Deposita bandas planas de arcilla siguiendo la dirección del trazo.',
    accentColor: '#fb923c',
  },
];

export const DEFAULT_SCULPT_SETTINGS: SculptSettings = {
  brush: 'draw',
  radius: 0.45,
  strength: 0.45,
  invert: false,
  symmetry: { x: false, y: false, z: false },
  strokeSmoothing: 0.35,
  dyntopo: {
    enabled: false,
    detailSize: 0.14,
    subdivide: true,
    collapse: true,
  },
};

interface GrabCapturedVertex {
  vertexIndex: number;
  weight: number;
  sx: number;
  sy: number;
  sz: number;
  initX: number;
  initY: number;
  initZ: number;
}

export interface SculptStrokeSession {
  objectId: string;
  /** Lazy backup: null until first Dyntopo topology mutation; non-dyntopo strokes restore via `originalPositions`. */
  beforeMesh: EditableMesh | null;
  workingMesh: EditableMesh;
  accelerator: SculptMeshAccelerator;
  settings: SculptSettings;
  matrixWorld: THREE.Matrix4;
  matrixWorldInv: THREE.Matrix4;
  normalMatInv: THREE.Matrix3;
  normalMatWorld: THREE.Matrix3;
  lastWorldHit: THREE.Vector3;
  lastWorldNormal: THREE.Vector3;
  grabStartWorldHit: THREE.Vector3;
  grabCaptured: GrabCapturedVertex[];
  /** Sparse backup of original local vertex positions for O(k) cancel rollback when topology didn't change. */
  originalPositions: Map<number, Vec3>;
  hasModified: boolean;
  topologyModified: boolean;
  maxFaces: number;
  dyntopoBudgetReached: boolean;
  /** Dirty vertex indices modified in the latest `stepSculptStroke` call (for O(k) partial GPU updates). */
  lastDirtyVertexIndices: Int32Array;
  lastDirtyVertexCount: number;
  lastDyntopoModified: boolean;
}

// Module-level reusable scratch vectors/matrices (zero per-dab GC allocations)
const _localHitBase = new THREE.Vector3();
const _originLocal = new THREE.Vector3();
const _dirTipLocal = new THREE.Vector3();
const _localStrokeDirBase = new THREE.Vector3();
const _localNormalBase = new THREE.Vector3();
const _tmpWorldDelta = new THREE.Vector3();
const _tmpLocalTip = new THREE.Vector3();
const _tmpLocalDelta = new THREE.Vector3();
const _tmpTargetHit = new THREE.Vector3();
const _tmpTargetNorm = new THREE.Vector3();
const _tmpMoveVec = new THREE.Vector3();
const _tmpMoveDir = new THREE.Vector3();
const _tmpStepPt = new THREE.Vector3();
const _tmpStepNorm = new THREE.Vector3();
const _tmpMirHitL = new THREE.Vector3();
const _tmpMirHitW = new THREE.Vector3();
const _tmpMirNormL = new THREE.Vector3();
const _tmpMirDirL = new THREE.Vector3();
const _tmpMirSideL = new THREE.Vector3();
const _tmpWorldNormEnd = new THREE.Vector3();
const _tmpWorldNormDir = new THREE.Vector3();

function getSymmetryCombinations(sym: SculptSymmetryAxes): [number, number, number][] {
  const xs = sym.x ? [1, -1] : [1];
  const ys = sym.y ? [1, -1] : [1];
  const zs = sym.z ? [1, -1] : [1];
  const combos: [number, number, number][] = [];
  for (const sx of xs) {
    for (const sy of ys) {
      for (const sz of zs) {
        combos.push([sx, sy, sz]);
      }
    }
  }
  return combos;
}

function smoothFalloff(dist: number, radius: number): number {
  if (dist >= radius || radius <= 1e-6) return 0;
  const t = dist / radius;
  const inv = 1 - t * t;
  return inv * inv;
}

function sharpFalloff(dist: number, radius: number): number {
  if (dist >= radius || radius <= 1e-6) return 0;
  const t = 1 - dist / radius;
  return Math.pow(t, 2.6);
}

/**
 * Restores `session.workingMesh` to its exact pre-stroke state without requiring a full-mesh upfront clone.
 */
export function restorePreStrokeMesh(session: SculptStrokeSession): EditableMesh {
  if (session.beforeMesh) {
    return session.beforeMesh.clone();
  }
  const mesh = session.workingMesh;
  for (const [vi, pos] of session.originalPositions.entries()) {
    const v = mesh.vertices[vi];
    if (v) {
      v.position[0] = pos[0];
      v.position[1] = pos[1];
      v.position[2] = pos[2];
    }
  }
  return mesh;
}

export function createSculptStrokeSession(params: {
  objectId: string;
  mesh: EditableMesh;
  matrixWorld: THREE.Matrix4;
  settings: SculptSettings;
  worldHit: THREE.Vector3;
  worldNormal: THREE.Vector3;
  maxFaces?: number;
  mutateMeshInPlace?: boolean;
}): SculptStrokeSession {
  // When ViewportEngine owns baseEditableMesh and passes mutateMeshInPlace=true, zero upfront clones happen!
  // Otherwise (unit tests or isolated callers), clone once into workingMesh so caller's input stays untouched.
  const workingMesh = params.mutateMeshInPlace ? params.mesh : params.mesh.clone();
  const accelerator = new SculptMeshAccelerator(workingMesh);
  const matrixWorld = params.matrixWorld.clone();
  const matrixWorldInv = new THREE.Matrix4().copy(matrixWorld).invert();
  const normalMatInv = new THREE.Matrix3().setFromMatrix4(matrixWorldInv).transpose();
  const normalMatWorld = new THREE.Matrix3().setFromMatrix4(matrixWorld).transpose().invert();

  const grabCaptured: GrabCapturedVertex[] = [];
  if (params.settings.brush === 'grab') {
    const localHit = _localHitBase.copy(params.worldHit).applyMatrix4(matrixWorldInv);
    const combos = getSymmetryCombinations(params.settings.symmetry);
    const r = Math.max(0.02, params.settings.radius);
    const rSq = r * r;
    const mw = matrixWorld.elements;
    const mInv = matrixWorldInv.elements;

    // Collect candidate vertices per mirror center via VertexBvh, deduplicating best symmetry weight
    const bestWeights = new Map<
      number,
      { w: number; sx: number; sy: number; sz: number }
    >();
    const outIdx = accelerator.queryIndicesScratch;
    const outDist = accelerator.queryDistScratch;

    for (let c = 0; c < combos.length; c++) {
      const [sx, sy, sz] = combos[c];
      const lhx = localHit.x * sx;
      const lhy = localHit.y * sy;
      const lhz = localHit.z * sz;
      const whx = mw[0] * lhx + mw[4] * lhy + mw[8] * lhz + mw[12];
      const why = mw[1] * lhx + mw[5] * lhy + mw[9] * lhz + mw[13];
      const whz = mw[2] * lhx + mw[6] * lhy + mw[10] * lhz + mw[14];
      const [minX, minY, minZ, maxX, maxY, maxZ] = computeWorldSphereLocalBox(
        lhx,
        lhy,
        lhz,
        r,
        mInv,
      );
      const hitCount = accelerator.vertexBvh.queryWorldSphere(
        minX,
        minY,
        minZ,
        maxX,
        maxY,
        maxZ,
        whx,
        why,
        whz,
        rSq,
        mw,
        accelerator.positions,
        outIdx,
        outDist,
      );
      for (let i = 0; i < hitCount; i++) {
        const vi = outIdx[i];
        const w = smoothFalloff(outDist[i], r);
        if (w <= 1e-5) continue;
        const prev = bestWeights.get(vi);
        if (!prev || w > prev.w) {
          bestWeights.set(vi, { w, sx, sy, sz });
        }
      }
    }

    for (const [vi, info] of bestWeights.entries()) {
      const p = vi * 3;
      grabCaptured.push({
        vertexIndex: vi,
        weight: info.w,
        sx: info.sx,
        sy: info.sy,
        sz: info.sz,
        initX: accelerator.positions[p],
        initY: accelerator.positions[p + 1],
        initZ: accelerator.positions[p + 2],
      });
    }
  }

  return {
    objectId: params.objectId,
    beforeMesh: null,
    workingMesh,
    accelerator,
    settings: {
      ...params.settings,
      symmetry: { ...params.settings.symmetry },
      dyntopo: params.settings.dyntopo
        ? { ...params.settings.dyntopo }
        : { ...DEFAULT_SCULPT_SETTINGS.dyntopo! },
    },
    matrixWorld,
    matrixWorldInv,
    normalMatInv,
    normalMatWorld,
    lastWorldHit: params.worldHit.clone(),
    lastWorldNormal: params.worldNormal.clone().normalize(),
    grabStartWorldHit: params.worldHit.clone(),
    grabCaptured,
    originalPositions: new Map<number, Vec3>(),
    hasModified: false,
    topologyModified: false,
    maxFaces: params.maxFaces ?? 1_500_000,
    dyntopoBudgetReached: false,
    lastDirtyVertexIndices: new Int32Array(Math.max(64, grabCaptured.length)),
    lastDirtyVertexCount: 0,
    lastDyntopoModified: false,
  };
}

function recordDirtyIndices(session: SculptStrokeSession, indices: Int32Array | number[], count: number): void {
  if (session.lastDirtyVertexIndices.length < count) {
    session.lastDirtyVertexIndices = new Int32Array(Math.max(count, session.lastDirtyVertexIndices.length * 2));
  }
  for (let i = 0; i < count; i++) {
    session.lastDirtyVertexIndices[i] = indices[i];
  }
  session.lastDirtyVertexCount = count;
}

function applyGrabMove(
  session: SculptStrokeSession,
  worldPoint: THREE.Vector3,
): boolean {
  const captured = session.grabCaptured;
  const count = captured.length;
  if (count === 0) {
    session.lastDirtyVertexCount = 0;
    return false;
  }

  _tmpWorldDelta.subVectors(worldPoint, session.grabStartWorldHit);
  _originLocal.set(0, 0, 0).applyMatrix4(session.matrixWorldInv);
  _tmpLocalTip.copy(_tmpWorldDelta).applyMatrix4(session.matrixWorldInv);
  _tmpLocalDelta.subVectors(_tmpLocalTip, _originLocal);

  const ldx = _tmpLocalDelta.x;
  const ldy = _tmpLocalDelta.y;
  const ldz = _tmpLocalDelta.z;
  const strengthScale = Math.min(1, 0.35 + session.settings.strength * 0.65);

  const { accelerator, workingMesh, originalPositions } = session;
  const verts = workingMesh.vertices;
  const posBuf = accelerator.positions;
  const backupNeeded = session.beforeMesh === null;

  if (session.lastDirtyVertexIndices.length < count) {
    session.lastDirtyVertexIndices = new Int32Array(count);
  }

  for (let i = 0; i < count; i++) {
    const item = captured[i];
    const vi = item.vertexIndex;
    const v = verts[vi];
    if (!v) continue;
    if (backupNeeded && !originalPositions.has(vi)) {
      originalPositions.set(vi, [item.initX, item.initY, item.initZ]);
    }
    const f = item.weight * strengthScale;
    const nx = item.initX + ldx * item.sx * f;
    const ny = item.initY + ldy * item.sy * f;
    const nz = item.initZ + ldz * item.sz * f;
    v.position[0] = nx;
    v.position[1] = ny;
    v.position[2] = nz;
    const p = vi * 3;
    posBuf[p] = nx;
    posBuf[p + 1] = ny;
    posBuf[p + 2] = nz;
    session.lastDirtyVertexIndices[i] = vi;
  }

  session.lastDirtyVertexCount = count;
  session.lastDyntopoModified = false;
  accelerator.commitDirtyVerticesAndRefit(session.lastDirtyVertexIndices, count, true);
  session.hasModified = true;
  session.lastWorldHit.copy(worldPoint);
  return true;
}

function applySurfaceDab(
  session: SculptStrokeSession,
  dabWorldHit: THREE.Vector3,
  dabWorldNormal: THREE.Vector3,
  dabWorldDir: THREE.Vector3,
  dirtyOutIndices: number[],
): { changed: boolean; dyntopoModified: boolean } {
  const { workingMesh, settings, matrixWorld, matrixWorldInv, normalMatInv, normalMatWorld } =
    session;
  let dyntopoModified = false;

  if (settings.dyntopo?.enabled && settings.brush !== 'grab') {
    if (!session.beforeMesh) {
      // Lazy backup right before first topology mutation
      session.beforeMesh = restorePreStrokeMesh(session).clone();
      session.originalPositions.clear();
    }
    const dynRes = applyDyntopoAroundWorldPoint({
      mesh: workingMesh,
      matrixWorld,
      matrixWorldInv,
      worldHit: dabWorldHit,
      brushRadius: Math.max(0.02, settings.radius),
      symmetry: settings.symmetry,
      dyntopo: settings.dyntopo,
      maxFaces: session.maxFaces,
      accelerator: session.accelerator,
    });
    if (dynRes.hitBudgetLimit) {
      session.dyntopoBudgetReached = true;
    }
    if (dynRes.modified) {
      session.accelerator = new SculptMeshAccelerator(workingMesh);
      session.hasModified = true;
      session.topologyModified = true;
      dyntopoModified = true;
    }
  }

  const acc = session.accelerator;
  const brush = settings.brush;
  const radius = Math.max(0.02, settings.radius);
  const radiusSq = radius * radius;
  const strength = Math.max(0.01, Math.min(1, settings.strength));
  const sign = settings.invert ? -1 : 1;

  const combos = getSymmetryCombinations(settings.symmetry);
  _localHitBase.copy(dabWorldHit).applyMatrix4(matrixWorldInv);
  _originLocal.set(0, 0, 0).applyMatrix4(matrixWorldInv);
  _dirTipLocal.copy(dabWorldDir).applyMatrix4(matrixWorldInv);
  _localStrokeDirBase.subVectors(_dirTipLocal, _originLocal);
  if (_localStrokeDirBase.lengthSq() > 1e-8) {
    _localStrokeDirBase.normalize();
  } else {
    _localStrokeDirBase.set(1, 0, 0);
  }

  _localNormalBase.copy(dabWorldNormal).applyMatrix3(normalMatInv).normalize();
  if (_localNormalBase.lengthSq() < 1e-8) {
    _localNormalBase.set(0, 0, 1);
  }

  const mw = matrixWorld.elements;
  const mInv = matrixWorldInv.elements;
  const posBuf = acc.positions;
  const vNorms = acc.vertexNormals;
  const nbrOff = acc.neighborOffsets;
  const nbrIdx = acc.neighborIndices;
  const verts = workingMesh.vertices;

  acc.beginAccumulate();

  const outIndices = acc.queryIndicesScratch;
  const outDist = acc.queryDistScratch;
  const baseDispWorld = radius * strength * 0.24;

  for (let c = 0; c < combos.length; c++) {
    const [sx, sy, sz] = combos[c];
    _tmpMirHitL.set(_localHitBase.x * sx, _localHitBase.y * sy, _localHitBase.z * sz);
    _tmpMirHitW.copy(_tmpMirHitL).applyMatrix4(matrixWorld);

    _tmpMirNormL
      .set(_localNormalBase.x * sx, _localNormalBase.y * sy, _localNormalBase.z * sz)
      .normalize();

    _tmpMirDirL.set(
      _localStrokeDirBase.x * sx,
      _localStrokeDirBase.y * sy,
      _localStrokeDirBase.z * sz,
    );
    if (_tmpMirDirL.lengthSq() > 1e-8) _tmpMirDirL.normalize();

    _tmpMirSideL.crossVectors(_tmpMirNormL, _tmpMirDirL);
    if (_tmpMirSideL.lengthSq() > 1e-8) _tmpMirSideL.normalize();

    _tmpWorldNormDir.copy(_tmpMirNormL).applyMatrix3(normalMatWorld).normalize();
    _tmpWorldNormEnd.copy(_tmpMirHitW).add(_tmpWorldNormDir);
    _tmpWorldNormEnd.applyMatrix4(matrixWorldInv).sub(_tmpMirHitL);
    const localScaleFactor = 1 / Math.max(0.05, _tmpWorldNormEnd.length());

    const [minX, minY, minZ, maxX, maxY, maxZ] = computeWorldSphereLocalBox(
      _tmpMirHitL.x,
      _tmpMirHitL.y,
      _tmpMirHitL.z,
      radius,
      mInv,
    );

    const affectedCount = acc.vertexBvh.queryWorldSphere(
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      _tmpMirHitW.x,
      _tmpMirHitW.y,
      _tmpMirHitW.z,
      radiusSq,
      mw,
      posBuf,
      outIndices,
      outDist,
    );

    if (affectedCount === 0) continue;

    const lnx = _tmpMirNormL.x;
    const lny = _tmpMirNormL.y;
    const lnz = _tmpMirNormL.z;
    const lhx = _tmpMirHitL.x;
    const lhy = _tmpMirHitL.y;
    const lhz = _tmpMirHitL.z;
    const ldx = _tmpMirDirL.x;
    const ldy = _tmpMirDirL.y;
    const ldz = _tmpMirDirL.z;
    const lsx = _tmpMirSideL.x;
    const lsy = _tmpMirSideL.y;
    const lsz = _tmpMirSideL.z;

    let pox = lhx;
    let poy = lhy;
    let poz = lhz;
    if (brush === 'clay' || brush === 'flatten') {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let wTotal = 0;
      for (let i = 0; i < affectedCount; i++) {
        const vi = outIndices[i];
        const w = smoothFalloff(outDist[i], radius);
        const p = vi * 3;
        cx += posBuf[p] * w;
        cy += posBuf[p + 1] * w;
        cz += posBuf[p + 2] * w;
        wTotal += w;
      }
      if (wTotal > 1e-6) {
        pox = cx / wTotal;
        poy = cy / wTotal;
        poz = cz / wTotal;
      }
    }

    if (brush === 'draw') {
      const baseMag = baseDispWorld * sign * localScaleFactor;
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const mag = baseMag * fSmooth;
        acc.addDelta(outIndices[i], lnx * mag, lny * mag, lnz * mag, fSmooth);
      }
    } else if (brush === 'draw_sharp') {
      const baseMag = radius * strength * 0.34 * sign * localScaleFactor;
      for (let i = 0; i < affectedCount; i++) {
        const fSharp = sharpFalloff(outDist[i], radius);
        if (fSharp <= 1e-5) continue;
        const mag = baseMag * fSharp;
        acc.addDelta(outIndices[i], lnx * mag, lny * mag, lnz * mag, fSharp);
      }
    } else if (brush === 'inflate') {
      const baseMag = baseDispWorld * sign * localScaleFactor;
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const vi = outIndices[i];
        const vn = vi * 3;
        const mag = baseMag * fSmooth;
        acc.addDelta(
          vi,
          vNorms[vn] * mag,
          vNorms[vn + 1] * mag,
          vNorms[vn + 2] * mag,
          fSmooth,
        );
      }
    } else if (brush === 'smooth') {
      const baseFactor = Math.min(0.85, strength * 0.65);
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const vi = outIndices[i];
        const start = nbrOff[vi];
        const end = nbrOff[vi + 1];
        const count = end - start;
        if (count <= 0) continue;
        let ax = 0;
        let ay = 0;
        let az = 0;
        for (let k = start; k < end; k++) {
          const np = nbrIdx[k] * 3;
          ax += posBuf[np];
          ay += posBuf[np + 1];
          az += posBuf[np + 2];
        }
        const inv = 1 / count;
        const p = vi * 3;
        const factor = baseFactor * fSmooth;
        acc.addDelta(
          vi,
          (ax * inv - posBuf[p]) * factor,
          (ay * inv - posBuf[p + 1]) * factor,
          (az * inv - posBuf[p + 2]) * factor,
          fSmooth,
        );
      }
    } else if (brush === 'flatten') {
      const baseFactor = Math.min(0.85, strength * 0.62);
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const vi = outIndices[i];
        const p = vi * 3;
        const signedDist =
          (posBuf[p] - pox) * lnx +
          (posBuf[p + 1] - poy) * lny +
          (posBuf[p + 2] - poz) * lnz;
        const shift = -signedDist * baseFactor * fSmooth;
        acc.addDelta(vi, lnx * shift, lny * shift, lnz * shift, fSmooth);
      }
    } else if (brush === 'clay') {
      const planeOffset = sign * radius * strength * 0.22 * localScaleFactor;
      const tpx = pox + lnx * planeOffset;
      const tpy = poy + lny * planeOffset;
      const tpz = poz + lnz * planeOffset;
      const baseFactor = Math.min(0.8, strength * 0.58);
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const vi = outIndices[i];
        const p = vi * 3;
        const signedDist =
          (posBuf[p] - tpx) * lnx +
          (posBuf[p + 1] - tpy) * lny +
          (posBuf[p + 2] - tpz) * lnz;
        const shift = -signedDist * baseFactor * fSmooth;
        acc.addDelta(vi, lnx * shift, lny * shift, lnz * shift, fSmooth);
      }
    } else if (brush === 'clay_strips') {
      const rLocal = Math.max(1e-5, radius * localScaleFactor);
      const rLocalAcross = Math.max(1e-5, rLocal * 0.85);
      const planeOffset = sign * radius * strength * 0.24 * localScaleFactor;
      const tpx = lhx + lnx * planeOffset;
      const tpy = lhy + lny * planeOffset;
      const tpz = lhz + lnz * planeOffset;
      const baseFactor = Math.min(0.85, strength * 0.65);
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const vi = outIndices[i];
        const p = vi * 3;
        const vx = posBuf[p] - lhx;
        const vy = posBuf[p + 1] - lhy;
        const vz = posBuf[p + 2] - lhz;
        const along = Math.abs(vx * ldx + vy * ldy + vz * ldz);
        const across = Math.abs(vx * lsx + vy * lsy + vz * lsz);
        const ta = along / rLocal;
        const tc = across / rLocalAcross;
        const boxFactor = Math.max(0, 1 - ta * ta * ta) * Math.max(0, 1 - tc * tc * tc);
        const fStrip = Math.max(fSmooth * 0.35, boxFactor);
        const signedDist =
          (posBuf[p] - tpx) * lnx +
          (posBuf[p + 1] - tpy) * lny +
          (posBuf[p + 2] - tpz) * lnz;
        const shift = -signedDist * baseFactor * fStrip;
        acc.addDelta(vi, lnx * shift, lny * shift, lnz * shift, fStrip);
      }
    } else if (brush === 'pinch') {
      const baseFactor = strength * 0.38 * -sign;
      for (let i = 0; i < affectedCount; i++) {
        const fSmooth = smoothFalloff(outDist[i], radius);
        if (fSmooth <= 1e-5) continue;
        const vi = outIndices[i];
        const p = vi * 3;
        const vx = posBuf[p] - lhx;
        const vy = posBuf[p + 1] - lhy;
        const vz = posBuf[p + 2] - lhz;
        const normalProj = vx * lnx + vy * lny + vz * lnz;
        const rx = vx - lnx * normalProj;
        const ry = vy - lny * normalProj;
        const rz = vz - lnz * normalProj;
        const factor = baseFactor * fSmooth;
        acc.addDelta(vi, rx * factor, ry * factor, rz * factor, fSmooth);
      }
    } else if (brush === 'crease') {
      const baseDepth = -sign * radius * strength * 0.24 * localScaleFactor;
      const basePinch = strength * 0.28;
      for (let i = 0; i < affectedCount; i++) {
        const dist = outDist[i];
        const fSmooth = smoothFalloff(dist, radius);
        if (fSmooth <= 1e-5) continue;
        const fSharp = sharpFalloff(dist, radius);
        const vi = outIndices[i];
        const p = vi * 3;
        const depthMag = baseDepth * fSharp;
        const vx = posBuf[p] - lhx;
        const vy = posBuf[p + 1] - lhy;
        const vz = posBuf[p + 2] - lhz;
        const normalProj = vx * lnx + vy * lny + vz * lnz;
        const rx = vx - lnx * normalProj;
        const ry = vy - lny * normalProj;
        const rz = vz - lnz * normalProj;
        const pinchFactor = basePinch * fSmooth;
        acc.addDelta(
          vi,
          lnx * depthMag - rx * pinchFactor,
          lny * depthMag - ry * pinchFactor,
          lnz * depthMag - rz * pinchFactor,
          fSmooth > fSharp ? fSmooth : fSharp,
        );
      }
    }
  }

  let dirtyAddedCount = 0;
  const touchedCount = acc.touchedCount;
  const touchedList = acc.touchedList;
  const backupNeeded = session.beforeMesh === null;
  const origPos = session.originalPositions;

  for (let i = 0; i < touchedCount; i++) {
    const vi = touchedList[i];
    const sumW = acc.weightSum[vi];
    const maxW = acc.maxWeight[vi];
    const normScale = sumW > maxW + 1e-5 ? maxW / sumW : 1;
    const dx = acc.deltaX[vi] * normScale;
    const dy = acc.deltaY[vi] * normScale;
    const dz = acc.deltaZ[vi] * normScale;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1e-8) {
      const v = verts[vi];
      if (!v) continue;
      const p = vi * 3;
      if (backupNeeded && !origPos.has(vi)) {
        origPos.set(vi, [posBuf[p], posBuf[p + 1], posBuf[p + 2]]);
      }
      const nx = posBuf[p] + dx;
      const ny = posBuf[p + 1] + dy;
      const nz = posBuf[p + 2] + dz;
      posBuf[p] = nx;
      posBuf[p + 1] = ny;
      posBuf[p + 2] = nz;
      v.position[0] = nx;
      v.position[1] = ny;
      v.position[2] = nz;
      dirtyOutIndices.push(vi);
      dirtyAddedCount++;
    }
  }

  if (dirtyAddedCount > 0) {
    const startIdx = dirtyOutIndices.length - dirtyAddedCount;
    const subSlice = dirtyOutIndices.slice(startIdx);
    acc.commitDirtyVerticesAndRefit(subSlice, subSlice.length, true);
    session.hasModified = true;
  }

  return { changed: dirtyAddedCount > 0 || dyntopoModified, dyntopoModified };
}

export function stepSculptStroke(
  session: SculptStrokeSession,
  rawWorldHit: THREE.Vector3,
  rawWorldNormal: THREE.Vector3,
  isInitialDab = false,
): boolean {
  session.lastDyntopoModified = false;
  if (session.settings.brush === 'grab') {
    if (isInitialDab) {
      session.lastDirtyVertexCount = 0;
      return false;
    }
    return applyGrabMove(session, rawWorldHit);
  }

  const smoothing = Math.max(0, Math.min(0.92, session.settings.strokeSmoothing));
  const lerpAlpha = isInitialDab ? 1 : 1 - smoothing * 0.78;
  if (isInitialDab) {
    _tmpTargetHit.copy(rawWorldHit);
  } else {
    _tmpTargetHit.copy(session.lastWorldHit).lerp(rawWorldHit, lerpAlpha);
  }
  _tmpTargetNorm.copy(rawWorldNormal).normalize();

  const stepDirty: number[] = [];

  if (isInitialDab) {
    _tmpMoveDir.set(1, 0, 0);
    const res = applySurfaceDab(session, _tmpTargetHit, _tmpTargetNorm, _tmpMoveDir, stepDirty);
    session.lastWorldHit.copy(_tmpTargetHit);
    session.lastWorldNormal.copy(_tmpTargetNorm);
    session.lastDyntopoModified = res.dyntopoModified;
    recordDirtyIndices(session, stepDirty, stepDirty.length);
    return res.changed;
  }

  _tmpMoveVec.subVectors(_tmpTargetHit, session.lastWorldHit);
  const moveLen = _tmpMoveVec.length();
  const spacing = Math.max(0.015, session.settings.radius * 0.24);
  const steps = Math.min(10, Math.max(1, Math.ceil(moveLen / spacing)));
  if (moveLen > 1e-6) {
    _tmpMoveDir.copy(_tmpMoveVec).divideScalar(moveLen);
  } else {
    _tmpMoveDir.set(1, 0, 0);
  }

  let anyModified = false;
  let anyDyntopo = false;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    _tmpStepPt.copy(session.lastWorldHit).lerp(_tmpTargetHit, t);
    _tmpStepNorm.copy(session.lastWorldNormal).lerp(_tmpTargetNorm, t).normalize();
    const res = applySurfaceDab(session, _tmpStepPt, _tmpStepNorm, _tmpMoveDir, stepDirty);
    if (res.changed) anyModified = true;
    if (res.dyntopoModified) anyDyntopo = true;
  }

  session.lastWorldHit.copy(_tmpTargetHit);
  session.lastWorldNormal.copy(_tmpTargetNorm);
  session.lastDyntopoModified = anyDyntopo;
  if (anyDyntopo) {
    session.lastDirtyVertexCount = session.workingMesh.vertices.length;
  } else {
    recordDirtyIndices(session, stepDirty, stepDirty.length);
  }
  return anyModified;
}
