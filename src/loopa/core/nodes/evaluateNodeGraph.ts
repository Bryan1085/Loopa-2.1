/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { evaluateNoiseSample } from '../materials/proceduralTextures';
import { extrudeMesh, subdivideMesh } from '../mesh/advancedOperations';
import {
  canonicalEdgeKey,
  EditableMesh,
  SerializedEditableMesh,
  Vec2,
  Vec3,
} from '../mesh/EditableMesh';
import { createCylinderMesh, createUVSphereMesh } from '../mesh/primitives';
import type { MaterialAsset, SceneObjectData } from '../project/types';
import {
  ProceduralNodeGraph,
  ProceduralNodeItem,
  validateProceduralNodeGraph,
} from './nodeGraphTypes';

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
  | EvaluatedPointCloudPayload;

export interface EvaluatedProceduralResult {
  ok: boolean;
  mesh: SerializedEditableMesh | null;
  materialId?: string;
  instances?: Array<{
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
  }>;
  vertexCount: number;
  faceCount: number;
  errors: string[];
}

interface FieldEvalContext {
  index: number;
  count: number;
  position: Vec3;
  normal: Vec3;
  seedOffset: number;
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

export function evaluateProceduralNodeGraph(
  graph: ProceduralNodeGraph,
  projectMaterials?: MaterialAsset[],
  sceneObjects?: SceneObjectData[],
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

  const evaluateNodeOutput = (
    nodeId: string,
    socketId: string,
    ctx: FieldEvalContext,
  ): unknown => {
    const node = nodeMap.get(nodeId);
    if (!node) return null;

    const fieldDependent = isFieldNode(nodeId);
    if (!fieldDependent && staticCache.has(`${nodeId}::${socketId}`)) {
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
        const strength = toNum(node.params?.strength, 1.0);
        const staticOffset = toVec3(getParamOrSocket(node, 'offset', [0, 0, 0]), [0, 0, 0]);

        if (isPointCloudPayload(geom)) {
          const count = geom.points.length;
          const nextPoints = geom.points.map((pt, i) => {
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

        if (!isSerializedMesh(geom)) {
          outputValue = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(geom);
        const count = mesh.vertices.length;

        const nextPositions: Vec3[] = new Array(count);
        for (let i = 0; i < count; i++) {
          const v = mesh.vertices[i];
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
        const pointClouds = inputs.filter(isPointCloudPayload);

        if (meshes.length > 0) {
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
        const geom = getInput('geometry', null);
        if (!isSerializedMesh(geom)) {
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
        const geom = getInput('geometry', null);
        if (!isSerializedMesh(geom)) {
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
        if (mesh.faces.length > 0 && Math.abs(distance) > 1e-6) {
          const allFaces = new Set(mesh.faces.map((f) => f.id));
          mesh = extrudeMesh(mesh, 'face', allFaces, {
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

      case 'object_info': {
        const targetId = String(node.params?.targetObjectId ?? '');
        const targetObj = sceneObjects?.find((o) => o.id === targetId);
        const fallbackMesh = createSubdividedCubeMesh(2, 2, 2, 2, 2, 2).toJSON();
        const meshData = targetObj && isSerializedMesh(targetObj.mesh) ? targetObj.mesh : fallbackMesh;
        const transform = targetObj?.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

        if (socketId === 'location') {
          outputValue = transform.position;
        } else if (socketId === 'rotation') {
          outputValue = transform.rotation;
        } else if (socketId === 'scale') {
          outputValue = transform.scale;
        } else if (socketId === 'original') {
          outputValue = meshData;
        } else {
          outputValue = meshData;
        }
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
        if (!isSerializedMesh(geom)) {
          outputValue = null;
          break;
        }
        const rawMat = getInput('material', node.params?.material ?? '');
        let matId = typeof rawMat === 'string' ? rawMat.trim() : '';
        if (!matId && projectMaterials && projectMaterials.length > 0) {
          matId = projectMaterials[0].id;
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

      case 'group_output': {
        const geom = getInput('geometry', null);
        if (isSerializedMesh(geom)) {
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

    if (!fieldDependent) {
      staticCache.set(`${nodeId}::${socketId}`, outputValue);
    }
    return outputValue;
  };

  try {
    const outPayload = evaluateNodeOutput(outputNode.id, 'geometry', DEFAULT_FIELD_CTX);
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
            : ['Conecta una geometría al nodo Group Output para generar la malla 3D.'],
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
