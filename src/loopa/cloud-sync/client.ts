import type { ProjectData } from '../core/project/types';
import {
  PROJECT_SYNC_PROTOCOL_VERSION,
  ProjectSyncDevice,
  ProjectSyncLease,
  ProjectSyncServerMessage,
  ProjectSyncSnapshot,
} from './protocol';

const CREDENTIALS_PREFIX = 'loopa_project_sync_v1_';

export interface ProjectSyncCredentials {
  sessionId: string;
  deviceId: string;
  deviceToken: string;
  ownerToken?: string;
  localProjectId: string;
  joinCode?: string;
  joinCodeExpiresAt?: number;
  revision?: number;
}

export interface JoinedProjectSync {
  credentials: Omit<ProjectSyncCredentials, 'localProjectId'>;
  snapshot: ProjectSyncSnapshot;
  lease: ProjectSyncLease | null;
}

export interface ProjectSyncCompanionLink {
  sessionId: string;
  hostSecret: string;
  hostName: string;
}

export interface JoinedProjectCompanion {
  sessionId: string;
  token: string;
  hostName: string;
}

export interface ProjectSyncStatus {
  snapshot: ProjectSyncSnapshot;
  lease: ProjectSyncLease | null;
  devices: ProjectSyncDevice[];
}

export type ProjectSyncConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface ProjectSyncConnection {
  sendSnapshot: (expectedRevision: number, project: ProjectData) => boolean;
  close: () => void;
}

class ProjectSyncHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ProjectSyncHttpError';
  }
}

export function saveProjectSyncCredentials(credentials: ProjectSyncCredentials): void {
  if (typeof localStorage === 'undefined') {
    throw new Error('El almacenamiento local no está disponible en este dispositivo.');
  }
  try {
    localStorage.setItem(
      `${CREDENTIALS_PREFIX}${credentials.localProjectId}`,
      JSON.stringify(credentials),
    );
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `No se pudieron guardar las credenciales de sincronización: ${error.message}`
        : 'No se pudieron guardar las credenciales de sincronización.',
    );
  }
}

export function loadProjectSyncCredentials(projectId: string): ProjectSyncCredentials | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(`${CREDENTIALS_PREFIX}${projectId}`);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Partial<ProjectSyncCredentials>;
  if (
    typeof parsed.sessionId !== 'string' ||
    typeof parsed.deviceId !== 'string' ||
    typeof parsed.deviceToken !== 'string' ||
    typeof parsed.localProjectId !== 'string' ||
    parsed.localProjectId !== projectId
  ) {
    localStorage.removeItem(`${CREDENTIALS_PREFIX}${projectId}`);
    return null;
  }
  return parsed as ProjectSyncCredentials;
}

export function clearProjectSyncCredentials(projectId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${CREDENTIALS_PREFIX}${projectId}`);
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `No se pudo desvincular el proyecto: ${error.message}`
        : 'No se pudo desvincular el proyecto.',
    );
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const text = await response.text();
  let body: { error?: string } & T;
  try {
    body = JSON.parse(text) as { error?: string } & T;
  } catch {
    if (!response.ok) {
      throw new Error(
        `El servidor de sincronización respondió ${response.status}: ${text.slice(0, 200)}`,
      );
    }
    throw new Error('El servidor de sincronización devolvió una respuesta inválida.');
  }
  if (!response.ok) {
    throw new ProjectSyncHttpError(
      response.status,
      body.error ?? `Error del servidor de sincronización (${response.status}).`,
    );
  }
  return body;
}

export async function createProjectSyncSession(
  project: ProjectData,
  deviceName: string,
  companionLink: ProjectSyncCompanionLink,
): Promise<ProjectSyncCredentials> {
  const result = await requestJson<{
    sessionId: string;
    deviceId: string;
    deviceToken: string;
    ownerToken: string;
    joinCode: string;
    joinCodeExpiresAt: number;
    snapshot: ProjectSyncSnapshot;
  }>('/api/project-sync/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, deviceName, companionLink }),
  });
  return {
    ...result,
    localProjectId: project.id,
    revision: result.snapshot.revision,
  };
}

export async function linkProjectSyncCompanion(
  credentials: ProjectSyncCredentials,
  companionLink: ProjectSyncCompanionLink,
): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/project-sync/sessions/${encodeURIComponent(credentials.sessionId)}/companion`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-loopa-sync-owner-token': credentials.ownerToken ?? '',
      },
      body: JSON.stringify(companionLink),
    },
  );
}

export async function joinProjectCompanion(
  joinCode: string,
): Promise<JoinedProjectCompanion> {
  return requestJson<JoinedProjectCompanion>('/api/project-sync/sessions/join-companion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      joinCode: joinCode.toUpperCase().replace(/-/g, ''),
    }),
  });
}

export async function joinProjectSyncSession(
  joinCode: string,
  deviceName: string,
): Promise<JoinedProjectSync> {
  const result = await requestJson<{
    sessionId: string;
    deviceId: string;
    deviceToken: string;
    snapshot: ProjectSyncSnapshot;
    lease: ProjectSyncLease | null;
  }>('/api/project-sync/sessions/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      joinCode: joinCode.toUpperCase().replace(/-/g, ''),
      deviceName,
    }),
  });
  return {
    credentials: {
      sessionId: result.sessionId,
      deviceId: result.deviceId,
      deviceToken: result.deviceToken,
      revision: result.snapshot.revision,
    },
    snapshot: result.snapshot,
    lease: result.lease,
  };
}

function getWebSocketUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/ws/project-sync';
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/project-sync`;
}

function shouldUseProjectSyncPolling(): boolean {
  if (typeof window === 'undefined') return false;
  const hostname = window.location.hostname.toLowerCase();
  return !(
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function connectProjectSyncOverHttp(
  credentials: ProjectSyncCredentials,
  onMessage: (message: ProjectSyncServerMessage) => void,
  onStatus: (status: ProjectSyncConnectionStatus) => void,
  onError: (message: string) => void,
): ProjectSyncConnection {
  let closed = false;
  let authenticated = false;
  let connected = false;
  let polling = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let latestRevision = credentials.revision ?? 0;
  let leaseSignature = '';
  let writeId = 0;
  let pendingSnapshot: { expectedRevision: number; project: ProjectData } | null = null;
  let writeInFlight = false;

  const poll = async () => {
    if (closed || polling) return;
    polling = true;
    try {
      const status = await fetchProjectSyncStatus(credentials);
      if (closed) return;
      connected = true;
      onStatus('connected');

      const nextLeaseSignature = status.lease
        ? `${status.lease.deviceId}:${status.lease.expiresAt}`
        : '';
      if (!authenticated) {
        authenticated = true;
        latestRevision = status.snapshot.revision;
        leaseSignature = nextLeaseSignature;
        onMessage({
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'authenticated',
          deviceId: credentials.deviceId,
          snapshot: status.snapshot,
          lease: status.lease,
          devices: status.devices,
        });
      } else {
        if (status.snapshot.revision > latestRevision) {
          const ownPendingSnapshot =
            pendingSnapshot !== null &&
            status.snapshot.revision === pendingSnapshot.expectedRevision + 1 &&
            JSON.stringify(status.snapshot.project) ===
              JSON.stringify(pendingSnapshot.project);
          latestRevision = status.snapshot.revision;
          if (!ownPendingSnapshot) {
            writeId += 1;
            pendingSnapshot = null;
            writeInFlight = false;
            onMessage({
              version: PROJECT_SYNC_PROTOCOL_VERSION,
              type: 'snapshot',
              snapshot: status.snapshot,
              originDeviceId: 'remote',
            });
          }
        }
        if (nextLeaseSignature !== leaseSignature) {
          leaseSignature = nextLeaseSignature;
          onMessage({
            version: PROJECT_SYNC_PROTOCOL_VERSION,
            type: 'lease',
            lease: status.lease,
            devices: status.devices,
          });
        }
      }
    } catch (error) {
      connected = false;
      authenticated = false;
      onStatus('disconnected');
      onError(
        error instanceof Error
          ? error.message
          : 'No se pudo consultar la sesión de sincronización.',
      );
    } finally {
      polling = false;
      if (!closed) retryTimer = setTimeout(() => void poll(), 1500);
    }
  };

  onStatus('connecting');
  void poll();

  return {
    sendSnapshot(expectedRevision, project) {
      if (closed || !connected || writeInFlight) return false;
      writeInFlight = true;
      const requestId = ++writeId;
      pendingSnapshot = { expectedRevision, project };
      void requestJson<{ snapshot: ProjectSyncSnapshot }>(
        `/api/project-sync/sessions/${encodeURIComponent(credentials.sessionId)}/snapshot`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-loopa-sync-device-token': credentials.deviceToken,
          },
          body: JSON.stringify({ expectedRevision, project }),
        },
      )
        .then(({ snapshot }) => {
          if (closed || requestId !== writeId) return;
          latestRevision = snapshot.revision;
          pendingSnapshot = null;
          writeInFlight = false;
          onMessage({
            version: PROJECT_SYNC_PROTOCOL_VERSION,
            type: 'snapshot',
            snapshot,
            originDeviceId: credentials.deviceId,
          });
        })
        .catch((error: unknown) => {
          if (closed || requestId !== writeId) return;
          pendingSnapshot = null;
          writeInFlight = false;
          const status = error instanceof ProjectSyncHttpError ? error.status : 0;
          onMessage({
            version: PROJECT_SYNC_PROTOCOL_VERSION,
            type: 'error',
            code:
              status === 423
                ? 'LEASE_REQUIRED'
                : status === 409
                  ? 'REVISION_CONFLICT'
                  : 'INVALID_MESSAGE',
            message:
              error instanceof Error
                ? error.message
                : 'No se pudo guardar el proyecto sincronizado.',
          });
        });
      return true;
    },
    close() {
      closed = true;
      connected = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      onStatus('disconnected');
    },
  };
}

export function connectProjectSync(
  credentials: ProjectSyncCredentials,
  onMessage: (message: ProjectSyncServerMessage) => void,
  onStatus: (status: ProjectSyncConnectionStatus) => void,
  onError: (message: string) => void,
): ProjectSyncConnection {
  if (shouldUseProjectSyncPolling()) {
    return connectProjectSyncOverHttp(credentials, onMessage, onStatus, onError);
  }

  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = 1000;
  let closed = false;

  const connect = () => {
    if (closed) return;
    onStatus('connecting');
    socket = new WebSocket(getWebSocketUrl());

    socket.addEventListener('open', () => {
      retryDelayMs = 1000;
      socket?.send(
        JSON.stringify({
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'authenticate',
          sessionId: credentials.sessionId,
          deviceToken: credentials.deviceToken,
        }),
      );
    });

    socket.addEventListener('message', (event) => {
      try {
        const message = JSON.parse(String(event.data)) as ProjectSyncServerMessage;
        if (message.version !== PROJECT_SYNC_PROTOCOL_VERSION) {
          onError('La versión del protocolo de sincronización no coincide.');
          return;
        }
        if (message.type === 'authenticated') onStatus('connected');
        if (message.type === 'error') onError(message.message);
        onMessage(message);
      } catch (error) {
        onError(
          error instanceof Error
            ? `No se pudo leer un mensaje de sincronización: ${error.message}`
            : 'No se pudo leer un mensaje de sincronización.',
        );
      }
    });

    socket.addEventListener('close', () => {
      if (closed) return;
      onStatus('disconnected');
      retryTimer = setTimeout(connect, retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, 30_000);
    });

    socket.addEventListener('error', () => {
      if (!closed) onError('Se perdió la conexión con la sincronización.');
    });
  };

  connect();

  return {
    sendSnapshot(expectedRevision, project) {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      socket.send(
        JSON.stringify({
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'snapshot',
          expectedRevision,
          project,
        }),
      );
      return true;
    },
    close() {
      closed = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      socket?.close(1000, 'Disconnected');
      onStatus('disconnected');
    },
  };
}

export async function acquireProjectSyncLease(
  credentials: ProjectSyncCredentials,
  takeover = false,
): Promise<ProjectSyncLease> {
  const result = await requestJson<{ lease: ProjectSyncLease }>(
    `/api/project-sync/sessions/${encodeURIComponent(credentials.sessionId)}/lease`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-loopa-sync-device-token': credentials.deviceToken,
      },
      body: JSON.stringify({ takeover }),
    },
  );
  return result.lease;
}

export async function releaseProjectSyncLease(
  credentials: ProjectSyncCredentials,
): Promise<void> {
  const response = await fetch(
    `/api/project-sync/sessions/${encodeURIComponent(credentials.sessionId)}/lease`,
    {
      method: 'DELETE',
      headers: { 'x-loopa-sync-device-token': credentials.deviceToken },
    },
  );
  if (!response.ok) {
    const text = await response.text();
    let message = `No se pudo liberar el editor (${response.status}).`;
    try {
      const body = JSON.parse(text) as { error?: string };
      message = body.error ?? message;
    } catch {
      if (text) message = `${message} ${text.slice(0, 200)}`;
    }
    throw new Error(message);
  }
}

export async function fetchProjectSyncStatus(
  credentials: ProjectSyncCredentials,
): Promise<ProjectSyncStatus> {
  return requestJson<ProjectSyncStatus>(
    `/api/project-sync/sessions/${encodeURIComponent(credentials.sessionId)}`,
    {
      headers: { 'x-loopa-sync-device-token': credentials.deviceToken },
    },
  );
}

export async function rotateProjectSyncJoinCode(
  credentials: ProjectSyncCredentials,
): Promise<{ joinCode: string; joinCodeExpiresAt: number }> {
  if (!credentials.ownerToken) {
    throw new Error('Este dispositivo no tiene permisos de propietario.');
  }
  return requestJson(
    `/api/project-sync/sessions/${encodeURIComponent(credentials.sessionId)}/join-code`,
    {
      method: 'POST',
      headers: { 'x-loopa-sync-owner-token': credentials.ownerToken },
    },
  );
}
