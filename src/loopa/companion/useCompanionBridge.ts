import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { LoopaAppId } from '../core/ecosystem/types';
import {
  isProceduralObject,
  PROCEDURAL_PROTECTED_NOTICE,
} from '../core/project/hierarchy';
import type { EditSelectionMode } from '../core/mesh/operations';
import type {
  ModifierSlot,
  ModifierType,
  ObjectTransform,
  ProjectData,
  SceneData,
  SceneObjectData,
  TransformTool,
  WorkMode,
} from '../core/project/types';
import type { EditOperatorType } from '../state/useModelerStore';
import {
  CommandRequestPayload,
  CompanionCommandAction,
  CompanionDeviceInfo,
  CompanionEnvelope,
  CompanionObjectSummary,
  CompanionProjectSnapshot,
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
  workMode: WorkMode;
  editSelectionMode: EditSelectionMode;
  selectObject: (id: string | null, additive?: boolean) => void;
  renameObject: (id: string, name: string) => void;
  toggleObjectVisibility: (id: string) => void;
  setActiveTool: (tool: TransformTool) => void;
  toggleWorkMode: (mode: WorkMode) => void;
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
  startOrRefreshPairing: () => Promise<void>;
  disconnectDevice: (deviceId: string) => Promise<void>;
  disconnectAllDevices: () => Promise<void>;
}

function buildLightweightObjectSummary(
  obj: SceneObjectData,
  allObjects: SceneObjectData[],
): CompanionObjectSummary {
  return {
    id: obj.id,
    name: obj.name,
    objectType: obj.objectType,
    collectionId: obj.collectionId,
    visible: obj.visible,
    locked: obj.locked,
    transform: {
      position: [...obj.transform.position] as [number, number, number],
      rotation: [...obj.transform.rotation] as [number, number, number],
      scale: [...obj.transform.scale] as [number, number, number],
    },
    vertexCount: obj.mesh.vertices.length,
    edgeCount: obj.mesh.edges.length,
    faceCount: obj.mesh.faces.length,
    modifiers: (obj.modifiers ?? []).map(serializeModifierForCompanion),
    geometryOrigin: obj.geometryOrigin,
    isProcedural: isProceduralObject(obj, allObjects),
  };
}

export function buildCompanionProjectSnapshot(
  store: CompanionBridgeAdapterStore,
  activeAppId: LoopaAppId | null,
): CompanionProjectSnapshot {
  const { project, activeScene, renderedObjects } = store;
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
    objects: renderedObjects.map((o) =>
      buildLightweightObjectSummary(o, renderedObjects),
    ),
    toolState: {
      activeTool: store.activeTool,
      workMode: store.workMode,
      editSelectionMode: store.editSelectionMode,
      activeAppId,
      selectedObjectId: store.selectedObjectId,
      selectedObjectIds: Array.from(store.selectedObjectIds),
    },
    updatedAt: Date.now(),
  };
}

function resolveWebSocketUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/ws/companion';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/companion`;
}

export function useCompanionBridge(
  store: CompanionBridgeAdapterStore,
  activeAppId: LoopaAppId | null,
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
  const isMountedRef = useRef(true);
  const isApplyingRemoteRef = useRef(false);
  const lastBroadcastSignatureRef = useRef<string>('');

  storeRef.current = store;
  pairingRef.current = pairing;

  const snapshot = useMemo(
    () => buildCompanionProjectSnapshot(store, activeAppId),
    [
      activeAppId,
      store.project.id,
      store.project.name,
      store.activeScene,
      store.renderedObjects,
      store.activeTool,
      store.workMode,
      store.editSelectionMode,
      store.selectedObjectId,
      store.selectedObjectIds,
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
      objects: snapshot.objects,
      toolState: snapshot.toolState,
    });
  }, [snapshot]);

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

          case 'SET_TOOL': {
            currentStore.setActiveTool(action.tool);
            replyResult(true, `Herramienta ${action.tool} activada`);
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
          const origin =
            typeof window !== 'undefined' ? window.location.origin : '';
          const pairingUrl = `${origin}/companion?session=${encodeURIComponent(
            retryData.sessionId,
          )}&token=${encodeURIComponent(retryData.token)}&host=${encodeURIComponent(
            retryData.hostName,
          )}`;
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
          return;
        }
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'No se pudo generar el código QR.');
      }

      const data = await res.json();
      const sessionId: string = data.sessionId;
      const hostSecret: string = data.hostSecret ?? existing?.hostSecret ?? '';
      const origin =
        typeof window !== 'undefined' ? window.location.origin : '';
      const pairingUrl = `${origin}/companion?session=${encodeURIComponent(
        sessionId,
      )}&token=${encodeURIComponent(data.token)}&host=${encodeURIComponent(
        data.hostName,
      )}`;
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
    } catch (err) {
      setStatus('error');
      setError(
        err instanceof Error
          ? err.message
          : 'Error inesperado al crear emparejamiento.',
      );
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

  // Push throttled authoritative state updates whenever LOOPA scene/tools/transforms/modifiers change
  useEffect(() => {
    if (status !== 'connected' || !pairing?.sessionId) return;
    if (snapshotSignature === lastBroadcastSignatureRef.current) return;

    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
    }

    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      const currentPairing = pairingRef.current;
      if (!currentPairing || wsRef.current?.readyState !== WebSocket.OPEN) return;
      lastBroadcastSignatureRef.current = snapshotSignature;
      sendWsEnvelope(
        createCompanionEnvelope(
          'PROJECT_STATE',
          currentPairing.sessionId,
          snapshotRef.current,
        ),
      );
    }, isApplyingRemoteRef.current ? 16 : 60);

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
