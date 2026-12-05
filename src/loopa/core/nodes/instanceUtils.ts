/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import {
  canonicalEdgeKey,
  EditableMesh,
  SerializedEditableMesh,
  Vec2,
  Vec3,
} from '../mesh/EditableMesh';
import type {
  ProceduralInstanceBatch,
  ProceduralInstanceTransform,
} from '../project/types';

export type ArrayDistributionMode = 'linear' | 'radial';
export type ArrayAxis = 'x' | 'y' | 'z';

export interface EvaluatedInstanceItem {
  prototypeIndex: number;
  position: Vec3;
  rotation: Vec3; // Euler degrees XYZ
  scale: Vec3;
  matrix: number[];
}

export interface EvaluatedInstancesPayload {
  kind: 'instances';
  prototypes: SerializedEditableMesh[];
  items: EvaluatedInstanceItem[];
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function normalizeArrayDistributionMode(
  val: unknown,
): ArrayDistributionMode {
  return val === 'radial' ? 'radial' : 'linear';
}

export function normalizeArrayAxis(val: unknown): ArrayAxis {
  if (val === 'x' || val === 'y' || val === 'z') return val;
  return 'z';
}

export function isInstancesPayload(
  val: unknown,
): val is EvaluatedInstancesPayload {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as EvaluatedInstancesPayload).kind === 'instances' &&
      Array.isArray((val as EvaluatedInstancesPayload).prototypes) &&
      Array.isArray((val as EvaluatedInstancesPayload).items),
  );
}

export function composeTransformMatrixArray(
  position: Vec3,
  rotationDeg: Vec3,
  scale: Vec3,
): number[] {
  const quat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      rotationDeg[0] * DEG_TO_RAD,
      rotationDeg[1] * DEG_TO_RAD,
      rotationDeg[2] * DEG_TO_RAD,
      'XYZ',
    ),
  );
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(position[0], position[1], position[2]),
    quat,
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  );
  return [...mat.elements];
}

export function decomposeMatrixToInstanceTransform(
  matrixElements: number[],
): ProceduralInstanceTransform {
  const mat = new THREE.Matrix4().fromArray(matrixElements);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  mat.decompose(pos, quat, scl);
  const euler = new THREE.Euler(0, 0, 0, 'XYZ').setFromQuaternion(quat, 'XYZ');
  return {
    position: [pos.x, pos.y, pos.z],
    rotation: [
      euler.x * RAD_TO_DEG,
      euler.y * RAD_TO_DEG,
      euler.z * RAD_TO_DEG,
    ],
    scale: [scl.x, scl.y, scl.z],
    matrix: [...matrixElements],
  };
}

export function createArrayTransforms(params: {
  count: number;
  mode: ArrayDistributionMode;
  offset: Vec3;
  spacing: number;
  radius: number;
  angleDeg: number;
  axis: ArrayAxis;
  alignToCenter: boolean;
  rotationStepDeg: Vec3;
  scaleStep: Vec3;
}): ProceduralInstanceTransform[] {
  const safeCount = Math.max(0, Math.min(500, Math.round(params.count)));
  if (safeCount === 0) return [];

  const {
    mode,
    offset,
    spacing,
    radius,
    angleDeg,
    axis,
    alignToCenter,
    rotationStepDeg,
    scaleStep,
  } = params;

  const transforms: ProceduralInstanceTransform[] = [];
  const rotEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const alignEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const stepEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const alignQuat = new THREE.Quaternion();
  const stepQuat = new THREE.Quaternion();
  const finalQuat = new THREE.Quaternion();
  const posVec = new THREE.Vector3();
  const sclVec = new THREE.Vector3();
  const mat = new THREE.Matrix4();

  // Compute effective linear step incorporating offset XYZ + spacing separation
  const offLen = Math.hypot(offset[0], offset[1], offset[2]);
  const dirX = offLen > 1e-8 ? offset[0] / offLen : 1;
  const dirY = offLen > 1e-8 ? offset[1] / offLen : 0;
  const dirZ = offLen > 1e-8 ? offset[2] / offLen : 0;
  const linearStep: Vec3 = [
    offset[0] + dirX * spacing,
    offset[1] + dirY * spacing,
    offset[2] + dirZ * spacing,
  ];

  const effectiveRadius = Math.max(0, radius + spacing);
  const fullCircle = Math.abs(Math.abs(angleDeg) - 360) < 1e-3;
  const angleRadTotal = angleDeg * DEG_TO_RAD;

  for (let i = 0; i < safeCount; i++) {
    let px = 0;
    let py = 0;
    let pz = 0;
    let alignAngleRad = 0;

    if (mode === 'linear') {
      px = linearStep[0] * i;
      py = linearStep[1] * i;
      pz = linearStep[2] * i;
    } else {
      const t =
        safeCount === 1
          ? 0
          : fullCircle
            ? i / safeCount
            : i / (safeCount - 1);
      const theta = t * angleRadTotal;
      if (alignToCenter) {
        alignAngleRad = theta;
      }
      const c = Math.cos(theta) * effectiveRadius;
      const s = Math.sin(theta) * effectiveRadius;
      if (axis === 'z') {
        px = c;
        py = s;
      } else if (axis === 'y') {
        px = c;
        pz = -s;
      } else {
        py = c;
        pz = s;
      }
      // Support optional helical / axis offset
      px += offset[0] * i;
      py += offset[1] * i;
      pz += offset[2] * i;
    }

    stepEuler.set(
      rotationStepDeg[0] * i * DEG_TO_RAD,
      rotationStepDeg[1] * i * DEG_TO_RAD,
      rotationStepDeg[2] * i * DEG_TO_RAD,
      'XYZ',
    );
    stepQuat.setFromEuler(stepEuler);

    if (mode === 'radial' && alignToCenter && Math.abs(alignAngleRad) > 1e-9) {
      if (axis === 'x') alignEuler.set(alignAngleRad, 0, 0, 'XYZ');
      else if (axis === 'y') alignEuler.set(0, alignAngleRad, 0, 'XYZ');
      else alignEuler.set(0, 0, alignAngleRad, 'XYZ');
      alignQuat.setFromEuler(alignEuler);
      finalQuat.multiplyQuaternions(alignQuat, stepQuat);
    } else {
      finalQuat.copy(stepQuat);
    }

    rotEuler.setFromQuaternion(finalQuat, 'XYZ');
    const finalRotDeg: Vec3 = [
      rotEuler.x * RAD_TO_DEG,
      rotEuler.y * RAD_TO_DEG,
      rotEuler.z * RAD_TO_DEG,
    ];

    const sx = Math.pow(scaleStep[0], i);
    const sy = Math.pow(scaleStep[1], i);
    const sz = Math.pow(scaleStep[2], i);
    const finalScale: Vec3 = [
      Number.isFinite(sx) ? sx : 1,
      Number.isFinite(sy) ? sy : 1,
      Number.isFinite(sz) ? sz : 1,
    ];

    posVec.set(px, py, pz);
    sclVec.set(finalScale[0], finalScale[1], finalScale[2]);
    mat.compose(posVec, finalQuat, sclVec);

    transforms.push({
      position: [px, py, pz],
      rotation: finalRotDeg,
      scale: finalScale,
      matrix: [...mat.elements],
    });
  }

  return transforms;
}

export function chainArrayOverInstancesPayload(
  source: EvaluatedInstancesPayload,
  outerTransforms: ProceduralInstanceTransform[],
  maxInstances = 1000,
): { payload: EvaluatedInstancesPayload; truncated: boolean } {
  const nextItems: EvaluatedInstanceItem[] = [];
  const outerMat = new THREE.Matrix4();
  const innerMat = new THREE.Matrix4();
  const combinedMat = new THREE.Matrix4();
  let truncated = false;

  for (const outer of outerTransforms) {
    outerMat.fromArray(outer.matrix);
    for (const inner of source.items) {
      if (nextItems.length >= maxInstances) {
        truncated = true;
        break;
      }
      innerMat.fromArray(inner.matrix);
      combinedMat.multiplyMatrices(outerMat, innerMat);
      const decomp = decomposeMatrixToInstanceTransform([...combinedMat.elements]);
      nextItems.push({
        prototypeIndex: inner.prototypeIndex,
        ...decomp,
      });
    }
    if (truncated) break;
  }

  return {
    payload: {
      kind: 'instances',
      prototypes: source.prototypes,
      items: nextItems,
    },
    truncated,
  };
}

export function transformInstancesPayload(
  source: EvaluatedInstancesPayload,
  transformMatrix: THREE.Matrix4,
): EvaluatedInstancesPayload {
  const itemMat = new THREE.Matrix4();
  const nextMat = new THREE.Matrix4();
  return {
    kind: 'instances',
    prototypes: source.prototypes,
    items: source.items.map((item) => {
      itemMat.fromArray(item.matrix);
      nextMat.multiplyMatrices(transformMatrix, itemMat);
      const decomp = decomposeMatrixToInstanceTransform([...nextMat.elements]);
      return {
        prototypeIndex: item.prototypeIndex,
        ...decomp,
      };
    }),
  };
}

export function setMaterialOnInstancesPayload(
  source: EvaluatedInstancesPayload,
  materialId: string,
): EvaluatedInstancesPayload {
  const nextPrototypes = source.prototypes.map((proto) => {
    const mesh = EditableMesh.fromJSON(proto);
    for (const face of mesh.faces) {
      face.materialId = materialId;
    }
    return mesh.toJSON();
  });
  return {
    kind: 'instances',
    prototypes: nextPrototypes,
    items: source.items,
  };
}

export function joinGeometryAndInstancePayloads(
  meshes: SerializedEditableMesh[],
  instancePayloads: EvaluatedInstancesPayload[],
): EvaluatedInstancesPayload {
  const prototypes: SerializedEditableMesh[] = [];
  const items: EvaluatedInstanceItem[] = [];
  const identityMat = new THREE.Matrix4().identity();
  const identityElements = [...identityMat.elements];

  for (const mesh of meshes) {
    const protoIdx = prototypes.length;
    prototypes.push(mesh);
    items.push({
      prototypeIndex: protoIdx,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      matrix: [...identityElements],
    });
  }

  for (const payload of instancePayloads) {
    const offsetIdx = prototypes.length;
    prototypes.push(...payload.prototypes);
    for (const item of payload.items) {
      items.push({
        ...item,
        prototypeIndex: item.prototypeIndex + offsetIdx,
      });
    }
  }

  return {
    kind: 'instances',
    prototypes,
    items,
  };
}

export function toProceduralInstanceBatches(
  payload: EvaluatedInstancesPayload,
): ProceduralInstanceBatch[] {
  const byProto = new Map<number, ProceduralInstanceTransform[]>();
  for (const item of payload.items) {
    let list = byProto.get(item.prototypeIndex);
    if (!list) {
      list = [];
      byProto.set(item.prototypeIndex, list);
    }
    list.push({
      position: [...item.position],
      rotation: [...item.rotation],
      scale: [...item.scale],
      matrix: [...item.matrix],
    });
  }

  const batches: ProceduralInstanceBatch[] = [];
  for (let idx = 0; idx < payload.prototypes.length; idx++) {
    const transforms = byProto.get(idx);
    if (!transforms || transforms.length === 0) continue;
    batches.push({
      mesh: payload.prototypes[idx],
      transforms,
    });
  }
  return batches;
}

export function appendMeshWithMatrix(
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
    const mapped = f.vertexIds
      .map((id) => vidMap.get(id))
      .filter((id): id is string => Boolean(id));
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

export function realizeInstancesPayload(
  payload: EvaluatedInstancesPayload,
  maxVertices = 40000,
): { mesh: SerializedEditableMesh; realizedCount: number; truncated: boolean } {
  const combined = new EditableMesh();
  const mat = new THREE.Matrix4();
  let totalVerts = 0;
  let realizedCount = 0;
  let truncated = false;

  for (const item of payload.items) {
    const proto = payload.prototypes[item.prototypeIndex];
    if (!proto) continue;
    if (totalVerts + proto.vertices.length > maxVertices && realizedCount > 0) {
      truncated = true;
      break;
    }
    mat.fromArray(item.matrix);
    totalVerts += appendMeshWithMatrix(combined, proto, mat);
    realizedCount++;
  }

  combined.clearCustomNormals();
  combined.rebuildIndices();
  return {
    mesh: combined.toJSON(),
    realizedCount,
    truncated,
  };
}

export function realizeProceduralInstanceBatches(
  batches: ProceduralInstanceBatch[],
  maxVertices = 120000,
): { mesh: SerializedEditableMesh; realizedCount: number; truncated: boolean } {
  const payload: EvaluatedInstancesPayload = {
    kind: 'instances',
    prototypes: batches.map((b) => b.mesh),
    items: batches.flatMap((batch, protoIdx) =>
      batch.transforms.map((tr) => ({
        prototypeIndex: protoIdx,
        position: tr.position,
        rotation: tr.rotation,
        scale: tr.scale,
        matrix: tr.matrix,
      })),
    ),
  };
  return realizeInstancesPayload(payload, maxVertices);
}
