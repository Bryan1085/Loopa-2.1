/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SerializedEditableMesh } from '../mesh/EditableMesh';
import type { ProceduralSocketType } from './nodeGraphTypes';
import {
  checkCustomNodeCodeSecurity,
  type CustomNodePackage,
  validateCustomNodePackage,
} from './customNodeTypes';

export const CUSTOM_NODE_MAX_VERTICES = 40000;
export const CUSTOM_NODE_MAX_FACES = 40000;
export const CUSTOM_NODE_DEFAULT_TIMEOUT_MS = 650;

export interface CustomNodeSandboxStats {
  vertexCount: number;
  edgeCount: number;
  faceCount: number;
}

export interface CustomNodeSandboxResult {
  ok: boolean;
  outputs: Record<string, unknown>;
  primaryGeometry: SerializedEditableMesh | null;
  errors: string[];
  warnings: string[];
  durationMs: number;
  stats: CustomNodeSandboxStats;
}

export interface CustomNodeSandboxOptions {
  timeoutMs?: number;
}

/**
 * Self-contained pure JS source of the safe LOOPA Sandbox Runtime injected into
 * the isolated Web Worker (or isolated Node VM during automated tests).
 * Contains ZERO DOM/window/network/storage/LOOPA-Core references.
 */
const SANDBOX_PREAMBLE_SOURCE = `
'use strict';
const __MAX_VERTS = ${CUSTOM_NODE_MAX_VERTICES};
const __MAX_FACES = ${CUSTOM_NODE_MAX_FACES};
const __DEG2RAD = Math.PI / 180;

function __toNum(v, fb) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fb;
}
function __toInt(v, fb) {
  return Math.round(__toNum(v, fb));
}
function __toBool(v, fb) {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1) return true;
  if (v === 'false' || v === 0) return false;
  return Boolean(fb);
}
function __toVec3(v, fb) {
  const d = Array.isArray(fb) ? fb : [0, 0, 0];
  if (Array.isArray(v)) {
    return [__toNum(v[0], d[0]), __toNum(v[1], d[1]), __toNum(v[2], d[2])];
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    return [v, v, v];
  }
  return [d[0], d[1], d[2]];
}
function __seededRandom(seed) {
  let a = (Math.round(__toNum(seed, 1)) | 0) >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function __hash3(x, y, z) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}
function __lerp(a, b, t) {
  return a + (b - a) * t;
}
function __valueNoise3D(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const n000 = __hash3(ix, iy, iz), n100 = __hash3(ix + 1, iy, iz);
  const n010 = __hash3(ix, iy + 1, iz), n110 = __hash3(ix + 1, iy + 1, iz);
  const n001 = __hash3(ix, iy, iz + 1), n101 = __hash3(ix + 1, iy, iz + 1);
  const n011 = __hash3(ix, iy + 1, iz + 1), n111 = __hash3(ix + 1, iy + 1, iz + 1);
  const nx00 = __lerp(n000, n100, ux);
  const nx10 = __lerp(n010, n110, ux);
  const nx01 = __lerp(n001, n101, ux);
  const nx11 = __lerp(n011, n111, ux);
  const nxy0 = __lerp(nx00, nx10, uy);
  const nxy1 = __lerp(nx01, nx11, uy);
  return __lerp(nxy0, nxy1, uz) * 2 - 1;
}

function __wrapVertex(id, x, y, z, uv) {
  const pos = [__toNum(x, 0), __toNum(y, 0), __toNum(z, 0)];
  const v = { id: String(id), position: pos };
  if (Array.isArray(uv) && uv.length >= 2) {
    v.uv = [__toNum(uv[0], 0), __toNum(uv[1], 0)];
  }
  Object.defineProperties(v, {
    x: { get: () => pos[0], set: (val) => { pos[0] = __toNum(val, pos[0]); }, enumerable: true },
    y: { get: () => pos[1], set: (val) => { pos[1] = __toNum(val, pos[1]); }, enumerable: true },
    z: { get: () => pos[2], set: (val) => { pos[2] = __toNum(val, pos[2]); }, enumerable: true },
  });
  return v;
}

let __vidSeq = 1;
let __fidSeq = 1;
function __nextVId() { return 'cv_' + (__vidSeq++); }
function __nextFId() { return 'cf_' + (__fidSeq++); }

function __createEmptyMesh() {
  return { vertices: [], edges: [], faces: [] };
}

function __addVertex(mesh, x, y, z, uv) {
  if (mesh.vertices.length >= __MAX_VERTS) {
    throw new Error('Límite de seguridad excedido: máximo ' + __MAX_VERTS + ' vértices.');
  }
  const v = __wrapVertex(__nextVId(), x, y, z, uv);
  mesh.vertices.push(v);
  return v;
}

function __addFace(mesh, vertexIds, materialId) {
  if (mesh.faces.length >= __MAX_FACES) {
    throw new Error('Límite de seguridad excedido: máximo ' + __MAX_FACES + ' caras.');
  }
  if (!Array.isArray(vertexIds) || vertexIds.length < 3) return null;
  const f = { id: __nextFId(), vertexIds: vertexIds.map(String) };
  if (typeof materialId === 'string' && materialId) f.materialId = materialId;
  mesh.faces.push(f);
  return f;
}

function __cloneMesh(src) {
  if (!src || !Array.isArray(src.vertices) || !Array.isArray(src.faces)) {
    return __createEmptyMesh();
  }
  const out = __createEmptyMesh();
  const idMap = new Map();
  for (let i = 0; i < src.vertices.length; i++) {
    const sv = src.vertices[i];
    if (!sv) continue;
    const p = Array.isArray(sv.position) ? sv.position : [sv.x ?? 0, sv.y ?? 0, sv.z ?? 0];
    const nv = __addVertex(out, p[0], p[1], p[2], sv.uv);
    idMap.set(String(sv.id || i), nv.id);
  }
  for (let i = 0; i < src.faces.length; i++) {
    const sf = src.faces[i];
    if (!sf || !Array.isArray(sf.vertexIds)) continue;
    const mapped = [];
    for (let j = 0; j < sf.vertexIds.length; j++) {
      const m = idMap.get(String(sf.vertexIds[j]));
      if (m) mapped.push(m);
    }
    if (mapped.length >= 3) {
      __addFace(out, mapped, sf.materialId);
    }
  }
  return out;
}

function __createBox(width = 2, depth = 2, height = 2, segX = 1, segY = 1, segZ = 1) {
  const sx = Math.max(0.01, Math.abs(__toNum(width, 2)));
  const sy = Math.max(0.01, Math.abs(__toNum(depth, 2)));
  const sz = Math.max(0.01, Math.abs(__toNum(height, 2)));
  const nx = Math.max(2, Math.min(24, Math.round(__toNum(segX, 1)) + 1));
  const ny = Math.max(2, Math.min(24, Math.round(__toNum(segY, 1)) + 1));
  const nz = Math.max(2, Math.min(24, Math.round(__toNum(segZ, 1)) + 1));
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const mesh = __createEmptyMesh();
  const vmap = new Map();
  function getV(ix, iy, iz) {
    const k = ix + ':' + iy + ':' + iz;
    if (vmap.has(k)) return vmap.get(k);
    const id = __addVertex(
      mesh,
      -hx + (ix / (nx - 1)) * sx,
      -hy + (iy / (ny - 1)) * sy,
      -hz + (iz / (nz - 1)) * sz
    ).id;
    vmap.set(k, id);
    return id;
  }
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      __addFace(mesh, [getV(ix, iy, nz - 1), getV(ix + 1, iy, nz - 1), getV(ix + 1, iy + 1, nz - 1), getV(ix, iy + 1, nz - 1)]);
      __addFace(mesh, [getV(ix + 1, iy, 0), getV(ix, iy, 0), getV(ix, iy + 1, 0), getV(ix + 1, iy + 1, 0)]);
    }
  }
  for (let ix = 0; ix < nx - 1; ix++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      __addFace(mesh, [getV(ix, 0, iz), getV(ix + 1, 0, iz), getV(ix + 1, 0, iz + 1), getV(ix, 0, iz + 1)]);
      __addFace(mesh, [getV(ix + 1, ny - 1, iz), getV(ix, ny - 1, iz), getV(ix, ny - 1, iz + 1), getV(ix + 1, ny - 1, iz + 1)]);
    }
  }
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let iz = 0; iz < nz - 1; iz++) {
      __addFace(mesh, [getV(nx - 1, iy, iz), getV(nx - 1, iy + 1, iz), getV(nx - 1, iy + 1, iz + 1), getV(nx - 1, iy, iz + 1)]);
      __addFace(mesh, [getV(0, iy + 1, iz), getV(0, iy, iz), getV(0, iy, iz + 1), getV(0, iy + 1, iz + 1)]);
    }
  }
  return mesh;
}

function __createGrid(sizeX = 4, sizeY = 4, vertsX = 8, vertsY = 8) {
  const sx = Math.max(0.05, Math.abs(__toNum(sizeX, 4)));
  const sy = Math.max(0.05, Math.abs(__toNum(sizeY, 4)));
  const nx = Math.max(2, Math.min(64, __toInt(vertsX, 8)));
  const ny = Math.max(2, Math.min(64, __toInt(vertsY, 8)));
  const hx = sx / 2, hy = sy / 2;
  const mesh = __createEmptyMesh();
  const grid = [];
  for (let iy = 0; iy < ny; iy++) {
    const row = [];
    const y = -hy + (iy / (ny - 1)) * sy;
    for (let ix = 0; ix < nx; ix++) {
      const x = -hx + (ix / (nx - 1)) * sx;
      row.push(__addVertex(mesh, x, y, 0, [ix / (nx - 1), iy / (ny - 1)]).id);
    }
    grid.push(row);
  }
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      __addFace(mesh, [grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]]);
    }
  }
  return mesh;
}

function __createCylinder(radius = 1, height = 2, segments = 16, fillCaps = true) {
  const r = Math.max(0.01, Math.abs(__toNum(radius, 1)));
  const h = Math.max(0.01, Math.abs(__toNum(height, 2)));
  const seg = Math.max(3, Math.min(64, __toInt(segments, 16)));
  const half = h / 2;
  const mesh = __createEmptyMesh();
  const top = [], bot = [];
  for (let s = 0; s < seg; s++) {
    const t = (s / seg) * Math.PI * 2;
    const x = Math.cos(t) * r, y = Math.sin(t) * r;
    top.push(__addVertex(mesh, x, y, half).id);
    bot.push(__addVertex(mesh, x, y, -half).id);
  }
  for (let s = 0; s < seg; s++) {
    const ns = (s + 1) % seg;
    __addFace(mesh, [top[s], bot[s], bot[ns], top[ns]]);
  }
  if (fillCaps) {
    __addFace(mesh, top);
    __addFace(mesh, [...bot].reverse());
  }
  return mesh;
}

function __createUVSphere(radius = 1, segments = 16, rings = 12) {
  const r = Math.max(0.01, Math.abs(__toNum(radius, 1)));
  const seg = Math.max(3, Math.min(64, __toInt(segments, 16)));
  const rng = Math.max(3, Math.min(48, __toInt(rings, 12)));
  const mesh = __createEmptyMesh();
  const topV = __addVertex(mesh, 0, 0, r).id;
  const ringGrid = [];
  for (let ir = 1; ir < rng; ir++) {
    const phi = (ir / rng) * Math.PI;
    const sinP = Math.sin(phi), cosP = Math.cos(phi);
    const row = [];
    for (let s = 0; s < seg; s++) {
      const th = (s / seg) * Math.PI * 2;
      row.push(__addVertex(mesh, r * sinP * Math.cos(th), r * sinP * Math.sin(th), r * cosP).id);
    }
    ringGrid.push(row);
  }
  const botV = __addVertex(mesh, 0, 0, -r).id;
  for (let s = 0; s < seg; s++) {
    const ns = (s + 1) % seg;
    __addFace(mesh, [topV, ringGrid[0][s], ringGrid[0][ns]]);
  }
  for (let ir = 0; ir < ringGrid.length - 1; ir++) {
    for (let s = 0; s < seg; s++) {
      const ns = (s + 1) % seg;
      __addFace(mesh, [ringGrid[ir][s], ringGrid[ir + 1][s], ringGrid[ir + 1][ns], ringGrid[ir][ns]]);
    }
  }
  const lastRing = ringGrid[ringGrid.length - 1];
  for (let s = 0; s < seg; s++) {
    const ns = (s + 1) % seg;
    __addFace(mesh, [lastRing[s], botV, lastRing[ns]]);
  }
  return mesh;
}

function __translate(mesh, dx = 0, dy = 0, dz = 0) {
  const ox = __toNum(dx, 0), oy = __toNum(dy, 0), oz = __toNum(dz, 0);
  if (mesh && Array.isArray(mesh.vertices)) {
    for (const v of mesh.vertices) {
      v.position[0] += ox;
      v.position[1] += oy;
      v.position[2] += oz;
    }
  }
  return mesh;
}

function __scale(mesh, sx = 1, sy = sx, sz = sx) {
  const xk = __toNum(sx, 1), yk = __toNum(sy, xk), zk = __toNum(sz, xk);
  if (mesh && Array.isArray(mesh.vertices)) {
    for (const v of mesh.vertices) {
      v.position[0] *= xk;
      v.position[1] *= yk;
      v.position[2] *= zk;
    }
  }
  return mesh;
}

function __rotate(mesh, rxDeg = 0, ryDeg = 0, rzDeg = 0) {
  const rx = __toNum(rxDeg, 0) * __DEG2RAD;
  const ry = __toNum(ryDeg, 0) * __DEG2RAD;
  const rz = __toNum(rzDeg, 0) * __DEG2RAD;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  if (mesh && Array.isArray(mesh.vertices)) {
    for (const v of mesh.vertices) {
      let x = v.position[0], y = v.position[1], z = v.position[2];
      // X
      const y1 = y * cx - z * sx, z1 = y * sx + z * cx;
      y = y1; z = z1;
      // Y
      const x2 = x * cy + z * sy, z2 = -x * sy + z * cy;
      x = x2; z = z2;
      // Z
      const x3 = x * cz - y * sz, y3 = x * sz + y * cz;
      v.position[0] = x3;
      v.position[1] = y3;
      v.position[2] = z;
    }
  }
  return mesh;
}

function __mergeMeshes(list) {
  const combined = __createEmptyMesh();
  if (!Array.isArray(list)) return combined;
  for (const m of list) {
    if (!m || !Array.isArray(m.vertices) || !Array.isArray(m.faces)) continue;
    const idMap = new Map();
    for (const sv of m.vertices) {
      const p = Array.isArray(sv.position) ? sv.position : [sv.x ?? 0, sv.y ?? 0, sv.z ?? 0];
      const nv = __addVertex(combined, p[0], p[1], p[2], sv.uv);
      idMap.set(sv.id, nv.id);
    }
    for (const sf of m.faces) {
      const mapped = [];
      for (const vid of sf.vertexIds) {
        const mv = idMap.get(vid);
        if (mv) mapped.push(mv);
      }
      if (mapped.length >= 3) __addFace(combined, mapped, sf.materialId);
    }
  }
  return combined;
}

function __getBounds(mesh) {
  if (!mesh || !Array.isArray(mesh.vertices) || mesh.vertices.length === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], center: [0, 0, 0] };
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of mesh.vertices) {
    const p = v.position;
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
  };
}

const __loopa = Object.freeze({
  mesh: Object.freeze({
    createEmpty: __createEmptyMesh,
    clone: __cloneMesh,
    createBox: __createBox,
    createCube: (size = 2) => __createBox(size, size, size),
    createGrid: __createGrid,
    createCylinder: __createCylinder,
    createUVSphere: __createUVSphere,
    addVertex: __addVertex,
    addFace: __addFace,
    translate: __translate,
    rotate: __rotate,
    scale: __scale,
    merge: __mergeMeshes,
    getBounds: __getBounds,
  }),
  vec3: Object.freeze({
    create: (x = 0, y = 0, z = 0) => [__toNum(x, 0), __toNum(y, 0), __toNum(z, 0)],
    add: (a, b) => [__toNum(a?.[0], 0) + __toNum(b?.[0], 0), __toNum(a?.[1], 0) + __toNum(b?.[1], 0), __toNum(a?.[2], 0) + __toNum(b?.[2], 0)],
    sub: (a, b) => [__toNum(a?.[0], 0) - __toNum(b?.[0], 0), __toNum(a?.[1], 0) - __toNum(b?.[1], 0), __toNum(a?.[2], 0) - __toNum(b?.[2], 0)],
    scale: (a, s) => { const k = __toNum(s, 1); return [__toNum(a?.[0], 0) * k, __toNum(a?.[1], 0) * k, __toNum(a?.[2], 0) * k]; },
    dot: (a, b) => __toNum(a?.[0], 0) * __toNum(b?.[0], 0) + __toNum(a?.[1], 0) * __toNum(b?.[1], 0) + __toNum(a?.[2], 0) * __toNum(b?.[2], 0),
    cross: (a, b) => {
      const ax = __toNum(a?.[0], 0), ay = __toNum(a?.[1], 0), az = __toNum(a?.[2], 0);
      const bx = __toNum(b?.[0], 0), by = __toNum(b?.[1], 0), bz = __toNum(b?.[2], 0);
      return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    },
    length: (a) => Math.hypot(__toNum(a?.[0], 0), __toNum(a?.[1], 0), __toNum(a?.[2], 0)),
    normalize: (a) => {
      const ax = __toNum(a?.[0], 0), ay = __toNum(a?.[1], 0), az = __toNum(a?.[2], 0);
      const len = Math.hypot(ax, ay, az);
      return len > 1e-8 ? [ax / len, ay / len, az / len] : [0, 0, 1];
    },
    lerp: (a, b, t) => {
      const kt = __toNum(t, 0);
      return [
        __lerp(__toNum(a?.[0], 0), __toNum(b?.[0], 0), kt),
        __lerp(__toNum(a?.[1], 0), __toNum(b?.[1], 0), kt),
        __lerp(__toNum(a?.[2], 0), __toNum(b?.[2], 0), kt),
      ];
    },
    distance: (a, b) => Math.hypot(
      __toNum(a?.[0], 0) - __toNum(b?.[0], 0),
      __toNum(a?.[1], 0) - __toNum(b?.[1], 0),
      __toNum(a?.[2], 0) - __toNum(b?.[2], 0)
    ),
  }),
  math: Object.freeze({
    clamp: (v, min, max) => Math.min(__toNum(max, 1), Math.max(__toNum(min, 0), __toNum(v, 0))),
    lerp: (a, b, t) => __lerp(__toNum(a, 0), __toNum(b, 0), __toNum(t, 0)),
    degToRad: (d) => __toNum(d, 0) * __DEG2RAD,
    radToDeg: (r) => __toNum(r, 0) / __DEG2RAD,
    toNumber: __toNum,
    toInt: __toInt,
    toBoolean: __toBool,
    toVec3: __toVec3,
    fract: (x) => { const n = __toNum(x, 0); return n - Math.floor(n); },
    smoothstep: (e0, e1, x) => {
      const a = __toNum(e0, 0), b = __toNum(e1, 1);
      const t = Math.max(0, Math.min(1, (__toNum(x, 0) - a) / (b - a || 1)));
      return t * t * (3 - 2 * t);
    },
    seededRandom: __seededRandom,
  }),
  noise: Object.freeze({
    value3D: (x, y, z) => __valueNoise3D(__toNum(x, 0), __toNum(y, 0), __toNum(z, 0)),
  }),
});

function __serializeCleanMesh(rawMesh) {
  if (!rawMesh || typeof rawMesh !== 'object' || !Array.isArray(rawMesh.vertices) || !Array.isArray(rawMesh.faces)) {
    return null;
  }
  if (rawMesh.vertices.length > __MAX_VERTS || rawMesh.faces.length > __MAX_FACES) {
    throw new Error('La malla excede el límite permitido de vértices o caras.');
  }
  const verts = [];
  const validIds = new Set();
  for (let i = 0; i < rawMesh.vertices.length; i++) {
    const sv = rawMesh.vertices[i];
    if (!sv || typeof sv !== 'object') continue;
    const id = String(sv.id || ('v_' + i));
    const px = Array.isArray(sv.position) ? sv.position[0] : sv.x;
    const py = Array.isArray(sv.position) ? sv.position[1] : sv.y;
    const pz = Array.isArray(sv.position) ? sv.position[2] : sv.z;
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
      throw new Error('La geometría contiene coordenadas no finitas (NaN/Infinity).');
    }
    validIds.add(id);
    const vObj = { id, position: [Number(px), Number(py), Number(pz)] };
    if (Array.isArray(sv.uv) && sv.uv.length >= 2 && Number.isFinite(sv.uv[0]) && Number.isFinite(sv.uv[1])) {
      vObj.uv = [Number(sv.uv[0]), Number(sv.uv[1])];
    }
    verts.push(vObj);
  }
  const faces = [];
  const edgeKeys = new Set();
  const edges = [];
  let eSeq = 1;
  for (let i = 0; i < rawMesh.faces.length; i++) {
    const sf = rawMesh.faces[i];
    if (!sf || !Array.isArray(sf.vertexIds)) continue;
    const vids = sf.vertexIds.map(String).filter((vid) => validIds.has(vid));
    if (vids.length < 3) continue;
    const fObj = { id: String(sf.id || ('f_' + i)), vertexIds: vids };
    if (typeof sf.materialId === 'string' && sf.materialId) fObj.materialId = sf.materialId;
    faces.push(fObj);
    for (let j = 0; j < vids.length; j++) {
      const a = vids[j], b = vids[(j + 1) % vids.length];
      if (a === b) continue;
      const key = a < b ? a + '|' + b : b + '|' + a;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push({ id: 'e_' + (eSeq++), v0: a, v1: b });
      }
    }
  }
  return { vertices: verts, edges, faces };
}
`;

function sanitizeMeshOnMainThread(raw: unknown): SerializedEditableMesh | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    vertices?: Array<{ id?: unknown; position?: unknown; uv?: unknown }>;
    faces?: Array<{ id?: unknown; vertexIds?: unknown; materialId?: unknown }>;
    edges?: Array<{ id?: unknown; v0?: unknown; v1?: unknown }>;
  };
  if (!Array.isArray(candidate.vertices) || !Array.isArray(candidate.faces)) {
    return null;
  }
  if (
    candidate.vertices.length > CUSTOM_NODE_MAX_VERTICES ||
    candidate.faces.length > CUSTOM_NODE_MAX_FACES
  ) {
    throw new Error(
      `Límite de geometría excedido (máx ${CUSTOM_NODE_MAX_VERTICES} vértices / ${CUSTOM_NODE_MAX_FACES} caras).`,
    );
  }

  const validIds = new Set<string>();
  const vertices: SerializedEditableMesh['vertices'] = [];
  for (let i = 0; i < candidate.vertices.length; i++) {
    const v = candidate.vertices[i];
    if (!v || !Array.isArray(v.position) || v.position.length < 3) continue;
    const x = Number(v.position[0]);
    const y = Number(v.position[1]);
    const z = Number(v.position[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('Coordenadas inválidas en la malla devuelta por el nodo.');
    }
    const id = String(v.id ?? `v_${i}`);
    validIds.add(id);
    vertices.push({
      id,
      position: [x, y, z],
      ...(Array.isArray(v.uv) && v.uv.length >= 2
        ? { uv: [Number(v.uv[0]) || 0, Number(v.uv[1]) || 0] as [number, number] }
        : {}),
    });
  }

  const faces: SerializedEditableMesh['faces'] = [];
  const edgeKeys = new Set<string>();
  const edges: SerializedEditableMesh['edges'] = [];
  let edgeIdx = 1;
  for (let i = 0; i < candidate.faces.length; i++) {
    const f = candidate.faces[i];
    if (!f || !Array.isArray(f.vertexIds)) continue;
    const vids = f.vertexIds.map(String).filter((vid) => validIds.has(vid));
    if (vids.length < 3) continue;
    faces.push({
      id: String(f.id ?? `f_${i}`),
      vertexIds: vids,
      ...(typeof f.materialId === 'string' && f.materialId ? { materialId: f.materialId } : {}),
    });
    for (let j = 0; j < vids.length; j++) {
      const a = vids[j];
      const b = vids[(j + 1) % vids.length];
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key);
        edges.push({ id: `e_${edgeIdx++}`, v0: a, v1: b });
      }
    }
  }

  return {
    vertices,
    edges,
    faces,
    nextVertexNum: vertices.length + 1,
    nextEdgeNum: edges.length + 1,
    nextFaceNum: faces.length + 1,
  };
}

function coerceOutputSocketValue(type: ProceduralSocketType, raw: unknown): unknown {
  switch (type) {
    case 'geometry':
      return sanitizeMeshOnMainThread(raw);
    case 'float': {
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    }
    case 'integer': {
      const n = Number(raw);
      return Number.isFinite(n) ? Math.round(n) : 0;
    }
    case 'boolean':
      return Boolean(raw);
    case 'vector':
    case 'color': {
      if (Array.isArray(raw)) {
        return [Number(raw[0]) || 0, Number(raw[1]) || 0, Number(raw[2]) || 0];
      }
      return [0, 0, 0];
    }
    case 'material':
      return typeof raw === 'string' ? raw : '';
  }
}

function buildWorkerScript(userCode: string): string {
  // Runs exclusively inside ephemeral Web Worker thread with all browser/network globals shadowed to undefined
  return `
${SANDBOX_PREAMBLE_SOURCE}
const __workerPost = self.postMessage.bind(self);
try { delete self.fetch; } catch {}
try { delete self.XMLHttpRequest; } catch {}
try { delete self.WebSocket; } catch {}
try { delete self.importScripts; } catch {}
try { delete self.indexedDB; } catch {}
try { delete self.caches; } catch {}

self.onmessage = function (ev) {
  const payload = ev.data || {};
  const start = Date.now();
  try {
    const rawInputs = payload.inputs && typeof payload.inputs === 'object' ? payload.inputs : {};
    const preparedInputs = Object.create(null);
    for (const key of Object.keys(rawInputs)) {
      const val = rawInputs[key];
      if (val && typeof val === 'object' && Array.isArray(val.vertices) && Array.isArray(val.faces)) {
        preparedInputs[key] = __cloneMesh(val);
      } else {
        preparedInputs[key] = val;
      }
    }
    const ctx = Object.freeze({
      inputs: Object.freeze(preparedInputs),
      params: Object.freeze(Object.assign(Object.create(null), payload.params || {})),
      loopa: __loopa,
      meta: Object.freeze(payload.meta || {}),
    });

    const __runUser = (function (
      window,
      document,
      self,
      globalThis,
      fetch,
      XMLHttpRequest,
      WebSocket,
      EventSource,
      importScripts,
      navigator,
      location,
      localStorage,
      sessionStorage,
      indexedDB,
      caches,
      Worker,
      SharedWorker,
      BroadcastChannel,
      postMessage,
      onmessage,
      Function,
      ctx
    ) {
      'use strict';
      ${userCode}
      if (typeof evaluate !== 'function') {
        throw new Error('Debe definir function evaluate(ctx) en el código del nodo.');
      }
      return evaluate(ctx);
    });

    const rawResult = __runUser(
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      undefined, ctx
    );

    const outObj = rawResult && typeof rawResult === 'object' ? rawResult : Object.create(null);
    const cleanOut = Object.create(null);
    for (const k of Object.keys(outObj)) {
      const val = outObj[k];
      if (val && typeof val === 'object' && Array.isArray(val.vertices) && Array.isArray(val.faces)) {
        cleanOut[k] = __serializeCleanMesh(val);
      } else {
        cleanOut[k] = val;
      }
    }
    __workerPost({
      ok: true,
      outputs: cleanOut,
      durationMs: Math.max(0, Date.now() - start),
    });
  } catch (err) {
    __workerPost({
      ok: false,
      error: err && err.message ? String(err.message) : 'Error de ejecución en el sandbox.',
      durationMs: Math.max(0, Date.now() - start),
    });
  }
};
`;
}

async function runInNodeVmFallback(
  pkg: CustomNodePackage,
  inputs: Record<string, unknown>,
  params: Record<string, unknown>,
  timeoutMs: number,
): Promise<CustomNodeSandboxResult> {
  const start = Date.now();
  const vmModuleId = 'node:' + 'vm';
  const vm = (await import(/* @vite-ignore */ vmModuleId)) as typeof import('node:vm');

  const preparedCode = `
${SANDBOX_PREAMBLE_SOURCE}
const __preparedInputs = Object.create(null);
for (const key of Object.keys(__rawInputs)) {
  const val = __rawInputs[key];
  if (val && typeof val === 'object' && Array.isArray(val.vertices) && Array.isArray(val.faces)) {
    __preparedInputs[key] = __cloneMesh(val);
  } else {
    __preparedInputs[key] = val;
  }
}
const __ctx = Object.freeze({
  inputs: Object.freeze(__preparedInputs),
  params: Object.freeze(Object.assign(Object.create(null), __rawParams)),
  loopa: __loopa,
  meta: Object.freeze(__meta),
});
const __run = (function(
  window, document, self, globalThis, fetch, XMLHttpRequest, WebSocket,
  importScripts, navigator, localStorage, indexedDB, process, require, Function, ctx
) {
  'use strict';
  ${pkg.code}
  if (typeof evaluate !== 'function') {
    throw new Error('Debe definir function evaluate(ctx) en el código del nodo.');
  }
  return evaluate(ctx);
});
const __rawRes = __run(
  undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  undefined, undefined, undefined, undefined, undefined, undefined, undefined, __ctx
);
const __cleanRes = Object.create(null);
if (__rawRes && typeof __rawRes === 'object') {
  for (const k of Object.keys(__rawRes)) {
    const val = __rawRes[k];
    if (val && typeof val === 'object' && Array.isArray(val.vertices) && Array.isArray(val.faces)) {
      __cleanRes[k] = __serializeCleanMesh(val);
    } else {
      __cleanRes[k] = val;
    }
  }
}
__cleanRes;
`;

  const sandboxGlobals = vm.createContext(
    {
      __rawInputs: JSON.parse(JSON.stringify(inputs)),
      __rawParams: JSON.parse(JSON.stringify(params)),
      __meta: { nodeId: pkg.id, nodeName: pkg.name, version: pkg.version },
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Map,
      Set,
      JSON,
      Error,
      TypeError,
      RangeError,
    },
    { codeGeneration: { strings: false, wasm: false } },
  );

  try {
    const rawOutputs = vm.runInContext(preparedCode, sandboxGlobals, {
      timeout: timeoutMs,
      displayErrors: true,
    }) as Record<string, unknown>;
    return finalizeOutputs(pkg, rawOutputs, Date.now() - start);
  } catch (err) {
    const message =
      err && typeof err === 'object' && 'message' in err && (err as { message: unknown }).message
        ? String((err as { message: unknown }).message)
        : typeof err === 'string'
          ? err
          : 'Error ejecutando sandbox.';
    return {
      ok: false,
      outputs: {},
      primaryGeometry: null,
      errors: [message],
      warnings: [],
      durationMs: Math.max(0, Date.now() - start),
      stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
    };
  }
}

function finalizeOutputs(
  pkg: CustomNodePackage,
  rawOutputs: Record<string, unknown>,
  durationMs: number,
): CustomNodeSandboxResult {
  const outputs: Record<string, unknown> = {};
  const warnings: string[] = [];
  let primaryGeometry: SerializedEditableMesh | null = null;

  for (const outSpec of pkg.outputs) {
    const rawVal = rawOutputs?.[outSpec.id];
    if (rawVal === undefined) {
      warnings.push(`El nodo no devolvió un valor para la salida "${outSpec.name}".`);
      continue;
    }
    const coerced = coerceOutputSocketValue(outSpec.type, rawVal);
    outputs[outSpec.id] = coerced;
    if (outSpec.type === 'geometry' && !primaryGeometry && coerced) {
      primaryGeometry = coerced as SerializedEditableMesh;
    }
  }

  return {
    ok: true,
    outputs,
    primaryGeometry,
    errors: [],
    warnings,
    durationMs,
    stats: {
      vertexCount: primaryGeometry?.vertices.length ?? 0,
      edgeCount: primaryGeometry?.edges.length ?? 0,
      faceCount: primaryGeometry?.faces.length ?? 0,
    },
  };
}

export function resolveEffectiveInputsAndParams(
  pkg: CustomNodePackage,
  inputOverrides: Record<string, unknown> = {},
  paramOverrides: Record<string, unknown> = {},
): { inputs: Record<string, unknown>; params: Record<string, unknown> } {
  const params: Record<string, unknown> = {};
  for (const spec of pkg.params) {
    params[spec.id] =
      paramOverrides[spec.id] !== undefined
        ? paramOverrides[spec.id]
        : spec.defaultValue;
  }
  const inputs: Record<string, unknown> = {};
  for (const sock of pkg.inputs) {
    if (inputOverrides[sock.id] !== undefined) {
      inputs[sock.id] = inputOverrides[sock.id];
    } else if (params[sock.id] !== undefined) {
      inputs[sock.id] = params[sock.id];
    } else if (sock.defaultValue !== undefined) {
      inputs[sock.id] = sock.defaultValue;
    }
  }
  return { inputs, params };
}

export async function runCustomNodeInSandbox(
  pkg: CustomNodePackage,
  inputOverrides: Record<string, unknown> = {},
  paramOverrides: Record<string, unknown> = {},
  options: CustomNodeSandboxOptions = {},
): Promise<CustomNodeSandboxResult> {
  const pkgCheck = validateCustomNodePackage(pkg);
  if (!pkgCheck.valid) {
    return {
      ok: false,
      outputs: {},
      primaryGeometry: null,
      errors: pkgCheck.errors,
      warnings: pkgCheck.warnings,
      durationMs: 0,
      stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
    };
  }

  const securityErrors = checkCustomNodeCodeSecurity(pkg.code);
  if (securityErrors.length > 0) {
    return {
      ok: false,
      outputs: {},
      primaryGeometry: null,
      errors: securityErrors,
      warnings: [],
      durationMs: 0,
      stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
    };
  }

  const timeoutMs = Math.max(
    100,
    Math.min(3000, options.timeoutMs ?? CUSTOM_NODE_DEFAULT_TIMEOUT_MS),
  );
  const { inputs, params } = resolveEffectiveInputsAndParams(
    pkg,
    inputOverrides,
    paramOverrides,
  );

  // Browser Web Worker isolated execution
  if (
    typeof Worker !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    return await new Promise<CustomNodeSandboxResult>((resolve) => {
      const workerCode = buildWorkerScript(pkg.code);
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);
      let settled = false;

      const cleanup = () => {
        window.clearTimeout(timer);
        try {
          worker.terminate();
        } catch {
          // Ignore
        }
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore
        }
      };

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          ok: false,
          outputs: {},
          primaryGeometry: null,
          errors: [
            `Tiempo límite excedido (${timeoutMs} ms). Se detuvo el worker aislado para proteger el editor.`,
          ],
          warnings: [],
          durationMs: timeoutMs,
          stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
        });
      }, timeoutMs);

      worker.onmessage = (event: MessageEvent) => {
        if (settled) return;
        settled = true;
        cleanup();
        const data = event.data as
          | { ok: true; outputs: Record<string, unknown>; durationMs: number }
          | { ok: false; error: string; durationMs: number };
        if (!data || !data.ok) {
          resolve({
            ok: false,
            outputs: {},
            primaryGeometry: null,
            errors: [data && 'error' in data ? data.error : 'Error en sandbox.'],
            warnings: [],
            durationMs: data?.durationMs ?? 0,
            stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
          });
          return;
        }
        try {
          resolve(finalizeOutputs(pkg, data.outputs, data.durationMs));
        } catch (err) {
          resolve({
            ok: false,
            outputs: {},
            primaryGeometry: null,
            errors: [
              err instanceof Error ? err.message : 'Error validando geometría de salida.',
            ],
            warnings: [],
            durationMs: data.durationMs,
            stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
          });
        }
      };

      worker.onerror = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          ok: false,
          outputs: {},
          primaryGeometry: null,
          errors: [err.message || 'Error de sintaxis o ejecución en el nodo personalizado.'],
          warnings: [],
          durationMs: 0,
          stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
        });
      };

      worker.postMessage({
        inputs,
        params,
        meta: { nodeId: pkg.id, nodeName: pkg.name, version: pkg.version },
      });
    });
  }

  // Node/Vitest fallback using isolated node:vm context (never runs on browser main thread)
  if (typeof process !== 'undefined' && Boolean(process.versions?.node)) {
    return runInNodeVmFallback(pkg, inputs, params, timeoutMs);
  }

  return {
    ok: false,
    outputs: {},
    primaryGeometry: null,
    errors: ['El entorno actual no soporta Web Workers aislados para ejecutar nodos personalizados.'],
    warnings: [],
    durationMs: 0,
    stats: { vertexCount: 0, edgeCount: 0, faceCount: 0 },
  };
}
