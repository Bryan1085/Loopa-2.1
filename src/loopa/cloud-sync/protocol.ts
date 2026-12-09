import type { ProjectData } from '../core/project/types';

export const PROJECT_SYNC_PROTOCOL_VERSION = 1 as const;
export const PROJECT_SYNC_LEASE_TTL_MS = 30_000;

export interface ProjectSyncDevice {
  id: string;
  name: string;
  connectedAt: number;
  lastSeenAt: number;
}

export interface ProjectSyncLease {
  deviceId: string;
  deviceName: string;
  expiresAt: number;
}

export interface ProjectSyncSnapshot {
  project: ProjectData;
  revision: number;
  updatedAt: number;
}

export type ProjectSyncServerMessage =
  | {
      version: typeof PROJECT_SYNC_PROTOCOL_VERSION;
      type: 'authenticated';
      deviceId: string;
      snapshot: ProjectSyncSnapshot;
      lease: ProjectSyncLease | null;
      devices: ProjectSyncDevice[];
    }
  | {
      version: typeof PROJECT_SYNC_PROTOCOL_VERSION;
      type: 'snapshot';
      snapshot: ProjectSyncSnapshot;
      originDeviceId: string;
    }
  | {
      version: typeof PROJECT_SYNC_PROTOCOL_VERSION;
      type: 'lease';
      lease: ProjectSyncLease | null;
      devices: ProjectSyncDevice[];
    }
  | {
      version: typeof PROJECT_SYNC_PROTOCOL_VERSION;
      type: 'error';
      code: 'INVALID_MESSAGE' | 'UNAUTHORIZED' | 'LEASE_REQUIRED' | 'REVISION_CONFLICT';
      message: string;
    };

export type ProjectSyncClientMessage =
  | {
      version: typeof PROJECT_SYNC_PROTOCOL_VERSION;
      type: 'authenticate';
      sessionId: string;
      deviceToken: string;
    }
  | {
      version: typeof PROJECT_SYNC_PROTOCOL_VERSION;
      type: 'snapshot';
      expectedRevision: number;
      project: ProjectData;
    };

export function isProjectSyncClientMessage(value: unknown): value is ProjectSyncClientMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  if (message.version !== PROJECT_SYNC_PROTOCOL_VERSION) return false;

  if (message.type === 'authenticate') {
    return (
      typeof message.sessionId === 'string' &&
      message.sessionId.length > 0 &&
      typeof message.deviceToken === 'string' &&
      message.deviceToken.length > 0
    );
  }

  if (message.type === 'snapshot') {
    return (
      typeof message.expectedRevision === 'number' &&
      Number.isInteger(message.expectedRevision) &&
      message.expectedRevision >= 0 &&
      isProjectData(message.project)
    );
  }

  return false;
}

export function isProjectData(value: unknown): value is ProjectData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const project = value as Record<string, unknown>;
  return (
    typeof project.id === 'string' &&
    typeof project.name === 'string' &&
    typeof project.createdAt === 'number' &&
    typeof project.updatedAt === 'number' &&
    typeof project.activeSceneId === 'string' &&
    Array.isArray(project.scenes)
  );
}
