/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import http from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createCompanionBridgeServer } from './bridgeServer';
import {
  COMPANION_PROTOCOL_VERSION,
  CompanionEnvelope,
  CompanionProjectSnapshot,
  createCompanionEnvelope,
  parseCompanionEnvelope,
  validateCommandAction,
} from './protocol';
import { encodeCompanionMeshPreviewFrame } from './meshPreview';

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', (err) => reject(err));
  });
}

function waitForMessage(
  ws: WebSocket,
  predicate: (env: CompanionEnvelope) => boolean,
  timeoutMs = 2500,
): Promise<CompanionEnvelope> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    const handler = (raw: Buffer | string) => {
      const parsed = parseCompanionEnvelope(
        typeof raw === 'string' ? raw : raw.toString('utf8'),
      );
      if (parsed && predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(parsed);
      }
    };
    ws.on('message', handler);
  });
}

describe('LOOPA Companion Bridge 1.0 protocol & WebSocket server', () => {
  let cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.reverse()) {
      await fn();
    }
    cleanups = [];
  });

  it('validates command allowlist and sanitizes/clamps parameters strictly', () => {
    expect(
      validateCommandAction({
        type: 'SELECT_OBJECT',
        objectId: 'obj-1',
      }),
    ).toEqual({
      ok: true,
      action: { type: 'SELECT_OBJECT', objectId: 'obj-1', additive: false },
    });

    expect(
      validateCommandAction({
        type: 'RENAME_OBJECT',
        objectId: 'obj-1',
        name: '  Cubo\u0007 Nuevo  ',
      }),
    ).toEqual({
      ok: true,
      action: { type: 'RENAME_OBJECT', objectId: 'obj-1', name: 'Cubo Nuevo' },
    });

    // Reject unknown commands or non-finite transform coordinates
    expect(validateCommandAction({ type: 'DROP_DATABASE' }).ok).toBe(false);
    expect(
      validateCommandAction({
        type: 'UPDATE_TRANSFORM',
        objectId: 'obj-1',
        transform: {
          position: [NaN, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      }).ok,
    ).toBe(false);

    expect(
      validateCommandAction({ type: 'SWITCH_APP', appId: 'uvs' }),
    ).toEqual({
      ok: true,
      action: { type: 'SWITCH_APP', appId: 'uvs' },
    });
    expect(
      validateCommandAction({
        type: 'UPDATE_SCULPT_SETTINGS',
        patch: { radius: 99, strength: -1, symmetry: { x: true } },
      }),
    ).toEqual({
      ok: true,
      action: {
        type: 'UPDATE_SCULPT_SETTINGS',
        patch: { radius: 5, strength: 0.02, symmetry: { x: true } },
      },
    });
    expect(
      validateCommandAction({
        type: 'SET_SCULPT_BRUSH',
        brush: 'invented',
      }).ok,
    ).toBe(false);
  });

  it('enforces single-use QR tokens, host secret authorization, and bidirectional sync relay', async () => {
    const app = express();
    const bridge = createCompanionBridgeServer();
    app.use('/api/companion', bridge.router);

    const server = http.createServer(app);
    bridge.attachToServer(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Expected TCP port');
    }
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws/companion`;

    cleanups.push(async () => {
      bridge.shutdown();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    // 1. Create pairing session
    const pairingRes = await fetch(`${baseUrl}/api/companion/pairing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostName: 'LOOPA iPad Test' }),
    });
    expect(pairingRes.status).toBe(201);
    const pairingData = (await pairingRes.json()) as {
      sessionId: string;
      hostSecret: string;
      token: string;
      shortCode: string;
    };
    expect(pairingData.sessionId).toBeTruthy();
    expect(pairingData.hostSecret).toBeTruthy();
    expect(pairingData.token).toBeTruthy();
    expect(pairingData.shortCode.length).toBe(6);

    // 2. Unauthorized /devices request without host secret must fail (403)
    const unauthDevicesRes = await fetch(
      `${baseUrl}/api/companion/sessions/${pairingData.sessionId}/devices`,
    );
    expect(unauthDevicesRes.status).toBe(403);

    // 3. Connect Host WebSocket
    const hostWs = await openWs(wsUrl);
    cleanups.push(async () => {
      if (hostWs.readyState === WebSocket.OPEN) hostWs.close();
    });

    const hostPairedPromise = waitForMessage(
      hostWs,
      (e) => e.type === 'DEVICE_CONNECTED',
    );
    hostWs.send(
      JSON.stringify(
        createCompanionEnvelope('DEVICE_PAIRING', pairingData.sessionId, {
          role: 'host',
          sessionId: pairingData.sessionId,
          hostSecret: pairingData.hostSecret,
        }),
      ),
    );
    const hostPaired = await hostPairedPromise;
    expect(hostPaired.version).toBe(COMPANION_PROTOCOL_VERSION);

    const initialSnapshot: CompanionProjectSnapshot = {
      projectId: 'proj-1',
      projectName: 'Modelo Prueba',
      activeSceneId: 'scene-1',
      activeSceneName: 'Escena Principal',
      collections: [
        { id: 'col-1', name: 'General', parentId: null, visible: true },
      ],
      objects: [
        {
          id: 'obj-cube',
          name: 'Cube',
          objectType: 'mesh',
          collectionId: 'col-1',
          visible: true,
          locked: false,
          transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          vertexCount: 8,
          edgeCount: 12,
          faceCount: 6,
          modifiers: [],
          isProcedural: false,
        },
      ],
      materials: [],
      toolState: {
        activeTool: 'select',
        workMode: 'object',
        editSelectionMode: 'vertex',
        activeAppId: 'modeler',
        sculptBrush: 'draw',
        sculptRadius: 0.5,
        sculptStrength: 0.5,
        sculptSymmetry: { x: false, y: false, z: false },
        displayMode: 'solid',
        selectedObjectId: 'obj-cube',
        selectedObjectIds: ['obj-cube'],
      },
      updatedAt: Date.now(),
    };
    hostWs.send(
      JSON.stringify(
        createCompanionEnvelope(
          'PROJECT_STATE',
          pairingData.sessionId,
          initialSnapshot,
        ),
      ),
    );

    // 4. Pair Companion mobile WebSocket with single-use token
    const mobWs = await openWs(wsUrl);
    cleanups.push(async () => {
      if (mobWs.readyState === WebSocket.OPEN) mobWs.close();
    });

    const mobConnectedPromise = waitForMessage(
      mobWs,
      (e) => e.type === 'DEVICE_CONNECTED',
    );
    const mobResyncPromise = waitForMessage(
      mobWs,
      (e) => e.type === 'STATE_RESYNC',
    );

    mobWs.send(
      JSON.stringify(
        createCompanionEnvelope('DEVICE_PAIRING', pairingData.sessionId, {
          role: 'companion',
          sessionId: pairingData.sessionId,
          token: pairingData.token,
          deviceName: 'iPhone de Prueba',
          platform: 'iPhone',
        }),
      ),
    );

    const mobConnected = await mobConnectedPromise;
    expect((mobConnected.payload as { deviceToken?: string }).deviceToken).toBeTruthy();

    const meshPreviewHeader = {
      type: 'MESH_PREVIEW' as const,
      transferId: 'mesh-test',
      objectId: 'obj-cube',
      objectName: 'Cube',
      vertexCount: 3,
      triangleCount: 1,
      boundsMin: [0, 0, 0] as [number, number, number],
      boundsMax: [1, 1, 1] as [number, number, number],
      transform: {
        position: [0, 0, 0] as [number, number, number],
        rotation: [0, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
      chunkIndex: 0,
      chunkCount: 1,
    };
    const receivedPreview = new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          mobWs.off('message', onPreview);
          reject(new Error('Timed out waiting for mesh preview'));
        },
        2500,
      );
      const onPreview = (raw: unknown, isBinary: boolean) => {
        if (!isBinary) return;
        clearTimeout(timer);
        mobWs.off('message', onPreview);
        if (!isBinary || !Buffer.isBuffer(raw)) {
          reject(new Error('Expected binary mesh preview'));
          return;
        }
        resolve(raw);
      };
      mobWs.on('message', onPreview);
    });
    hostWs.send(
      encodeCompanionMeshPreviewFrame(meshPreviewHeader, new Uint8Array(27)),
    );
    const relayedPreview = await receivedPreview;
    expect(relayedPreview.byteLength).toBeGreaterThan(27);

    const mobResync = await mobResyncPromise;
    expect((mobResync.payload as CompanionProjectSnapshot).projectName).toBe(
      'Modelo Prueba',
    );

    // 5. Reusing already-consumed single-use QR token must be rejected!
    const rogueWs = await openWs(wsUrl);
    cleanups.push(async () => {
      if (rogueWs.readyState === WebSocket.OPEN) rogueWs.close();
    });
    const rogueErrorPromise = waitForMessage(
      rogueWs,
      (e) => e.type === 'CONNECTION_ERROR',
    );
    rogueWs.send(
      JSON.stringify(
        createCompanionEnvelope('DEVICE_PAIRING', pairingData.sessionId, {
          role: 'companion',
          sessionId: pairingData.sessionId,
          token: pairingData.token,
          deviceName: 'Rogue',
        }),
      ),
    );
    const rogueErr = await rogueErrorPromise;
    expect((rogueErr.payload as { code: string }).code).toBe('INVALID_TOKEN');

    // 6. Bidirectional command: Companion -> Host -> Companion result
    const hostCommandPromise = waitForMessage(
      hostWs,
      (e) => e.type === 'COMMAND_REQUEST',
    );
    mobWs.send(
      JSON.stringify(
        createCompanionEnvelope('COMMAND_REQUEST', pairingData.sessionId, {
          commandId: 'cmd-1',
          deviceId: 'dev-1',
          action: { type: 'SET_TOOL', tool: 'move' },
        }),
      ),
    );
    const hostCmd = await hostCommandPromise;
    expect((hostCmd.payload as { action: { tool: string } }).action.tool).toBe(
      'move',
    );

    const mobResultPromise = waitForMessage(
      mobWs,
      (e) => e.type === 'COMMAND_RESULT',
    );
    hostWs.send(
      JSON.stringify(
        createCompanionEnvelope('COMMAND_RESULT', pairingData.sessionId, {
          commandId: 'cmd-1',
          ok: true,
          actionType: 'SET_TOOL',
          message: 'Herramienta move activada',
        }),
      ),
    );
    const mobResult = await mobResultPromise;
    expect((mobResult.payload as { ok: boolean }).ok).toBe(true);
    expect(mobWs.readyState).toBe(WebSocket.OPEN);

    // 7. Authenticated devices listing & disconnect
    const authDevicesRes = await fetch(
      `${baseUrl}/api/companion/sessions/${pairingData.sessionId}/devices`,
      { headers: { 'x-loopa-host-secret': pairingData.hostSecret } },
    );
    expect(authDevicesRes.status).toBe(200);
    const authDevicesBody = (await authDevicesRes.json()) as {
      devices: Array<{ deviceId: string; name: string }>;
    };
    expect(authDevicesBody.devices.length).toBe(1);
    expect(authDevicesBody.devices[0].name).toBe('iPhone de Prueba');

    const revokeRes = await fetch(
      `${baseUrl}/api/companion/sessions/${pairingData.sessionId}/disconnect`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-loopa-host-secret': pairingData.hostSecret,
        },
        body: JSON.stringify({ deviceId: authDevicesBody.devices[0].deviceId }),
      },
    );
    expect(revokeRes.status).toBe(200);
    const revokeBody = (await revokeRes.json()) as { devices: unknown[] };
    expect(revokeBody.devices).toEqual([]);
  });
});
