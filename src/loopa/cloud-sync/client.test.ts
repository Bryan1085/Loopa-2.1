import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectFromTemplate } from '../core/project/hierarchy';
import {
  connectProjectSync,
  ProjectSyncCredentials,
} from './client';
import { ProjectSyncServerMessage } from './protocol';

describe('Project sync HTTP fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('authenticates, saves snapshots, and receives remote revisions without WebSockets', async () => {
    const project = createProjectFromTemplate({ name: 'Proyecto local', templateId: 'empty' });
    const ownProject = { ...project, name: 'Guardado por HTTP' };
    const remoteProject = { ...project, name: 'Actualizado desde otro dispositivo' };
    const credentials: ProjectSyncCredentials = {
      sessionId: 'session-id',
      deviceId: 'device-id',
      deviceToken: 'device-token',
      localProjectId: project.id,
      revision: 1,
    };
    let status = {
      snapshot: { project, revision: 1, updatedAt: Date.now() },
      lease: null,
      devices: [],
    };
    const messages: ProjectSyncServerMessage[] = [];
    const response = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    vi.stubGlobal('window', { location: { hostname: 'loopa-preview.vercel.app' } });
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor() {
          throw new Error('HTTP fallback should not create a WebSocket');
        }
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          status = {
            snapshot: { project: ownProject, revision: 2, updatedAt: Date.now() },
            lease: null,
            devices: [],
          };
          return response({ snapshot: status.snapshot });
        }
        return response(status);
      }),
    );

    const connection = connectProjectSync(
      credentials,
      (message) => messages.push(message),
      vi.fn(),
      vi.fn(),
    );
    try {
      await vi.waitFor(
        () => expect(messages.some((message) => message.type === 'authenticated')).toBe(true),
        { timeout: 3000 },
      );
      expect(connection.sendSnapshot(1, ownProject)).toBe(true);
      await vi.waitFor(
        () =>
          expect(
            messages.some(
              (message) =>
                message.type === 'snapshot' &&
                message.originDeviceId === credentials.deviceId &&
                message.snapshot.revision === 2,
            ),
          ).toBe(true),
        { timeout: 3000 },
      );

      status = {
        snapshot: { project: remoteProject, revision: 3, updatedAt: Date.now() },
        lease: null,
        devices: [],
      };
      await vi.waitFor(
        () =>
          expect(
            messages.some(
              (message) =>
                message.type === 'snapshot' &&
                message.originDeviceId === 'remote' &&
                message.snapshot.revision === 3,
            ),
          ).toBe(true),
        { timeout: 4000 },
      );
    } finally {
      connection.close();
    }
  });
});
