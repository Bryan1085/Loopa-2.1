import { SerializedEditableMesh } from '../mesh/EditableMesh';
import { evaluateMultiresLevel } from '../mesh/multiresolution';
import { resolveEffectiveObjectData } from '../project/hierarchy';
import { SceneObjectData, SerializedMultiresData } from '../project/types';
import { evaluateBevelModifier } from './bevelModifier';
import { evaluateBooleanModifier, normalizeBooleanParams } from './booleanModifier';
import { evaluateMirrorModifier } from './mirrorModifier';
import { evaluateRemeshModifier } from './remeshModifier';
import { evaluateSolidifyModifier } from './solidifyModifier';
import { evaluateSubdivisionModifier } from './subdivisionModifier';
import {
  ModifierDiagnostic,
  ModifierEvaluationResult,
  ModifierSlot,
  ModifierTransformRef,
  normalizeBevelParams,
  normalizeMirrorParams,
  normalizeMultiresParams,
  normalizeRemeshParams,
  normalizeSolidifyParams,
  normalizeSubdivisionParams,
} from './types';

const MAX_CACHE_ENTRIES = 64;

const meshIdentityMap = new WeakMap<SerializedEditableMesh, number>();
let nextMeshIdentityId = 1;

function getMeshIdentityId(mesh: SerializedEditableMesh): number {
  let id = meshIdentityMap.get(mesh);
  if (id === undefined) {
    id = nextMeshIdentityId++;
    meshIdentityMap.set(mesh, id);
  }
  return id;
}

const evaluationCache = new Map<string, ModifierEvaluationResult>();

function touchLruCache(key: string, value: ModifierEvaluationResult): void {
  if (evaluationCache.has(key)) {
    evaluationCache.delete(key);
  } else if (evaluationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = evaluationCache.keys().next().value;
    if (oldestKey !== undefined) {
      evaluationCache.delete(oldestKey);
    }
  }
  evaluationCache.set(key, value);
}

export function clearModifierEvaluationCache(): void {
  evaluationCache.clear();
}

export function hasActiveViewportModifiers(modifiers?: ModifierSlot[]): boolean {
  if (!modifiers || modifiers.length === 0) return false;
  return modifiers.some((m) => m.enabled && m.showInViewport !== false);
}

export function hasNonMultiresViewportModifiers(modifiers?: ModifierSlot[]): boolean {
  if (!modifiers || modifiers.length === 0) return false;
  return modifiers.some(
    (m) => m.type !== 'multires' && m.enabled && m.showInViewport !== false,
  );
}

export function buildTransformRefsFromObjects(
  objects: SceneObjectData[],
): ModifierTransformRef[] {
  return objects.map((o) => ({
    id: o.id,
    position: o.transform.position,
    rotation: o.transform.rotation,
    scale: o.transform.scale,
  }));
}

function buildModifierCacheKey(
  baseMesh: SerializedEditableMesh,
  modifiers: ModifierSlot[],
  ownerTransform?: ModifierTransformRef,
  sceneTransformRefs?: ModifierTransformRef[],
  stopAtModifierId?: string,
  isApplying = false,
  multires?: SerializedMultiresData,
): string {
  const baseId = getMeshIdentityId(baseMesh);
  const referencedMirrorIds = new Set<string>();
  const activeSpecs: Array<{
    id: string;
    type: string;
    enabled: boolean;
    showInViewport: boolean;
    params: unknown;
  }> = [];

  for (const mod of modifiers) {
    const isTarget = Boolean(stopAtModifierId && mod.id === stopAtModifierId);
    const shouldInclude = isApplying
      ? mod.enabled || isTarget
      : mod.enabled && mod.showInViewport !== false;

    if (shouldInclude) {
      if (mod.type === 'mirror') {
        const p = normalizeMirrorParams(mod.params);
        if (p.mirrorObjectId) referencedMirrorIds.add(p.mirrorObjectId);
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: p,
        });
      } else if (mod.type === 'subdivision') {
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: normalizeSubdivisionParams(mod.params),
        });
      } else if (mod.type === 'solidify') {
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: normalizeSolidifyParams(mod.params),
        });
      } else if (mod.type === 'bevel') {
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: normalizeBevelParams(mod.params),
        });
      } else if (mod.type === 'multires') {
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: {
            ...normalizeMultiresParams(mod.params),
            maxLevel: multires?.maxLevel ?? 0,
            currentLevel: multires?.currentLevel ?? 0,
            viewportLevel: multires?.viewportLevel ?? 0,
          },
        });
      } else if (mod.type === 'boolean') {
        const bp = normalizeBooleanParams(mod.params);
        if (bp.targetObjectId) referencedMirrorIds.add(bp.targetObjectId);
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: bp,
        });
      } else if (mod.type === 'remesh') {
        activeSpecs.push({
          id: mod.id,
          type: mod.type,
          enabled: true,
          showInViewport: mod.showInViewport !== false,
          params: normalizeRemeshParams(mod.params),
        });
      }
    }

    if (isTarget) break;
  }

  const relevantRefs: ModifierTransformRef[] = [];
  if (referencedMirrorIds.size > 0 && sceneTransformRefs) {
    for (const ref of sceneTransformRefs) {
      if (referencedMirrorIds.has(ref.id)) {
        relevantRefs.push(ref);
      }
    }
  }

  return JSON.stringify({
    baseId,
    isApplying,
    stopAtModifierId: stopAtModifierId ?? null,
    mods: activeSpecs,
    owner: referencedMirrorIds.size > 0 ? ownerTransform ?? null : null,
    refs: relevantRefs,
  });
}

export function evaluateObjectModifiers(
  baseMesh: SerializedEditableMesh,
  modifiers: ModifierSlot[] = [],
  options: {
    ownerTransform?: ModifierTransformRef;
    sceneTransformRefs?: ModifierTransformRef[];
    sceneObjects?: SceneObjectData[];
    stopAtModifierId?: string;
    isApplying?: boolean;
    multires?: SerializedMultiresData;
  } = {},
): ModifierEvaluationResult {
  const isApplying = Boolean(options.isApplying);

  if (!modifiers || modifiers.length === 0) {
    return {
      mesh: baseMesh,
      diagnostics: {},
      hasActiveModifiers: false,
      fromCache: false,
    };
  }

  const cacheKey = buildModifierCacheKey(
    baseMesh,
    modifiers,
    options.ownerTransform,
    options.sceneTransformRefs,
    options.stopAtModifierId,
    isApplying,
    options.multires,
  );
  const cached = evaluationCache.get(cacheKey);
  if (cached) {
    touchLruCache(cacheKey, cached);
    return { ...cached, fromCache: true };
  }

  let currentMesh = baseMesh;
  const diagnostics: Record<string, ModifierDiagnostic> = {};
  let appliedCount = 0;

  for (const mod of modifiers) {
    const isTarget = Boolean(
      options.stopAtModifierId && mod.id === options.stopAtModifierId,
    );
    const shouldRun = isApplying
      ? mod.enabled || isTarget
      : mod.enabled && mod.showInViewport !== false;

    if (!shouldRun) {
      if (isTarget) break;
      continue;
    }

    if (mod.type === 'mirror') {
      const res = evaluateMirrorModifier(currentMesh, mod.params, mod.id, {
        ownerTransform: options.ownerTransform,
        sceneTransformRefs: options.sceneTransformRefs,
        isApplying,
      });
      currentMesh = res.mesh;
      diagnostics[mod.id] = res.diagnostic;
      appliedCount++;
    } else if (mod.type === 'subdivision') {
      const res = evaluateSubdivisionModifier(currentMesh, mod.params, mod.id, {
        isApplying,
      });
      diagnostics[mod.id] = res.diagnostic;
      if (res.diagnostic.status !== 'error') {
        currentMesh = res.mesh;
        appliedCount++;
      } else if (isApplying) {
        // On apply failure, preserve current mesh and stop immediately
        const errResult: ModifierEvaluationResult = {
          mesh: baseMesh,
          diagnostics,
          hasActiveModifiers: appliedCount > 0,
          fromCache: false,
        };
        return errResult;
      }
    } else if (mod.type === 'solidify') {
      const res = evaluateSolidifyModifier(currentMesh, mod.params, mod.id, {
        isApplying,
      });
      diagnostics[mod.id] = res.diagnostic;
      if (res.diagnostic.status !== 'error') {
        currentMesh = res.mesh;
        appliedCount++;
      } else if (isApplying) {
        return {
          mesh: baseMesh,
          diagnostics,
          hasActiveModifiers: appliedCount > 0,
          fromCache: false,
        };
      }
    } else if (mod.type === 'bevel') {
      const res = evaluateBevelModifier(currentMesh, mod.params, mod.id, {
        isApplying,
      });
      diagnostics[mod.id] = res.diagnostic;
      if (res.diagnostic.status !== 'error') {
        currentMesh = res.mesh;
        appliedCount++;
      } else if (isApplying) {
        return {
          mesh: baseMesh,
          diagnostics,
          hasActiveModifiers: appliedCount > 0,
          fromCache: false,
        };
      }
    } else if (mod.type === 'multires') {
      const outVerts = currentMesh.vertices.length;
      const outFaces = currentMesh.faces.length;
      diagnostics[mod.id] = {
        modifierId: mod.id,
        type: 'multires',
        status: 'ok',
        vertexCount: outVerts,
        edgeCount: currentMesh.edges.length,
        faceCount: outFaces,
        ngonCount: 0,
        triangleCount: 0,
        nonManifoldEdges: 0,
      };
      if (options.multires && options.multires.maxLevel > 0) {
        appliedCount++;
      }
    } else if (mod.type === 'boolean') {
      const boolParams = normalizeBooleanParams(mod.params);
      let cutterRef: ModifierTransformRef | undefined = undefined;
      let cutterMesh: SerializedEditableMesh | null = null;
      if (boolParams.targetObjectId && options.sceneTransformRefs) {
        cutterRef = options.sceneTransformRefs.find((r) => r.id === boolParams.targetObjectId);
      }
      if (boolParams.targetObjectId && options.sceneObjects) {
        const cutterObj = options.sceneObjects.find((o) => o.id === boolParams.targetObjectId);
        if (cutterObj && cutterObj.objectType === 'mesh') {
          cutterMesh = cutterObj.mesh;
        }
      }
      const res = evaluateBooleanModifier(currentMesh, cutterMesh, mod.params, mod.id, {
        ownerTransform: options.ownerTransform,
        cutterTransform: cutterRef,
        isApplying,
      });
      diagnostics[mod.id] = res.diagnostic;
      if (res.diagnostic.status !== 'error') {
        currentMesh = res.mesh;
        appliedCount++;
      }
    } else if (mod.type === 'remesh') {
      const res = evaluateRemeshModifier(currentMesh, mod.params, mod.id, {
        isApplying,
      });
      diagnostics[mod.id] = res.diagnostic;
      if (res.diagnostic.status !== 'error') {
        currentMesh = res.mesh;
        appliedCount++;
      }
    }

    if (isTarget) break;
  }

  const result: ModifierEvaluationResult = {
    mesh: currentMesh,
    diagnostics,
    hasActiveModifiers: appliedCount > 0,
    fromCache: false,
  };
  touchLruCache(cacheKey, result);
  return result;
}

export interface ApplyModifierResult {
  success: boolean;
  mesh?: SerializedEditableMesh;
  remainingModifiers?: ModifierSlot[];
  diagnostic?: ModifierDiagnostic;
  error?: string;
}

export function applySingleModifierToMesh(
  baseMesh: SerializedEditableMesh,
  modifiers: ModifierSlot[],
  targetModifierId: string,
  ownerTransform?: ModifierTransformRef,
  sceneTransformRefs?: ModifierTransformRef[],
): ApplyModifierResult {
  const targetIdx = modifiers.findIndex((m) => m.id === targetModifierId);
  if (targetIdx < 0) {
    return { success: false, error: 'Modificador no encontrado.' };
  }

  const evalRes = evaluateObjectModifiers(baseMesh, modifiers, {
    ownerTransform,
    sceneTransformRefs,
    stopAtModifierId: targetModifierId,
    isApplying: true,
  });

  // Check if any evaluated modifier up to target reported a blocking error
  for (let i = 0; i <= targetIdx; i++) {
    const mod = modifiers[i];
    const diag = evalRes.diagnostics[mod.id];
    if (diag && diag.status === 'error') {
      return {
        success: false,
        diagnostic: diag,
        error:
          diag.message ??
          'No se puede aplicar el modificador por errores de topología.',
      };
    }
  }

  const targetDiag = evalRes.diagnostics[targetModifierId];
  // Remove modifiers baked into base mesh (enabled modifiers before target + target itself)
  const remainingModifiers = modifiers.filter((mod, idx) => {
    if (idx === targetIdx) return false;
    if (idx < targetIdx && mod.enabled) return false;
    return true;
  });

  return {
    success: true,
    mesh: evalRes.mesh,
    remainingModifiers,
    diagnostic: targetDiag,
  };
}

/**
 * Returns cloned SceneObjectData entries with active modifiers baked for temporary export
 * (OBJ / STL), never mutating the underlying project objects.
 */
export function evaluateObjectsForExport(
  targets: SceneObjectData[],
  allSceneObjects: SceneObjectData[],
): SceneObjectData[] {
  const refs = buildTransformRefsFromObjects(allSceneObjects);
  return targets.map((rawObj) => {
    const obj = resolveEffectiveObjectData(rawObj, allSceneObjects);
    if (obj.objectType !== 'mesh') return obj;
    const multiresMod = obj.modifiers?.find((m) => m.type === 'multires');
    const multiresEnabled = multiresMod ? multiresMod.enabled : true;

    const baseMesh = obj.multires
      ? multiresEnabled
        ? obj.multires.currentLevel < obj.multires.maxLevel
          ? evaluateMultiresLevel(obj.multires, obj.multires.maxLevel, obj.shading).toJSON()
          : obj.mesh
        : obj.multires.baseMesh
      : obj.mesh;

    const exportModifiers = (obj.modifiers ?? []).filter((m) => m.type !== 'multires');
    if (exportModifiers.length === 0) {
      return baseMesh === obj.mesh && !obj.multires
        ? obj
        : { ...obj, mesh: baseMesh, multires: undefined, modifiers: [] };
    }
    const owner: ModifierTransformRef = {
      id: obj.id,
      position: obj.transform.position,
      rotation: obj.transform.rotation,
      scale: obj.transform.scale,
    };
    const res = evaluateObjectModifiers(baseMesh, exportModifiers, {
      ownerTransform: owner,
      sceneTransformRefs: refs,
      isApplying: true,
    });
    if (!res.hasActiveModifiers) {
      return baseMesh === obj.mesh && !obj.multires
        ? obj
        : { ...obj, mesh: baseMesh, multires: undefined, modifiers: [] };
    }
    return {
      ...obj,
      mesh: res.mesh,
      multires: undefined,
      modifiers: [],
    };
  });
}
