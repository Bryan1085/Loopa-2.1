import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import express, { Router, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { ProjectData } from '../core/project/types';
import {
  closeRealtimeRedis,
  createRealtimeRedis,
  type RealtimeRedis,
} from '../server/realtimeRedis.ts';
import {
  isProjectData,
  isProjectSyncClientMessage,
  PROJECT_SYNC_LEASE_TTL_MS,
  PROJECT_SYNC_PROTOCOL_VERSION,
} from './protocol.ts';
import type {
  ProjectSyncDevice,
  ProjectSyncLease,
  ProjectSyncServerMessage,
  ProjectSyncSnapshot,
} from './protocol.ts';

const MAX_PROJECT_BYTES = 12 * 1024 * 1024;
const MAX_WS_PAYLOAD_BYTES = MAX_PROJECT_BYTES + 64 * 1024;
const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SHORT_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const REDIS_CHANNEL = 'loopa:project-sync:events';

interface DeviceRecord {
  id: string;
  name: string;
  tokenHash: string;
  connectedAt: number;
  lastSeenAt: number;
  connectionId: string | null;
  socket: WebSocket | null;
}

interface CompanionSessionLink {
  sessionId: string;
  hostSecret: string;
  hostName: string;
}

interface SyncSession {
  id: string;
  ownerTokenHash: string;
  ownerDeviceId: string;
  joinCode: string;
  joinCodeExpiresAt: number;
  snapshot: ProjectSyncSnapshot;
  devices: Map<string, DeviceRecord>;
  lease: ProjectSyncLease | null;
  companionLink?: CompanionSessionLink | null;
}

interface SocketContext {
  sessionId: string;
  deviceId: string;
  connectionId: string;
}

interface SerializedSyncSession extends Omit<SyncSession, 'devices'> {
  devices: Array<[string, Omit<DeviceRecord, 'socket'>]>;
}

interface ProjectSyncRedisEvent {
  origin: string;
  sessionId: string;
  type: 'broadcast' | 'revoke-device' | 'replace-device' | 'delete-session';
  messageType?: 'lease' | 'snapshot';
  deviceId?: string;
  originDeviceId?: string;
}

export interface ProjectSyncServerRuntime {
  router: Router;
  ready: Promise<void>;
  attachToServer: (httpServer: HttpServer) => WebSocketServer;
  shutdown: () => Promise<void>;
  getSessionCount: () => number;
}

interface ProjectSyncServerOptions {
  createCompanionPairing?: (
    sessionId: string,
    hostSecret: string,
  ) => Promise<{ sessionId: string; token: string; hostName: string }>;
}

function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function tokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function matchesToken(token: string, hash: string): boolean {
  const actual = Buffer.from(tokenHash(token), 'hex');
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function generateJoinCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (const byte of bytes) {
    code += SHORT_CODE_ALPHABET[byte % SHORT_CODE_ALPHABET.length];
  }
  return code;
}

function sanitizeDeviceName(value: unknown): string {
  if (typeof value !== 'string') return 'Dispositivo LOOPA';
  return value.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 48) || 'Dispositivo LOOPA';
}

function getSnapshotSize(project: ProjectData): number {
  return Buffer.byteLength(JSON.stringify(project), 'utf8');
}

export function createProjectSyncServer(
  options: ProjectSyncServerOptions = {},
): ProjectSyncServerRuntime {
  const sessions = new Map<string, SyncSession>();
  const joinAttempts = new Map<string, { count: number; resetAt: number }>();
  const socketContexts = new WeakMap<WebSocket, SocketContext>();
  const redis = createRealtimeRedis();
  const instanceId = crypto.randomUUID();
  let wss: WebSocketServer | null = null;
  const pendingSocketMessages = new Set<Promise<void>>();
  let stopping = false;

  const serializeSession = (session: SyncSession): SerializedSyncSession => ({
    ...session,
    devices: Array.from(session.devices, ([id, device]) => {
      const { socket: _socket, ...record } = device;
      return [id, record];
    }),
  });

  const hydrateSession = (raw: SerializedSyncSession): SyncSession => ({
    ...raw,
    devices: new Map(
      raw.devices.map(([id, device]) => [
        id,
        {
          ...device,
          socket:
            sessions.get(raw.id)?.devices.get(id)?.connectionId === device.connectionId
              ? sessions.get(raw.id)?.devices.get(id)?.socket ?? null
              : null,
        },
      ]),
    ),
  });

  const getSession = async (sessionId: string): Promise<SyncSession | null> => {
    if (!redis) return sessions.get(sessionId) ?? null;
    const raw = await redis.publisher.get(`loopa:project-sync:session:${sessionId}`);
    if (!raw) {
      sessions.delete(sessionId);
      return null;
    }
    const session = hydrateSession(JSON.parse(raw) as SerializedSyncSession);
    sessions.set(sessionId, session);
    return session;
  };

  const saveSession = async (session: SyncSession): Promise<void> => {
    sessions.set(session.id, session);
    if (!redis) return;
    await redis.publisher.set(
      `loopa:project-sync:session:${session.id}`,
      JSON.stringify(serializeSession(session)),
      'EX',
      SESSION_TTL_SECONDS,
    );
  };

  const withSessionLock = async <T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> => {
    if (!redis) return operation();
    const key = `loopa:project-sync:lock:${sessionId}`;
    const lockToken = randomToken(16);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const acquired = await redis.publisher.set(key, lockToken, 'PX', 30_000, 'NX');
      if (acquired === 'OK') {
        try {
          return await operation();
        } finally {
          await redis.publisher.eval(
            "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
            1,
            key,
            lockToken,
          );
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('No se pudo obtener el bloqueo de la sesión de sincronización.');
  };

  const findDevice = (session: SyncSession, token: unknown): DeviceRecord | null => {
    if (typeof token !== 'string' || token.length < 32) return null;
    const hash = tokenHash(token);
    for (const device of session.devices.values()) {
      if (matchesToken(token, device.tokenHash)) return device;
    }
    return null;
  };

  const publicDevices = (session: SyncSession): ProjectSyncDevice[] =>
    Array.from(session.devices.values()).map((device) => ({
      id: device.id,
      name: device.name,
      connectedAt: device.connectedAt,
      lastSeenAt: device.lastSeenAt,
    }));

  const send = (socket: WebSocket | null, message: ProjectSyncServerMessage) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
  };

  const broadcast = async (session: SyncSession, message: ProjectSyncServerMessage) => {
    for (const device of session.devices.values()) send(device.socket, message);
    if (!redis) return;
    await redis.publisher.publish(
      REDIS_CHANNEL,
      JSON.stringify({
        origin: instanceId,
        sessionId: session.id,
        type: 'broadcast',
        messageType: message.type === 'snapshot' ? 'snapshot' : 'lease',
        originDeviceId:
          message.type === 'snapshot' ? message.originDeviceId : undefined,
      } satisfies ProjectSyncRedisEvent),
    );
  };

  const ready = redis
    ? redis.subscriber.subscribe(REDIS_CHANNEL).then(() => {
        redis.subscriber.on('message', (_channel, raw) => {
          try {
            const event = JSON.parse(raw) as ProjectSyncRedisEvent;
            if (event.origin === instanceId) return;
            if (event.type === 'revoke-device' || event.type === 'replace-device') {
              const socket = sessions
                .get(event.sessionId)
                ?.devices.get(event.deviceId ?? '')?.socket;
              socket?.close(
                event.type === 'revoke-device' ? 4003 : 4001,
                event.type === 'revoke-device' ? 'Access revoked' : 'Replaced',
              );
              return;
            }
            if (event.type === 'delete-session') {
              const session = sessions.get(event.sessionId);
              for (const device of session?.devices.values() ?? []) {
                device.socket?.close(4003, 'Session closed');
              }
              sessions.delete(event.sessionId);
              return;
            }
            void getSession(event.sessionId).then((session) => {
              if (!session) return;
              const message: ProjectSyncServerMessage =
                event.messageType === 'snapshot'
                  ? {
                      version: PROJECT_SYNC_PROTOCOL_VERSION,
                      type: 'snapshot',
                      snapshot: session.snapshot,
                      originDeviceId: event.originDeviceId ?? session.ownerDeviceId,
                    }
                  : {
                      version: PROJECT_SYNC_PROTOCOL_VERSION,
                      type: 'lease',
                      lease:
                        session.lease && session.lease.expiresAt > Date.now()
                          ? session.lease
                          : null,
                      devices: publicDevices(session),
                    };
              for (const device of session.devices.values()) send(device.socket, message);
            });
          } catch (error) {
            console.error('Invalid project-sync Redis event:', error);
          }
        });
      })
    : Promise.resolve();

  const authenticateRequest = async (req: Request, res: Response): Promise<{
    session: SyncSession;
    device: DeviceRecord;
  } | null> => {
    const sessionId = req.params.sessionId;
    const session = await getSession(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Sesión de sincronización no encontrada.' });
      return null;
    }
    const token = req.header('x-loopa-sync-device-token');
    const device = findDevice(session, token);
    if (!device) {
      res.status(403).json({ error: 'Dispositivo no autorizado para esta sesión.' });
      return null;
    }
    device.lastSeenAt = Date.now();
    return { session, device };
  };

  const authenticateOwner = async (req: Request, res: Response): Promise<SyncSession | null> => {
    const session = await getSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Sesión de sincronización no encontrada.' });
      return null;
    }
    const token = req.header('x-loopa-sync-owner-token');
    if (
      typeof token !== 'string' ||
      !matchesToken(token, session.ownerTokenHash)
    ) {
      res.status(403).json({ error: 'Solo el propietario puede realizar esta acción.' });
      return null;
    }
    return session;
  };

  const canAttemptJoin = async (req: Request): Promise<boolean> => {
    const address = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    if (redis) {
      const key = `loopa:project-sync:join-attempts:${address}`;
      const attempts = await redis.publisher.incr(key);
      if (attempts === 1) await redis.publisher.expire(key, 60);
      return attempts <= 8;
    }
    for (const [key, attempt] of joinAttempts) {
      if (attempt.resetAt <= now) joinAttempts.delete(key);
    }
    const current = joinAttempts.get(address);
    if (!current || current.resetAt <= now) {
      joinAttempts.set(address, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    current.count += 1;
    return current.count <= 8;
  };

  const router = Router();
  router.use(express.json({ limit: MAX_PROJECT_BYTES }));
  const asyncRoute = (
    handler: (req: Request, res: Response) => Promise<void>,
  ) => (req: Request, res: Response, next: express.NextFunction) => {
    void handler(req, res).catch(next);
  };
  const sessionRoute = (
    handler: (req: Request, res: Response) => Promise<void>,
  ) =>
    asyncRoute(async (req, res) => {
      await withSessionLock(req.params.sessionId, () => handler(req, res));
    });

  router.post('/sessions', asyncRoute(async (req, res) => {
    const body = req.body as {
      project?: unknown;
      deviceName?: unknown;
      companionLink?: CompanionSessionLink;
    };
    if (!isProjectData(body?.project)) {
      res.status(400).json({ error: 'El proyecto enviado no tiene un formato válido.' });
      return;
    }
    if (getSnapshotSize(body.project) > MAX_PROJECT_BYTES) {
      res.status(413).json({ error: 'El proyecto supera el límite temporal de 12 MB.' });
      return;
    }

    const now = Date.now();
    const sessionId = crypto.randomUUID();
    const ownerToken = randomToken();
    const deviceToken = randomToken();
    const deviceId = crypto.randomUUID();
    const deviceName = sanitizeDeviceName(body.deviceName);
    let joinCode = generateJoinCode();
    if (redis) {
      for (;;) {
        const result = await redis.publisher.set(
          `loopa:project-sync:join-code:${joinCode.replace(/-/g, '')}`,
          sessionId,
          'EX',
          Math.ceil(SHORT_CODE_TTL_MS / 1000),
          'NX',
        );
        if (result === 'OK') break;
        joinCode = generateJoinCode();
      }
    }
    const project = structuredClone(body.project);
    const lease: ProjectSyncLease = {
      deviceId,
      deviceName,
      expiresAt: now + PROJECT_SYNC_LEASE_TTL_MS,
    };
    const session: SyncSession = {
      id: sessionId,
      ownerTokenHash: tokenHash(ownerToken),
      ownerDeviceId: deviceId,
      joinCode,
      joinCodeExpiresAt: now + SHORT_CODE_TTL_MS,
      snapshot: { project, revision: 1, updatedAt: now },
      devices: new Map([
        [
          deviceId,
          {
            id: deviceId,
            name: deviceName,
            tokenHash: tokenHash(deviceToken),
            connectedAt: now,
            lastSeenAt: now,
            connectionId: null,
            socket: null,
          },
        ],
      ]),
      lease,
      companionLink:
        body.companionLink &&
        typeof body.companionLink.sessionId === 'string' &&
        typeof body.companionLink.hostSecret === 'string' &&
        typeof body.companionLink.hostName === 'string'
          ? body.companionLink
          : null,
    };
    await saveSession(session);

    res.status(201).json({
      sessionId,
      ownerToken,
      deviceId,
      deviceToken,
      joinCode,
      joinCodeExpiresAt: session.joinCodeExpiresAt,
      snapshot: session.snapshot,
      lease,
    });
  }));

  router.post('/sessions/:sessionId/companion', sessionRoute(async (req, res) => {
    const session = await authenticateOwner(req, res);
    if (!session) return;
    const body = req.body as Partial<CompanionSessionLink> | null;
    if (
      typeof body?.sessionId !== 'string' ||
      typeof body.hostSecret !== 'string' ||
      typeof body.hostName !== 'string'
    ) {
      res.status(400).json({ error: 'La sesión Companion principal no es válida.' });
      return;
    }
    session.companionLink = {
      sessionId: body.sessionId,
      hostSecret: body.hostSecret,
      hostName: sanitizeDeviceName(body.hostName),
    };
    await saveSession(session);
    res.json({ ok: true });
  }));

  router.post('/sessions/:sessionId/join-code', sessionRoute(async (req, res) => {
    const session = await authenticateOwner(req, res);
    if (!session) return;
    const previousCode = session.joinCode;
    session.joinCode = generateJoinCode();
    session.joinCodeExpiresAt = Date.now() + SHORT_CODE_TTL_MS;
    if (redis) {
      for (;;) {
        const result = await redis.publisher.set(
          `loopa:project-sync:join-code:${session.joinCode.replace(/-/g, '')}`,
          session.id,
          'EX',
          Math.ceil(SHORT_CODE_TTL_MS / 1000),
          'NX',
        );
        if (result === 'OK') break;
        session.joinCode = generateJoinCode();
      }
      await redis.publisher.eval(
        "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
        1,
        `loopa:project-sync:join-code:${previousCode.replace(/-/g, '')}`,
        session.id,
      );
    }
    await saveSession(session);
    res.json({
      joinCode: session.joinCode,
      joinCodeExpiresAt: session.joinCodeExpiresAt,
    });
  }));

  router.delete('/sessions/:sessionId/devices/:deviceId', sessionRoute(async (req, res) => {
    const session = await authenticateOwner(req, res);
    if (!session) return;
    const device = session.devices.get(req.params.deviceId);
    if (!device || device.id === session.ownerDeviceId) {
      res.status(404).json({ error: 'Dispositivo no encontrado.' });
      return;
    }
    if (device.socket?.readyState === WebSocket.OPEN) {
      device.socket.close(4003, 'Access revoked');
    }
    if (session.lease?.deviceId === device.id) session.lease = null;
    session.devices.delete(device.id);
    await saveSession(session);
    if (redis) {
      await redis.publisher.publish(
        REDIS_CHANNEL,
        JSON.stringify({
          origin: instanceId,
          sessionId: session.id,
          type: 'revoke-device',
          deviceId: device.id,
        } satisfies ProjectSyncRedisEvent),
      );
    }
    await broadcast(session, {
      version: PROJECT_SYNC_PROTOCOL_VERSION,
      type: 'lease',
      lease: session.lease,
      devices: publicDevices(session),
    });
    res.status(204).end();
  }));

  router.delete('/sessions/:sessionId', sessionRoute(async (req, res) => {
    const session = await authenticateOwner(req, res);
    if (!session) return;
    for (const device of session.devices.values()) {
      if (device.socket?.readyState === WebSocket.OPEN) {
        device.socket.close(4003, 'Session closed');
      }
    }
    sessions.delete(session.id);
    if (redis) {
      await redis.publisher.del(
        `loopa:project-sync:session:${session.id}`,
        `loopa:project-sync:join-code:${session.joinCode.replace(/-/g, '')}`,
      );
      await redis.publisher.publish(
        REDIS_CHANNEL,
        JSON.stringify({
          origin: instanceId,
          sessionId: session.id,
          type: 'delete-session',
        } satisfies ProjectSyncRedisEvent),
      );
    }
    res.status(204).end();
  }));

  router.post('/sessions/join', asyncRoute(async (req, res) => {
    if (!(await canAttemptJoin(req))) {
      res.status(429).json({ error: 'Demasiados intentos; espera un minuto e inténtalo otra vez.' });
      return;
    }
    const body = req.body as { joinCode?: unknown; deviceName?: unknown };
    const joinCode =
      typeof body?.joinCode === 'string'
        ? body.joinCode.replace(/-/g, '').trim().toUpperCase()
        : '';
    const sessionId = redis
      ? await redis.publisher.get(`loopa:project-sync:join-code:${joinCode}`)
      : Array.from(sessions.values()).find(
          (candidate) =>
            candidate.joinCode.replace(/-/g, '') === joinCode &&
            candidate.joinCodeExpiresAt > Date.now(),
        )?.id;
    if (!sessionId) {
      res.status(404).json({ error: 'El código no existe o ya venció.' });
      return;
    }
    const joined = await withSessionLock(sessionId, async () => {
      const session = await getSession(sessionId);
      if (
        !session ||
        session.joinCode.replace(/-/g, '') !== joinCode ||
        session.joinCodeExpiresAt <= Date.now()
      ) {
        return null;
      }
      const now = Date.now();
      const deviceToken = randomToken();
      const device: DeviceRecord = {
        id: crypto.randomUUID(),
        name: sanitizeDeviceName(body.deviceName),
        tokenHash: tokenHash(deviceToken),
        connectedAt: now,
        lastSeenAt: now,
        connectionId: null,
        socket: null,
      };
      session.devices.set(device.id, device);
      await saveSession(session);
      return { session, device, deviceToken, now };
    });
    if (!joined) {
      res.status(404).json({ error: 'El código no existe o ya venció.' });
      return;
    }
    const { session, device, deviceToken, now } = joined;
    res.status(200).json({
      sessionId: session.id,
      deviceId: device.id,
      deviceToken,
      snapshot: session.snapshot,
      lease: session.lease && session.lease.expiresAt > now ? session.lease : null,
      devices: publicDevices(session),
    });
  }));

  router.post('/sessions/join-companion', asyncRoute(async (req, res) => {
    if (!(await canAttemptJoin(req))) {
      res.status(429).json({ error: 'Demasiados intentos; espera un minuto e inténtalo otra vez.' });
      return;
    }
    const body = req.body as { joinCode?: unknown };
    const joinCode =
      typeof body?.joinCode === 'string'
        ? body.joinCode.replace(/-/g, '').trim().toUpperCase()
        : '';
    const sessionId = redis
      ? await redis.publisher.get(`loopa:project-sync:join-code:${joinCode}`)
      : Array.from(sessions.values()).find(
          (candidate) =>
            candidate.joinCode.replace(/-/g, '') === joinCode &&
            candidate.joinCodeExpiresAt > Date.now(),
        )?.id;
    if (!sessionId) {
      res.status(404).json({ error: 'El código no existe o ya venció.' });
      return;
    }
    const companionLink = await withSessionLock(sessionId, async () => {
      const session = await getSession(sessionId);
      if (
        !session ||
        session.joinCode.replace(/-/g, '') !== joinCode ||
        session.joinCodeExpiresAt <= Date.now()
      ) {
        return null;
      }
      return session.companionLink ?? null;
    });
    if (!companionLink) {
      res.status(409).json({
        error: 'El dispositivo principal debe volver a abrir Sincronizar para activar Companion.',
      });
      return;
    }
    if (!options.createCompanionPairing) {
      res.status(503).json({ error: 'La conexión Companion no está disponible en este servidor.' });
      return;
    }
    const pairing = await options.createCompanionPairing(
      companionLink.sessionId,
      companionLink.hostSecret,
    );
    res.json({
      sessionId: pairing.sessionId,
      token: pairing.token,
      hostName: pairing.hostName,
    });
  }));

  router.get('/sessions/:sessionId', asyncRoute(async (req, res) => {
    const auth = await authenticateRequest(req, res);
    if (!auth) return;
    const lease =
      auth.session.lease && auth.session.lease.expiresAt > Date.now()
        ? auth.session.lease
        : null;
    res.json({
      snapshot: auth.session.snapshot,
      lease,
      devices: publicDevices(auth.session),
    });
  }));

  router.post('/sessions/:sessionId/lease', sessionRoute(async (req, res) => {
    const auth = await authenticateRequest(req, res);
    if (!auth) return;
    const { session, device } = auth;
    const now = Date.now();
    if (session.lease && session.lease.expiresAt <= now) session.lease = null;

    const takeover = req.body?.takeover === true;
    if (session.lease && session.lease.deviceId !== device.id && !takeover) {
      res.status(409).json({
        error: 'Otro dispositivo está editando este proyecto.',
        lease: session.lease,
      });
      return;
    }

    session.lease = {
      deviceId: device.id,
      deviceName: device.name,
      expiresAt: now + PROJECT_SYNC_LEASE_TTL_MS,
    };
    const message: ProjectSyncServerMessage = {
      version: PROJECT_SYNC_PROTOCOL_VERSION,
      type: 'lease',
      lease: session.lease,
      devices: publicDevices(session),
    };
    await saveSession(session);
    await broadcast(session, message);
    res.json({ lease: session.lease });
  }));

  router.delete('/sessions/:sessionId/lease', sessionRoute(async (req, res) => {
    const auth = await authenticateRequest(req, res);
    if (!auth) return;
    if (auth.session.lease?.deviceId === auth.device.id) auth.session.lease = null;
    await saveSession(auth.session);
    await broadcast(auth.session, {
      version: PROJECT_SYNC_PROTOCOL_VERSION,
      type: 'lease',
      lease: auth.session.lease,
      devices: publicDevices(auth.session),
    });
    res.status(204).end();
  }));

  router.put('/sessions/:sessionId/snapshot', sessionRoute(async (req, res) => {
    const auth = await authenticateRequest(req, res);
    if (!auth) return;
    const { session, device } = auth;
    const body = req.body as { expectedRevision?: unknown; project?: unknown };
    const now = Date.now();
    if (session.lease && session.lease.expiresAt <= now) session.lease = null;
    if (session.lease?.deviceId !== device.id) {
      res.status(423).json({
        error: 'Este dispositivo no tiene el permiso de edición vigente.',
        lease: session.lease,
      });
      return;
    }
    if (!Number.isInteger(body?.expectedRevision) || !isProjectData(body?.project)) {
      res.status(400).json({ error: 'La revisión o el proyecto enviado no son válidos.' });
      return;
    }
    if (getSnapshotSize(body.project) > MAX_PROJECT_BYTES) {
      res.status(413).json({ error: 'El proyecto supera el límite temporal de 12 MB.' });
      return;
    }
    if (body.expectedRevision !== session.snapshot.revision) {
      res.status(409).json({
        error: 'El proyecto cambió en otro dispositivo; vuelve a sincronizar antes de guardar.',
        snapshot: session.snapshot,
      });
      return;
    }

    session.snapshot = {
      project: structuredClone(body.project),
      revision: session.snapshot.revision + 1,
      updatedAt: now,
    };
    session.lease = {
      ...session.lease,
      expiresAt: now + PROJECT_SYNC_LEASE_TTL_MS,
    };
    await saveSession(session);
    const message: ProjectSyncServerMessage = {
      version: PROJECT_SYNC_PROTOCOL_VERSION,
      type: 'snapshot',
      snapshot: session.snapshot,
      originDeviceId: device.id,
    };
    await broadcast(session, message);
    res.json({ snapshot: session.snapshot });
  }));

  const handleSocketMessage = async (
    ws: WebSocket,
    raw: Buffer,
    context: { sessionId: string | null; deviceId: string | null; connectionId: string | null },
  ): Promise<void> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      send(ws, {
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'El mensaje no contiene JSON válido.',
      });
      return;
    }
    if (!isProjectSyncClientMessage(parsed)) {
      send(ws, {
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'El mensaje de sincronización no tiene un formato válido.',
      });
      return;
    }

    if (parsed.type === 'authenticate') {
      const authenticated = await withSessionLock(parsed.sessionId, async () => {
        const session = await getSession(parsed.sessionId);
        const device = session ? findDevice(session, parsed.deviceToken) : null;
        if (!session || !device) return null;
        if (device.socket && device.socket !== ws) device.socket.close(4001, 'Replaced');
        const connectionId = crypto.randomUUID();
        device.connectionId = connectionId;
        device.socket = ws;
        device.lastSeenAt = Date.now();
        await saveSession(session);
        return { session, device, connectionId };
      });
      if (!authenticated) {
        send(ws, {
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'No se pudo autorizar este dispositivo.',
        });
        ws.close(4003, 'Unauthorized');
        return;
      }
      const { session, device, connectionId } = authenticated;
      context.sessionId = session.id;
      context.deviceId = device.id;
      context.connectionId = connectionId;
      socketContexts.set(ws, { sessionId: session.id, deviceId: device.id, connectionId });
      if (redis) {
        await redis.publisher.publish(
          REDIS_CHANNEL,
          JSON.stringify({
            origin: instanceId,
            sessionId: session.id,
            type: 'replace-device',
            deviceId: device.id,
          } satisfies ProjectSyncRedisEvent),
        );
      }
      send(ws, {
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'authenticated',
        deviceId: device.id,
        snapshot: session.snapshot,
        lease: session.lease && session.lease.expiresAt > Date.now() ? session.lease : null,
        devices: publicDevices(session),
      });
      return;
    }

    const { sessionId, deviceId, connectionId } = context;
    if (!sessionId || !deviceId || !connectionId || !socketContexts.has(ws)) {
      send(ws, {
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'error',
        code: 'UNAUTHORIZED',
        message: 'Autentica el dispositivo antes de enviar cambios.',
      });
      return;
    }
    if (parsed.type !== 'snapshot') return;

    await withSessionLock(sessionId, async () => {
      const session = await getSession(sessionId);
      const device = session?.devices.get(deviceId);
      if (!session || !device || device.connectionId !== connectionId) {
        send(ws, {
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'La conexión del dispositivo ya no está autorizada.',
        });
        ws.close(4003, 'Unauthorized');
        return;
      }
      const now = Date.now();
      if (session.lease && session.lease.expiresAt <= now) session.lease = null;
      if (session.lease?.deviceId !== device.id) {
        send(ws, {
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'error',
          code: 'LEASE_REQUIRED',
          message: 'Este dispositivo no tiene el permiso de edición vigente.',
        });
        return;
      }
      if (getSnapshotSize(parsed.project) > MAX_PROJECT_BYTES) {
        send(ws, {
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'El proyecto supera el límite temporal de 12 MB.',
        });
        return;
      }
      if (parsed.expectedRevision !== session.snapshot.revision) {
        send(ws, {
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'error',
          code: 'REVISION_CONFLICT',
          message: 'El proyecto cambió en otro dispositivo; vuelve a sincronizar antes de guardar.',
        });
        send(ws, {
          version: PROJECT_SYNC_PROTOCOL_VERSION,
          type: 'snapshot',
          snapshot: session.snapshot,
          originDeviceId: session.lease?.deviceId ?? session.ownerDeviceId,
        });
        return;
      }

      session.snapshot = {
        project: structuredClone(parsed.project),
        revision: session.snapshot.revision + 1,
        updatedAt: now,
      };
      session.lease = { ...session.lease, expiresAt: now + PROJECT_SYNC_LEASE_TTL_MS };
      await saveSession(session);
      await broadcast(session, {
        version: PROJECT_SYNC_PROTOCOL_VERSION,
        type: 'snapshot',
        snapshot: session.snapshot,
        originDeviceId: device.id,
      });
    });
  };

  const attachToServer = (httpServer: HttpServer): WebSocketServer => {
    wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES });
    httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
      let pathname: string;
      try {
        pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      } catch {
        socket.destroy();
        return;
      }
      if (pathname !== '/ws/project-sync') return;
      if (stopping || !wss) {
        socket.destroy();
        return;
      }
      wss!.handleUpgrade(request, socket, head, (ws) => wss!.emit('connection', ws, request));
    });

    wss.on('connection', (ws) => {
      const context: {
        sessionId: string | null;
        deviceId: string | null;
        connectionId: string | null;
      } = {
        sessionId: null,
        deviceId: null,
        connectionId: null,
      };
      ws.on('message', (raw: Buffer) => {
        const task = handleSocketMessage(ws, raw, context);
        pendingSocketMessages.add(task);
        void task
          .catch((error) => {
            console.error('Project sync WebSocket message failed:', error);
            ws.close(1011, 'Sync unavailable');
          })
          .finally(() => pendingSocketMessages.delete(task));
      });
      ws.on('close', () => {
        const socketContext = socketContexts.get(ws);
        if (!socketContext) return;
        const session = sessions.get(socketContext.sessionId);
        const device = session?.devices.get(socketContext.deviceId);
        if (device?.socket === ws && device.connectionId === socketContext.connectionId) {
          device.socket = null;
        }
      });
    });
    return wss;
  };

  const shutdown = async (): Promise<void> => {
    stopping = true;
    const activeWss = wss;
    wss = null;
    if (activeWss) {
      const closed = Array.from(activeWss.clients, (client) =>
        new Promise<void>((resolve) => {
          if (client.readyState === WebSocket.CLOSED) {
            resolve();
            return;
          }
          client.once('close', () => resolve());
          client.close(1001, 'Server shutting down');
        }),
      );
      activeWss.close();
      await Promise.all(closed);
    }
    while (pendingSocketMessages.size > 0) {
      await Promise.all(Array.from(pendingSocketMessages));
    }
    await closeRealtimeRedis(redis);
  };

  return { router, ready, attachToServer, shutdown, getSessionCount: () => sessions.size };
}
