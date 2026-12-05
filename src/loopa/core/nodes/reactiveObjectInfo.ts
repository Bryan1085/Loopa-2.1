/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EditableMesh } from '../mesh/EditableMesh';
import {
  bumpObjectVersions,
  inferGeometryOrigin,
  isProceduralObject,
  toMaterialSlot,
} from '../project/hierarchy';
import type { MaterialAsset, SceneData, SceneObjectData } from '../project/types';
import { evaluateProceduralNodeGraph } from './evaluateNodeGraph';
import type { ProceduralNodeGraph } from './nodeGraphTypes';

export function extractReferencedObjectIds(
  graph: ProceduralNodeGraph | undefined,
): string[] {
  if (!graph || !Array.isArray(graph.nodes)) return [];
  const refs = new Set<string>();
  for (const node of graph.nodes) {
    if (node.type === 'object_info') {
      const targetId =
        typeof node.params?.targetObjectId === 'string'
          ? node.params.targetObjectId.trim()
          : '';
      if (targetId) refs.add(targetId);
    }
  }
  return Array.from(refs);
}

/**
 * Returns a map `sourceObjectId -> Set<dependentProceduralObjectId>` for all procedural objects in `objects`.
 */
export function buildProceduralDependencyMap(
  objects: SceneObjectData[],
): Map<string, Set<string>> {
  const deps = new Map<string, Set<string>>();
  for (const obj of objects) {
    if (!isProceduralObject(obj)) continue;
    const refs = extractReferencedObjectIds(obj.proceduralNodeGraph);
    for (const refId of refs) {
      if (refId === obj.id) continue;
      let set = deps.get(refId);
      if (!set) {
        set = new Set<string>();
        deps.set(refId, set);
      }
      set.add(obj.id);
    }
  }
  return deps;
}

/**
 * Collects all procedural object IDs affected by changes to `changedSourceIds`
 * in topological order (direct dependents first, chained dependents after),
 * preventing infinite cycles if graphs cross-reference each other.
 */
export function collectAffectedProceduralIds(
  changedSourceIds: string[],
  objects: SceneObjectData[],
): string[] {
  if (changedSourceIds.length === 0) return [];
  const depMap = buildProceduralDependencyMap(objects);
  const visited = new Set<string>();
  const ordered: string[] = [];
  const queue: string[] = [...changedSourceIds];
  const queued = new Set<string>(changedSourceIds);

  while (queue.length > 0) {
    const sourceId = queue.shift()!;
    const dependents = depMap.get(sourceId);
    if (!dependents) continue;
    for (const procId of dependents) {
      if (!visited.has(procId)) {
        visited.add(procId);
        ordered.push(procId);
        if (!queued.has(procId)) {
          queued.add(procId);
          queue.push(procId);
        }
      }
    }
  }

  return ordered;
}

export interface SyncProceduralResult {
  nextScene: SceneData;
  updatedProceduralIds: string[];
  errorsByObjectId: Record<string, string[]>;
}

/**
 * Bumps version counters on `changedObjectIds`, then reactively re-evaluates
 * only the procedural objects in `scene` whose `Object Info` nodes depend
 * directly or transitively on those changed objects (including deleted IDs).
 *
 * Source objects are never mutated; cycles are bounded cleanly.
 */
export function applyObjectVersionsAndSyncProcedural(
  scene: SceneData,
  changedObjectIds: string[],
  flags: {
    geometry?: boolean;
    transform?: boolean;
    bumpChanged?: boolean;
  },
  materials: MaterialAsset[],
): SyncProceduralResult {
  if (changedObjectIds.length === 0) {
    return {
      nextScene: scene,
      updatedProceduralIds: [],
      errorsByObjectId: {},
    };
  }

  const changedSet = new Set(changedObjectIds);
  const shouldBump = flags.bumpChanged !== false;

  let nextObjects = shouldBump
    ? scene.objects.map((o) =>
        changedSet.has(o.id)
          ? bumpObjectVersions(o, {
              geometry: Boolean(flags.geometry),
              transform: Boolean(flags.transform),
            })
          : o,
      )
    : scene.objects;

  const affectedProcIds = collectAffectedProceduralIds(
    changedObjectIds,
    nextObjects,
  );

  if (affectedProcIds.length === 0) {
    return {
      nextScene: shouldBump ? { ...scene, objects: nextObjects } : scene,
      updatedProceduralIds: [],
      errorsByObjectId: {},
    };
  }

  const updatedProceduralIds: string[] = [];
  const errorsByObjectId: Record<string, string[]> = {};

  for (const procId of affectedProcIds) {
    const procIdx = nextObjects.findIndex((o) => o.id === procId);
    if (procIdx < 0) continue;
    const procObj = nextObjects[procIdx];
    if (!procObj.proceduralNodeGraph) continue;

    const evalRes = evaluateProceduralNodeGraph(
      procObj.proceduralNodeGraph,
      materials,
      nextObjects,
      { ownerObjectId: procObj.id },
    );

    const nextMesh = evalRes.mesh ?? new EditableMesh().toJSON();
    const resolvedMat = evalRes.materialId
      ? materials.find((m) => m.id === evalRes.materialId)
      : undefined;

    const nextBase: SceneObjectData = {
      ...procObj,
      mesh: nextMesh,
      proceduralInstanceBatches: evalRes.isInstanced
        ? evalRes.instanceBatches
        : undefined,
      proceduralErrors: evalRes.errors,
      ...(resolvedMat
        ? {
            materialId: resolvedMat.id,
            material: toMaterialSlot(resolvedMat),
          }
        : {}),
    };
    const bumped = bumpObjectVersions(
      {
        ...nextBase,
        geometryOrigin: inferGeometryOrigin(nextBase),
      },
      { geometry: true },
    );

    nextObjects = nextObjects.map((o, idx) => (idx === procIdx ? bumped : o));
    updatedProceduralIds.push(procId);
    if (evalRes.errors.length > 0) {
      errorsByObjectId[procId] = evalRes.errors;
    }
  }

  return {
    nextScene: {
      ...scene,
      objects: nextObjects,
    },
    updatedProceduralIds,
    errorsByObjectId,
  };
}
