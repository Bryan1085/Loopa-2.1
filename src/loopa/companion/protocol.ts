import type { EditSelectionMode } from '../core/mesh/operations';
import type {
  GeometryOriginType,
  ModifierSlot,
  ModifierType,
  ObjectTransform,
  TransformTool,
  WorkMode,
} from '../core/project/types';
import type { LoopaAppId } from '../core/ecosystem/types';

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
  transform: ObjectTransform;
  vertexCount: number;
  edgeCount: number;
  faceCount: number;
  modifiers: CompanionModifierSummary[];
  geometryOrigin?: GeometryOriginType;
  isProcedural: boolean;
}

export interface CompanionToolState {
  activeTool: TransformTool;
  workMode: WorkMode;
  editSelectionMode: EditSelectionMode;
  activeAppId: LoopaAppId | null;
  selectedObjectId: string | null;
  selectedObjectIds: string[];
}

export interface CompanionProjectSnapshot {
  projectId: string;
  projectName: string;
  activeSceneId: string;
  activeSceneName: string;
  collections: CompanionCollectionSummary[];
  objects: CompanionObjectSummary[];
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

export type CompanionEditOperator = 'extrude' | 'inset' | 'bevel' | 'loop_cut';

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
      type: 'SET_TOOL';
      tool: 'select' | 'move' | 'rotate' | 'scale';
    }
  | {
      type: 'TOGGLE_WORK_MODE';
      workMode: WorkMode;
    }
  | {
      type: 'START_EDIT_OPERATOR';
      operator: CompanionEditOperator;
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
  'SET_TOOL',
  'TOGGLE_WORK_MODE',
  'START_EDIT_OPERATOR',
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

const VALID_TOOLS = new Set(['select', 'move', 'rotate', 'scale']);
const VALID_WORK_MODES = new Set(['object', 'edit', 'sculpt']);
const VALID_OPERATORS = new Set(['extrude', 'inset', 'bevel', 'loop_cut']);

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

    case 'SET_TOOL': {
      if (typeof candidate.tool !== 'string' || !VALID_TOOLS.has(candidate.tool)) {
        return { ok: false, error: 'Herramienta no compatible con Companion.' };
      }
      return {
        ok: true,
        action: {
          type: 'SET_TOOL',
          tool: candidate.tool as 'select' | 'move' | 'rotate' | 'scale',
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
  if (typeof rawData !== 'string' || rawData.length === 0 || rawData.length > 512 * 1024) {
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
