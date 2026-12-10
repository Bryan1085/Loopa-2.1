import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { LoopaAppId } from '../core/ecosystem/types';
import {
  isProceduralObject,
  resolveEffectiveObjectData,
  PROCEDURAL_PROTECTED_NOTICE,
} from '../core/project/hierarchy';
import { evaluateMaterialNodeGraph } from '../core/materials/nodeGraph';
import { EditableMesh } from '../core/mesh/EditableMesh';
import type { PrimitiveType } from '../core/mesh/primitives';
import { evaluateObjectModifiers } from '../core/modifiers/evaluateModifiers';
import type { EditSelectionMode } from '../core/mesh/operations';
import type { EdgeSelectionTool, EditSelectionSubMode } from '../core/mesh/advancedOperations';
import type {
  AxisConstraint,
  ModifierSlot,
  ModifierType,
  MoveSubMode,
  ObjectTransform,
  ObjectShadingMode,
  ProjectData,
  SculptBrushType,
  SculptSettings,
  SceneData,
  SceneObjectData,
  TransformTool,
  ViewportDisplayMode,
  WorkMode,
} from '../core/project/types';
import type { EditOperatorType } from '../state/useModelerStore';
import type { ProportionalFalloff } from '../core/mesh/proportionalEditing';
import {
  CommandRequestPayload,
  CompanionCommandAction,
  CompanionDeviceInfo,
  CompanionEnvelope,
  CompanionObjectSummary,
  CompanionProjectSnapshot,
  CompanionRemoteToolContext,
  CompanionNodeInteractionMode,
  createCompanionEnvelope,
  DeviceConnectedPayload,
  DeviceDisconnectedPayload,
  parseCompanionEnvelope,
  serializeModifierForCompanion,
} from './protocol';

export type HostBridgeStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface CompanionBridgeAdapterStore {
  project: ProjectData;
  activeScene: SceneData;
  renderedObjects: SceneObjectData[];
  selectedObjectId: string | null;
  selectedObjectIds: ReadonlySet<string>;
  selectedComponentIds: ReadonlySet<string>;
  activeTool: TransformTool;
  setDisplayMode: (mode: ViewportDisplayMode) => void;
  moveSubMode: MoveSubMode;
  axisConstraint: AxisConstraint;
  workMode: WorkMode;
  editSelectionMode: EditSelectionMode;
  vertexSelectionTool: EditSelectionSubMode;
  edgeSelectionTool: EdgeSelectionTool;
  faceSelectionTool: EditSelectionSubMode;
  settings: {
    displayMode: ViewportDisplayMode;
    showGrid: boolean;
    showFaceOrientation?: boolean;
    cleanBlackViewport?: boolean;
    materialBackgroundMode?: 'default' | 'color' | 'transparent';
    materialBackgroundColor?: string;
    materialEnvironmentRotation?: number;
    materialEnvironmentIntensity?: number;
    proportionalEditing: {
      enabled: boolean;
      connectedOnly: boolean;
      radius: number;
      falloff: ProportionalFalloff;
    };
  };
  sculptSettings: Pick<SculptSettings, 'brush' | 'radius' | 'strength' | 'invert'>;
  selectObject: (id: string | null, additive?: boolean) => void;
  selectAllSceneObjects: () => void;
  deselectAllSceneObjects: () => void;
  renameObject: (id: string, name: string) => void;
  toggleObjectVisibility: (id: string) => void;
  toggleObjectLock: (id: string) => void;
  deleteObject: (id: string) => void;
  duplicateObjectById: (id: string) => void;
  setObjectShading: (id: string, shading: ObjectShadingMode) => void;
  setActiveTool: (tool: TransformTool) => void;
  setMoveSubMode: (mode: MoveSubMode) => void;
  setAxisConstraint: (axis: AxisConstraint) => void;
  changeEditSelectionMode: (mode: EditSelectionMode) => void;
  setVertexSelectionTool: (tool: EditSelectionSubMode) => void;
  setEdgeSelectionTool: (tool: EdgeSelectionTool) => void;
  setFaceSelectionTool: (tool: EditSelectionSubMode) => void;
  selectAllEditComponents: () => void;
  deselectAllEditComponents: () => void;
  selectConnectedEditComponents: () => void;
  toggleFaceOrientation: () => void;
  toggleXrayDisplayMode: () => void;
  executeRecalculateOutside: () => void;
  executeFlipNormals: () => void;
  updateSettings: (patch: {
    showGrid?: boolean;
    materialBackgroundMode?: 'default' | 'color' | 'transparent';
    materialBackgroundColor?: string;
    materialEnvironmentRotation?: number;
    materialEnvironmentIntensity?: number;
  }) => void;
  toggleProportionalEditing: () => void;
  toggleProportionalConnected: () => void;
  setProportionalRadius: (radius: number) => void;
  toggleWorkMode: (mode: WorkMode) => void;
  setSculptBrush: (brush: SculptBrushType) => void;
  updateSculptSettings: (
    patch: Partial<Pick<SculptSettings, 'radius' | 'strength' | 'invert'>>,
  ) => void;
  addPrimitive: (primitive: PrimitiveType) => void;
  duplicateSelectedObject: () => void;
  assignMaterialToObjects: (objectIds: string[], materialId: string) => void;
  updateObjectTransform: (
    objectId: string,
    transform: ObjectTransform,
    recordHistory?: boolean,
  ) => void;
  addModifier: (objectId: string, type: ModifierType) => void;
  updateModifier: (
    objectId: string,
    modifierId: string,
    patch: Partial<ModifierSlot>,
    recordHistory?: boolean,
  ) => void;
  removeModifier: (objectId: string, modifierId: string) => void;
  startEditOperator: (type: EditOperatorType) => void;
  showToast: (msg: string) => void;
}

export interface CompanionRemoteToolHandlers extends CompanionRemoteToolContext {
  applyUvAction: (
    action: Extract<CompanionCommandAction, { type: 'UV_WORKSPACE_ACTION' }>['action'],
  ) => boolean;
  setNodeInteractionMode: (mode: CompanionNodeInteractionMode) => void;
  runNodeWorkspaceAction: (
    action: Extract<
      CompanionCommandAction,
      { type: 'NODE_WORKSPACE_ACTION' }
    >['action'],
  ) => boolean;
  selectMaterial: (materialId: string) => void;
}

interface GeometryPreviewCacheEntry {
  geometryVersion: number;
  mesh: SceneObjectData['mesh'];
  modifierSignature: string;
  positions: number[];
  normals: number[];
  uvs: number[] | null;
  indices: number[];
}

const COMPANION_STATE_MIN_INTERVAL_MS = 50;

export interface CompanionPairingInfo {
  sessionId: string;
  hostSecret: string;
  hostName: string;
  token: string;
  shortCode: string;
  expiresAt: number;
  pairingUrl: string;
  qrDataUrl: string | null;
}

export interface UseCompanionBridgeResult {
  status: HostBridgeStatus;
  error: string | null;
  pairing: CompanionPairingInfo | null;
  devices: CompanionDeviceInfo[];
  connectedDevicesCount: number;
  isLoadingPairing: boolean;
  startOrRefreshPairing: () => Promise<CompanionPairingInfo | null>;
  disconnectDevice: (deviceId: string) => Promise<void>;
  disconnectAllDevices: () => Promise<void>;
}

function buildLightweightObjectSummary(
  obj: SceneObjectData,
  allObjects: SceneObjectData[],
  materials: NonNullable<ProjectData['materials']>,
  previewCache?: Map<string, GeometryPreviewCacheEntry>,
): CompanionObjectSummary {
  const effectiveObject = resolveEffectiveObjectData(obj, allObjects);
  const geometryVersion = effectiveObject.geometryVersion ?? 1;
  const hasBooleanModifier = effectiveObject.modifiers.some(
    (modifier) => modifier.type === 'boolean',
  );
  const hasReferencedMirror = effectiveObject.modifiers.some(
    (modifier) =>
      modifier.type === 'mirror' &&
      'mirrorObjectId' in modifier.params &&
      typeof modifier.params.mirrorObjectId === 'string' &&
      modifier.params.mirrorObjectId.length > 0,
  );
  const hasSceneTransformDependency = hasBooleanModifier || hasReferencedMirror;
  const sceneTransformRefs = hasSceneTransformDependency
    ? allObjects.map((sceneObject) => ({
        id: sceneObject.id,
        position: sceneObject.transform.position,
        rotation: sceneObject.transform.rotation,
        scale: sceneObject.transform.scale,
      }))
    : [];
  const modifierSignature = JSON.stringify({
    modifiers: effectiveObject.modifiers,
    multires: effectiveObject.multires,
    ...(hasSceneTransformDependency
      ? {
          sceneObjects: allObjects.map((sceneObject) => ({
            id: sceneObject.id,
            ...(hasBooleanModifier
              ? {
                  geometryVersion: sceneObject.geometryVersion,
                  objectVersion: sceneObject.objectVersion,
                }
              : {}),
            transform: sceneObject.transform,
          })),
        }
      : {}),
  });
  const cachedPreview = previewCache?.get(obj.id);
  let previewPositions = cachedPreview?.positions ?? [];
  let previewNormals = cachedPreview?.normals ?? [];
  let previewUvs = cachedPreview?.uvs ?? null;
  let previewIndices = cachedPreview?.indices ?? [];
  if (
    !cachedPreview ||
    cachedPreview.geometryVersion !== geometryVersion ||
    cachedPreview.mesh !== effectiveObject.mesh ||
    cachedPreview.modifierSignature !== modifierSignature
  ) {
    const evaluatedMesh =
      effectiveObject.modifiers.length > 0
        ? evaluateObjectModifiers(effectiveObject.mesh, effectiveObject.modifiers, {
            ownerTransform: {
              id: effectiveObject.id,
              ...effectiveObject.transform,
            },
            sceneTransformRefs,
            sceneObjects: allObjects,
            multires: effectiveObject.multires,
          }).mesh
        : effectiveObject.mesh;
    const preview = buildGeometryPreview(evaluatedMesh);
    previewPositions = preview.positions;
    previewNormals = preview.normals;
    previewUvs = preview.uvs;
    previewIndices = preview.indices;
    previewCache?.set(obj.id, {
      geometryVersion,
      mesh: effectiveObject.mesh,
      modifierSignature,
      positions: previewPositions,
      normals: previewNormals,
      uvs: previewUvs,
      indices: previewIndices,
    });
  }

  return {
    id: obj.id,
    name: obj.name,
    objectType: obj.objectType,
    collectionId: obj.collectionId,
    visible: obj.visible,
    locked: obj.locked,
    shading: effectiveObject.shading ?? 'flat',
    transform: {
      position: [...obj.transform.position] as [number, number, number],
      rotation: [...obj.transform.rotation] as [number, number, number],
      scale: [...obj.transform.scale] as [number, number, number],
    },
    vertexCount: effectiveObject.mesh.vertices.length,
    edgeCount: effectiveObject.mesh.edges.length,
    faceCount: effectiveObject.mesh.faces.length,
    modifiers: (effectiveObject.modifiers ?? []).map(serializeModifierForCompanion),
    geometryOrigin: effectiveObject.geometryOrigin,
    isProcedural: isProceduralObject(obj, allObjects),
    geometryVersion,
    ...(previewPositions.length > 0 ? { previewPositions } : {}),
    ...(previewNormals.length > 0 ? { previewNormals } : {}),
    ...(previewUvs?.length ? { previewUvs } : {}),
    ...(previewIndices.length > 0 ? { previewIndices } : {}),
    material: (() => {
      const material = materials.find(
        (candidate) => candidate.id === effectiveObject.materialId,
      );
      const evaluated = material?.nodeGraph
        ? evaluateMaterialNodeGraph(material.nodeGraph, material)
        : null;
      const surface = evaluated?.ok ? evaluated.surface : null;
      return {
        color: surface?.baseColor ?? material?.baseColor ?? effectiveObject.material.color,
        roughness: surface?.roughness ?? material?.roughness ?? effectiveObject.material.roughness,
        metalness: surface?.metallic ?? material?.metallic ?? effectiveObject.material.metalness,
        opacity: surface?.opacity ?? material?.opacity ?? 1,
        emissiveColor:
          surface?.emissionColor ?? material?.emissiveColor ?? '#000000',
        emissiveIntensity:
          surface?.emissionIntensity ?? material?.emissiveIntensity ?? 0,
        ...(surface?.bloomStrength !== undefined
          ? {
              bloomStrength: surface.bloomStrength,
              bloomRadius: surface.bloomRadius,
              bloomThreshold: surface.bloomThreshold,
            }
          : {}),
        ior: surface?.ior ?? 1.45,
        specular: surface?.specular ?? 0.5,
        ...((surface?.baseColorTextureUrl ?? material?.textureDataUrl)
          ? {
              baseColorTextureUrl:
                surface?.baseColorTextureUrl ?? material?.textureDataUrl,
            }
          : {}),
        ...(surface?.normalTextureUrl
          ? { normalTextureUrl: surface.normalTextureUrl }
          : {}),
        ...(surface?.normalMapStrength !== undefined
          ? { normalMapStrength: surface.normalMapStrength }
          : {}),
        ...(surface?.bumpTextureUrl
          ? { bumpTextureUrl: surface.bumpTextureUrl }
          : {}),
        ...(surface?.bumpScale !== undefined
          ? { bumpScale: surface.bumpScale }
          : {}),
        ...(surface?.roughnessTextureUrl
          ? { roughnessTextureUrl: surface.roughnessTextureUrl }
          : {}),
        ...(surface?.metallicTextureUrl
          ? { metallicTextureUrl: surface.metallicTextureUrl }
          : {}),
        ...(surface?.aoTextureUrl
          ? { aoTextureUrl: surface.aoTextureUrl }
          : {}),
        ...(surface?.aoStrength !== undefined
          ? { aoStrength: surface.aoStrength }
          : {}),
        ...(surface?.displacementTextureUrl
          ? { displacementTextureUrl: surface.displacementTextureUrl }
          : {}),
        ...(surface?.displacementScale !== undefined
          ? { displacementScale: surface.displacementScale }
          : {}),
        ...(surface?.emissionTextureUrl
          ? { emissionTextureUrl: surface.emissionTextureUrl }
          : {}),
        ...(surface?.textureTransform
          ? { textureTransform: surface.textureTransform }
          : {}),
        ...(surface?.normalTextureTransform
          ? { normalTextureTransform: surface.normalTextureTransform }
          : {}),
        ...(surface?.bumpTextureTransform
          ? { bumpTextureTransform: surface.bumpTextureTransform }
          : {}),
      };
    })(),
  };
}

function buildGeometryPreview(
  mesh: SceneObjectData['mesh'],
): {
  positions: number[];
  normals: number[];
  uvs: number[] | null;
  indices: number[];
} {
  const positionsById = new Map(
    mesh.vertices
      .filter((vertex) => !vertex.hidden)
      .map((vertex) => [vertex.id, vertex.position] as const),
  );
  const uvsById = new Map(
    mesh.vertices
      .filter((vertex) => !vertex.hidden && vertex.uv)
      .map((vertex) => [vertex.id, vertex.uv!] as const),
  );
  const visibleFaces = mesh.faces.filter(
    (face) => !face.hidden && face.vertexIds.length >= 3,
  );
  const editableMesh = EditableMesh.fromJSON(mesh);
  const triangulatedFaces = visibleFaces.map((face) => ({
    face,
    triangles: editableMesh
      .triangulateFaceLocalIndices(face)
      .filter(([a, b, c]) =>
        [a, b, c].every((index) => positionsById.has(face.vertexIds[index])),
      ),
  }));
  const triangleCount = triangulatedFaces.reduce(
    (total, entry) => total + entry.triangles.length,
    0,
  );
  if (triangleCount === 0) {
    return { positions: [], normals: [], uvs: null, indices: [] };
  }

  const normalSums = new Map<string, [number, number, number]>();
  for (const { face, triangles } of triangulatedFaces) {
    for (const [a, b, c] of triangles) {
      const firstId = face.vertexIds[a];
      const secondId = face.vertexIds[b];
      const thirdId = face.vertexIds[c];
      const first = positionsById.get(firstId);
      const second = positionsById.get(secondId);
      const third = positionsById.get(thirdId);
      if (!first || !second || !third) continue;

      const ab = [
        second[0] - first[0],
        second[1] - first[1],
        second[2] - first[2],
      ];
      const ac = [
        third[0] - first[0],
        third[1] - first[1],
        third[2] - first[2],
      ];
      const normal: [number, number, number] = [
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0],
      ];
      for (const vertexId of [firstId, secondId, thirdId]) {
        const sum = normalSums.get(vertexId) ?? [0, 0, 0];
        sum[0] += normal[0];
        sum[1] += normal[1];
        sum[2] += normal[2];
        normalSums.set(vertexId, sum);
      }
    }
  }
  const getVertexNormal = (vertexId: string): [number, number, number] => {
    const sum = normalSums.get(vertexId) ?? [0, 0, 1];
    const length = Math.hypot(sum[0], sum[1], sum[2]);
    return length > 0
      ? [sum[0] / length, sum[1] / length, sum[2] / length]
      : [0, 0, 1];
  };

  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  for (const position of positionsById.values()) {
    for (let axis = 0; axis < 3; axis += 1) {
      bounds.min[axis] = Math.min(bounds.min[axis], position[axis]);
      bounds.max[axis] = Math.max(bounds.max[axis], position[axis]);
    }
  }
  const normalizeCoordinate = (axis: number, position: number) => {
    const range = bounds.max[axis] - bounds.min[axis];
    return range > 0 ? (position - bounds.min[axis]) / range : 0;
  };
  const previewPositions: number[] = [];
  const previewNormals: number[] = [];
  const previewUvs: number[] = [];
  const previewIndices: number[] = [];
  const previewVertexIndices = new Map<string, number>();
  const hasUvs = editableMesh.hasUVs();

  const getPreviewVertexIndex = (
    vertexId: string,
    position: [number, number, number],
    uv: [number, number],
  ): number => {
    const key = `${vertexId}\u0000${uv[0]}\u0000${uv[1]}`;
    const existingIndex = previewVertexIndices.get(key);
    if (existingIndex !== undefined) return existingIndex;

    const index = previewPositions.length / 3;
    previewPositions.push(...position);
    previewNormals.push(...getVertexNormal(vertexId));
    previewUvs.push(...uv);
    previewVertexIndices.set(key, index);
    return index;
  };

  for (const { face, triangles } of triangulatedFaces) {
    for (const [a, b, c] of triangles) {
      const first = positionsById.get(face.vertexIds[a]);
      const second = positionsById.get(face.vertexIds[b]);
      const third = positionsById.get(face.vertexIds[c]);
      if (!first || !second || !third) continue;
      const ab = [
        second[0] - first[0],
        second[1] - first[1],
        second[2] - first[2],
      ];
      const ac = [
        third[0] - first[0],
        third[1] - first[1],
        third[2] - first[2],
      ];
      const normal = [
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0],
      ].map(Math.abs);
      const dominantAxis = normal.indexOf(Math.max(...normal));
      const projectionAxes =
        dominantAxis === 0
          ? [1, 2]
          : dominantAxis === 1
            ? [0, 2]
            : [0, 1];
      const triangleIndices: number[] = [];
      for (const [localIndex, position] of [
        [a, first],
        [b, second],
        [c, third],
      ] as const) {
        const uv =
          face.uvs?.[localIndex] ??
          uvsById.get(face.vertexIds[localIndex]);
        let previewUv: [number, number];
        if (uv) {
          previewUv = [uv[0], uv[1]];
        } else {
          previewUv = [
            normalizeCoordinate(projectionAxes[0], position[projectionAxes[0]]),
            normalizeCoordinate(projectionAxes[1], position[projectionAxes[1]]),
          ];
        }
        triangleIndices.push(
          getPreviewVertexIndex(
            face.vertexIds[localIndex],
            position,
            previewUv,
          ),
        );
      }
      previewIndices.push(...triangleIndices);
    }
  }
  return {
    positions: previewPositions,
    normals: previewNormals,
    uvs: hasUvs || previewUvs.length ? previewUvs : null,
    indices: previewIndices,
  };
}

export function buildCompanionProjectSnapshot(
  store: CompanionBridgeAdapterStore,
  activeAppId: LoopaAppId | null,
  previewCache?: Map<string, GeometryPreviewCacheEntry>,
  remoteToolContext: CompanionRemoteToolContext = {},
): CompanionProjectSnapshot {
  const { project, activeScene, renderedObjects } = store;
  const projectMaterials = project.materials ?? [];
  const liveObjectIds = new Set(renderedObjects.map((object) => object.id));
  if (previewCache) {
    for (const objectId of previewCache.keys()) {
      if (!liveObjectIds.has(objectId)) previewCache.delete(objectId);
    }
  }
  const objects = renderedObjects.map((object) =>
    buildLightweightObjectSummary(
      object,
      renderedObjects,
      projectMaterials,
      previewCache,
    ),
  );
  return {
    projectId: project.id,
    projectName: project.name,
    activeSceneId: activeScene.id,
    activeSceneName: activeScene.name,
    collections: activeScene.collections.map((c) => ({
      id: c.id,
      name: c.name,
      parentId: c.parentId,
      visible: true,
    })),
    objects,
    materials: projectMaterials.map((material) => ({
      id: material.id,
      name: material.name,
      baseColor: material.baseColor,
    })),
    viewportBackgroundColor: store.settings.cleanBlackViewport
      ? '#000000'
      : (activeAppId === 'materials' ||
          store.settings.displayMode === 'material') &&
          store.settings.materialBackgroundMode === 'color'
        ? store.settings.materialBackgroundColor ?? '#15181e'
        : activeAppId === 'materials' ||
            store.settings.displayMode === 'material'
          ? '#15181e'
          : '#1d1f24',
    materialBackgroundMode: store.settings.materialBackgroundMode ?? 'default',
    materialBackgroundColor:
      store.settings.materialBackgroundColor ?? '#15181e',
    materialEnvironmentRotation:
      store.settings.materialEnvironmentRotation ?? 0,
    materialEnvironmentIntensity:
      store.settings.materialEnvironmentIntensity ?? 1,
    toolState: {
      activeTool: store.activeTool,
      moveSubMode: store.moveSubMode,
      axisConstraint: store.axisConstraint,
      workMode: store.workMode,
      editSelectionMode: store.editSelectionMode,
      vertexSelectionTool: store.vertexSelectionTool,
      edgeSelectionTool: store.edgeSelectionTool,
      faceSelectionTool: store.faceSelectionTool,
      selectedComponentCount: store.selectedComponentIds.size,
      displayMode: store.settings.displayMode,
      showGrid: store.settings.showGrid,
      showFaceOrientation: Boolean(store.settings.showFaceOrientation),
      proportionalSettings: {
        ...store.settings.proportionalEditing,
      },
      sculptSettings: {
        brush: store.sculptSettings.brush,
        radius: store.sculptSettings.radius,
        strength: store.sculptSettings.strength,
        invert: store.sculptSettings.invert,
      },
      activeAppId,
      selectedObjectId: store.selectedObjectId,
      selectedObjectIds: Array.from(store.selectedObjectIds),
      uvQuickState: remoteToolContext.uvQuickState ?? null,
      nodeInteractionMode: remoteToolContext.nodeInteractionMode,
      selectedNodeCount: remoteToolContext.selectedNodeCount ?? 0,
      selectedMaterialId: remoteToolContext.selectedMaterialId ?? null,
    },
    updatedAt: Date.now(),
  };
}

function resolveWebSocketUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/ws/companion';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/companion`;
}

function getCompanionPairingUrl(data: {
  sessionId: string;
  token: string;
  hostName: string;
  pairingUrl?: unknown;
}): string {
  if (typeof data.pairingUrl === 'string') return data.pairingUrl;

  const origin = window.location.origin;
  const hostname = new URL(origin).hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  ) {
    throw new Error(
      'No se pudo encontrar la dirección de red de esta computadora. Conéctala a la misma Wi-Fi y vuelve a generar el QR.',
    );
  }

  const url = new URL('/companion', origin);
  url.searchParams.set('session', data.sessionId);
  url.searchParams.set('token', data.token);
  url.searchParams.set('host', data.hostName);
  return url.toString();
}

export function useCompanionBridge(
  store: CompanionBridgeAdapterStore,
  activeAppId: LoopaAppId | null,
  remoteToolHandlers: CompanionRemoteToolHandlers,
): UseCompanionBridgeResult {
  const [status, setStatus] = useState<HostBridgeStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<CompanionPairingInfo | null>(null);
  const [devices, setDevices] = useState<CompanionDeviceInfo[]>([]);
  const [isLoadingPairing, setIsLoadingPairing] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const pairingRef = useRef<CompanionPairingInfo | null>(null);
  const storeRef = useRef<CompanionBridgeAdapterStore>(store);
  const remoteToolHandlersRef = useRef<CompanionRemoteToolHandlers>(remoteToolHandlers);
  const previewCacheRef = useRef(new Map<string, GeometryPreviewCacheEntry>());
  const previewCacheProjectIdRef = useRef(store.project.id);
  const isMountedRef = useRef(true);
  const isApplyingRemoteRef = useRef(false);
  const lastBroadcastSignatureRef = useRef<string>('');
  const lastBroadcastAtRef = useRef(0);

  storeRef.current = store;
  remoteToolHandlersRef.current = remoteToolHandlers;
  pairingRef.current = pairing;
  if (previewCacheProjectIdRef.current !== store.project.id) {
    previewCacheRef.current.clear();
    previewCacheProjectIdRef.current = store.project.id;
  }

  const snapshot = useMemo(
    () =>
      buildCompanionProjectSnapshot(
        store,
        activeAppId,
        previewCacheRef.current,
        remoteToolHandlers,
      ),
    [
      activeAppId,
      store.project.id,
      store.project.name,
      store.activeScene,
      store.renderedObjects,
      store.activeTool,
      store.moveSubMode,
      store.axisConstraint,
      store.workMode,
      store.editSelectionMode,
      store.vertexSelectionTool,
      store.edgeSelectionTool,
      store.faceSelectionTool,
      store.selectedComponentIds,
      store.selectedObjectId,
      store.selectedObjectIds,
      store.settings,
      store.sculptSettings,
      remoteToolHandlers.uvQuickState,
      remoteToolHandlers.nodeInteractionMode,
      remoteToolHandlers.selectedMaterialId,
    ],
  );
  const snapshotRef = useRef<CompanionProjectSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  const snapshotSignature = useMemo(() => {
    return JSON.stringify({
      projectId: snapshot.projectId,
      projectName: snapshot.projectName,
      activeSceneId: snapshot.activeSceneId,
      activeSceneName: snapshot.activeSceneName,
      collections: snapshot.collections,
      objects: snapshot.objects.map((object) => ({
        id: object.id,
        name: object.name,
        objectType: object.objectType,
        collectionId: object.collectionId,
        visible: object.visible,
        locked: object.locked,
        transform: object.transform,
        modifiers: object.modifiers,
        geometryVersion: object.geometryVersion,
        material: object.material,
        previewLength: object.previewPositions?.length ?? 0,
        previewIndexLength: object.previewIndices?.length ?? 0,
      })),
      materials: snapshot.materials,
      viewportBackgroundColor: snapshot.viewportBackgroundColor,
      materialBackgroundMode: snapshot.materialBackgroundMode,
      materialBackgroundColor: snapshot.materialBackgroundColor,
      materialEnvironmentRotation: snapshot.materialEnvironmentRotation,
      materialEnvironmentIntensity: snapshot.materialEnvironmentIntensity,
      toolState: snapshot.toolState,
    });
  }, [snapshot]);
  const snapshotSignatureRef = useRef(snapshotSignature);
  snapshotSignatureRef.current = snapshotSignature;

  const sendWsEnvelope = useCallback((envelope: CompanionEnvelope) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(envelope));
    return true;
  }, []);

  const executeRemoteCommand = useCallback(
    (reqPayload: CommandRequestPayload) => {
      const currentStore = storeRef.current;
      const { commandId, action } = reqPayload;
      const sessionId = pairingRef.current?.sessionId;
      if (!sessionId) return;

      const replyResult = (ok: boolean, message?: string, errMsg?: string) => {
        sendWsEnvelope(
          createCompanionEnvelope('COMMAND_RESULT', sessionId, {
            commandId,
            ok,
            actionType: action.type,
            message,
            error: errMsg,
          }),
        );
      };

      const findObject = (objectId: string) =>
        currentStore.renderedObjects.find((o) => o.id === objectId) ?? null;

      isApplyingRemoteRef.current = true;
      try {
        switch (action.type) {
          case 'RESYNC_REQUEST': {
            sendWsEnvelope(
              createCompanionEnvelope(
                'STATE_RESYNC',
                sessionId,
                snapshotRef.current,
              ),
            );
            replyResult(true, 'Estado sincronizado');
            break;
          }

          case 'SELECT_OBJECT': {
            if (action.objectId !== null && !findObject(action.objectId)) {
              replyResult(false, undefined, 'El objeto seleccionado ya no existe.');
              return;
            }
            currentStore.selectObject(action.objectId, Boolean(action.additive));
            replyResult(true, 'Selección actualizada');
            break;
          }

          case 'RENAME_OBJECT': {
            const target = findObject(action.objectId);
            if (!target) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            currentStore.renameObject(action.objectId, action.name);
            replyResult(true, 'Objeto renombrado');
            break;
          }

          case 'TOGGLE_VISIBILITY': {
            const target = findObject(action.objectId);
            if (!target) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            currentStore.toggleObjectVisibility(action.objectId);
            replyResult(true, 'Visibilidad actualizada');
            break;
          }

          case 'TOGGLE_OBJECT_LOCK': {
            if (!findObject(action.objectId)) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            currentStore.toggleObjectLock(action.objectId);
            replyResult(true, 'Bloqueo de selección actualizado');
            break;
          }

          case 'DELETE_OBJECT': {
            if (!findObject(action.objectId)) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            currentStore.deleteObject(action.objectId);
            replyResult(true, 'Objeto eliminado');
            break;
          }

          case 'DUPLICATE_OBJECT': {
            if (!findObject(action.objectId)) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            currentStore.duplicateObjectById(action.objectId);
            replyResult(true, 'Objeto duplicado');
            break;
          }

          case 'SET_OBJECT_SHADING': {
            const target = findObject(action.objectId);
            if (!target || target.objectType !== 'mesh') {
              replyResult(false, undefined, 'Selecciona un objeto de malla válido.');
              return;
            }
            currentStore.setObjectShading(action.objectId, action.shading);
            replyResult(
              true,
              action.shading === 'smooth' ? 'Shade Smooth activado' : 'Shade Flat activado',
            );
            break;
          }

          case 'SET_TOOL': {
            currentStore.setActiveTool(action.tool);
            replyResult(true, `Herramienta ${action.tool} activada`);
            break;
          }

          case 'SET_DISPLAY_MODE': {
            currentStore.setDisplayMode(action.mode);
            replyResult(true, `Vista ${action.mode} activada`);
            break;
          }

          case 'SET_MATERIAL_ENVIRONMENT': {
            currentStore.updateSettings(action.patch);
            replyResult(true, 'Entorno de materiales actualizado');
            break;
          }

          case 'SET_EDIT_SELECTION_MODE': {
            if (currentStore.workMode !== 'edit') {
              replyResult(false, undefined, 'Activa Modo Edición para cambiar la selección.');
              return;
            }
            currentStore.changeEditSelectionMode(action.mode);
            replyResult(true, `Selección de ${action.mode} activada`);
            break;
          }

          case 'SELECT_EDIT_COMPONENTS': {
            if (currentStore.workMode !== 'edit') {
              replyResult(false, undefined, 'Activa Modo Edición para seleccionar componentes.');
              return;
            }
            if (action.action === 'all') currentStore.selectAllEditComponents();
            else if (action.action === 'none') currentStore.deselectAllEditComponents();
            else currentStore.selectConnectedEditComponents();
            replyResult(true, 'Selección de componentes actualizada');
            break;
          }

          case 'SELECT_SCENE_OBJECTS': {
            if (action.action === 'all') currentStore.selectAllSceneObjects();
            else currentStore.deselectAllSceneObjects();
            replyResult(true, 'Selección de objetos actualizada');
            break;
          }

          case 'SET_MOVE_SUBMODE': {
            currentStore.setMoveSubMode(action.mode);
            replyResult(true, `Transformación ${action.mode} activada`);
            break;
          }

          case 'SET_AXIS_CONSTRAINT': {
            currentStore.setAxisConstraint(action.axis);
            replyResult(true, `Eje ${action.axis.toUpperCase()} activado`);
            break;
          }

          case 'SET_COMPONENT_SELECTION_TOOL': {
            if (currentStore.workMode !== 'edit') {
              replyResult(false, undefined, 'Activa Modo Edición para cambiar esta herramienta.');
              return;
            }
            if (action.selectionMode !== currentStore.editSelectionMode) {
              currentStore.changeEditSelectionMode(action.selectionMode);
            }
            if (action.selectionMode === 'vertex') {
              if (action.tool === 'ring') {
                replyResult(false, undefined, 'El modo de anillo solo está disponible para aristas.');
                return;
              }
              currentStore.setVertexSelectionTool(action.tool);
            } else if (action.selectionMode === 'edge') {
              currentStore.setEdgeSelectionTool(action.tool);
            } else {
              if (action.tool === 'ring') {
                replyResult(false, undefined, 'El modo de anillo solo está disponible para aristas.');
                return;
              }
              currentStore.setFaceSelectionTool(action.tool);
            }
            replyResult(true, 'Herramienta de selección actualizada');
            break;
          }

          case 'TOGGLE_VIEW_SETTING': {
            if (action.setting === 'grid') {
              currentStore.updateSettings({
                showGrid: !currentStore.settings.showGrid,
              });
            } else if (action.setting === 'faceOrientation') {
              currentStore.toggleFaceOrientation();
            } else {
              currentStore.toggleXrayDisplayMode();
            }
            replyResult(true, 'Vista actualizada');
            break;
          }

          case 'NORMALS_ACTION': {
            if (currentStore.workMode !== 'edit') {
              replyResult(false, undefined, 'Activa Modo Edición para editar normales.');
              return;
            }
            if (action.action === 'recalculate') {
              currentStore.executeRecalculateOutside();
            } else {
              currentStore.executeFlipNormals();
            }
            replyResult(true, 'Normales actualizadas');
            break;
          }

          case 'TOGGLE_PROPORTIONAL_EDITING': {
            currentStore.toggleProportionalEditing();
            replyResult(true, 'Edición proporcional actualizada');
            break;
          }

          case 'TOGGLE_PROPORTIONAL_CONNECTED': {
            currentStore.toggleProportionalConnected();
            replyResult(true, 'Conexión proporcional actualizada');
            break;
          }

          case 'SET_PROPORTIONAL_RADIUS': {
            currentStore.setProportionalRadius(action.radius);
            replyResult(true, 'Radio proporcional actualizado');
            break;
          }

          case 'SET_SCULPT_BRUSH': {
            if (currentStore.workMode !== 'sculpt') {
              replyResult(false, undefined, 'Activa LOOPA Sculpt para cambiar de pincel.');
              return;
            }
            currentStore.setSculptBrush(action.brush);
            replyResult(true, `Pincel ${action.brush} activado`);
            break;
          }

          case 'SET_SCULPT_SETTINGS': {
            if (currentStore.workMode !== 'sculpt') {
              replyResult(false, undefined, 'Activa LOOPA Sculpt para cambiar sus ajustes.');
              return;
            }
            currentStore.updateSculptSettings(action.patch);
            replyResult(true, 'Ajustes de escultura actualizados');
            break;
          }

          case 'UV_WORKSPACE_ACTION': {
            if (snapshotRef.current.toolState.activeAppId !== 'uvs') {
              replyResult(false, undefined, 'Activa LOOPA UVs en el dispositivo principal.');
              return;
            }
            if (!remoteToolHandlersRef.current.applyUvAction(action.action)) {
              replyResult(false, undefined, 'El espacio de trabajo UV todavía no está disponible.');
              return;
            }
            replyResult(true, 'Herramienta UV actualizada');
            break;
          }

          case 'SET_NODE_INTERACTION_MODE': {
            if (snapshotRef.current.toolState.activeAppId !== 'nodes') {
              replyResult(false, undefined, 'Activa LOOPA Nodes en el dispositivo principal.');
              return;
            }
            remoteToolHandlersRef.current.setNodeInteractionMode(action.mode);
            replyResult(true, `Herramienta de nodos ${action.mode}`);
            break;
          }

          case 'NODE_WORKSPACE_ACTION': {
            if (snapshotRef.current.toolState.activeAppId !== 'nodes') {
              replyResult(false, undefined, 'Activa LOOPA Nodes en el dispositivo principal.');
              return;
            }
            if (!remoteToolHandlersRef.current.runNodeWorkspaceAction(action.action)) {
              replyResult(false, undefined, 'El editor de nodos no está disponible.');
              return;
            }
            replyResult(true, 'Herramienta de nodos ejecutada');
            break;
          }

          case 'SELECT_MATERIAL': {
            const material = currentStore.project.materials?.find(
              (item) => item.id === action.materialId,
            );
            if (!material) {
              replyResult(false, undefined, 'El material ya no existe.');
              return;
            }
            remoteToolHandlersRef.current.selectMaterial(material.id);
            replyResult(true, `Material ${material.name} seleccionado`);
            break;
          }

          case 'ASSIGN_MATERIAL_TO_SELECTION': {
            const material = currentStore.project.materials?.find(
              (item) => item.id === action.materialId,
            );
            const objectIds = Array.from(currentStore.selectedObjectIds);
            if (!material || objectIds.length === 0) {
              replyResult(false, undefined, 'Selecciona un objeto y un material válido.');
              return;
            }
            currentStore.assignMaterialToObjects(objectIds, material.id);
            replyResult(true, `Material ${material.name} aplicado`);
            break;
          }

          case 'DUPLICATE_SELECTED_OBJECT': {
            if (!currentStore.selectedObjectId || !findObject(currentStore.selectedObjectId)) {
              replyResult(false, undefined, 'Selecciona un objeto para duplicarlo.');
              return;
            }
            currentStore.duplicateSelectedObject();
            replyResult(true, 'Objeto duplicado');
            break;
          }

          case 'ADD_PRIMITIVE': {
            if (currentStore.workMode !== 'object') {
              replyResult(false, undefined, 'Cambia a Modo Objeto para añadir una primitiva.');
              return;
            }
            currentStore.addPrimitive(action.primitive);
            replyResult(true, 'Primitiva añadida');
            break;
          }

          case 'TOGGLE_WORK_MODE': {
            const selected = currentStore.selectedObjectId
              ? findObject(currentStore.selectedObjectId)
              : null;
            if (
              (action.workMode === 'edit' || action.workMode === 'sculpt') &&
              selected &&
              isProceduralObject(selected, currentStore.renderedObjects)
            ) {
              currentStore.showToast(PROCEDURAL_PROTECTED_NOTICE);
              replyResult(false, undefined, PROCEDURAL_PROTECTED_NOTICE);
              return;
            }
            currentStore.toggleWorkMode(action.workMode);
            replyResult(true, `Modo ${action.workMode}`);
            break;
          }

          case 'START_EDIT_OPERATOR': {
            const selected = currentStore.selectedObjectId
              ? findObject(currentStore.selectedObjectId)
              : null;
            if (!selected) {
              replyResult(false, undefined, 'Selecciona un objeto primero.');
              return;
            }
            if (isProceduralObject(selected, currentStore.renderedObjects)) {
              currentStore.showToast(PROCEDURAL_PROTECTED_NOTICE);
              replyResult(false, undefined, PROCEDURAL_PROTECTED_NOTICE);
              return;
            }
            if (currentStore.workMode !== 'edit') {
              replyResult(
                false,
                undefined,
                'Activa Modo Edición en LOOPA 2.1 para usar operadores de malla.',
              );
              return;
            }
            currentStore.startEditOperator(action.operator);
            replyResult(true, `Operador ${action.operator} iniciado`);
            break;
          }

          case 'UPDATE_TRANSFORM': {
            const target = findObject(action.objectId);
            if (!target) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            if (target.locked) {
              replyResult(false, undefined, 'El objeto está bloqueado.');
              return;
            }
            currentStore.updateObjectTransform(
              action.objectId,
              action.transform,
              action.recordHistory !== false,
            );
            replyResult(true, 'Transformación actualizada');
            break;
          }

          case 'ADD_MODIFIER': {
            const target = findObject(action.objectId);
            if (!target) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            if (target.locked) {
              replyResult(false, undefined, 'El objeto está bloqueado.');
              return;
            }
            currentStore.addModifier(action.objectId, action.modifierType);
            replyResult(true, `Modificador ${action.modifierType} añadido`);
            break;
          }

          case 'UPDATE_MODIFIER': {
            const target = findObject(action.objectId);
            if (!target) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            const modExists = (target.modifiers ?? []).some(
              (m) => m.id === action.modifierId,
            );
            if (!modExists) {
              replyResult(false, undefined, 'Modificador no encontrado.');
              return;
            }
            currentStore.updateModifier(
              action.objectId,
              action.modifierId,
              action.patch,
              action.recordHistory !== false,
            );
            replyResult(true, 'Modificador actualizado');
            break;
          }

          case 'REMOVE_MODIFIER': {
            const target = findObject(action.objectId);
            if (!target) {
              replyResult(false, undefined, 'Objeto no encontrado.');
              return;
            }
            currentStore.removeModifier(action.objectId, action.modifierId);
            replyResult(true, 'Modificador eliminado');
            break;
          }

          default: {
            const _exhaustive: never = action;
            replyResult(false, undefined, `Acción desconocida: ${String((_exhaustive as CompanionCommandAction).type)}`);
          }
        }
      } finally {
        window.setTimeout(() => {
          isApplyingRemoteRef.current = false;
        }, 0);
      }
    },
    [sendWsEnvelope],
  );

  const connectHostWebSocket = useCallback(
    (sessionId: string, hostSecret: string) => {
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Refreshing host socket');
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      setStatus((prev) => (prev === 'connected' ? 'reconnecting' : 'connecting'));
      setError(null);

      const ws = new WebSocket(resolveWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (!isMountedRef.current || wsRef.current !== ws) return;
        ws.send(
          JSON.stringify(
            createCompanionEnvelope('DEVICE_PAIRING', sessionId, {
              role: 'host',
              sessionId,
              hostSecret,
            }),
          ),
        );
      };

      ws.onmessage = (event) => {
        if (!isMountedRef.current || wsRef.current !== ws) return;
        const envelope = parseCompanionEnvelope(
          typeof event.data === 'string' ? event.data : '',
        );
        if (!envelope) return;

        switch (envelope.type) {
          case 'DEVICE_CONNECTED': {
            const payload = envelope.payload as DeviceConnectedPayload;
            setStatus('connected');
            setError(null);
            if (Array.isArray(payload.devices)) {
              setDevices(payload.devices);
            }
            if (payload.device && payload.device.deviceId !== 'host') {
              storeRef.current.showToast(
                `${payload.device.name} conectado a LOOPA`,
              );
            }
            // Send authoritative project state right away
            const snap = snapshotRef.current;
            sendWsEnvelope(
              createCompanionEnvelope('PROJECT_STATE', sessionId, snap),
            );
            lastBroadcastSignatureRef.current = snapshotSignatureRef.current;
            lastBroadcastAtRef.current = Date.now();
            break;
          }

          case 'DEVICE_DISCONNECTED': {
            const payload = envelope.payload as DeviceDisconnectedPayload;
            if (Array.isArray(payload.devices)) {
              setDevices(payload.devices);
            }
            break;
          }

          case 'COMMAND_REQUEST': {
            const payload = envelope.payload as CommandRequestPayload;
            if (payload && payload.action) {
              executeRemoteCommand(payload);
            }
            break;
          }

          case 'CONNECTION_ERROR': {
            const payload = envelope.payload as { message?: string };
            setError(payload?.message ?? 'Error en puente Companion');
            break;
          }
        }
      };

      ws.onclose = (evt) => {
        if (!isMountedRef.current || wsRef.current !== ws) return;
        wsRef.current = null;
        if (evt.code === 4003 || evt.code === 4004) {
          setStatus('error');
          setError('La sesión de Companion expiró. Regenera el código QR.');
          return;
        }
        setStatus('reconnecting');
        reconnectTimerRef.current = window.setTimeout(() => {
          const currentPairing = pairingRef.current;
          if (currentPairing && currentPairing.sessionId === sessionId) {
            connectHostWebSocket(sessionId, hostSecret);
          }
        }, 2500);
      };

      ws.onerror = () => {
        if (!isMountedRef.current || wsRef.current !== ws) return;
        setError('No se pudo conectar al servidor Companion WebSocket.');
      };
    },
    [executeRemoteCommand, sendWsEnvelope],
  );

  const startOrRefreshPairing = useCallback(async () => {
    setIsLoadingPairing(true);
    setError(null);
    try {
      const existing = pairingRef.current;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (existing?.hostSecret) {
        headers['x-loopa-host-secret'] = existing.hostSecret;
      }
      const res = await fetch('/api/companion/pairing', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...(existing ? { sessionId: existing.sessionId } : {}),
          hostName: `LOOPA 2.1 · ${storeRef.current.project.name}`,
        }),
      });

      if (!res.ok) {
        // If existing session expired on server, create a fresh one
        if (res.status === 404 && existing) {
          pairingRef.current = null;
          setPairing(null);
          const retry = await fetch('/api/companion/pairing', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              hostName: `LOOPA 2.1 · ${storeRef.current.project.name}`,
            }),
          });
          if (!retry.ok) {
            throw new Error('No se pudo iniciar la sesión de emparejamiento.');
          }
          const retryData = await retry.json();
          const pairingUrl = getCompanionPairingUrl(retryData);
          const qrDataUrl = await QRCode.toDataURL(pairingUrl, {
            width: 240,
            margin: 1,
            color: { dark: '#111317', light: '#f8fafc' },
          });
          const nextInfo: CompanionPairingInfo = {
            sessionId: retryData.sessionId,
            hostSecret: retryData.hostSecret,
            hostName: retryData.hostName,
            token: retryData.token,
            shortCode: retryData.shortCode,
            expiresAt: retryData.expiresAt,
            pairingUrl,
            qrDataUrl,
          };
          setPairing(nextInfo);
          setDevices([]);
          connectHostWebSocket(nextInfo.sessionId, nextInfo.hostSecret);
          return nextInfo;
        }
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'No se pudo generar el código QR.');
      }

      const data = await res.json();
      const sessionId: string = data.sessionId;
      const hostSecret: string = data.hostSecret ?? existing?.hostSecret ?? '';
      const pairingUrl = getCompanionPairingUrl({
        ...data,
        sessionId,
        pairingUrl: data.pairingUrl,
      });
      const qrDataUrl = await QRCode.toDataURL(pairingUrl, {
        width: 240,
        margin: 1,
        color: { dark: '#111317', light: '#f8fafc' },
      });

      const nextInfo: CompanionPairingInfo = {
        sessionId,
        hostSecret,
        hostName: data.hostName,
        token: data.token,
        shortCode: data.shortCode,
        expiresAt: data.expiresAt,
        pairingUrl,
        qrDataUrl,
      };
      setPairing(nextInfo);

      if (
        !wsRef.current ||
        wsRef.current.readyState !== WebSocket.OPEN ||
        existing?.sessionId !== sessionId
      ) {
        connectHostWebSocket(sessionId, hostSecret);
      }
      return nextInfo;
    } catch (err) {
      setStatus('error');
      setError(
        err instanceof Error
          ? err.message
          : 'Error inesperado al crear emparejamiento.',
      );
      return null;
    } finally {
      if (isMountedRef.current) {
        setIsLoadingPairing(false);
      }
    }
  }, [connectHostWebSocket]);

  const disconnectDevice = useCallback(async (deviceId: string) => {
    const current = pairingRef.current;
    if (!current) return;
    const res = await fetch(
      `/api/companion/sessions/${encodeURIComponent(current.sessionId)}/disconnect`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-loopa-host-secret': current.hostSecret,
        },
        body: JSON.stringify({ deviceId }),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as { devices?: CompanionDeviceInfo[] };
      if (Array.isArray(data.devices)) {
        setDevices(data.devices);
      }
    }
  }, []);

  const disconnectAllDevices = useCallback(async () => {
    const current = pairingRef.current;
    if (!current) return;
    const res = await fetch(
      `/api/companion/sessions/${encodeURIComponent(current.sessionId)}/disconnect`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-loopa-host-secret': current.hostSecret,
        },
        body: JSON.stringify({ revokeAll: true }),
      },
    );
    if (res.ok) {
      setDevices([]);
      storeRef.current.showToast('Todos los dispositivos Companion desconectados');
    }
  }, []);

  // Send an update during continuous edits instead of waiting for them to stop.
  useEffect(() => {
    if (status !== 'connected' || !pairing?.sessionId) return;
    if (snapshotSignature === lastBroadcastSignatureRef.current) return;

    const broadcastLatest = () => {
      syncTimerRef.current = null;
      const currentPairing = pairingRef.current;
      if (!currentPairing || wsRef.current?.readyState !== WebSocket.OPEN) return;
      if (snapshotSignatureRef.current === lastBroadcastSignatureRef.current) return;
      const sent = sendWsEnvelope(
        createCompanionEnvelope(
          'PROJECT_STATE',
          currentPairing.sessionId,
          snapshotRef.current,
        ),
      );
      if (sent) {
        lastBroadcastSignatureRef.current = snapshotSignatureRef.current;
        lastBroadcastAtRef.current = Date.now();
      }
    };

    const waitMs =
      COMPANION_STATE_MIN_INTERVAL_MS - (Date.now() - lastBroadcastAtRef.current);
    if (waitMs <= 0) {
      broadcastLatest();
    } else {
      syncTimerRef.current = window.setTimeout(broadcastLatest, waitMs);
    }

    return () => {
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [pairing?.sessionId, sendWsEnvelope, snapshotSignature, status]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
      }
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Host unmounted');
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, []);

  const connectedDevicesCount = useMemo(
    () => devices.filter((d) => d.status === 'connected').length,
    [devices],
  );

  return {
    status,
    error,
    pairing,
    devices,
    connectedDevicesCount,
    isLoadingPairing,
    startOrRefreshPairing,
    disconnectDevice,
    disconnectAllDevices,
  };
}
