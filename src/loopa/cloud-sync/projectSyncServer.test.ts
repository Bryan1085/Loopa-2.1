import http from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createProjectFromTemplate } from '../core/project/hierarchy';
import { ProjectData } from '../core/project/types';
import { createProjectSyncServer } from './projectSyncServer';
import {
  PROJECT_SYNC_PROTOCOL_VERSION,
  ProjectSyncServerMessage,
} from './protocol';

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForMessage(
  ws: WebSocket,
  predicate: (message: ProjectSyncServerMessage) => boolean,
): Promise<ProjectSyncServerMessage> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      ws.off('message', handleMessage);
      reject(new Error('Timed out waiting for project sync message'));
    }, 2500);
    const handleMessage = (raw: Buffer | string) => {
      const message = JSON.parse(raw.toString()) as ProjectSyncServerMessage;
      if (!predicate(message)) return;
      clearTimeout(timeout);
      ws.off('message', handleMessage);
      resolve(message);
    };
    ws.on('message', handleMessage);
  });
}

describe('Project sync server', () => {
  let cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    cleanups = [];
  });

  it('lets only the current editor save and broadcasts revisioned snapshots', async () => {
    const app = express();
    const createCompanionPairing = vi.fn(async () => ({
      sessionId: 'companion-session',
      token: 'one-time-device-token',
      hostName: 'LOOPA Principal',
    }));
    const sync = createProjectSyncServer({ createCompanionPairing });
    app.use('/api/project-sync', sync.router);
    const server = http.createServer(app);
    const sockets = sync.attachToServer(server);
    await sync.ready;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const baseUrl = `http://127.0.0.1:${address.port}/api/project-sync`;
    const wsUrl = `ws://127.0.0.1:${address.port}/ws/project-sync`;
    cleanups.push(async () => {
      await sync.shutdown();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const project = createProjectFromTemplate({ name: 'Proyecto compartido', templateId: 'empty' });
    const createResponse = await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project,
        deviceName: 'Equipo principal',
        companionLink: {
          sessionId: 'companion-session',
          hostSecret: 'companion-host-secret',
          hostName: 'LOOPA Principal',
        },
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as {
      sessionId: string;
      deviceId: string;
      deviceToken: string;
      joinCode: string;
      snapshot: { revision: number };
    };
    expect(created.joinCode).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);

    const companionJoinResponse = await fetch(`${baseUrl}/sessions/join-companion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ joinCode: created.joinCode }),
    });
    expect(companionJoinResponse.status).toBe(200);
    expect(await companionJoinResponse.json()).toEqual({
      sessionId: 'companion-session',
      token: 'one-time-device-token',
      hostName: 'LOOPA Principal',
    });
    expect(createCompanionPairing).toHaveBeenCalledWith(
      'companion-session',
      'companion-host-secret',
    );

    const joinResponse = await fetch(`${baseUrl}/sessions/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ joinCode: created.joinCode, deviceName: 'Tablet' }),
    });
    expect(joinResponse.status).toBe(200);
    const joined = (await joinResponse.json()) as {
      deviceId: string;
      deviceToken: string;
      snapshot: { revision: number };
    };
    expect(joined.snapshot.revision).toBe(1);

    const ownerWs = await openWs(wsUrl);
    const viewerWs = await openWs(wsUrl);
    cleanups.push(async () => {
      ownerWs.close();
      viewerWs.close();
    });

    const ownerAuth = waitForMessage(ownerWs, (message) => message.type === 'authenticated');
    ownerWs.send(
      JSON.stringify({
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'authenticate',
        sessionId: created.sessionId,
        deviceToken: created.deviceToken,
      }),
    );
    expect((await ownerAuth).type).toBe('authenticated');

    const viewerAuth = waitForMessage(viewerWs, (message) => message.type === 'authenticated');
    viewerWs.send(
      JSON.stringify({
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'authenticate',
        sessionId: created.sessionId,
        deviceToken: joined.deviceToken,
      }),
    );
    expect((await viewerAuth).type).toBe('authenticated');

    const blockedSave = await fetch(`${baseUrl}/sessions/${created.sessionId}/snapshot`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-loopa-sync-device-token': joined.deviceToken,
      },
      body: JSON.stringify({
        expectedRevision: 1,
        project: { ...project, name: 'Edición no autorizada' },
      }),
    });
    expect(blockedSave.status).toBe(423);

    const updatedProject: ProjectData = { ...project, name: 'Actualizado desde escritorio' };
    const viewerUpdate = waitForMessage(
      viewerWs,
      (message) => message.type === 'snapshot' && message.snapshot.revision === 2,
    );
    ownerWs.send(
      JSON.stringify({
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'snapshot',
        expectedRevision: 1,
        project: updatedProject,
      }),
    );
    const updateMessage = await viewerUpdate;
    expect(updateMessage.type).toBe('snapshot');
    if (updateMessage.type !== 'snapshot') throw new Error('Expected snapshot message');
    expect(updateMessage.snapshot.project.name).toBe('Actualizado desde escritorio');

    const conflictResponse = await fetch(`${baseUrl}/sessions/${created.sessionId}/snapshot`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-loopa-sync-device-token': created.deviceToken,
      },
      body: JSON.stringify({ expectedRevision: 1, project }),
    });
    expect(conflictResponse.status).toBe(409);

    const activeEditorConflict = await fetch(`${baseUrl}/sessions/${created.sessionId}/lease`, {
      method: 'POST',
      headers: { 'x-loopa-sync-device-token': joined.deviceToken },
    });
    expect(activeEditorConflict.status).toBe(409);

    const ownerLeaseUpdate = waitForMessage(
      ownerWs,
      (message) => message.type === 'lease' && message.lease?.deviceId === joined.deviceId,
    );
    const takeoverResponse = await fetch(`${baseUrl}/sessions/${created.sessionId}/lease`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-loopa-sync-device-token': joined.deviceToken,
      },
      body: JSON.stringify({ takeover: true }),
    });
    expect(takeoverResponse.status).toBe(200);
    await ownerLeaseUpdate;

    const previousOwnerConflict = await fetch(`${baseUrl}/sessions/${created.sessionId}/lease`, {
      method: 'POST',
      headers: { 'x-loopa-sync-device-token': created.deviceToken },
    });
    expect(previousOwnerConflict.status).toBe(409);
  });
});
