import type { EditSelectionMode } from '../core/mesh/operations';
import type { EdgeSelectionTool, EditSelectionSubMode } from '../core/mesh/advancedOperations';
import type {
  GeometryOriginType,
  AxisConstraint,
  MoveSubMode,
  ModifierSlot,
  ModifierType,
  ObjectShadingMode,
  ObjectTransform,
  ProportionalEditingSettings,
  SculptBrushType,
  SculptSettings,
  TransformTool,
  ViewportDisplayMode,
  WorkMode,
} from '../core/project/types';
import type { LoopaAppId } from '../core/ecosystem/types';
import type { EditOperatorType } from '../state/useModelerStore';
import type { UVProjectionType, UVSelectMode, UVTransformTool } from '../core/uv/types';

export type CompanionNodeInteractionMode = 'select' | 'move' | 'connect' | 'cut';

export interface CompanionUVToolState {
  hasMesh: boolean;
  selectionMode: UVSelectMode;
  uvSubMode: EditSelectionSubMode;
  transformTool: UVTransformTool;
  boxSelectActive: boolean;
  showChecker: boolean;
  multiSelectMode: boolean;
  keepConnected: boolean;
  selectedCount: number;
  canSyncTo3D: boolean;
  zoomPercent: number;
}

export interface CompanionRemoteToolContext {
  uvQuickState?: CompanionUVToolState | null;
  nodeInteractionMode?: CompanionNodeInteractionMode;
  selectedNodeCount?: number;
  selectedMaterialId?: string | null;
  materialBackgroundMode?: 'default' | 'color' | 'transparent';
  materialBackgroundColor?: string;
  materialEnvironmentRotation?: number;
  materialEnvironmentIntensity?: number;
}

export const COMPANION_PROTOCOL_VERSION = '1.0' as const;

export type CompanionMessageType =
  | 'PROJECT_STATE'
  | 'OBJECT_LIST_UPDATED'
  | 'OBJECT_SELECTED'
  | 'OBJECT_UPDATED'
  | 'TOOL_CHANGED'
  | 'TRANSFORM_UPDATED'
  | 'MODIFIER_UPDATED'
  | 'COMMAND_REQUEST'
  | 'COMMAND_RESULT'
  | 'STATE_RESYNC'
  | 'CONNECTION_ERROR'
  | 'DEVICE_PAIRING'
  | 'DEVICE_CONNECTED'
  | 'DEVICE_DISCONNECTED';

export interface CompanionCollectionSummary {
  id: string;
  name: string;
  parentId: string | null;
  visible: boolean;
}

export interface CompanionModifierSummary {
  id: string;
  type: ModifierType | string;
  enabled: boolean;
  showInViewport: boolean;
  params: Record<string, unknown>;
}

export interface CompanionObjectSummary {
  id: string;
  name: string;
  objectType: string;
  collectionId: string;
  visible: boolean;
  locked: boolean;
  shading: ObjectShadingMode;
  transform: ObjectTransform;
  vertexCount: number;
  edgeCount: number;
  faceCount: number;
  modifiers: CompanionModifierSummary[];
  geometryOrigin?: GeometryOriginType;
  isProcedural: boolean;
  geometryVersion?: number;
  previewPositions?: number[];
  previewNormals?: number[];
  previewUvs?: number[];
  previewIndices?: number[];
  material: {
    color: string;
    roughness: number;
    metalness: number;
    opacity: number;
    emissiveColor: string;
    emissiveIntensity: number;
    bloomStrength?: number;
    bloomRadius?: number;
    bloomThreshold?: number;
    ior: number;
    specular: number;
    baseColorTextureUrl?: string;
    normalTextureUrl?: string;
    normalMapStrength?: number;
    bumpTextureUrl?: string;
    bumpScale?: number;
    roughnessTextureUrl?: string;
    metallicTextureUrl?: string;
    aoTextureUrl?: string;
    aoStrength?: number;
    displacementTextureUrl?: string;
    displacementScale?: number;
    emissionTextureUrl?: string;
    textureTransform?: {
      location: [number, number, number];
      rotation: [number, number, number];
      scale: [number, number, number];
    };
    normalTextureTransform?: {
      location: [number, number, number];
      rotation: [number, number, number];
      scale: [number, number, number];
    };
    bumpTextureTransform?: {
      location: [number, number, number];
      rotation: [number, number, number];
      scale: [number, number, number];
    };
  };
}

export interface CompanionToolState {
  activeTool: TransformTool;
  moveSubMode: MoveSubMode;
  axisConstraint: AxisConstraint;
  workMode: WorkMode;
  editSelectionMode: EditSelectionMode;
  vertexSelectionTool: EditSelectionSubMode;
  edgeSelectionTool: EdgeSelectionTool;
  faceSelectionTool: EditSelectionSubMode;
  selectedComponentCount: number;
  displayMode: ViewportDisplayMode;
  showGrid: boolean;
  showFaceOrientation: boolean;
  proportionalSettings: ProportionalEditingSettings;
  sculptSettings: Pick<SculptSettings, 'brush' | 'radius' | 'strength' | 'invert'>;
  activeAppId: LoopaAppId | null;
  selectedObjectId: string | null;
  selectedObjectIds: string[];
  uvQuickState?: CompanionUVToolState | null;
  nodeInteractionMode?: CompanionNodeInteractionMode;
  selectedMaterialId?: string | null;
  selectedNodeCount?: number;
}

export interface CompanionProjectSnapshot {
  projectId: string;
  projectName: string;
  activeSceneId: string;
  activeSceneName: string;
  collections: CompanionCollectionSummary[];
  objects: CompanionObjectSummary[];
  materials: Array<{ id: string; name: string; baseColor: string }>;
  viewportBackgroundColor?: string;
  materialBackgroundMode?: 'default' | 'color' | 'transparent';
  materialBackgroundColor?: string;
  materialEnvironmentRotation?: number;
  materialEnvironmentIntensity?: number;
  toolState: CompanionToolState;
  updatedAt: number;
}

export interface CompanionDeviceInfo {
  deviceId: string;
  name: string;
  platform: string;
  connectedAt: number;
  lastSeenAt: number;
  status: 'connected' | 'disconnected';
}

export type CompanionEditOperator = EditOperatorType;

export type CompanionCommandAction =
  | {
      type: 'SELECT_OBJECT';
      objectId: string | null;
      additive?: boolean;
    }
  | {
      type: 'RENAME_OBJECT';
      objectId: string;
      name: string;
    }
  | {
      type: 'TOGGLE_VISIBILITY';
      objectId: string;
    }
  | {
      type: 'TOGGLE_OBJECT_LOCK';
      objectId: string;
    }
  | {
      type: 'DELETE_OBJECT';
      objectId: string;
    }
  | {
      type: 'DUPLICATE_OBJECT';
      objectId: string;
    }
  | {
      type: 'SET_OBJECT_SHADING';
      objectId: string;
      shading: ObjectShadingMode;
    }
  | {
      type: 'SET_TOOL';
      tool: TransformTool;
    }
  | {
      type: 'SET_EDIT_SELECTION_MODE';
      mode: EditSelectionMode;
    }
  | {
      type: 'SELECT_EDIT_COMPONENTS';
      action: 'all' | 'none' | 'connected';
    }
  | {
      type: 'SELECT_SCENE_OBJECTS';
      action: 'all' | 'none';
    }
  | {
      type: 'SET_MOVE_SUBMODE';
      mode: MoveSubMode;
    }
  | {
      type: 'SET_AXIS_CONSTRAINT';
      axis: AxisConstraint;
    }
  | {
      type: 'SET_COMPONENT_SELECTION_TOOL';
      selectionMode: EditSelectionMode;
      tool: EditSelectionSubMode | EdgeSelectionTool;
    }
  | {
     type: 'SET_DISPLAY_MODE';
     mode: ViewportDisplayMode;
   }
  | {
     type: 'SET_MATERIAL_ENVIRONMENT';
     patch: {
       materialBackgroundMode?: 'default' | 'color' | 'transparent';
       materialBackgroundColor?: string;
       materialEnvironmentRotation?: number;
       materialEnvironmentIntensity?: number;
     };
   }
  | {
      type: 'TOGGLE_VIEW_SETTING';
      setting: 'grid' | 'faceOrientation' | 'xray';
    }
  | {
      type: 'NORMALS_ACTION';
      action: 'recalculate' | 'flip';
    }
  | {
      type: 'TOGGLE_PROPORTIONAL_EDITING';
    }
  | {
      type: 'TOGGLE_PROPORTIONAL_CONNECTED';
    }
  | {
      type: 'SET_PROPORTIONAL_RADIUS';
      radius: number;
    }
  | {
      type: 'SET_SCULPT_BRUSH';
      brush: SculptBrushType;
    }
  | {
      type: 'SET_SCULPT_SETTINGS';
      patch: Partial<Pick<SculptSettings, 'radius' | 'strength' | 'invert'>>;
    }
  | {
      type: 'UV_WORKSPACE_ACTION';
      action:
        | { type: 'set_selection_mode'; mode: UVSelectMode }
          | { type: 'set_uv_submode'; mode: EditSelectionSubMode }
        | { type: 'set_transform_tool'; tool: UVTransformTool }
          | { type: 'toggle_multi_select' }
          | { type: 'toggle_keep_connected' }
        | { type: 'toggle_box_select' }
        | { type: 'select_all' }
        | { type: 'deselect_all' }
        | { type: 'invert_selection' }
        | { type: 'toggle_checker' }
        | { type: 'fit_01' }
        | { type: 'frame_all' }
        | { type: 'reset_view' }
        | { type: 'zoom_in' }
        | { type: 'zoom_out' }
        | { type: 'reset_3d_view' }
        | { type: 'weld_selected' }
        | { type: 'sync_from_3d' }
        | { type: 'sync_to_3d' }
        | { type: 'unwrap'; projection: UVProjectionType }
        | { type: 'pack' };
    }
  | {
      type: 'SET_NODE_INTERACTION_MODE';
      mode: CompanionNodeInteractionMode;
    }
  | {
      type: 'NODE_WORKSPACE_ACTION';
      action: 'add' | 'organize' | 'center' | 'fit' | 'duplicate' | 'delete';
    }
  | {
      type: 'SELECT_MATERIAL';
      materialId: string;
    }
  | {
      type: 'ASSIGN_MATERIAL_TO_SELECTION';
      materialId: string;
    }
  | {
      type: 'DUPLICATE_SELECTED_OBJECT';
    }
  | {
      type: 'ADD_PRIMITIVE';
      primitive: import('../core/mesh/primitives').PrimitiveType;
    }
  | {
      type: 'START_EDIT_OPERATOR';
      operator: CompanionEditOperator;
    }
  | {
      type: 'TOGGLE_WORK_MODE';
      workMode: WorkMode;
    }
  | {
      type: 'UPDATE_TRANSFORM';
      objectId: string;
      transform: ObjectTransform;
      recordHistory?: boolean;
    }
  | {
      type: 'ADD_MODIFIER';
      objectId: string;
      modifierType: ModifierType;
    }
  | {
      type: 'UPDATE_MODIFIER';
      objectId: string;
      modifierId: string;
      patch: {
        enabled?: boolean;
        showInViewport?: boolean;
        params?: Record<string, unknown>;
      };
      recordHistory?: boolean;
    }
  | {
      type: 'REMOVE_MODIFIER';
      objectId: string;
      modifierId: string;
    }
  | {
      type: 'RESYNC_REQUEST';
    };

export interface CompanionEnvelope<
  TType extends CompanionMessageType = CompanionMessageType,
  TPayload = unknown,
> {
  messageId: string;
  sessionId: string;
  timestamp: number;
  version: typeof COMPANION_PROTOCOL_VERSION;
  type: TType;
  payload: TPayload;
}

export interface CommandRequestPayload {
  commandId: string;
  deviceId: string;
  action: CompanionCommandAction;
}

export interface CommandResultPayload {
  commandId: string;
  ok: boolean;
  actionType: CompanionCommandAction['type'] | string;
  message?: string;
  error?: string;
}

export interface PairingHandshakePayload {
  role: 'host' | 'companion';
  sessionId: string;
  token?: string;
  deviceToken?: string;
  hostSecret?: string;
  deviceId?: string;
  deviceName?: string;
  platform?: string;
}

export interface DeviceConnectedPayload {
  device: CompanionDeviceInfo;
  devices: CompanionDeviceInfo[];
  deviceToken?: string;
  hostName?: string;
}

export interface DeviceDisconnectedPayload {
  deviceId: string;
  reason?: string;
  devices: CompanionDeviceInfo[];
}

export interface ConnectionErrorPayload {
  code:
    | 'INVALID_MESSAGE'
    | 'INVALID_TOKEN'
    | 'TOKEN_EXPIRED'
    | 'SESSION_NOT_FOUND'
    | 'UNAUTHORIZED'
    | 'HOST_OFFLINE'
    | 'COMMAND_REJECTED'
    | 'INTERNAL_ERROR';
  message: string;
}

export const ALLOWED_COMPANION_COMMANDS = new Set<CompanionCommandAction['type']>([
  'SELECT_OBJECT',
  'RENAME_OBJECT',
  'TOGGLE_VISIBILITY',
  'TOGGLE_OBJECT_LOCK',
  'DELETE_OBJECT',
  'DUPLICATE_OBJECT',
  'SET_OBJECT_SHADING',
  'SET_TOOL',
  'TOGGLE_WORK_MODE',
  'START_EDIT_OPERATOR',
  'SET_EDIT_SELECTION_MODE',
  'SELECT_EDIT_COMPONENTS',
  'SELECT_SCENE_OBJECTS',
  'SET_MOVE_SUBMODE',
  'SET_AXIS_CONSTRAINT',
  'SET_COMPONENT_SELECTION_TOOL',
  'SET_DISPLAY_MODE',
  'SET_MATERIAL_ENVIRONMENT',
  'TOGGLE_VIEW_SETTING',
  'NORMALS_ACTION',
  'TOGGLE_PROPORTIONAL_EDITING',
  'TOGGLE_PROPORTIONAL_CONNECTED',
  'SET_PROPORTIONAL_RADIUS',
  'SET_SCULPT_BRUSH',
  'SET_SCULPT_SETTINGS',
  'UV_WORKSPACE_ACTION',
  'SET_NODE_INTERACTION_MODE',
  'NODE_WORKSPACE_ACTION',
  'SELECT_MATERIAL',
  'ASSIGN_MATERIAL_TO_SELECTION',
  'DUPLICATE_SELECTED_OBJECT',
  'ADD_PRIMITIVE',
  'UPDATE_TRANSFORM',
  'ADD_MODIFIER',
  'UPDATE_MODIFIER',
  'REMOVE_MODIFIER',
  'RESYNC_REQUEST',
]);

export const ALLOWED_COMPANION_MODIFIERS = new Set<ModifierType>([
  'mirror',
  'subdivision',
  'solidify',
  'bevel',
  'multires',
  'boolean',
  'remesh',
]);

const VALID_TOOLS = new Set(['select', 'move', 'rotate', 'scale', 'all']);
const VALID_WORK_MODES = new Set(['object', 'edit', 'sculpt']);
const VALID_OPERATORS = new Set([
  'extrude',
  'inset',
  'subdivide',
  'bevel',
  'loop_cut',
  'merge',
  'merge_by_distance',
  'dissolve_limited',
  'bridge_loops',
]);
const VALID_SCULPT_BRUSHES = new Set([
  'draw',
  'smooth',
  'grab',
  'clay',
  'inflate',
  'crease',
  'flatten',
  'pinch',
  'draw_sharp',
  'clay_strips',
]);
const VALID_PRIMITIVES = new Set([
  'plane',
  'cube',
  'circle',
  'uv_sphere',
  'cylinder',
  'cone',
  'torus',
  'pyramid',
  'suzanne',
]);
const VALID_EDIT_SELECTION_MODES = new Set(['vertex', 'edge', 'face']);
const VALID_MOVE_SUBMODES = new Set(['free', 'axis', 'slide']);
const VALID_AXIS_CONSTRAINTS = new Set(['free', 'x', 'y', 'z']);
const VALID_COMPONENT_SELECTION_TOOLS = new Set(['single', 'loop', 'ring']);
const VALID_UV_SELECTION_MODES = new Set(['vertex', 'edge', 'face', 'island']);
const VALID_UV_SUBMODES = new Set(['single', 'loop']);
const VALID_UV_TRANSFORM_TOOLS = new Set(['move', 'rotate', 'scale']);
const VALID_UV_PROJECTIONS = new Set([
  'unwrap',
  'planar',
  'cylindrical',
  'spherical',
  'view',
]);
const VALID_NODE_INTERACTION_MODES = new Set(['select', 'move', 'connect', 'cut']);

export function createCompanionMessageId(prefix = 'msg'): string {
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${randomPart}`;
}

export function createCompanionEnvelope<TType extends CompanionMessageType, TPayload>(
  type: TType,
  sessionId: string,
  payload: TPayload,
  messageId = createCompanionMessageId(type.toLowerCase()),
): CompanionEnvelope<TType, TPayload> {
  return {
    messageId,
    sessionId,
    timestamp: Date.now(),
    version: COMPANION_PROTOCOL_VERSION,
    type,
    payload,
  };
}

export function sanitizeDeviceName(raw: unknown, fallback = 'Dispositivo móvil'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 48);
  return cleaned || fallback;
}

export function sanitizeObjectName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 80);
  return cleaned.length > 0 ? cleaned : null;
}

function isFiniteVec3(val: unknown): val is [number, number, number] {
  return (
    Array.isArray(val) &&
    val.length === 3 &&
    typeof val[0] === 'number' &&
    typeof val[1] === 'number' &&
    typeof val[2] === 'number' &&
    Number.isFinite(val[0]) &&
    Number.isFinite(val[1]) &&
    Number.isFinite(val[2])
  );
}

export function clampTransform(raw: ObjectTransform): ObjectTransform {
  const clampPos = (n: number) => Math.max(-10_000, Math.min(10_000, Number(n.toFixed(4))));
  const clampRot = (n: number) => Math.max(-1_000, Math.min(1_000, Number(n.toFixed(5))));
  const clampScale = (n: number) => {
    const clamped = Math.max(-1_000, Math.min(1_000, Number(n.toFixed(4))));
    return Math.abs(clamped) < 0.0001 ? (clamped < 0 ? -0.0001 : 0.0001) : clamped;
  };
  return {
    position: [
      clampPos(raw.position[0]),
      clampPos(raw.position[1]),
      clampPos(raw.position[2]),
    ],
    rotation: [
      clampRot(raw.rotation[0]),
      clampRot(raw.rotation[1]),
      clampRot(raw.rotation[2]),
    ],
    scale: [
      clampScale(raw.scale[0]),
      clampScale(raw.scale[1]),
      clampScale(raw.scale[2]),
    ],
  };
}

export function validateCommandAction(
  raw: unknown,
): { ok: true; action: CompanionCommandAction } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Acción de comando inválida.' };
  }
  const candidate = raw as Record<string, unknown>;
  const actionType = candidate.type;
  if (
    typeof actionType !== 'string' ||
    !ALLOWED_COMPANION_COMMANDS.has(actionType as CompanionCommandAction['type'])
  ) {
    return { ok: false, error: 'Tipo de comando no permitido.' };
  }

  switch (actionType) {
    case 'SELECT_OBJECT': {
      const objectId =
        candidate.objectId === null
          ? null
          : typeof candidate.objectId === 'string' && candidate.objectId.trim().length > 0
            ? candidate.objectId.trim().slice(0, 128)
            : undefined;
      if (objectId === undefined) {
        return { ok: false, error: 'Identificador de objeto inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'SELECT_OBJECT',
          objectId,
          additive: candidate.additive === true,
        },
      };
    }

    case 'RENAME_OBJECT': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      const name = sanitizeObjectName(candidate.name);
      if (!objectId || !name) {
        return { ok: false, error: 'Nombre u objeto inválido para renombrar.' };
      }
      return { ok: true, action: { type: 'RENAME_OBJECT', objectId, name } };
    }

    case 'TOGGLE_VISIBILITY': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      if (!objectId) {
        return { ok: false, error: 'Identificador de objeto requerido.' };
      }
      return { ok: true, action: { type: 'TOGGLE_VISIBILITY', objectId } };
    }

    case 'TOGGLE_OBJECT_LOCK':
    case 'DELETE_OBJECT':
    case 'DUPLICATE_OBJECT': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      if (!objectId) {
        return { ok: false, error: 'Identificador de objeto requerido.' };
      }
      return { ok: true, action: { type: actionType, objectId } };
    }

    case 'SET_OBJECT_SHADING': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      if (!objectId || !['flat', 'smooth'].includes(String(candidate.shading))) {
        return { ok: false, error: 'Objeto o modo de sombreado inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_OBJECT_SHADING',
          objectId,
          shading: candidate.shading as ObjectShadingMode,
        },
      };
    }

    case 'SET_TOOL': {
      if (typeof candidate.tool !== 'string' || !VALID_TOOLS.has(candidate.tool)) {
        return { ok: false, error: 'Herramienta no compatible con Companion.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_TOOL',
          tool: candidate.tool as TransformTool,
        },
      };
    }

    case 'SET_EDIT_SELECTION_MODE': {
      if (
        typeof candidate.mode !== 'string' ||
        !VALID_EDIT_SELECTION_MODES.has(candidate.mode)
      ) {
        return { ok: false, error: 'Modo de selección de malla inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_EDIT_SELECTION_MODE',
          mode: candidate.mode as EditSelectionMode,
        },
      };
    }

    case 'SELECT_EDIT_COMPONENTS': {
      if (!['all', 'none', 'connected'].includes(String(candidate.action))) {
        return { ok: false, error: 'Acción de selección inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'SELECT_EDIT_COMPONENTS',
          action: candidate.action as 'all' | 'none' | 'connected',
        },
      };
    }

    case 'SELECT_SCENE_OBJECTS': {
      if (!['all', 'none'].includes(String(candidate.action))) {
        return { ok: false, error: 'Acción de selección de objetos inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'SELECT_SCENE_OBJECTS',
          action: candidate.action as 'all' | 'none',
        },
      };
    }

    case 'SET_MOVE_SUBMODE': {
      if (
        typeof candidate.mode !== 'string' ||
        !VALID_MOVE_SUBMODES.has(candidate.mode)
      ) {
        return { ok: false, error: 'Submodo de transformación inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_MOVE_SUBMODE',
          mode: candidate.mode as MoveSubMode,
        },
      };
    }

    case 'SET_AXIS_CONSTRAINT': {
      if (
        typeof candidate.axis !== 'string' ||
        !VALID_AXIS_CONSTRAINTS.has(candidate.axis)
      ) {
        return { ok: false, error: 'Restricción de eje inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_AXIS_CONSTRAINT',
          axis: candidate.axis as AxisConstraint,
        },
      };
    }

    case 'SET_COMPONENT_SELECTION_TOOL': {
      if (
        typeof candidate.selectionMode !== 'string' ||
        !VALID_EDIT_SELECTION_MODES.has(candidate.selectionMode) ||
        typeof candidate.tool !== 'string' ||
        !VALID_COMPONENT_SELECTION_TOOLS.has(candidate.tool) ||
        (candidate.selectionMode !== 'edge' && candidate.tool === 'ring')
      ) {
        return { ok: false, error: 'Herramienta de selección de componentes inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_COMPONENT_SELECTION_TOOL',
          selectionMode: candidate.selectionMode as EditSelectionMode,
          tool: candidate.tool as EditSelectionSubMode | EdgeSelectionTool,
        },
      };
    }

    case 'SET_DISPLAY_MODE': {
      if (
        typeof candidate.mode !== 'string' ||
        !['wireframe', 'solid', 'xray', 'material'].includes(candidate.mode)
      ) {
        return { ok: false, error: 'Modo de visualización inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_DISPLAY_MODE',
          mode: candidate.mode as ViewportDisplayMode,
        },
      };
    }

    case 'SET_MATERIAL_ENVIRONMENT': {
      const rawPatch =
        candidate.patch && typeof candidate.patch === 'object'
          ? (candidate.patch as Record<string, unknown>)
          : {};
      const patch: Extract<
        CompanionCommandAction,
        { type: 'SET_MATERIAL_ENVIRONMENT' }
      >['patch'] = {};
      if (rawPatch.materialBackgroundMode !== undefined) {
        if (
          !['default', 'color', 'transparent'].includes(
            String(rawPatch.materialBackgroundMode),
          )
        ) {
          return { ok: false, error: 'Modo de fondo de materiales inválido.' };
        }
        patch.materialBackgroundMode = rawPatch.materialBackgroundMode as
          | 'default'
          | 'color'
          | 'transparent';
      }
      if (rawPatch.materialBackgroundColor !== undefined) {
        if (
          typeof rawPatch.materialBackgroundColor !== 'string' ||
          !/^#[0-9a-f]{6}$/i.test(rawPatch.materialBackgroundColor)
        ) {
          return { ok: false, error: 'Color de fondo de materiales inválido.' };
        }
        patch.materialBackgroundColor = rawPatch.materialBackgroundColor;
      }
      if (rawPatch.materialEnvironmentRotation !== undefined) {
        if (
          typeof rawPatch.materialEnvironmentRotation !== 'number' ||
          !Number.isFinite(rawPatch.materialEnvironmentRotation) ||
          rawPatch.materialEnvironmentRotation < -180 ||
          rawPatch.materialEnvironmentRotation > 180
        ) {
          return { ok: false, error: 'Giro de luz de ambiente inválido.' };
        }
        patch.materialEnvironmentRotation = rawPatch.materialEnvironmentRotation;
      }
      if (rawPatch.materialEnvironmentIntensity !== undefined) {
        if (
          typeof rawPatch.materialEnvironmentIntensity !== 'number' ||
          !Number.isFinite(rawPatch.materialEnvironmentIntensity) ||
          rawPatch.materialEnvironmentIntensity < 0 ||
          rawPatch.materialEnvironmentIntensity > 2.5
        ) {
          return { ok: false, error: 'Intensidad de luz de ambiente inválida.' };
        }
        patch.materialEnvironmentIntensity = rawPatch.materialEnvironmentIntensity;
      }
      if (Object.keys(patch).length === 0) {
        return { ok: false, error: 'Ajustes de entorno vacíos.' };
      }
      return {
        ok: true,
        action: { type: 'SET_MATERIAL_ENVIRONMENT', patch },
      };
    }

    case 'TOGGLE_VIEW_SETTING': {
      if (!['grid', 'faceOrientation', 'xray'].includes(String(candidate.setting))) {
        return { ok: false, error: 'Ajuste de visor inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'TOGGLE_VIEW_SETTING',
          setting: candidate.setting as 'grid' | 'faceOrientation' | 'xray',
        },
      };
    }

    case 'NORMALS_ACTION': {
      if (!['recalculate', 'flip'].includes(String(candidate.action))) {
        return { ok: false, error: 'Acción de normales inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'NORMALS_ACTION',
          action: candidate.action as 'recalculate' | 'flip',
        },
      };
    }

    case 'TOGGLE_PROPORTIONAL_EDITING':
    case 'TOGGLE_PROPORTIONAL_CONNECTED':
    case 'DUPLICATE_SELECTED_OBJECT':
      return { ok: true, action: { type: actionType } };

    case 'SET_PROPORTIONAL_RADIUS': {
      if (
        typeof candidate.radius !== 'number' ||
        !Number.isFinite(candidate.radius) ||
        candidate.radius < 0.01 ||
        candidate.radius > 1000
      ) {
        return { ok: false, error: 'Radio de edición proporcional inválido.' };
      }
      return {
        ok: true,
        action: { type: 'SET_PROPORTIONAL_RADIUS', radius: candidate.radius },
      };
    }

    case 'SET_SCULPT_BRUSH': {
      if (
        typeof candidate.brush !== 'string' ||
        !VALID_SCULPT_BRUSHES.has(candidate.brush)
      ) {
        return { ok: false, error: 'Pincel de escultura inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_SCULPT_BRUSH',
          brush: candidate.brush as SculptBrushType,
        },
      };
    }

    case 'SET_SCULPT_SETTINGS': {
      if (!candidate.patch || typeof candidate.patch !== 'object') {
        return { ok: false, error: 'Ajustes de escultura inválidos.' };
      }
      const rawPatch = candidate.patch as Record<string, unknown>;
      const patch: Partial<Pick<SculptSettings, 'radius' | 'strength' | 'invert'>> = {};
      if (rawPatch.radius !== undefined) {
        if (
          typeof rawPatch.radius !== 'number' ||
          !Number.isFinite(rawPatch.radius) ||
          rawPatch.radius < 0.01 ||
          rawPatch.radius > 1000
        ) {
          return { ok: false, error: 'Radio de pincel inválido.' };
        }
        patch.radius = rawPatch.radius;
      }
      if (rawPatch.strength !== undefined) {
        if (
          typeof rawPatch.strength !== 'number' ||
          !Number.isFinite(rawPatch.strength) ||
          rawPatch.strength < 0 ||
          rawPatch.strength > 1
        ) {
          return { ok: false, error: 'Fuerza de pincel inválida.' };
        }
        patch.strength = rawPatch.strength;
      }
      if (rawPatch.invert !== undefined) {
        if (typeof rawPatch.invert !== 'boolean') {
          return { ok: false, error: 'Inversión de pincel inválida.' };
        }
        patch.invert = rawPatch.invert;
      }
      if (Object.keys(patch).length === 0) {
        return { ok: false, error: 'No se recibieron ajustes de escultura.' };
      }
      return { ok: true, action: { type: 'SET_SCULPT_SETTINGS', patch } };
    }

    case 'UV_WORKSPACE_ACTION': {
      if (!candidate.action || typeof candidate.action !== 'object') {
        return { ok: false, error: 'Acción de UV inválida.' };
      }
      const rawAction = candidate.action as Record<string, unknown>;
      switch (rawAction.type) {
        case 'set_selection_mode':
          if (
            typeof rawAction.mode !== 'string' ||
            !VALID_UV_SELECTION_MODES.has(rawAction.mode)
          ) {
            return { ok: false, error: 'Modo de selección UV inválido.' };
          }
          return {
            ok: true,
            action: {
              type: 'UV_WORKSPACE_ACTION',
              action: {
                type: 'set_selection_mode',
                mode: rawAction.mode as UVSelectMode,
              },
            },
          };
        case 'set_transform_tool':
          if (
            typeof rawAction.tool !== 'string' ||
            !VALID_UV_TRANSFORM_TOOLS.has(rawAction.tool)
          ) {
            return { ok: false, error: 'Herramienta de transformación UV inválida.' };
          }
          return {
            ok: true,
            action: {
              type: 'UV_WORKSPACE_ACTION',
              action: {
                type: 'set_transform_tool',
                tool: rawAction.tool as UVTransformTool,
              },
            },
          };
        case 'set_uv_submode':
          if (
            typeof rawAction.mode !== 'string' ||
            !VALID_UV_SUBMODES.has(rawAction.mode)
          ) {
            return { ok: false, error: 'Submodo de selección UV inválido.' };
          }
          return {
            ok: true,
            action: {
              type: 'UV_WORKSPACE_ACTION',
              action: {
                type: 'set_uv_submode',
                mode: rawAction.mode as EditSelectionSubMode,
              },
            },
          };
        case 'unwrap':
          if (
            typeof rawAction.projection !== 'string' ||
            !VALID_UV_PROJECTIONS.has(rawAction.projection)
          ) {
            return { ok: false, error: 'Proyección UV inválida.' };
          }
          return {
            ok: true,
            action: {
              type: 'UV_WORKSPACE_ACTION',
              action: {
                type: 'unwrap',
                projection: rawAction.projection as UVProjectionType,
              },
            },
          };
        case 'toggle_box_select':
        case 'toggle_multi_select':
        case 'toggle_keep_connected':
        case 'select_all':
        case 'deselect_all':
        case 'invert_selection':
        case 'toggle_checker':
        case 'fit_01':
        case 'frame_all':
        case 'reset_view':
        case 'zoom_in':
        case 'zoom_out':
        case 'reset_3d_view':
        case 'weld_selected':
        case 'sync_from_3d':
        case 'sync_to_3d':
        case 'pack':
          return {
            ok: true,
            action: {
              type: 'UV_WORKSPACE_ACTION',
              action: { type: rawAction.type },
            },
          };
        default:
          return { ok: false, error: 'Acción de UV no permitida.' };
      }
    }

    case 'SET_NODE_INTERACTION_MODE': {
      if (
        typeof candidate.mode !== 'string' ||
        !VALID_NODE_INTERACTION_MODES.has(candidate.mode)
      ) {
        return { ok: false, error: 'Herramienta de nodos inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_NODE_INTERACTION_MODE',
          mode: candidate.mode as CompanionNodeInteractionMode,
        },
      };
    }

    case 'NODE_WORKSPACE_ACTION': {
      if (
        !['add', 'organize', 'center', 'fit', 'duplicate', 'delete'].includes(
          String(candidate.action),
        )
      ) {
        return { ok: false, error: 'Acción de nodos inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'NODE_WORKSPACE_ACTION',
          action: candidate.action as Extract<
            CompanionCommandAction,
            { type: 'NODE_WORKSPACE_ACTION' }
          >['action'],
        },
      };
    }

    case 'SELECT_MATERIAL':
    case 'ASSIGN_MATERIAL_TO_SELECTION': {
      const materialId =
        typeof candidate.materialId === 'string'
          ? candidate.materialId.trim().slice(0, 128)
          : '';
      if (!materialId) {
        return { ok: false, error: 'Material inválido.' };
      }
      return { ok: true, action: { type: actionType, materialId } };
    }

    case 'ADD_PRIMITIVE': {
      if (
        typeof candidate.primitive !== 'string' ||
        !VALID_PRIMITIVES.has(candidate.primitive)
      ) {
        return { ok: false, error: 'Primitiva no permitida.' };
      }
      return {
        ok: true,
        action: {
          type: 'ADD_PRIMITIVE',
          primitive: candidate.primitive as import('../core/mesh/primitives').PrimitiveType,
        },
      };
    }

    case 'TOGGLE_WORK_MODE': {
      if (
        typeof candidate.workMode !== 'string' ||
        !VALID_WORK_MODES.has(candidate.workMode)
      ) {
        return { ok: false, error: 'Modo de trabajo inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'TOGGLE_WORK_MODE',
          workMode: candidate.workMode as WorkMode,
        },
      };
    }

    case 'START_EDIT_OPERATOR': {
      if (
        typeof candidate.operator !== 'string' ||
        !VALID_OPERATORS.has(candidate.operator)
      ) {
        return { ok: false, error: 'Operador de edición no válido.' };
      }
      return {
        ok: true,
        action: {
          type: 'START_EDIT_OPERATOR',
          operator: candidate.operator as CompanionEditOperator,
        },
      };
    }

    case 'UPDATE_TRANSFORM': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      const tr = candidate.transform as Record<string, unknown> | undefined;
      if (
        !objectId ||
        !tr ||
        !isFiniteVec3(tr.position) ||
        !isFiniteVec3(tr.rotation) ||
        !isFiniteVec3(tr.scale)
      ) {
        return { ok: false, error: 'Transformación X/Y/Z inválida.' };
      }
      return {
        ok: true,
        action: {
          type: 'UPDATE_TRANSFORM',
          objectId,
          transform: clampTransform({
            position: tr.position,
            rotation: tr.rotation,
            scale: tr.scale,
          }),
          recordHistory: candidate.recordHistory !== false,
        },
      };
    }

    case 'ADD_MODIFIER': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      if (
        !objectId ||
        typeof candidate.modifierType !== 'string' ||
        !ALLOWED_COMPANION_MODIFIERS.has(candidate.modifierType as ModifierType)
      ) {
        return { ok: false, error: 'Tipo de modificador inválido.' };
      }
      return {
        ok: true,
        action: {
          type: 'ADD_MODIFIER',
          objectId,
          modifierType: candidate.modifierType as ModifierType,
        },
      };
    }

    case 'UPDATE_MODIFIER': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      const modifierId =
        typeof candidate.modifierId === 'string' ? candidate.modifierId.trim().slice(0, 128) : '';
      if (!objectId || !modifierId || !candidate.patch || typeof candidate.patch !== 'object') {
        return { ok: false, error: 'Parámetros de modificador inválidos.' };
      }
      const rawPatch = candidate.patch as Record<string, unknown>;
      const patch: {
        enabled?: boolean;
        showInViewport?: boolean;
        params?: Record<string, unknown>;
      } = {};
      if (typeof rawPatch.enabled === 'boolean') patch.enabled = rawPatch.enabled;
      if (typeof rawPatch.showInViewport === 'boolean') {
        patch.showInViewport = rawPatch.showInViewport;
      }
      if (rawPatch.params && typeof rawPatch.params === 'object' && !Array.isArray(rawPatch.params)) {
        patch.params = rawPatch.params as Record<string, unknown>;
      }
      return {
        ok: true,
        action: {
          type: 'UPDATE_MODIFIER',
          objectId,
          modifierId,
          patch,
          recordHistory: candidate.recordHistory !== false,
        },
      };
    }

    case 'REMOVE_MODIFIER': {
      const objectId =
        typeof candidate.objectId === 'string' ? candidate.objectId.trim().slice(0, 128) : '';
      const modifierId =
        typeof candidate.modifierId === 'string' ? candidate.modifierId.trim().slice(0, 128) : '';
      if (!objectId || !modifierId) {
        return { ok: false, error: 'Identificadores de modificador inválidos.' };
      }
      return {
        ok: true,
        action: { type: 'REMOVE_MODIFIER', objectId, modifierId },
      };
    }

    case 'RESYNC_REQUEST':
      return { ok: true, action: { type: 'RESYNC_REQUEST' } };

    default:
      return { ok: false, error: 'Comando no soportado.' };
  }
}

export function parseCompanionEnvelope(rawData: string): CompanionEnvelope | null {
  if (
    typeof rawData !== 'string' ||
    rawData.length === 0 ||
    rawData.length > 12 * 1024 * 1024
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawData) as Partial<CompanionEnvelope>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.messageId !== 'string' ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.timestamp !== 'number' ||
      parsed.version !== COMPANION_PROTOCOL_VERSION ||
      typeof parsed.type !== 'string'
    ) {
      return null;
    }
    return parsed as CompanionEnvelope;
  } catch {
    return null;
  }
}

export function serializeModifierForCompanion(mod: ModifierSlot): CompanionModifierSummary {
  return {
    id: mod.id,
    type: mod.type,
    enabled: Boolean(mod.enabled),
    showInViewport: mod.showInViewport !== false,
    params:
      mod.params && typeof mod.params === 'object'
        ? { ...(mod.params as Record<string, unknown>) }
        : {},
  };
}
