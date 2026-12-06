/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { evaluateNoiseSample } from '../materials/proceduralTextures';
import {
  bevelMesh,
  bridgeEdgeLoopsMesh,
  extrudeMesh,
  findFirstValidLoopEdge,
  insetFacesMesh,
  limitedDissolveMesh,
  loopCutMesh,
  mergeVerticesMesh,
  subdivideMesh,
} from '../mesh/advancedOperations';
import {
  canonicalEdgeKey,
  EditableMesh,
  SerializedEditableMesh,
  Vec2,
  Vec3,
} from '../mesh/EditableMesh';
import {
  applyTransformToVertices,
  computeDerivedEditSelection,
} from '../mesh/operations';
import { createCylinderMesh, createTorusMesh, createUVSphereMesh } from '../mesh/primitives';
import {
  buildTransformRefsFromObjects,
  evaluateObjectModifiers,
  hasNonMultiresViewportModifiers,
} from '../modifiers/evaluateModifiers';
import { resolveEffectiveObjectData } from '../project/hierarchy';
import type {
  MaterialAsset,
  ProceduralInstanceBatch,
  SceneObjectData,
} from '../project/types';
import { getCustomNodeByType } from './customNodeRegistry';
import {
  computeCustomNodeEvalKey,
  type CustomNodeRuntimeRequest,
  getCachedCustomNodeResult,
  scheduleCustomNodeEvaluations,
} from './customNodeRuntime';
import { extractCustomNodeId, isCustomNodeType } from './customNodeTypes';
import {
  chainArrayOverInstancesPayload,
  createArrayTransforms,
  EvaluatedInstancesPayload,
  isInstancesPayload,
  joinGeometryAndInstancePayloads,
  normalizeArrayAxis,
  normalizeArrayDistributionMode,
  realizeInstancesPayload,
  realizeProceduralInstanceBatches,
  setMaterialOnInstancesPayload,
  toProceduralInstanceBatches,
  transformInstancesPayload,
} from './instanceUtils';
import {
  getMathOperationMeta,
  MathOperationId,
  normalizeMathOperationId,
  normalizeMeshEditOperation,
  normalizePrimitiveGeneratorKind,
  ProceduralNodeGraph,
  ProceduralNodeItem,
  validateProceduralNodeGraph,
} from './nodeGraphTypes';
import {
  buildFieldOnlySelectionMask,
  buildSelectionMaskFromMesh,
  DeleteGeometryDomain,
  EvaluatedSelectionMask,
  evaluateSelectionRuleAtIndex,
  GeometrySelectionDomain,
  getDomainElementCount,
  getDomainElementId,
  getElementPositionAndNormal,
  isEvaluatedSelectionMask,
  normalizeDeleteGeometryDomain,
  normalizeDeleteGeometryMode,
  normalizeGeometrySelectionDomain,
  normalizeGeometrySelectionMode,
  resolveSelectionIdsForDomain,
} from './selectionUtils';

export interface EvaluatedProceduralPoint {
  position: Vec3;
  normal: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export interface EvaluatedPointCloudPayload {
  kind: 'points';
  points: EvaluatedProceduralPoint[];
}

export type EvaluatedGeometryPayload =
  | SerializedEditableMesh
  | EvaluatedPointCloudPayload
  | EvaluatedInstancesPayload;

export interface EvaluatedProceduralResult {
  ok: boolean;
  mesh: SerializedEditableMesh | null;
  materialId?: string;
  instances?: Array<{
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
  }>;
  instanceBatches?: ProceduralInstanceBatch[];
  isInstanced?: boolean;
  vertexCount: number;
  faceCount: number;
  errors: string[];
  pendingCustomNodeIds?: string[];
  pendingCustomRequests?: CustomNodeRuntimeRequest[];
}

interface FieldEvalContext {
  index: number;
  count: number;
  position: Vec3;
  normal: Vec3;
  seedOffset: number;
  isElementEval?: boolean;
  domain?: GeometrySelectionDomain | 'point';
}

const DEFAULT_FIELD_CTX: FieldEvalContext = {
  index: 0,
  count: 1,
  position: [0, 0, 0],
  normal: [0, 0, 1],
  seedOffset: 0,
};

const MAX_PROCEDURAL_VERTICES = 40000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function isPointCloudPayload(
  value: unknown,
): value is EvaluatedPointCloudPayload {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as EvaluatedPointCloudPayload).kind === 'points' &&
      Array.isArray((value as EvaluatedPointCloudPayload).points),
  );
}

function isSerializedMesh(value: unknown): value is SerializedEditableMesh {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Array.isArray((value as SerializedEditableMesh).vertices) &&
      Array.isArray((value as SerializedEditableMesh).faces),
  );
}

function mulberry32(seed: number): () => number {
  let a = (seed | 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toNum(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1) return true;
  if (value === 'false' || value === 0) return false;
  return fallback;
}

function toVec3(value: unknown, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (Array.isArray(value)) {
    return [
      toNum(value[0], fallback[0]),
      toNum(value[1], fallback[1]),
      toNum(value[2], fallback[2]),
    ];
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return [value, value, value];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

function sanitizeFinite(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Object.is(n, -0) ? 0 : n;
}

export function evaluateMathOperationValue(
  operation: MathOperationId,
  a: number,
  b: number,
  minVal: number,
  maxVal: number,
  epsilon: number,
  distance: number,
): number | boolean {
  const sa = sanitizeFinite(a);
  const sb = sanitizeFinite(b);

  switch (operation) {
    case 'add':
      return sanitizeFinite(sa + sb);
    case 'subtract':
      return sanitizeFinite(sa - sb);
    case 'multiply':
      return sanitizeFinite(sa * sb);
    case 'divide':
      return Math.abs(sb) < 1e-12 ? 0 : sanitizeFinite(sa / sb);
    case 'power': {
      if (sa < 0 && !Number.isInteger(sb)) return 0;
      if (sa === 0 && sb < 0) return 0;
      return sanitizeFinite(Math.pow(sa, sb));
    }
    case 'modulo':
      return Math.abs(sb) < 1e-12 ? 0 : sanitizeFinite(sa % sb);
    case 'minimum':
      return Math.min(sa, sb);
    case 'maximum':
      return Math.max(sa, sb);
    case 'sqrt':
      return sa <= 0 ? 0 : sanitizeFinite(Math.sqrt(sa));
    case 'abs':
      return sanitizeFinite(Math.abs(sa));
    case 'negate':
      return sanitizeFinite(-sa);
    case 'round':
      return sanitizeFinite(Math.round(sa));
    case 'floor':
      return sanitizeFinite(Math.floor(sa));
    case 'ceil':
      return sanitizeFinite(Math.ceil(sa));
    case 'fraction':
      return sanitizeFinite(sa - Math.floor(sa));
    case 'exp':
      return sanitizeFinite(Math.exp(Math.max(-700, Math.min(700, sa))));
    case 'log':
      return sa <= 0 ? 0 : sanitizeFinite(Math.log(sa));
    case 'log10':
      return sa <= 0 ? 0 : sanitizeFinite(Math.log10(sa));
    case 'sin':
      return sanitizeFinite(Math.sin(sa));
    case 'cos':
      return sanitizeFinite(Math.cos(sa));
    case 'tan':
      return Math.abs(Math.cos(sa)) < 1e-10 ? 0 : sanitizeFinite(Math.tan(sa));
    case 'asin':
      return sanitizeFinite(Math.asin(Math.max(-1, Math.min(1, sa))));
    case 'acos':
      return sanitizeFinite(Math.acos(Math.max(-1, Math.min(1, sa))));
    case 'atan':
      return sanitizeFinite(Math.atan(sa));
    case 'clamp': {
      const sMin = sanitizeFinite(minVal);
      const sMax = sanitizeFinite(maxVal);
      const lo = Math.min(sMin, sMax);
      const hi = Math.max(sMin, sMax);
      return sanitizeFinite(Math.min(hi, Math.max(lo, sa)));
    }
    case 'snap':
      return Math.abs(sb) < 1e-12 ? sa : sanitizeFinite(Math.floor(sa / sb) * sb);
    case 'ping_pong': {
      const scale = Math.abs(sb);
      if (scale < 1e-12) return 0;
      const period = 2 * scale;
      const t = sa - Math.floor(sa / period) * period;
      return sanitizeFinite(t > scale ? period - t : t);
    }
    case 'wrap': {
      const sMin = sanitizeFinite(minVal);
      const sMax = sanitizeFinite(maxVal);
      const lo = Math.min(sMin, sMax);
      const hi = Math.max(sMin, sMax);
      const range = hi - lo;
      if (range < 1e-12) return lo;
      return sanitizeFinite(lo + ((((sa - lo) % range) + range) % range));
    }
    case 'compare': {
      const eps = Math.abs(sanitizeFinite(epsilon));
      return Math.abs(sa - sb) <= eps;
    }
    case 'smooth_min': {
      const d = sanitizeFinite(distance);
      if (d <= 1e-12) return Math.min(sa, sb);
      const h = Math.max(d - Math.abs(sa - sb), 0) / d;
      return sanitizeFinite(Math.min(sa, sb) - h * h * d * 0.25);
    }
    case 'smooth_max': {
      const d = sanitizeFinite(distance);
      if (d <= 1e-12) return Math.max(sa, sb);
      const h = Math.max(d - Math.abs(sa - sb), 0) / d;
      return sanitizeFinite(Math.max(sa, sb) + h * h * d * 0.25);
    }
  }
}

function createSubdividedCubeMesh(
  sx: number,
  sy: number,
  sz: number,
  vxCount: number,
  vyCount: number,
  vzCount: number,
): EditableMesh {
  const nx = Math.max(2, Math.min(24, Math.round(vxCount)));
  const ny = Math.max(2, Math.min(24, Math.round(vyCount)));
  const nz = Math.max(2, Math.min(24, Math.round(vzCount)));
  const sizeX = Math.max(0.01, Math.abs(sx));
  const sizeY = Math.max(0.01, Math.abs(sy));
  const sizeZ = Math.max(0.01, Math.abs(sz));
  const hx = sizeX / 2;
  const hy = sizeY / 2;
  const hz = sizeZ / 2;

  const mesh = new EditableMesh();
  const vertMap = new Map<string, string>();
  const getV = (ix: number, iy: number, iz: number): string => {
    const key = `${ix}:${iy}:${iz}`;
    const existing = vertMap.get(key);
    if (existing) return existing;
    const x = -hx + (ix / (nx - 1)) * sizeX;
    const y = -hy + (iy / (ny - 1)) * sizeY;
    const z = -hz + (iz / (nz - 1)) * sizeZ;
    const v = mesh.addVertex(x, y, z);
    vertMap.set(key, v.id);
    return v.id;
  };

  // Top (+Z, iz = nz - 1)
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      mesh.addFace([
        getV(ix, iy, nz - 1),
        getV(ix + 1, iy, nz - 1),
        getV(ix + 1, iy + 1, nz - 1),
        getV(ix, iy + 1, nz - 1),
      ]);
    }
  }
  // Bottom (-Z, iz = 0)
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      mesh.addFace([
        getV(ix + 1, iy, 0),
        getV(ix, iy, 0),
        getV(ix, iy + 1, 0),
        getV(ix + 1, iy + 1, 0),
      ]);
    }
  }
  // Front (-Y, iy = 0)
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      mesh.addFace([
        getV(ix, 0, iz),
        getV(ix + 1, 0, iz),
        getV(ix + 1, 0, iz + 1),
        getV(ix, 0, iz + 1),
      ]);
    }
  }
  // Back (+Y, iy = ny - 1)
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      mesh.addFace([
        getV(ix + 1, ny - 1, iz),
        getV(ix, ny - 1, iz),
        getV(ix, ny - 1, iz + 1),
        getV(ix + 1, ny - 1, iz + 1),
      ]);
    }
  }
  // Right (+X, ix = nx - 1)
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      mesh.addFace([
        getV(nx - 1, iy, iz),
        getV(nx - 1, iy + 1, iz),
        getV(nx - 1, iy + 1, iz + 1),
        getV(nx - 1, iy, iz + 1),
      ]);
    }
  }
  // Left (-X, ix = 0)
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      mesh.addFace([
        getV(0, iy + 1, iz),
        getV(0, iy, iz),
        getV(0, iy, iz + 1),
        getV(0, iy + 1, iz + 1),
      ]);
    }
  }

  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function createSubdividedGridMesh(
  sx: number,
  sy: number,
  vxCount: number,
  vyCount: number,
): EditableMesh {
  const nx = Math.max(2, Math.min(48, Math.round(vxCount)));
  const ny = Math.max(2, Math.min(48, Math.round(vyCount)));
  const sizeX = Math.max(0.05, Math.abs(sx));
  const sizeY = Math.max(0.05, Math.abs(sy));
  const hx = sizeX / 2;
  const hy = sizeY / 2;

  const mesh = new EditableMesh();
  const grid: string[][] = [];
  for (let iy = 0; iy < ny; iy++) {
    const row: string[] = [];
    const y = -hy + (iy / (ny - 1)) * sizeY;
    for (let ix = 0; ix < nx; ix++) {
      const x = -hx + (ix / (nx - 1)) * sizeX;
      const v = mesh.addVertex(x, y, 0);
      v.uv = [ix / (nx - 1), iy / (ny - 1)];
      row.push(v.id);
    }
    grid.push(row);
  }

  for (let iy = 0; iy < ny - 1; iy++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const v0 = grid[iy][ix];
      const v1 = grid[iy][ix + 1];
      const v2 = grid[iy + 1][ix + 1];
      const v3 = grid[iy + 1][ix];
      const face = mesh.addFace([v0, v1, v2, v3]);
      if (face) {
        face.uvs = [
          [ix / (nx - 1), iy / (ny - 1)],
          [(ix + 1) / (nx - 1), iy / (ny - 1)],
          [(ix + 1) / (nx - 1), (iy + 1) / (ny - 1)],
          [ix / (nx - 1), (iy + 1) / (ny - 1)],
        ];
      }
    }
  }

  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function createOpenOrClosedCylinderMesh(
  radius: number,
  depth: number,
  verts: number,
  fillCaps: boolean,
): EditableMesh {
  const safeRadius = Math.max(0.01, Math.abs(radius));
  const safeDepth = Math.max(0.01, Math.abs(depth));
  const safeVerts = Math.max(3, Math.min(64, Math.round(verts)));
  if (fillCaps) {
    return createCylinderMesh(safeRadius, safeDepth, safeVerts);
  }
  const mesh = new EditableMesh();
  const halfH = safeDepth / 2;
  const topRing: string[] = [];
  const bottomRing: string[] = [];
  for (let s = 0; s < safeVerts; s++) {
    const theta = (s / safeVerts) * Math.PI * 2;
    const x = Math.cos(theta) * safeRadius;
    const y = Math.sin(theta) * safeRadius;
    topRing.push(mesh.addVertex(x, y, halfH).id);
    bottomRing.push(mesh.addVertex(x, y, -halfH).id);
  }
  for (let s = 0; s < safeVerts; s++) {
    const nextS = (s + 1) % safeVerts;
    mesh.addFace([topRing[s], bottomRing[s], bottomRing[nextS], topRing[nextS]]);
  }
  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function createIcosphereMesh(radius: number, subdivisions: number): EditableMesh {
  const safeRadius = Math.max(0.01, Math.abs(radius));
  const safeSubdiv = Math.max(0, Math.min(4, Math.round(subdivisions)));
  const t = (1 + Math.sqrt(5)) / 2;

  const verts: Vec3[] = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ].map(([x, y, z]) => {
    const len = Math.hypot(x, y, z) || 1;
    return [x / len, y / len, z / len] as Vec3;
  });

  let faces: Array<[number, number, number]> = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];

  for (let level = 0; level < safeSubdiv; level++) {
    const midpointCache = new Map<string, number>();
    const getMidpoint = (i0: number, i1: number): number => {
      const lo = Math.min(i0, i1);
      const hi = Math.max(i0, i1);
      const key = `${lo}:${hi}`;
      const existing = midpointCache.get(key);
      if (existing !== undefined) return existing;
      const p0 = verts[i0];
      const p1 = verts[i1];
      const mx = (p0[0] + p1[0]) * 0.5;
      const my = (p0[1] + p1[1]) * 0.5;
      const mz = (p0[2] + p1[2]) * 0.5;
      const len = Math.hypot(mx, my, mz) || 1;
      const idx = verts.length;
      verts.push([mx / len, my / len, mz / len]);
      midpointCache.set(key, idx);
      return idx;
    };

    const nextFaces: Array<[number, number, number]> = [];
    for (const [a, b, c] of faces) {
      const ab = getMidpoint(a, b);
      const bc = getMidpoint(b, c);
      const ca = getMidpoint(c, a);
      nextFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = nextFaces;
  }

  const mesh = new EditableMesh();
  const vertIds = verts.map(([x, y, z]) =>
    mesh.addVertex(x * safeRadius, y * safeRadius, z * safeRadius).id,
  );
  for (const [a, b, c] of faces) {
    mesh.addFace([vertIds[a], vertIds[b], vertIds[c]]);
  }
  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function createConeFrustumMesh(
  radiusTop: number,
  radiusBottom: number,
  depth: number,
  verts: number,
  fillCaps: boolean,
): EditableMesh {
  let rt = Math.max(0, Math.abs(radiusTop));
  let rb = Math.max(0, Math.abs(radiusBottom));
  if (rt < 1e-4 && rb < 1e-4) rb = 0.01;
  const safeDepth = Math.max(0.01, Math.abs(depth));
  const safeVerts = Math.max(3, Math.min(96, Math.round(verts)));
  const halfH = safeDepth / 2;

  const mesh = new EditableMesh();
  if (rt < 1e-4) {
    const apex = mesh.addVertex(0, 0, halfH).id;
    const bottomRing: string[] = [];
    for (let s = 0; s < safeVerts; s++) {
      const theta = (s / safeVerts) * Math.PI * 2;
      bottomRing.push(
        mesh.addVertex(Math.cos(theta) * rb, Math.sin(theta) * rb, -halfH).id,
      );
    }
    for (let s = 0; s < safeVerts; s++) {
      const nextS = (s + 1) % safeVerts;
      mesh.addFace([bottomRing[s], bottomRing[nextS], apex]);
    }
    if (fillCaps) {
      mesh.addFace([...bottomRing].reverse());
    }
  } else if (rb < 1e-4) {
    const bottomApex = mesh.addVertex(0, 0, -halfH).id;
    const topRing: string[] = [];
    for (let s = 0; s < safeVerts; s++) {
      const theta = (s / safeVerts) * Math.PI * 2;
      topRing.push(
        mesh.addVertex(Math.cos(theta) * rt, Math.sin(theta) * rt, halfH).id,
      );
    }
    for (let s = 0; s < safeVerts; s++) {
      const nextS = (s + 1) % safeVerts;
      mesh.addFace([topRing[s], bottomApex, topRing[nextS]]);
    }
    if (fillCaps) {
      mesh.addFace([...topRing]);
    }
  } else {
    const topRing: string[] = [];
    const bottomRing: string[] = [];
    for (let s = 0; s < safeVerts; s++) {
      const theta = (s / safeVerts) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      topRing.push(mesh.addVertex(cosT * rt, sinT * rt, halfH).id);
      bottomRing.push(mesh.addVertex(cosT * rb, sinT * rb, -halfH).id);
    }
    for (let s = 0; s < safeVerts; s++) {
      const nextS = (s + 1) % safeVerts;
      mesh.addFace([topRing[s], bottomRing[s], bottomRing[nextS], topRing[nextS]]);
    }
    if (fillCaps) {
      mesh.addFace([...topRing]);
      mesh.addFace([...bottomRing].reverse());
    }
  }

  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function createProceduralCircleMesh(
  radius: number,
  verts: number,
  fillType: unknown,
): EditableMesh {
  const safeRadius = Math.max(0.01, Math.abs(radius));
  const safeVerts = Math.max(3, Math.min(96, Math.round(verts)));
  const normalizedFill =
    fillType === 'none' || fillType === 'triangle_fan' ? fillType : 'ngon';

  const mesh = new EditableMesh();
  const ring: string[] = [];
  for (let s = 0; s < safeVerts; s++) {
    const theta = (s / safeVerts) * Math.PI * 2;
    const x = Math.cos(theta) * safeRadius;
    const y = Math.sin(theta) * safeRadius;
    const v = mesh.addVertex(x, y, 0);
    v.uv = [x / (safeRadius * 2) + 0.5, y / (safeRadius * 2) + 0.5];
    ring.push(v.id);
  }

  if (normalizedFill === 'none') {
    for (let s = 0; s < safeVerts; s++) {
      mesh.addEdge(ring[s], ring[(s + 1) % safeVerts]);
    }
  } else if (normalizedFill === 'triangle_fan') {
    const center = mesh.addVertex(0, 0, 0);
    center.uv = [0.5, 0.5];
    for (let s = 0; s < safeVerts; s++) {
      const nextS = (s + 1) % safeVerts;
      mesh.addFace([center.id, ring[s], ring[nextS]]);
    }
  } else {
    mesh.addFace(ring);
  }

  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function createProceduralLineMesh(
  startPos: Vec3,
  endPos: Vec3,
  count: number,
): EditableMesh {
  const safeCount = Math.max(2, Math.min(256, Math.round(count)));
  const mesh = new EditableMesh();
  const vertIds: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    const t = i / (safeCount - 1);
    const x = startPos[0] + (endPos[0] - startPos[0]) * t;
    const y = startPos[1] + (endPos[1] - startPos[1]) * t;
    const z = startPos[2] + (endPos[2] - startPos[2]) * t;
    vertIds.push(mesh.addVertex(x, y, z).id);
  }
  for (let i = 0; i < safeCount - 1; i++) {
    mesh.addEdge(vertIds[i], vertIds[i + 1]);
  }
  mesh.clearCustomNormals();
  mesh.rebuildIndices();
  return mesh;
}

function appendMeshInto(
  target: EditableMesh,
  sourceData: SerializedEditableMesh,
  matrix?: THREE.Matrix4,
): number {
  const src = EditableMesh.fromJSON(sourceData);
  const vidMap = new Map<string, string>();
  const vec = new THREE.Vector3();

  for (const v of src.vertices) {
    vec.set(v.position[0], v.position[1], v.position[2]);
    if (matrix) vec.applyMatrix4(matrix);
    const created = target.addVertex(vec.x, vec.y, vec.z);
    if (v.uv) created.uv = [v.uv[0], v.uv[1]];
    vidMap.set(v.id, created.id);
  }

  const faceEdgeKeys = new Set<string>();
  for (const f of src.faces) {
    const mapped = f.vertexIds.map((id) => vidMap.get(id)).filter((id): id is string => Boolean(id));
    if (mapped.length < 3) continue;
    const face = target.addFace(mapped, f.materialId);
    if (face && f.uvs && f.uvs.length === mapped.length) {
      face.uvs = f.uvs.map((uv) => [uv[0], uv[1]] as Vec2);
    }
    for (let i = 0; i < mapped.length; i++) {
      faceEdgeKeys.add(canonicalEdgeKey(mapped[i], mapped[(i + 1) % mapped.length]));
    }
  }

  for (const e of src.edges) {
    const a = vidMap.get(e.v0);
    const b = vidMap.get(e.v1);
    if (!a || !b || a === b) continue;
    if (!faceEdgeKeys.has(canonicalEdgeKey(a, b))) {
      target.addEdge(a, b);
    }
  }

  return src.vertices.length;
}

function pointsToMarkerMesh(points: EvaluatedProceduralPoint[]): SerializedEditableMesh {
  const combined = new EditableMesh();
  const r = 0.055;
  const maxMarkers = Math.min(points.length, 300);
  for (let i = 0; i < maxMarkers; i++) {
    const [px, py, pz] = points[i].position;
    const top = combined.addVertex(px, py, pz + r).id;
    const bottom = combined.addVertex(px, py, pz - r).id;
    const xp = combined.addVertex(px + r, py, pz).id;
    const xm = combined.addVertex(px - r, py, pz).id;
    const yp = combined.addVertex(px, py + r, pz).id;
    const ym = combined.addVertex(px, py - r, pz).id;
    combined.addFace([top, xp, yp]);
    combined.addFace([top, yp, xm]);
    combined.addFace([top, xm, ym]);
    combined.addFace([top, ym, xp]);
    combined.addFace([bottom, yp, xp]);
    combined.addFace([bottom, xm, yp]);
    combined.addFace([bottom, ym, xm]);
    combined.addFace([bottom, xp, ym]);
  }
  combined.clearCustomNormals();
  combined.rebuildIndices();
  return combined.toJSON();
}

export interface EvaluateProceduralOptions {
  ownerObjectId?: string;
}

export function evaluateProceduralNodeGraph(
  graph: ProceduralNodeGraph,
  projectMaterials?: MaterialAsset[],
  sceneObjects?: SceneObjectData[],
  options?: EvaluateProceduralOptions,
): EvaluatedProceduralResult {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    return {
      ok: false,
      mesh: null,
      vertexCount: 0,
      faceCount: 0,
      errors: ['Grafo de nodos vacío.'],
    };
  }

  const validationErrors = validateProceduralNodeGraph(graph);
  const fatalCycleOrMissingOutput = validationErrors.filter(
    (err) =>
      err.includes('ciclo') || err.includes('Group Output'),
  );
  if (fatalCycleOrMissingOutput.length > 0) {
    return {
      ok: false,
      mesh: null,
      vertexCount: 0,
      faceCount: 0,
      errors: validationErrors,
    };
  }

  const nodeMap = new Map<string, ProceduralNodeItem>(
    graph.nodes.map((n) => [n.id, n]),
  );
  const outputNode = graph.nodes.find((n) => n.type === 'group_output');
  if (!outputNode) {
    return {
      ok: false,
      mesh: null,
      vertexCount: 0,
      faceCount: 0,
      errors: ['No se encontró el nodo Group Output.'],
    };
  }

  const runtimeErrors: string[] = [...validationErrors];
  const staticCache = new Map<string, unknown>();
  const pendingCustomNodeIds = new Set<string>();
  const pendingCustomRequests = new Map<string, CustomNodeRuntimeRequest>();
  let resolvedMaterialId: string | undefined;
  let resolvedInstances: EvaluatedProceduralResult['instances'] | undefined;

  const isFieldNode = (nodeId: string, visited = new Set<string>()): boolean => {
    if (visited.has(nodeId)) return false;
    visited.add(nodeId);
    const node = nodeMap.get(nodeId);
    if (!node) return false;
    if (node.type === 'noise_texture' || node.type === 'random_value') {
      return true;
    }
    return graph.links.some(
      (l) => l.toNodeId === nodeId && isFieldNode(l.fromNodeId, visited),
    );
  };

  const getParamOrSocket = (
    node: ProceduralNodeItem,
    socketId: string,
    fallback: unknown,
  ): unknown => {
    if (node.params && node.params[socketId] !== undefined) {
      return node.params[socketId];
    }
    const sock = node.inputs.find((i) => i.id === socketId);
    if (sock && sock.value !== undefined) return sock.value;
    return fallback;
  };

  const ensureSerializedMesh = (
    payload: unknown,
    contextLabel: string,
  ): SerializedEditableMesh | null => {
    if (isSerializedMesh(payload)) return payload;
    if (isInstancesPayload(payload)) {
      const realized = realizeInstancesPayload(payload, MAX_PROCEDURAL_VERTICES);
      if (realized.truncated) {
        runtimeErrors.push(
          `${contextLabel} limitó la realización automática de instancias a ${MAX_PROCEDURAL_VERTICES} vértices.`,
        );
      }
      return realized.mesh;
    }
    return null;
  };

  const resolveSelectionForMesh = (
    node: ProceduralNodeItem,
    mesh: EditableMesh,
    requestedDomain: DeleteGeometryDomain,
    getInput: (
      inSocketId: string,
      fallback: unknown,
      evalCtx?: FieldEvalContext,
    ) => unknown,
  ): { domain: GeometrySelectionDomain; ids: Set<string> } => {
    const hasSelLink = graph.links.some(
      (l) => l.toNodeId === node.id && l.toSocketId === 'selection',
    );
    const fallbackDomain: GeometrySelectionDomain =
      requestedDomain === 'auto' ? 'face' : requestedDomain;

    if (!hasSelLink) {
      const staticSel = toBool(getParamOrSocket(node, 'selection', true), true);
      if (!staticSel) {
        return { domain: fallbackDomain, ids: new Set() };
      }
      if (fallbackDomain === 'vertex') {
        return { domain: 'vertex', ids: new Set(mesh.vertices.map((v) => v.id)) };
      }
      if (fallbackDomain === 'edge') {
        return { domain: 'edge', ids: new Set(mesh.edges.map((e) => e.id)) };
      }
      return { domain: 'face', ids: new Set(mesh.faces.map((f) => f.id)) };
    }

    const topSel = getInput('selection', true, DEFAULT_FIELD_CTX);
    if (isEvaluatedSelectionMask(topSel)) {
      const targetDomain: GeometrySelectionDomain =
        requestedDomain === 'auto' ? topSel.domain : requestedDomain;

      if (topSel.isFieldOnly) {
        const count = getDomainElementCount(mesh, topSel.domain);
        const seedIds = new Set<string>();
        for (let i = 0; i < count; i++) {
          const { position, normal } = getElementPositionAndNormal(mesh, topSel.domain, i);
          const selected = Boolean(
            getInput('selection', true, {
              index: i,
              count,
              position,
              normal,
              seedOffset: 97,
              isElementEval: true,
              domain: topSel.domain,
            }),
          );
          if (selected) {
            const elId = getDomainElementId(mesh, topSel.domain, i);
            if (elId) seedIds.add(elId);
          }
        }
        if (topSel.domain === targetDomain) {
          return { domain: targetDomain, ids: seedIds };
        }
        const derived = computeDerivedEditSelection(mesh, topSel.domain, seedIds);
        return {
          domain: targetDomain,
          ids:
            targetDomain === 'vertex'
              ? derived.vertexIds
              : targetDomain === 'edge'
                ? derived.edgeIds
                : derived.faceIds,
        };
      }

      return {
        domain: targetDomain,
        ids: resolveSelectionIdsForDomain(mesh, topSel, targetDomain),
      };
    }

    const count = getDomainElementCount(mesh, fallbackDomain);
    const ids = new Set<string>();
    for (let i = 0; i < count; i++) {
      const { position, normal } = getElementPositionAndNormal(mesh, fallbackDomain, i);
      const selected = Boolean(
        getInput('selection', true, {
          index: i,
          count,
          position,
          normal,
          seedOffset: 97,
          isElementEval: true,
          domain: fallbackDomain,
        }),
      );
      if (selected) {
        const elId = getDomainElementId(mesh, fallbackDomain, i);
        if (elId) ids.add(elId);
      }
    }
    return { domain: fallbackDomain, ids };
  };

  const evaluateNodeOutput = (
    nodeId: string,
    socketId: string,
    ctx: FieldEvalContext,
  ): unknown => {
    const node = nodeMap.get(nodeId);
    if (!node) return null;

    const fieldDependent = isFieldNode(nodeId);
    if (!ctx.isElementEval && !fieldDependent && staticCache.has(`${nodeId}::${socketId}`)) {
      return staticCache.get(`${nodeId}::${socketId}`);
    }

    const getInput = (
      inSocketId: string,
      fallback: unknown,
      evalCtx: FieldEvalContext = ctx,
    ): unknown => {
      const link = graph.links.find(
        (l) => l.toNodeId === nodeId && l.toSocketId === inSocketId,
      );
      if (link) {
        return evaluateNodeOutput(link.fromNodeId, link.fromSocketId, evalCtx);
      }
      return getParamOrSocket(node, inSocketId, fallback);
    };

    const getAllInputs = (
      inSocketId: string,
      evalCtx: FieldEvalContext = ctx,
    ): unknown[] => {
      const links = graph.links.filter(
        (l) => l.toNodeId === nodeId && l.toSocketId === inSocketId,
      );
      return links.map((l) =>
        evaluateNodeOutput(l.fromNodeId, l.fromSocketId, evalCtx),
      );
    };

    let outputValue: unknown = null;

    if (isCustomNodeType(node.type)) {
      const pkg = getCustomNodeByType(node.type);
      if (!pkg) {
        const missingId = extractCustomNodeId(node.type) ?? node.type;
        runtimeErrors.push(
          `Nodo personalizado "${node.title || missingId}"${
            node.customVersion ? ` (v${node.customVersion})` : ''
          } no está instalado en la biblioteca.`,
        );
        outputValue = null;
      } else {
        const evaluatedInputs: Record<string, unknown> = {};
        for (const inp of pkg.inputs) {
          evaluatedInputs[inp.id] = getInput(
            inp.id,
            node.params?.[inp.id] ?? inp.defaultValue,
          );
        }
        const resolvedParams: Record<string, unknown> = {};
        for (const p of pkg.params) {
          resolvedParams[p.id] =
            node.params?.[p.id] !== undefined ? node.params[p.id] : p.defaultValue;
        }
        const cacheKey = computeCustomNodeEvalKey(
          pkg,
          evaluatedInputs,
          resolvedParams,
        );
        const cached = getCachedCustomNodeResult(cacheKey);
        if (cached) {
          if (!cached.ok && cached.errors.length > 0) {
            for (const err of cached.errors) {
              runtimeErrors.push(`[${pkg.name}] ${err}`);
            }
          }
          outputValue = cached.outputs[socketId] ?? null;
        } else {
          pendingCustomNodeIds.add(node.id);
          pendingCustomRequests.set(cacheKey, {
            cacheKey,
            pkg,
            inputs: evaluatedInputs,
            params: resolvedParams,
          });
          outputValue = null;
        }
      }
    } else {
      switch (node.type) {
      case 'cube': {
        const sx = toNum(getInput('size_x', 2.0), 2.0);
        const sy = toNum(getInput('size_y', 2.0), 2.0);
        const sz = toNum(getInput('size_z', 2.0), 2.0);
        const vx = toNum(getInput('vertices_x', 2), 2);
        const vy = toNum(getInput('vertices_y', 2), 2);
        const vz = toNum(getInput('vertices_z', 2), 2);
        outputValue = createSubdividedCubeMesh(sx, sy, sz, vx, vy, vz).toJSON();
        break;
      }

      case 'uv_sphere': {
        const radius = Math.max(0.01, Math.abs(toNum(getInput('radius', 1.0), 1.0)));
        const segments = Math.max(3, Math.min(64, Math.round(toNum(getInput('segments', 16), 16))));
        const rings = Math.max(3, Math.min(48, Math.round(toNum(getInput('rings', 12), 12))));
        outputValue = createUVSphereMesh(radius, segments, rings).toJSON();
        break;
      }

      case 'cylinder': {
        const radius = toNum(getInput('radius', 1.0), 1.0);
        const depth = toNum(getInput('depth', 2.0), 2.0);
        const verts = toNum(getInput('verts', 16), 16);
        const fillCaps = toBool(getInput('fill_caps', true), true);
        outputValue = createOpenOrClosedCylinderMesh(
          radius,
          depth,
          verts,
          fillCaps,
        ).toJSON();
        break;
      }

      case 'grid': {
        const sizeX = toNum(getInput('size_x', 4.0), 4.0);
        const sizeY = toNum(getInput('size_y', 4.0), 4.0);
        const vertsX = toNum(getInput('verts_x', 6), 6);
        const vertsY = toNum(getInput('verts_y', 6), 6);
        outputValue = createSubdividedGridMesh(
          sizeX,
          sizeY,
          vertsX,
          vertsY,
        ).toJSON();
        break;
      }

      case 'primitive_generator': {
        const primitive = normalizePrimitiveGeneratorKind(node.params?.primitive);
        switch (primitive) {
          case 'cube': {
            const sx = toNum(getInput('size_x', 2.0), 2.0);
            const sy = toNum(getInput('size_y', 2.0), 2.0);
            const sz = toNum(getInput('size_z', 2.0), 2.0);
            const vx = toNum(getInput('vertices_x', 2), 2);
            const vy = toNum(getInput('vertices_y', 2), 2);
            const vz = toNum(getInput('vertices_z', 2), 2);
            outputValue = createSubdividedCubeMesh(sx, sy, sz, vx, vy, vz).toJSON();
            break;
          }
          case 'uv_sphere': {
            const radius = Math.max(0.01, Math.abs(toNum(getInput('radius', 1.0), 1.0)));
            const segments = Math.max(3, Math.min(64, Math.round(toNum(getInput('segments', 16), 16))));
            const rings = Math.max(3, Math.min(48, Math.round(toNum(getInput('rings', 12), 12))));
            outputValue = createUVSphereMesh(radius, segments, rings).toJSON();
            break;
          }
          case 'icosphere': {
            const radius = toNum(getInput('radius', 1.0), 1.0);
            const subdivisions = toNum(getInput('subdivisions', 2), 2);
            outputValue = createIcosphereMesh(radius, subdivisions).toJSON();
            break;
          }
          case 'cylinder': {
            const radius = toNum(getInput('radius', 1.0), 1.0);
            const depth = toNum(getInput('depth', 2.0), 2.0);
            const verts = toNum(getInput('verts', 16), 16);
            const fillCaps = toBool(getInput('fill_caps', true), true);
            outputValue = createOpenOrClosedCylinderMesh(
              radius,
              depth,
              verts,
              fillCaps,
            ).toJSON();
            break;
          }
          case 'cone': {
            const radiusTop = toNum(getInput('radius_top', 0.0), 0.0);
            const radiusBottom = toNum(getInput('radius_bottom', 1.0), 1.0);
            const depth = toNum(getInput('depth', 2.0), 2.0);
            const verts = toNum(getInput('verts', 16), 16);
            const fillCaps = toBool(getInput('fill_caps', true), true);
            outputValue = createConeFrustumMesh(
              radiusTop,
              radiusBottom,
              depth,
              verts,
              fillCaps,
            ).toJSON();
            break;
          }
          case 'torus': {
            const majorR = Math.max(0.05, Math.abs(toNum(getInput('major_radius', 1.0), 1.0)));
            const minorR = Math.max(0.01, Math.abs(toNum(getInput('minor_radius', 0.35), 0.35)));
            const majSeg = Math.max(3, Math.min(96, Math.round(toNum(getInput('major_segments', 24), 24))));
            const minSeg = Math.max(3, Math.min(48, Math.round(toNum(getInput('minor_segments', 12), 12))));
            outputValue = createTorusMesh(majorR, minorR, majSeg, minSeg).toJSON();
            break;
          }
          case 'grid': {
            const sizeX = toNum(getInput('size_x', 4.0), 4.0);
            const sizeY = toNum(getInput('size_y', 4.0), 4.0);
            const vertsX = toNum(getInput('verts_x', 6), 6);
            const vertsY = toNum(getInput('verts_y', 6), 6);
            outputValue = createSubdividedGridMesh(sizeX, sizeY, vertsX, vertsY).toJSON();
            break;
          }
          case 'circle': {
            const radius = toNum(getInput('radius', 1.0), 1.0);
            const verts = toNum(getInput('verts', 24), 24);
            outputValue = createProceduralCircleMesh(
              radius,
              verts,
              node.params?.fill_type,
            ).toJSON();
            break;
          }
          case 'line': {
            const startPos = toVec3(getInput('start_position', [0, 0, 0]), [0, 0, 0]);
            const endPos = toVec3(getInput('end_position', [0, 0, 2]), [0, 0, 2]);
            const count = toNum(getInput('count', 4), 4);
            outputValue = createProceduralLineMesh(startPos, endPos, count).toJSON();
            break;
          }
        }
        break;
      }

      case 'transform_geometry': {
        const geom = getInput('geometry', null);
        const tr = toVec3(getInput('translation', [0, 0, 0]), [0, 0, 0]);
        const rot = toVec3(getInput('rotation', [0, 0, 0]), [0, 0, 0]);
        const sc = toVec3(getInput('scale', [1, 1, 1]), [1, 1, 1]);
        const rotQuat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            rot[0] * DEG_TO_RAD,
            rot[1] * DEG_TO_RAD,
            rot[2] * DEG_TO_RAD,
            'XYZ',
          ),
        );
        const mat = new THREE.Matrix4().compose(
          new THREE.Vector3(tr[0], tr[1], tr[2]),
          rotQuat,
          new THREE.Vector3(sc[0], sc[1], sc[2]),
        );

        if (isPointCloudPayload(geom)) {
          const posVec = new THREE.Vector3();
          const normVec = new THREE.Vector3();
          const ptQuat = new THREE.Quaternion();
          const combinedQuat = new THREE.Quaternion();
          const outEuler = new THREE.Euler(0, 0, 0, 'XYZ');
          outputValue = {
            kind: 'points',
            points: geom.points.map((pt) => {
              posVec.set(pt.position[0], pt.position[1], pt.position[2]).applyMatrix4(mat);
              normVec
                .set(pt.normal[0], pt.normal[1], pt.normal[2])
                .applyQuaternion(rotQuat)
                .normalize();
              ptQuat.setFromEuler(
                new THREE.Euler(
                  pt.rotation[0] * DEG_TO_RAD,
                  pt.rotation[1] * DEG_TO_RAD,
                  pt.rotation[2] * DEG_TO_RAD,
                  'XYZ',
                ),
              );
              combinedQuat.multiplyQuaternions(rotQuat, ptQuat);
              outEuler.setFromQuaternion(combinedQuat, 'XYZ');
              return {
                position: [posVec.x, posVec.y, posVec.z] as Vec3,
                normal: [normVec.x, normVec.y, normVec.z] as Vec3,
                rotation: [
                  outEuler.x * RAD_TO_DEG,
                  outEuler.y * RAD_TO_DEG,
                  outEuler.z * RAD_TO_DEG,
                ] as Vec3,
                scale: [
                  pt.scale[0] * sc[0],
                  pt.scale[1] * sc[1],
                  pt.scale[2] * sc[2],
                ] as Vec3,
              };
            }),
          } satisfies EvaluatedPointCloudPayload;
          break;
        }
        if (isInstancesPayload(geom)) {
          outputValue = transformInstancesPayload(geom, mat);
          break;
        }
        if (!isSerializedMesh(geom)) {
          outputValue = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(geom);
        const vec = new THREE.Vector3();
        for (const v of mesh.vertices) {
          vec.set(v.position[0], v.position[1], v.position[2]).applyMatrix4(mat);
          v.position = [vec.x, vec.y, vec.z];
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        outputValue = mesh.toJSON();
        break;
      }

      case 'set_position': {
        const geom = getInput('geometry', null);
        const hasPositionLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'position',
        );
        const hasOffsetLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'offset',
        );
        const hasSelLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'selection',
        );
        const strength = toNum(node.params?.strength, 1.0);
        const staticOffset = toVec3(getParamOrSocket(node, 'offset', [0, 0, 0]), [0, 0, 0]);

        if (isPointCloudPayload(geom)) {
          const count = geom.points.length;
          const nextPoints = geom.points.map((pt, i) => {
            const selCtx: FieldEvalContext = {
              index: i,
              count,
              position: [pt.position[0], pt.position[1], pt.position[2]],
              normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
              seedOffset: 97,
              isElementEval: true,
              domain: 'point',
            };
            const isSelected = hasSelLink
              ? Boolean(getInput('selection', true, selCtx))
              : toBool(getParamOrSocket(node, 'selection', true), true);
            if (!isSelected) return pt;

            const posCtx: FieldEvalContext = {
              index: i,
              count,
              position: [pt.position[0], pt.position[1], pt.position[2]],
              normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
              seedOffset: 17,
            };
            const offCtx: FieldEvalContext = {
              ...posCtx,
              seedOffset: 53,
            };
            const basePos = hasPositionLink
              ? toVec3(getInput('position', pt.position, posCtx), pt.position)
              : pt.position;
            const off = hasOffsetLink
              ? toVec3(getInput('offset', [0, 0, 0], offCtx), [0, 0, 0])
              : staticOffset;
            return {
              ...pt,
              position: [
                basePos[0] + off[0] * strength,
                basePos[1] + off[1] * strength,
                basePos[2] + off[2] * strength,
              ] as Vec3,
            };
          });
          outputValue = {
            kind: 'points',
            points: nextPoints,
          } satisfies EvaluatedPointCloudPayload;
          break;
        }

        const meshData = ensureSerializedMesh(geom, 'Set Position');
        if (!meshData) {
          outputValue = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(meshData);
        const selectedVertIds = resolveSelectionForMesh(
          node,
          mesh,
          'vertex',
          getInput,
        ).ids;
        const count = mesh.vertices.length;

        const nextPositions: Vec3[] = new Array(count);
        for (let i = 0; i < count; i++) {
          const v = mesh.vertices[i];
          if (!selectedVertIds.has(v.id)) {
            nextPositions[i] = [v.position[0], v.position[1], v.position[2]];
            continue;
          }
          const posCtx: FieldEvalContext = {
            index: i,
            count,
            position: [v.position[0], v.position[1], v.position[2]],
            normal: mesh.computeVertexNormal(v.id),
            seedOffset: 17,
          };
          const offCtx: FieldEvalContext = {
            ...posCtx,
            seedOffset: 53,
          };
          const basePos = hasPositionLink
            ? toVec3(getInput('position', v.position, posCtx), v.position)
            : v.position;
          const off = hasOffsetLink
            ? toVec3(getInput('offset', [0, 0, 0], offCtx), [0, 0, 0])
            : staticOffset;
          nextPositions[i] = [
            basePos[0] + off[0] * strength,
            basePos[1] + off[1] * strength,
            basePos[2] + off[2] * strength,
          ];
        }

        for (let i = 0; i < count; i++) {
          mesh.vertices[i].position = nextPositions[i];
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        outputValue = mesh.toJSON();
        break;
      }

      case 'join_geometry': {
        const inputs = getAllInputs('geometry');
        const meshes = inputs.filter(isSerializedMesh);
        const instancePayloads = inputs.filter(isInstancesPayload);
        const pointClouds = inputs.filter(isPointCloudPayload);

        if (instancePayloads.length > 0) {
          outputValue = joinGeometryAndInstancePayloads(meshes, instancePayloads);
        } else if (meshes.length > 0) {
          const combined = new EditableMesh();
          let totalVerts = 0;
          for (const mData of meshes) {
            if (totalVerts + mData.vertices.length > MAX_PROCEDURAL_VERTICES) {
              runtimeErrors.push(
                `Join Geometry alcanzó el límite seguro de ${MAX_PROCEDURAL_VERTICES} vértices.`,
              );
              break;
            }
            totalVerts += appendMeshInto(combined, mData);
          }
          combined.clearCustomNormals();
          combined.rebuildIndices();
          outputValue = combined.toJSON();
        } else if (pointClouds.length > 0) {
          outputValue = {
            kind: 'points',
            points: pointClouds.flatMap((pc) => pc.points),
          } satisfies EvaluatedPointCloudPayload;
        } else {
          outputValue = null;
        }
        break;
      }

      case 'subdivide_mesh': {
        const geom = ensureSerializedMesh(getInput('geometry', null), 'Subdivide Mesh');
        if (!geom) {
          outputValue = null;
          break;
        }
        const level = Math.max(0, Math.min(3, Math.round(toNum(getInput('level', 1), 1))));
        const smoothness = Math.max(0, Math.min(1, toNum(getInput('smoothness', 0), 0)));
        let mesh = EditableMesh.fromJSON(geom);
        for (let i = 0; i < level; i++) {
          if (mesh.faces.length === 0) break;
          if (mesh.vertices.length * 4 > MAX_PROCEDURAL_VERTICES) {
            runtimeErrors.push(
              `Subdivide Mesh se detuvo en el nivel ${i} para proteger el rendimiento.`,
            );
            break;
          }
          const allFaces = new Set(mesh.faces.map((f) => f.id));
          mesh = subdivideMesh(mesh, 'face', allFaces, {
            cuts: 1,
            smoothness,
            fractal: 0,
          }).mesh;
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        outputValue = mesh.toJSON();
        break;
      }

      case 'extrude_mesh': {
        const geom = ensureSerializedMesh(getInput('geometry', null), 'Extrude Mesh');
        if (!geom) {
          outputValue = null;
          break;
        }
        const distance = toNum(getInput('distance', 0.35), 0.35);
        const individual = toBool(getInput('individual', true), true);
        const axisRaw = node.params?.axis;
        const axis =
          axisRaw === 'x' || axisRaw === 'y' || axisRaw === 'z' || axisRaw === 'normal'
            ? axisRaw
            : 'normal';
        let mesh = EditableMesh.fromJSON(geom);
        const resolvedSelection = resolveSelectionForMesh(
          node,
          mesh,
          'auto',
          getInput,
        );
        if (resolvedSelection.ids.size > 0 && Math.abs(distance) > 1e-6) {
          mesh = extrudeMesh(mesh, resolvedSelection.domain, resolvedSelection.ids, {
            distance,
            axis,
            individual,
          }).mesh;
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        outputValue = mesh.toJSON();
        break;
      }

      case 'mesh_edit': {
        const geom = ensureSerializedMesh(getInput('geometry', null), 'Mesh Edit');
        if (!geom) {
          outputValue = null;
          break;
        }
        const operation = normalizeMeshEditOperation(node.params?.operation);
        const domain = normalizeGeometrySelectionDomain(node.params?.domain);
        let mesh = EditableMesh.fromJSON(geom);
        const resolved = resolveSelectionForMesh(node, mesh, domain, getInput);
        const selIds = resolved.ids;
        const selDomain = resolved.domain;

        switch (operation) {
          case 'move': {
            const tr = toVec3(getInput('translation', [0, 0, 0], ctx), [0, 0, 0]);
            if (selIds.size > 0 && (Math.abs(tr[0]) > 1e-8 || Math.abs(tr[1]) > 1e-8 || Math.abs(tr[2]) > 1e-8)) {
              const vertIds = mesh.getVertexIdsFromSelection(selDomain, selIds);
              const mat = new THREE.Matrix4().makeTranslation(tr[0], tr[1], tr[2]);
              const pivot = mesh.computeCentroid(vertIds) ?? [0, 0, 0];
              applyTransformToVertices(mesh, vertIds, mat, pivot);
            }
            break;
          }
          case 'rotate': {
            const rot = toVec3(getInput('rotation', [0, 0, 0], ctx), [0, 0, 0]);
            if (selIds.size > 0 && (Math.abs(rot[0]) > 1e-8 || Math.abs(rot[1]) > 1e-8 || Math.abs(rot[2]) > 1e-8)) {
              const vertIds = mesh.getVertexIdsFromSelection(selDomain, selIds);
              const quat = new THREE.Quaternion().setFromEuler(
                new THREE.Euler(
                  rot[0] * DEG_TO_RAD,
                  rot[1] * DEG_TO_RAD,
                  rot[2] * DEG_TO_RAD,
                  'XYZ',
                ),
              );
              const mat = new THREE.Matrix4().makeRotationFromQuaternion(quat);
              const pivot = mesh.computeCentroid(vertIds) ?? [0, 0, 0];
              applyTransformToVertices(mesh, vertIds, mat, pivot);
            }
            break;
          }
          case 'scale': {
            const sc = toVec3(getInput('scale', [1, 1, 1], ctx), [1, 1, 1]);
            if (selIds.size > 0 && (Math.abs(sc[0] - 1) > 1e-8 || Math.abs(sc[1] - 1) > 1e-8 || Math.abs(sc[2] - 1) > 1e-8)) {
              const vertIds = mesh.getVertexIdsFromSelection(selDomain, selIds);
              const mat = new THREE.Matrix4().makeScale(sc[0], sc[1], sc[2]);
              const pivot = mesh.computeCentroid(vertIds) ?? [0, 0, 0];
              applyTransformToVertices(mesh, vertIds, mat, pivot);
            }
            break;
          }
          case 'extrude': {
            const distance = toNum(getInput('distance', 0.35, ctx), 0.35);
            const individual = toBool(node.params?.individual, true);
            const axisRaw = node.params?.axis;
            const axis =
              axisRaw === 'x' || axisRaw === 'y' || axisRaw === 'z' || axisRaw === 'normal'
                ? axisRaw
                : 'normal';
            if (selIds.size > 0 && Math.abs(distance) > 1e-6) {
              mesh = extrudeMesh(mesh, selDomain, selIds, { distance, axis, individual }).mesh;
            }
            break;
          }
          case 'inset': {
            const thickness = toNum(getInput('thickness', 0.25, ctx), 0.25);
            const depth = toNum(getInput('depth', 0, ctx), 0);
            const individual = toBool(node.params?.individual, false);
            if (selIds.size > 0) {
              mesh = insetFacesMesh(mesh, selDomain, selIds, { thickness, depth, individual }).mesh;
            }
            break;
          }
          case 'bevel': {
            const width = toNum(getInput('width', 0.2, ctx), 0.2);
            const segments = Math.max(1, Math.round(toNum(getInput('segments', 1, ctx), 1)));
            const profile = toNum(getInput('profile', 0.5, ctx), 0.5);
            if (selIds.size > 0) {
              mesh = bevelMesh(mesh, selDomain, selIds, { width, segments, profile, clampOverlap: true }).mesh;
            }
            break;
          }
          case 'subdivide': {
            const cuts = Math.max(1, Math.round(toNum(getInput('cuts', 1, ctx), 1)));
            const smoothness = toNum(getInput('smoothness', 0, ctx), 0);
            if (selIds.size > 0) {
              mesh = subdivideMesh(mesh, selDomain, selIds, { cuts, smoothness, fractal: 0 }).mesh;
            }
            break;
          }
          case 'merge': {
            if (selIds.size >= 2) {
              mesh = mergeVerticesMesh(mesh, selDomain, selIds, { mode: 'center' }).mesh;
            }
            break;
          }
          case 'dissolve': {
            const maxAngleDeg = toNum(getInput('max_angle', 5, ctx), 5);
            const res = limitedDissolveMesh(mesh, selDomain, selIds, {
              maxAngleDeg,
              dissolveVertices: true,
              scope: selIds.size > 0 ? 'selection' : 'all',
            });
            if (!res.error) mesh = res.result.mesh;
            break;
          }
          case 'delete': {
            if (selIds.size > 0) {
              const deleteMode = normalizeDeleteGeometryMode(node.params?.delete_mode);
              if (selDomain === 'vertex') {
                mesh.deleteVertices(selIds);
              } else if (selDomain === 'edge') {
                mesh.deleteEdges(selIds);
              } else {
                if (deleteMode === 'only_faces') {
                  mesh.deleteFaces(selIds);
                } else {
                  mesh.deleteFacesWithUnusedGeometry(selIds);
                }
              }
            }
            break;
          }
          case 'loop_cut': {
            const cuts = Math.max(1, Math.round(toNum(getInput('cuts', 1, ctx), 1)));
            const slide = toNum(getInput('slide', 0, ctx), 0);
            const edgeId = findFirstValidLoopEdge(
              mesh,
              selDomain === 'edge' ? selIds : undefined,
            );
            if (edgeId) {
              const lcRes = loopCutMesh(mesh, { edgeId, cuts, slide });
              if (!lcRes.error) mesh = lcRes.result.mesh;
            }
            break;
          }
          case 'bridge': {
            const segments = Math.max(1, Math.round(toNum(getInput('segments', 1, ctx), 1)));
            const smoothness = toNum(getInput('smoothness', 0, ctx), 0);
            if (selIds.size >= 2) {
              const brRes = bridgeEdgeLoopsMesh(mesh, selDomain, selIds, {
                segments,
                smoothness,
                twistOffset: 0,
                reverseOrder: false,
              });
              if (!brRes.error) mesh = brRes.result.mesh;
            }
            break;
          }
        }

        mesh.clearCustomNormals();
        mesh.rebuildIndices();

        if (socketId === 'selection') {
          outputValue = buildSelectionMaskFromMesh({
            mesh,
            domain: selDomain,
            mode: 'mask',
            targetIndex: 0,
            rangeStart: 0,
            rangeEnd: 2,
            invert: false,
            evalMask: (idx) => {
              const elId = getDomainElementId(mesh, selDomain, idx);
              return Boolean(elId && selIds.has(elId));
            },
          });
          break;
        }

        outputValue = mesh.toJSON();
        break;
      }

      case 'geometry_selection': {
        const domain = normalizeGeometrySelectionDomain(node.params?.domain);
        const mode = normalizeGeometrySelectionMode(node.params?.mode);
        const targetIndex = Math.round(toNum(getInput('index', node.params?.index ?? 0, ctx), 0));
        const rangeStart = Math.round(toNum(getInput('range_start', node.params?.range_start ?? 0, ctx), 0));
        const rangeEnd = Math.round(toNum(getInput('range_end', node.params?.range_end ?? 2, ctx), 2));
        const invert = toBool(getInput('invert', node.params?.invert ?? false, ctx), false);
        const hasMaskLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'mask',
        );
        const hasGeomLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'geometry',
        );

        if (socketId === 'geometry') {
          const rawGeom = getInput('geometry', null);
          outputValue = isSerializedMesh(rawGeom)
            ? rawGeom
            : ensureSerializedMesh(rawGeom, 'Seleccionar Elementos');
          break;
        }

        if (ctx.isElementEval) {
          const maskBool = hasMaskLink
            ? Boolean(getInput('mask', true, ctx))
            : toBool(node.params?.mask, true);
          outputValue = evaluateSelectionRuleAtIndex({
            index: ctx.index,
            mode,
            targetIndex,
            rangeStart,
            rangeEnd,
            invert,
            maskValue: maskBool,
          });
          break;
        }

        if (hasGeomLink) {
          const geomData = ensureSerializedMesh(
            getInput('geometry', null),
            'Seleccionar Elementos',
          );
          if (!geomData) {
            outputValue = buildFieldOnlySelectionMask({
              domain,
              mode,
              targetIndex,
              rangeStart,
              rangeEnd,
              invert,
              maskBool: toBool(node.params?.mask, true),
            });
            break;
          }

          const mesh = EditableMesh.fromJSON(geomData);
          const staticMaskVal = hasMaskLink
            ? getInput('mask', true, DEFAULT_FIELD_CTX)
            : toBool(node.params?.mask, true);

          let evalMask:
            | ((
                index: number,
                totalCount: number,
                position: Vec3,
                normal: Vec3,
              ) => boolean)
            | undefined;

          if (isEvaluatedSelectionMask(staticMaskVal)) {
            if (staticMaskVal.isFieldOnly) {
              evalMask = (idx, count, position, normal) =>
                Boolean(
                  getInput('mask', true, {
                    index: idx,
                    count,
                    position,
                    normal,
                    seedOffset: 97,
                    isElementEval: true,
                    domain,
                  }),
                );
            } else {
              const allowedIds = resolveSelectionIdsForDomain(
                mesh,
                staticMaskVal,
                domain,
              );
              evalMask = (idx) => {
                const elId = getDomainElementId(mesh, domain, idx);
                return Boolean(elId && allowedIds.has(elId));
              };
            }
          } else if (hasMaskLink) {
            evalMask = (idx, count, position, normal) =>
              Boolean(
                getInput('mask', true, {
                  index: idx,
                  count,
                  position,
                  normal,
                  seedOffset: 97,
                  isElementEval: true,
                  domain,
                }),
              );
          } else {
            const constMask = toBool(staticMaskVal, true);
            evalMask = () => constMask;
          }

          outputValue = buildSelectionMaskFromMesh({
            mesh,
            domain,
            mode,
            targetIndex,
            rangeStart,
            rangeEnd,
            invert,
            evalMask,
          }) satisfies EvaluatedSelectionMask;
          break;
        }

        const fallbackMaskBool = hasMaskLink
          ? (() => {
              const raw = getInput('mask', true, DEFAULT_FIELD_CTX);
              return typeof raw === 'boolean' ? raw : true;
            })()
          : toBool(node.params?.mask, true);

        outputValue = buildFieldOnlySelectionMask({
          domain,
          mode,
          targetIndex,
          rangeStart,
          rangeEnd,
          invert,
          maskBool: fallbackMaskBool,
        }) satisfies EvaluatedSelectionMask;
        break;
      }

      case 'delete_geometry': {
        const geom = ensureSerializedMesh(getInput('geometry', null), 'Delete Geometry');
        if (!geom) {
          outputValue = null;
          break;
        }
        const requestedDomain = normalizeDeleteGeometryDomain(node.params?.domain);
        const deleteMode = normalizeDeleteGeometryMode(node.params?.delete_mode);
        const mesh = EditableMesh.fromJSON(geom);
        const resolved = resolveSelectionForMesh(
          node,
          mesh,
          requestedDomain,
          getInput,
        );
        if (resolved.ids.size > 0) {
          if (resolved.domain === 'vertex') {
            mesh.deleteVertices(resolved.ids);
          } else if (resolved.domain === 'edge') {
            mesh.deleteEdges(resolved.ids);
          } else {
            if (deleteMode === 'only_faces') {
              mesh.deleteFaces(resolved.ids);
            } else {
              mesh.deleteFacesWithUnusedGeometry(resolved.ids);
            }
          }
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        outputValue = mesh.toJSON();
        break;
      }

      case 'array': {
        const rawGeom = getInput('geometry', null);
        const mode = normalizeArrayDistributionMode(node.params?.mode);
        const count = Math.max(0, Math.min(500, Math.round(toNum(getInput('count', 4), 4))));
        const defaultOffset: Vec3 = mode === 'radial' ? [0, 0, 0] : [2.2, 0, 0];
        const offset = toVec3(getInput('offset', defaultOffset), defaultOffset);
        const spacing = toNum(getInput('spacing', 0), 0);
        const radius = Math.max(0, toNum(getInput('radius', 3.0), 3.0));
        const angleDeg = toNum(getInput('angle', 360), 360);
        const axis = normalizeArrayAxis(node.params?.axis);
        const alignToCenter = toBool(node.params?.align_to_center, true);
        const rotationStepDeg = toVec3(getInput('rotation', [0, 0, 0]), [0, 0, 0]);
        const scaleStep = toVec3(getInput('scale', [1, 1, 1]), [1, 1, 1]);
        const useInstances = toBool(node.params?.use_instances, true);

        const transforms = createArrayTransforms({
          count,
          mode,
          offset,
          spacing,
          radius,
          angleDeg,
          axis,
          alignToCenter,
          rotationStepDeg,
          scaleStep,
        });

        if (isInstancesPayload(rawGeom)) {
          const chained = chainArrayOverInstancesPayload(rawGeom, transforms, 1000);
          if (chained.truncated) {
            runtimeErrors.push('Array limitó el total de copias instanciadas a 1000.');
          }
          if (useInstances) {
            outputValue = chained.payload;
          } else {
            const realized = realizeInstancesPayload(chained.payload, MAX_PROCEDURAL_VERTICES);
            if (realized.truncated) {
              runtimeErrors.push(
                `Array realizó solo ${realized.realizedCount} copias (límite ${MAX_PROCEDURAL_VERTICES} vértices).`,
              );
            }
            outputValue = realized.mesh;
          }
          break;
        }

        if (!isSerializedMesh(rawGeom)) {
          outputValue = null;
          break;
        }

        const payload: EvaluatedInstancesPayload = {
          kind: 'instances',
          prototypes: [rawGeom],
          items: transforms.map((tr) => ({
            prototypeIndex: 0,
            position: tr.position,
            rotation: tr.rotation,
            scale: tr.scale,
            matrix: tr.matrix,
          })),
        };

        if (useInstances) {
          outputValue = payload;
        } else {
          const realized = realizeInstancesPayload(payload, MAX_PROCEDURAL_VERTICES);
          if (realized.truncated) {
            runtimeErrors.push(
              `Array realizó solo ${realized.realizedCount} de ${count} copias (límite ${MAX_PROCEDURAL_VERTICES} vértices).`,
            );
          }
          outputValue = realized.mesh;
        }
        break;
      }

      case 'realize_instances': {
        const rawGeom = getInput('geometry', null);
        if (isInstancesPayload(rawGeom)) {
          const realized = realizeInstancesPayload(rawGeom, MAX_PROCEDURAL_VERTICES);
          if (realized.truncated) {
            runtimeErrors.push(
              `Realize Instances limitó la conversión a ${realized.realizedCount} copias (límite ${MAX_PROCEDURAL_VERTICES} vértices).`,
            );
          }
          outputValue = realized.mesh;
        } else if (isSerializedMesh(rawGeom)) {
          outputValue = rawGeom;
        } else if (isPointCloudPayload(rawGeom)) {
          outputValue = pointsToMarkerMesh(rawGeom.points);
        } else {
          outputValue = null;
        }
        break;
      }

      case 'object_info': {
        const targetId = String(node.params?.targetObjectId ?? '').trim();
        if (options?.ownerObjectId && targetId === options.ownerObjectId) {
          runtimeErrors.push(
            'Object Info: un objeto procedural no puede referenciarse a sí mismo.',
          );
          if (socketId === 'location' || socketId === 'rotation') {
            outputValue = [0, 0, 0];
          } else if (socketId === 'scale') {
            outputValue = [1, 1, 1];
          } else {
            outputValue = null;
          }
          break;
        }

        if (!targetId) {
          runtimeErrors.push(
            'Object Info: selecciona un objeto de referencia en la escena.',
          );
          if (socketId === 'location' || socketId === 'rotation') {
            outputValue = [0, 0, 0];
          } else if (socketId === 'scale') {
            outputValue = [1, 1, 1];
          } else {
            outputValue = null;
          }
          break;
        }

        const rawTargetObj = sceneObjects?.find((o) => o.id === targetId);
        if (!rawTargetObj) {
          runtimeErrors.push(
            'Object Info: el objeto referenciado ya no existe en la escena.',
          );
          if (socketId === 'location' || socketId === 'rotation') {
            outputValue = [0, 0, 0];
          } else if (socketId === 'scale') {
            outputValue = [1, 1, 1];
          } else {
            outputValue = null;
          }
          break;
        }

        const targetObj = resolveEffectiveObjectData(
          rawTargetObj,
          sceneObjects ?? [],
        );
        const tr = rawTargetObj.transform ?? {
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        };

        if (socketId === 'location') {
          outputValue = [...tr.position] as Vec3;
          break;
        }
        if (socketId === 'rotation') {
          outputValue = [
            tr.rotation[0] * RAD_TO_DEG,
            tr.rotation[1] * RAD_TO_DEG,
            tr.rotation[2] * RAD_TO_DEG,
          ] as Vec3;
          break;
        }
        if (socketId === 'scale') {
          outputValue = [...tr.scale] as Vec3;
          break;
        }

        if (
          targetObj.objectType === 'mesh' &&
          socketId === 'geometry' &&
          targetObj.proceduralInstanceBatches &&
          targetObj.proceduralInstanceBatches.length > 0
        ) {
          const asInstance = toBool(
            getInput(
              'as_instance',
              node.params?.as_instance ?? node.params?.asInstance ?? false,
            ),
            false,
          );
          if (asInstance) {
            outputValue = {
              kind: 'instances',
              prototypes: targetObj.proceduralInstanceBatches.map((b) =>
                EditableMesh.fromJSON(b.mesh).toJSON(),
              ),
              items: targetObj.proceduralInstanceBatches.flatMap((b, protoIdx) =>
                b.transforms.map((tr) => ({
                  prototypeIndex: protoIdx,
                  position: [...tr.position] as Vec3,
                  rotation: [...tr.rotation] as Vec3,
                  scale: [...tr.scale] as Vec3,
                  matrix: [...tr.matrix],
                })),
              ),
            } satisfies EvaluatedInstancesPayload;
            break;
          }
          const realized = realizeProceduralInstanceBatches(
            targetObj.proceduralInstanceBatches,
            MAX_PROCEDURAL_VERTICES,
          );
          outputValue = realized.mesh;
          break;
        }

        if (targetObj.objectType !== 'mesh' || !isSerializedMesh(targetObj.mesh)) {
          runtimeErrors.push(
            `Object Info: "${targetObj.name}" no contiene geometría de malla.`,
          );
          outputValue = null;
          break;
        }

        // Always clone source mesh so downstream procedural operations never mutate source
        const originalClone = EditableMesh.fromJSON(targetObj.mesh).toJSON();
        if (socketId === 'original') {
          outputValue = originalClone;
          break;
        }

        let evaluatedMesh = originalClone;
        if (
          targetObj.modifiers &&
          targetObj.modifiers.length > 0 &&
          hasNonMultiresViewportModifiers(targetObj.modifiers)
        ) {
          const modRes = evaluateObjectModifiers(
            originalClone,
            targetObj.modifiers,
            {
              ownerTransform: {
                id: rawTargetObj.id,
                position: tr.position,
                rotation: tr.rotation,
                scale: tr.scale,
              },
              sceneTransformRefs: buildTransformRefsFromObjects(sceneObjects ?? []),
              sceneObjects: sceneObjects ?? [],
              multires: targetObj.multires,
            },
          );
          if (isSerializedMesh(modRes.mesh)) {
            evaluatedMesh = EditableMesh.fromJSON(modRes.mesh).toJSON();
          }
        }

        outputValue = evaluatedMesh;
        break;
      }

      case 'distribute_points_on_faces': {
        const geom = getInput('mesh', null);
        if (!isSerializedMesh(geom)) {
          outputValue = { kind: 'points', points: [] } satisfies EvaluatedPointCloudPayload;
          break;
        }
        const density = Math.max(0, Math.min(250, Math.round(toNum(getInput('density', 16), 16))));
        const seed = Math.max(0, Math.round(toNum(getInput('seed', 1), 1)));
        const alignToNormal = toBool(node.params?.alignToNormal, true);
        const mesh = EditableMesh.fromJSON(geom);

        if (density === 0 || mesh.faces.length === 0) {
          outputValue = { kind: 'points', points: [] } satisfies EvaluatedPointCloudPayload;
          break;
        }

        interface TriSample {
          a: Vec3;
          b: Vec3;
          c: Vec3;
          normal: Vec3;
          cdfEnd: number;
        }

        const tris: TriSample[] = [];
        let totalArea = 0;

        for (const face of mesh.faces) {
          const triIdx = mesh.triangulateFaceLocalIndices(face);
          for (const [i0, i1, i2] of triIdx) {
            const p0 = mesh.getVertex(face.vertexIds[i0])?.position;
            const p1 = mesh.getVertex(face.vertexIds[i1])?.position;
            const p2 = mesh.getVertex(face.vertexIds[i2])?.position;
            if (!p0 || !p1 || !p2) continue;
            const abx = p1[0] - p0[0];
            const aby = p1[1] - p0[1];
            const abz = p1[2] - p0[2];
            const acx = p2[0] - p0[0];
            const acy = p2[1] - p0[1];
            const acz = p2[2] - p0[2];
            const cx = aby * acz - abz * acy;
            const cy = abz * acx - abx * acz;
            const cz = abx * acy - aby * acx;
            const crossLen = Math.hypot(cx, cy, cz);
            if (crossLen < 1e-8) continue;
            totalArea += crossLen * 0.5;
            tris.push({
              a: p0,
              b: p1,
              c: p2,
              normal: [cx / crossLen, cy / crossLen, cz / crossLen],
              cdfEnd: totalArea,
            });
          }
        }

        const points: EvaluatedProceduralPoint[] = [];
        if (tris.length > 0 && totalArea > 0) {
          const rng = mulberry32(seed * 7919 + 137);
          const up = new THREE.Vector3(0, 0, 1);
          const nVec = new THREE.Vector3();
          const quat = new THREE.Quaternion();
          const euler = new THREE.Euler(0, 0, 0, 'XYZ');

          for (let i = 0; i < density; i++) {
            const target = rng() * totalArea;
            let lo = 0;
            let hi = tris.length - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (tris[mid].cdfEnd < target) lo = mid + 1;
              else hi = mid;
            }
            const tri = tris[lo];
            const r1 = Math.sqrt(rng());
            const r2 = rng();
            const w0 = 1 - r1;
            const w1 = r1 * (1 - r2);
            const w2 = r1 * r2;
            const px = tri.a[0] * w0 + tri.b[0] * w1 + tri.c[0] * w2;
            const py = tri.a[1] * w0 + tri.b[1] * w1 + tri.c[1] * w2;
            const pz = tri.a[2] * w0 + tri.b[2] * w1 + tri.c[2] * w2;

            let rot: Vec3 = [0, 0, 0];
            if (alignToNormal) {
              nVec.set(tri.normal[0], tri.normal[1], tri.normal[2]).normalize();
              if (nVec.z < -0.9999) {
                quat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
              } else {
                quat.setFromUnitVectors(up, nVec);
              }
              euler.setFromQuaternion(quat, 'XYZ');
              rot = [
                euler.x * RAD_TO_DEG,
                euler.y * RAD_TO_DEG,
                euler.z * RAD_TO_DEG,
              ];
            }

            points.push({
              position: [px, py, pz],
              normal: [...tri.normal],
              rotation: rot,
              scale: [1, 1, 1],
            });
          }
        }

        outputValue = { kind: 'points', points } satisfies EvaluatedPointCloudPayload;
        break;
      }

      case 'instance_on_points': {
        const pointsInput = getInput('points', null);
        const instanceGeom = getInput('geometry', null);

        let points: EvaluatedProceduralPoint[] = [];
        if (isPointCloudPayload(pointsInput)) {
          points = pointsInput.points;
        } else if (isSerializedMesh(pointsInput)) {
          const ptsMesh = EditableMesh.fromJSON(pointsInput);
          points = ptsMesh.vertices.map((v) => ({
            position: [...v.position],
            normal: ptsMesh.computeVertexNormal(v.id),
            rotation: [0, 0, 0] as Vec3,
            scale: [1, 1, 1] as Vec3,
          }));
        }

        if (!isSerializedMesh(instanceGeom)) {
          if (points.length > 0 || pointsInput !== null) {
            runtimeErrors.push('Instance on Points requiere una geometría conectada en Instance.');
          } else {
            runtimeErrors.push('Instance on Points requiere Puntos y una geometría en Instance.');
          }
          outputValue = null;
          break;
        }

        const combined = new EditableMesh();
        const instanceRecords: NonNullable<EvaluatedProceduralResult['instances']> = [];
        const hasRotLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'rotation',
        );
        const hasScaleLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'scale',
        );
        const staticRot = toVec3(getParamOrSocket(node, 'rotation', [0, 0, 0]), [0, 0, 0]);
        const staticScale = toVec3(getParamOrSocket(node, 'scale', [1, 1, 1]), [1, 1, 1]);

        let totalVerts = 0;
        const perInstanceVerts = instanceGeom.vertices.length;
        for (let i = 0; i < points.length; i++) {
          if (totalVerts + perInstanceVerts > MAX_PROCEDURAL_VERTICES) {
            runtimeErrors.push(
              `Instance on Points limitó a ${i} copias (límite ${MAX_PROCEDURAL_VERTICES} vértices).`,
            );
            break;
          }
          const pt = points[i];
          const rotCtx: FieldEvalContext = {
            index: i,
            count: points.length,
            position: pt.position,
            normal: pt.normal,
            seedOffset: 31,
          };
          const scaleCtx: FieldEvalContext = {
            index: i,
            count: points.length,
            position: pt.position,
            normal: pt.normal,
            seedOffset: 71,
          };
          const userRot = hasRotLink
            ? toVec3(getInput('rotation', [0, 0, 0], rotCtx), [0, 0, 0])
            : staticRot;
          const userScale = hasScaleLink
            ? toVec3(getInput('scale', [1, 1, 1], scaleCtx), [1, 1, 1])
            : staticScale;

          const rotDeg: [number, number, number] = [
            pt.rotation[0] + userRot[0],
            pt.rotation[1] + userRot[1],
            pt.rotation[2] + userRot[2],
          ];
          const scaleVec: [number, number, number] = [
            pt.scale[0] * userScale[0],
            pt.scale[1] * userScale[1],
            pt.scale[2] * userScale[2],
          ];

          const mat = new THREE.Matrix4().compose(
            new THREE.Vector3(pt.position[0], pt.position[1], pt.position[2]),
            new THREE.Quaternion().setFromEuler(
              new THREE.Euler(
                rotDeg[0] * DEG_TO_RAD,
                rotDeg[1] * DEG_TO_RAD,
                rotDeg[2] * DEG_TO_RAD,
                'XYZ',
              ),
            ),
            new THREE.Vector3(scaleVec[0], scaleVec[1], scaleVec[2]),
          );
          totalVerts += appendMeshInto(combined, instanceGeom, mat);
          instanceRecords.push({
            position: [...pt.position],
            rotation: rotDeg,
            scale: scaleVec,
          });
        }

        resolvedInstances = instanceRecords;
        combined.clearCustomNormals();
        combined.rebuildIndices();
        outputValue = combined.toJSON();
        break;
      }

      case 'set_material': {
        const geom = getInput('geometry', null);
        const rawMat = getInput('material', node.params?.material ?? '');
        let matId = typeof rawMat === 'string' ? rawMat.trim() : '';
        if (!matId && projectMaterials && projectMaterials.length > 0) {
          matId = projectMaterials[0].id;
        }
        if (isInstancesPayload(geom)) {
          if (matId) {
            resolvedMaterialId = matId;
            outputValue = setMaterialOnInstancesPayload(geom, matId);
          } else {
            outputValue = geom;
          }
          break;
        }
        if (!isSerializedMesh(geom)) {
          outputValue = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(geom);
        if (matId) {
          for (const f of mesh.faces) {
            f.materialId = matId;
          }
          resolvedMaterialId = matId;
        }
        outputValue = mesh.toJSON();
        break;
      }

      case 'random_value': {
        const minVal = toNum(getInput('min', 0), 0);
        const maxVal = toNum(getInput('max', 1), 1);
        const seed = Math.round(toNum(getInput('seed', 0), 0));
        const rng = mulberry32(
          (seed * 2654435761 + ctx.index * 1597334677 + ctx.seedOffset * 374761393) | 0,
        );
        const r0 = rng();
        const r1 = rng();
        const r2 = rng();
        const span = maxVal - minVal;
        const isInt = node.params?.dataType === 'integer';
        if (socketId === 'vector') {
          const x = minVal + r0 * span;
          const y = minVal + r1 * span;
          const z = minVal + r2 * span;
          outputValue = (
            isInt ? [Math.round(x), Math.round(y), Math.round(z)] : [x, y, z]
          ) satisfies Vec3;
        } else {
          const val = minVal + r0 * span;
          outputValue = isInt ? Math.round(val) : val;
        }
        break;
      }

      case 'noise_texture': {
        const hasVecLink = graph.links.some(
          (l) => l.toNodeId === nodeId && l.toSocketId === 'vector',
        );
        const coord = hasVecLink
          ? toVec3(getInput('vector', ctx.position), ctx.position)
          : ctx.position;
        const w = toNum(getInput('w', 0), 0);
        const scale = Math.max(0.01, toNum(getInput('scale', 2.2), 2.2));
        const detail = Math.max(0, Math.min(12, toNum(getInput('detail', 2), 2)));
        const roughness = Math.max(0, Math.min(1, toNum(getInput('roughness', 0.5), 0.5)));
        const distortion = Math.max(0, toNum(getInput('distortion', 0), 0));
        const amplitude = toNum(node.params?.amplitude, 0.6);
        const dims =
          node.params?.dimensions === '1D' ||
          node.params?.dimensions === '2D' ||
          node.params?.dimensions === '4D'
            ? node.params.dimensions
            : '3D';

        const sample = evaluateNoiseSample(
          {
            dimensions: dims,
            w,
            scale,
            detail,
            roughness,
            lacunarity: 2,
            offset: 0,
            distortion,
            normalize: true,
          },
          coord,
        );

        if (socketId === 'factor') {
          outputValue = sample.factor;
        } else if (socketId === 'color') {
          outputValue = sample.color;
        } else {
          // Displacement vector centered around 0 scaled by amplitude
          outputValue = [
            (sample.color[0] - 0.5) * 2 * amplitude,
            (sample.color[1] - 0.5) * 2 * amplitude,
            (sample.color[2] - 0.5) * 2 * amplitude,
          ] satisfies Vec3;
        }
        break;
      }

      case 'separate_xyz': {
        const vec = toVec3(
          getInput('vector', node.params?.vector ?? [0, 0, 0], ctx),
          [0, 0, 0],
        );
        if (socketId === 'x') {
          outputValue = sanitizeFinite(vec[0]);
        } else if (socketId === 'y') {
          outputValue = sanitizeFinite(vec[1]);
        } else {
          outputValue = sanitizeFinite(vec[2]);
        }
        break;
      }

      case 'math': {
        const op = normalizeMathOperationId(node.params?.operation);
        const meta = getMathOperationMeta(op);
        const defaultA = Number(meta.inputs.find((i) => i.id === 'a')?.defaultValue ?? 0);
        const defaultB = Number(meta.inputs.find((i) => i.id === 'b')?.defaultValue ?? 0);
        const aVal = toNum(getInput('a', defaultA, ctx), defaultA);
        const bVal = toNum(getInput('b', defaultB, ctx), defaultB);
        const minVal = toNum(getInput('min', 0, ctx), 0);
        const maxVal = toNum(getInput('max', 1, ctx), 1);
        const epsVal = toNum(getInput('epsilon', 0.001, ctx), 0.001);
        const distVal = toNum(getInput('distance', 0.5, ctx), 0.5);
        outputValue = evaluateMathOperationValue(
          op,
          aVal,
          bVal,
          minVal,
          maxVal,
          epsVal,
          distVal,
        );
        break;
      }

      case 'group_output': {
        const geom = getInput('geometry', null);
        if (isSerializedMesh(geom) || isInstancesPayload(geom)) {
          outputValue = geom;
        } else if (isPointCloudPayload(geom)) {
          outputValue = pointsToMarkerMesh(geom.points);
        } else {
          outputValue = null;
        }
        break;
      }

      default:
        outputValue = null;
      }
    }

    if (!ctx.isElementEval && !fieldDependent) {
      staticCache.set(`${nodeId}::${socketId}`, outputValue);
    }
    return outputValue;
  };

  try {
    const outPayload = evaluateNodeOutput(outputNode.id, 'geometry', DEFAULT_FIELD_CTX);
    const pendingList = Array.from(pendingCustomRequests.values());
    if (pendingList.length > 0 && typeof Worker !== 'undefined') {
      scheduleCustomNodeEvaluations(pendingList);
    }

    if (isInstancesPayload(outPayload)) {
      const instanceBatches = toProceduralInstanceBatches(outPayload);
      const primaryMesh = outPayload.prototypes[0] ?? new EditableMesh().toJSON();
      let logicalVertCount = 0;
      let logicalFaceCount = 0;
      for (const item of outPayload.items) {
        const proto = outPayload.prototypes[item.prototypeIndex];
        if (proto) {
          logicalVertCount += proto.vertices.length;
          logicalFaceCount += proto.faces.length;
        }
      }
      const outInstances = outPayload.items.map((item) => ({
        position: [...item.position] as [number, number, number],
        rotation: [...item.rotation] as [number, number, number],
        scale: [...item.scale] as [number, number, number],
      }));
      return {
        ok: runtimeErrors.length === 0,
        mesh: primaryMesh,
        isInstanced: true,
        instanceBatches,
        instances: outInstances,
        ...(resolvedMaterialId ? { materialId: resolvedMaterialId } : {}),
        vertexCount: logicalVertCount,
        faceCount: logicalFaceCount,
        errors: [...new Set(runtimeErrors)],
        ...(pendingCustomNodeIds.size > 0
          ? {
              pendingCustomNodeIds: Array.from(pendingCustomNodeIds),
              pendingCustomRequests: pendingList,
            }
          : {}),
      };
    }

    const mesh = isSerializedMesh(outPayload) ? outPayload : null;
    if (!mesh) {
      return {
        ok: false,
        mesh: null,
        materialId: resolvedMaterialId,
        instances: resolvedInstances,
        vertexCount: 0,
        faceCount: 0,
        errors:
          runtimeErrors.length > 0
            ? [...new Set(runtimeErrors)]
            : pendingList.length > 0
              ? []
              : ['Conecta una geometría al nodo Group Output para generar la malla 3D.'],
        ...(pendingCustomNodeIds.size > 0
          ? {
              pendingCustomNodeIds: Array.from(pendingCustomNodeIds),
              pendingCustomRequests: pendingList,
            }
          : {}),
      };
    }

    return {
      ok: runtimeErrors.length === 0,
      mesh,
      ...(resolvedMaterialId ? { materialId: resolvedMaterialId } : {}),
      ...(resolvedInstances ? { instances: resolvedInstances } : {}),
      vertexCount: mesh.vertices.length,
      faceCount: mesh.faces.length,
      errors: [...new Set(runtimeErrors)],
      ...(pendingCustomNodeIds.size > 0
        ? {
            pendingCustomNodeIds: Array.from(pendingCustomNodeIds),
            pendingCustomRequests: pendingList,
          }
        : {}),
    };
  } catch (err) {
    return {
      ok: false,
      mesh: null,
      vertexCount: 0,
      faceCount: 0,
      errors: [
        err instanceof Error
          ? err.message
          : 'Error inesperado al evaluar el grafo procedural.',
      ],
    };
  }
}
