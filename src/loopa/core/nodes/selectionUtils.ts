/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EditableMesh, Vec3 } from '../mesh/EditableMesh';
import { computeDerivedEditSelection } from '../mesh/operations';

export type GeometrySelectionDomain = 'vertex' | 'edge' | 'face';
export type GeometrySelectionMode = 'index' | 'range' | 'mask';
export type DeleteGeometryDomain = 'auto' | GeometrySelectionDomain;
export type DeleteGeometryMode = 'all' | 'only_faces';

export interface EvaluatedSelectionMask {
  kind: 'selection_mask';
  domain: GeometrySelectionDomain;
  mode: GeometrySelectionMode;
  targetIndex: number;
  rangeStart: number;
  rangeEnd: number;
  invert: boolean;
  indices: number[];
  indexSet: Set<number>;
  elementIds: string[];
  totalCount: number;
  isFieldOnly?: boolean;
}

export function normalizeGeometrySelectionDomain(
  val: unknown,
): GeometrySelectionDomain {
  if (val === 'vertex' || val === 'edge' || val === 'face') return val;
  return 'face';
}

export function normalizeGeometrySelectionMode(
  val: unknown,
): GeometrySelectionMode {
  if (val === 'index' || val === 'range' || val === 'mask') return val;
  return 'index';
}

export function normalizeDeleteGeometryDomain(
  val: unknown,
): DeleteGeometryDomain {
  if (val === 'auto' || val === 'vertex' || val === 'edge' || val === 'face') {
    return val;
  }
  return 'auto';
}

export function normalizeDeleteGeometryMode(
  val: unknown,
): DeleteGeometryMode {
  if (val === 'only_faces') return 'only_faces';
  return 'all';
}

export function isEvaluatedSelectionMask(
  val: unknown,
): val is EvaluatedSelectionMask {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as EvaluatedSelectionMask).kind === 'selection_mask' &&
      Array.isArray((val as EvaluatedSelectionMask).indices) &&
      (val as EvaluatedSelectionMask).indexSet instanceof Set,
  );
}

export function getDomainElementCount(
  mesh: EditableMesh,
  domain: GeometrySelectionDomain,
): number {
  if (domain === 'vertex') return mesh.vertices.length;
  if (domain === 'edge') return mesh.edges.length;
  return mesh.faces.length;
}

export function getDomainElementId(
  mesh: EditableMesh,
  domain: GeometrySelectionDomain,
  index: number,
): string | undefined {
  if (domain === 'vertex') return mesh.vertices[index]?.id;
  if (domain === 'edge') return mesh.edges[index]?.id;
  return mesh.faces[index]?.id;
}

export function getElementPositionAndNormal(
  mesh: EditableMesh,
  domain: GeometrySelectionDomain,
  index: number,
): { position: Vec3; normal: Vec3 } {
  if (domain === 'vertex') {
    const v = mesh.vertices[index];
    if (!v) return { position: [0, 0, 0], normal: [0, 0, 1] };
    return {
      position: [v.position[0], v.position[1], v.position[2]],
      normal: mesh.computeVertexNormal(v.id),
    };
  }
  if (domain === 'edge') {
    const e = mesh.edges[index];
    if (!e) return { position: [0, 0, 0], normal: [0, 0, 1] };
    const v0 = mesh.getVertex(e.v0);
    const v1 = mesh.getVertex(e.v1);
    if (!v0 || !v1) return { position: [0, 0, 0], normal: [0, 0, 1] };
    const n0 = mesh.computeVertexNormal(e.v0);
    const n1 = mesh.computeVertexNormal(e.v1);
    const nx = n0[0] + n1[0];
    const ny = n0[1] + n1[1];
    const nz = n0[2] + n1[2];
    const len = Math.hypot(nx, ny, nz) || 1;
    return {
      position: [
        (v0.position[0] + v1.position[0]) * 0.5,
        (v0.position[1] + v1.position[1]) * 0.5,
        (v0.position[2] + v1.position[2]) * 0.5,
      ],
      normal: [nx / len, ny / len, nz / len],
    };
  }
  const f = mesh.faces[index];
  if (!f) return { position: [0, 0, 0], normal: [0, 0, 1] };
  return {
    position: mesh.computeFaceCenter(f),
    normal: mesh.computeFaceNormal(f),
  };
}

export function evaluateSelectionRuleAtIndex(params: {
  index: number;
  mode: GeometrySelectionMode;
  targetIndex: number;
  rangeStart: number;
  rangeEnd: number;
  invert: boolean;
  maskValue?: boolean;
}): boolean {
  const maskOk = params.maskValue !== undefined ? Boolean(params.maskValue) : true;
  let baseSelected = false;
  if (params.mode === 'index') {
    baseSelected = maskOk && params.index === Math.round(params.targetIndex);
  } else if (params.mode === 'range') {
    const lo = Math.min(Math.round(params.rangeStart), Math.round(params.rangeEnd));
    const hi = Math.max(Math.round(params.rangeStart), Math.round(params.rangeEnd));
    baseSelected = maskOk && params.index >= lo && params.index <= hi;
  } else {
    baseSelected = maskOk;
  }
  return params.invert ? !baseSelected : baseSelected;
}

export function buildSelectionMaskFromMesh(params: {
  mesh: EditableMesh;
  domain: GeometrySelectionDomain;
  mode: GeometrySelectionMode;
  targetIndex: number;
  rangeStart: number;
  rangeEnd: number;
  invert: boolean;
  evalMask?: (
    index: number,
    totalCount: number,
    position: Vec3,
    normal: Vec3,
  ) => boolean;
}): EvaluatedSelectionMask {
  const { mesh, domain, mode, targetIndex, rangeStart, rangeEnd, invert, evalMask } =
    params;
  const totalCount = getDomainElementCount(mesh, domain);
  const indices: number[] = [];
  const indexSet = new Set<number>();
  const elementIds: string[] = [];

  for (let i = 0; i < totalCount; i++) {
    let maskVal = true;
    if (evalMask) {
      const { position, normal } = getElementPositionAndNormal(mesh, domain, i);
      maskVal = Boolean(evalMask(i, totalCount, position, normal));
    }
    const selected = evaluateSelectionRuleAtIndex({
      index: i,
      mode,
      targetIndex,
      rangeStart,
      rangeEnd,
      invert,
      maskValue: maskVal,
    });
    if (selected) {
      indices.push(i);
      indexSet.add(i);
      const elId = getDomainElementId(mesh, domain, i);
      if (elId) elementIds.push(elId);
    }
  }

  return {
    kind: 'selection_mask',
    domain,
    mode,
    targetIndex: Math.round(targetIndex),
    rangeStart: Math.round(rangeStart),
    rangeEnd: Math.round(rangeEnd),
    invert,
    indices,
    indexSet,
    elementIds,
    totalCount,
    isFieldOnly: false,
  };
}

export function buildFieldOnlySelectionMask(params: {
  domain: GeometrySelectionDomain;
  mode: GeometrySelectionMode;
  targetIndex: number;
  rangeStart: number;
  rangeEnd: number;
  invert: boolean;
  maskBool?: boolean;
}): EvaluatedSelectionMask {
  const { domain, mode, targetIndex, rangeStart, rangeEnd, invert, maskBool } = params;
  const indices: number[] = [];
  const indexSet = new Set<number>();

  if (!invert) {
    if (mode === 'index') {
      const idx = Math.round(targetIndex);
      if (idx >= 0 && maskBool !== false) {
        indices.push(idx);
        indexSet.add(idx);
      }
    } else if (mode === 'range') {
      const lo = Math.max(0, Math.min(Math.round(rangeStart), Math.round(rangeEnd)));
      const hi = Math.max(0, Math.max(Math.round(rangeStart), Math.round(rangeEnd)));
      const cappedHi = Math.min(hi, lo + 5000);
      if (maskBool !== false) {
        for (let i = lo; i <= cappedHi; i++) {
          indices.push(i);
          indexSet.add(i);
        }
      }
    }
  }

  return {
    kind: 'selection_mask',
    domain,
    mode,
    targetIndex: Math.round(targetIndex),
    rangeStart: Math.round(rangeStart),
    rangeEnd: Math.round(rangeEnd),
    invert,
    indices,
    indexSet,
    elementIds: [],
    totalCount: 0,
    isFieldOnly: true,
  };
}

/**
 * Resolves a selection mask into concrete element IDs in `targetDomain` on `mesh`,
 * respecting real mesh topology when converting between vertices, edges, and faces.
 */
export function resolveSelectionIdsForDomain(
  mesh: EditableMesh,
  selection: EvaluatedSelectionMask,
  targetDomain: GeometrySelectionDomain,
  evalFieldOnlyMask?: (
    index: number,
    totalCount: number,
    position: Vec3,
    normal: Vec3,
  ) => boolean,
): Set<string> {
  const sourceDomain = selection.domain;
  const seedIds = new Set<string>();

  if (selection.isFieldOnly) {
    const resolved = buildSelectionMaskFromMesh({
      mesh,
      domain: sourceDomain,
      mode: selection.mode,
      targetIndex: selection.targetIndex,
      rangeStart: selection.rangeStart,
      rangeEnd: selection.rangeEnd,
      invert: selection.invert,
      evalMask: evalFieldOnlyMask,
    });
    for (const id of resolved.elementIds) {
      seedIds.add(id);
    }
  } else {
    const hasValidId = (id: string): boolean => {
      if (sourceDomain === 'vertex') return Boolean(mesh.getVertex(id));
      if (sourceDomain === 'edge') return Boolean(mesh.getEdge(id));
      return Boolean(mesh.getFace(id));
    };

    for (const id of selection.elementIds) {
      if (hasValidId(id)) {
        seedIds.add(id);
      }
    }

    // Fallback by real index only if elementIds weren't populated on a non-empty index mask
    if (seedIds.size === 0 && selection.indices.length > 0 && selection.elementIds.length === 0) {
      for (const idx of selection.indices) {
        const id = getDomainElementId(mesh, sourceDomain, idx);
        if (id) seedIds.add(id);
      }
    }
  }

  if (seedIds.size === 0) {
    return new Set();
  }

  if (sourceDomain === targetDomain) {
    return seedIds;
  }

  const derived = computeDerivedEditSelection(mesh, sourceDomain, seedIds);
  if (targetDomain === 'vertex') return derived.vertexIds;
  if (targetDomain === 'edge') return derived.edgeIds;
  return derived.faceIds;
}
