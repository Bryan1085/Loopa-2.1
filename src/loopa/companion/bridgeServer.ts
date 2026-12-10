import crypto from 'node:crypto';
import { networkInterfaces } from 'node:os';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import express, { Router, type Request } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  COMPANION_PROTOCOL_VERSION,
  type CommandRequestPayload,
  type CompanionDeviceInfo,
  type CompanionEnvelope,
  type CompanionProjectSnapshot,
  type ConnectionErrorPayload,
  createCompanionEnvelope,
  createCompanionMessageId,
  type PairingHandshakePayload,
  parseCompanionEnvelope,
  sanitizeDeviceName,
  validateCommandAction,
} from './protocol.ts';
import {
  closeRealtimeRedis,
  createRealtimeRedis,
  type RealtimeRedis,
} from '../server/realtimeRedis.ts';

const PAIRING_TTL_MS = 5 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const MAX_RECENT_MESSAGES = 500;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const REDIS_CHANNEL = 'loopa:companion:events';

interface SerializedBridgeSession {
  sessionId: string;
  hostSecret: string;
  hostName: string;
  createdAt: number;
  hostConnected: boolean;
  hostConnectionId: string | null;
  lastSnapshot: CompanionProjectSnapshot | null;
  companions: Array<[
    string,
    {
      device: CompanionDeviceInfo;
      deviceToken: string;
      connectionId: string;
    },
  ]>;
  recentMessageIds: string[];
}

interface CompanionRedisEvent {
  origin: string;
  sessionId: string;
  audience: 'host' | 'companions';
  deviceId?: string;
  envelope: CompanionEnvelope;
}

interface PairingTokenRecord {
  token: string;
  shortCode: string;
  sessionId: string;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
}

interface DeviceTokenRecord {
  deviceToken: string;
  deviceId: string;
  sessionId: string;
  createdAt: number;
}

interface ConnectedCompanionRecord {
  device: CompanionDeviceInfo;
  socket: WebSocket | null;
  deviceToken: string;
  connectionId: string;
}

interface BridgeSession {
  sessionId: string;
  hostSecret: string;
  hostName: string;
  createdAt: number;
  hostSocket: WebSocket | null;
  hostConnected: boolean;
  hostConnectionId: string | null;
  lastSnapshot: CompanionProjectSnapshot | null;
  companions: Map<string, ConnectedCompanionRecord>;
  recentMessageIds: string[];
  recentMessageSet: Set<string>;
}

interface SocketContext {
  role: 'host' | 'companion';
  sessionId: string;
  connectionId: string;
  deviceId?: string;
  isAlive: boolean;
}

export interface CompanionBridgeRuntime {
  router: Router;
  ready: Promise<void>;
  attachToServer: (httpServer: HttpServer) => WebSocketServer;
  shutdown: () => Promise<void>;
  getSessionCount: () => number;
  createPairingForSession: (
    sessionId: string,
    hostSecret: string,
  ) => Promise<{ sessionId: string; token: string; hostName: string }>;
}

function generateCryptoToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function generateShortCode(length = 6): string {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += SHORT_CODE_ALPHABET[bytes[i] % SHORT_CODE_ALPHABET.length];
  }
  return code;
}

function safeEqualSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function resolveCompanionOrigin(
  requestOrigin: string,
  lanAddress: string | null,
): string | null {
  const origin = new URL(requestOrigin);
  const hostname = origin.hostname.toLowerCase();
  const isLoopback =
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname);

  if (!isLoopback) return origin.origin;
  if (!lanAddress) return null;

  origin.hostname = lanAddress;
  return origin.origin;
}

function getLanIpv4Address(): string | null {
  const addresses = Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter(
      (entry) =>
        !entry.internal &&
        entry.family === 'IPv4' &&
        !entry.address.startsWith('169.254.'),
    )
    .map((entry) => entry.address);
  const privateAddressRank = (address: string) => {
    if (address.startsWith('192.168.')) return 0;
    if (/^10\./.test(address)) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
    return 3;
  };
  const privateAddresses = addresses
    .filter(
      (address) =>
        address.startsWith('192.168.') ||
        /^10\./.test(address) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(address),
    )
    .sort((a, b) => privateAddressRank(a) - privateAddressRank(b));

  return privateAddresses[0] ?? addresses[0] ?? null;
}

function getPairingOrigin(req: Request): string | null {
  const host = req.get('host');
  if (!host) return null;
  const forwardedProtocol = req
    .get('x-forwarded-proto')
    ?.split(',')[0]
    .trim();
  const protocol =
    forwardedProtocol === 'https' || forwardedProtocol === 'http'
      ? forwardedProtocol
      : req.protocol;
  const requestOrigin = `${protocol}://${host}`;
  let isLoopback = false;
  try {
    const hostname = new URL(requestOrigin).hostname.toLowerCase();
    isLoopback =
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === '[::1]' ||
      /^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch {
    return null;
  }

  return resolveCompanionOrigin(
    requestOrigin,
    isLoopback ? getLanIpv4Address() : null,
  );
}

function buildPairingUrl(
  req: Request,
  sessionId: string,
  token: string,
  hostName: string,
): string | null {
  const origin = getPairingOrigin(req);
  if (!origin) return null;
  const url = new URL('/companion', origin);
  url.searchParams.set('session', sessionId);
  url.searchParams.set('token', token);
  url.searchParams.set('host', hostName);
  return url.toString();
}

export function createCompanionBridgeServer(): CompanionBridgeRuntime {
  const sessions = new Map<string, BridgeSession>();
  const pairingTokens = new Map<string, PairingTokenRecord>();
  const shortCodeIndex = new Map<string, string>();
  const deviceTokens = new Map<string, DeviceTokenRecord>();
  const socketContexts = new WeakMap<WebSocket, SocketContext>();
  const shortCodeAttempts = new Map<string, { count: number; resetAt: number }>();
  const redis = createRealtimeRedis();
  const instanceId = crypto.randomUUID();

  let wss: WebSocketServer | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  const pendingDisconnects = new Set<Promise<void>>();

  const serializeSession = (session: BridgeSession): SerializedBridgeSession => ({
    sessionId: session.sessionId,
    hostSecret: session.hostSecret,
    hostName: session.hostName,
    createdAt: session.createdAt,
    hostConnected:
      session.hostConnected ||
      Boolean(session.hostSocket && session.hostSocket.readyState === WebSocket.OPEN),
    hostConnectionId: session.hostConnectionId,
    lastSnapshot: session.lastSnapshot,
    companions: Array.from(session.companions.entries()).map(([deviceId, entry]) => [
      deviceId,
      {
        device: entry.device,
        deviceToken: entry.deviceToken,
        connectionId: entry.connectionId,
      },
    ]),
    recentMessageIds: session.recentMessageIds,
  });

  const hydrateSession = (raw: SerializedBridgeSession): BridgeSession => {
    const cached = sessions.get(raw.sessionId);
    const companions = new Map<string, ConnectedCompanionRecord>();
    for (const [deviceId, entry] of raw.companions) {
      companions.set(deviceId, {
        ...entry,
        socket:
          cached?.companions.get(deviceId)?.connectionId === entry.connectionId
            ? cached.companions.get(deviceId)?.socket ?? null
            : null,
      });
    }
    return {
      ...raw,
      hostSocket:
        cached?.hostConnectionId === raw.hostConnectionId ? cached.hostSocket : null,
      hostConnected:
        raw.hostConnected ||
        Boolean(cached?.hostSocket && cached.hostSocket.readyState === WebSocket.OPEN),
      companions,
      recentMessageSet: new Set(raw.recentMessageIds),
    };
  };

  const loadSession = async (sessionId: string): Promise<BridgeSession | null> => {
    if (!redis) return sessions.get(sessionId) ?? null;
    const raw = await redis.publisher.get(`loopa:companion:session:${sessionId}`);
    if (typeof raw !== 'string') {
      sessions.delete(sessionId);
      return null;
    }
    const session = hydrateSession(JSON.parse(raw) as SerializedBridgeSession);
    sessions.set(sessionId, session);
    return session;
  };

  const saveSession = async (session: BridgeSession): Promise<void> => {
    sessions.set(session.sessionId, session);
    if (!redis) return;
    const serialized = serializeSession(session);
    await redis.publisher.set(
      `loopa:companion:session:${session.sessionId}`,
      JSON.stringify(serialized),
      'EX',
      SESSION_TTL_SECONDS,
    );
    await redis.publisher.publish(
      REDIS_CHANNEL,
      JSON.stringify({ type: 'state', origin: instanceId, session: serialized }),
    );
  };

  const pendingSessionSaves = new Map<string, ReturnType<typeof setTimeout>>();
  const lastSessionSaveAt = new Map<string, number>();
  const scheduleSessionSave = (session: BridgeSession): void => {
    const now = Date.now();
    const elapsed = now - (lastSessionSaveAt.get(session.sessionId) ?? 0);
    if (elapsed >= 250) {
      lastSessionSaveAt.set(session.sessionId, now);
      void saveSession(session).catch((error) => {
        console.error('Companion session persistence failed:', error);
      });
      return;
    }

    if (pendingSessionSaves.has(session.sessionId)) return;
    const timer = setTimeout(() => {
      pendingSessionSaves.delete(session.sessionId);
      lastSessionSaveAt.set(session.sessionId, Date.now());
      void saveSession(session).catch((error) => {
        console.error('Companion session persistence failed:', error);
      });
    }, Math.max(0, 250 - elapsed));
    pendingSessionSaves.set(session.sessionId, timer);
  };

  const publishEnvelope = async (
    session: BridgeSession,
    audience: CompanionRedisEvent['audience'],
    envelope: CompanionEnvelope,
    deviceId?: string,
  ): Promise<void> => {
    if (!redis) return;
    await redis.publisher.publish(
      REDIS_CHANNEL,
      JSON.stringify({
        type: 'envelope',
        origin: instanceId,
        sessionId: session.sessionId,
        audience,
        deviceId,
        envelope,
      }),
    );
  };

  const ready = redis
    ? redis.subscriber.subscribe(REDIS_CHANNEL).then(() => {
        redis.subscriber.on('message', (_channel, raw) => {
          try {
            const event = JSON.parse(raw) as
              | { type: 'state'; origin: string; session: SerializedBridgeSession }
              | ({ type: 'envelope' } & CompanionRedisEvent);
            if (event.origin === instanceId) return;
            if (event.type === 'state') {
              sessions.set(event.session.sessionId, hydrateSession(event.session));
              return;
            }
            void (async () => {
              const session =
                sessions.get(event.sessionId) ?? (await loadSession(event.sessionId));
              if (!session) return;
              if (event.audience === 'host') {
                if (event.deviceId) {
                  sendEnvelope(session.companions.get(event.deviceId)?.socket, event.envelope);
                } else {
                  sendEnvelope(session.hostSocket, event.envelope);
                }
                return;
              }
              for (const [deviceId, entry] of session.companions) {
                if (!event.deviceId || deviceId !== event.deviceId) {
                  sendEnvelope(entry.socket, event.envelope);
                }
              }
            })().catch((error) => {
              console.error('Companion event relay failed:', error);
            });
          } catch (error) {
            console.error('Invalid Companion Redis event:', error);
          }
        });
      })
    : Promise.resolve();

  const pruneExpiredTokens = () => {
    const now = Date.now();
    for (const [token, rec] of pairingTokens.entries()) {
      if (rec.consumed || rec.expiresAt <= now) {
        pairingTokens.delete(token);
        if (shortCodeIndex.get(rec.shortCode) === token) {
          shortCodeIndex.delete(rec.shortCode);
        }
      }
    }
  };

  const issuePairingTokenForSession = async (
    session: BridgeSession,
  ): Promise<PairingTokenRecord> => {
    pruneExpiredTokens();
    const token = generateCryptoToken(24);
    let shortCode = generateShortCode(6);
    while (
      shortCodeIndex.has(shortCode) ||
      (redis &&
        !(await redis.publisher.set(
          `loopa:companion:code:${shortCode}`,
          token,
          'EX',
          Math.ceil(PAIRING_TTL_MS / 1000),
          'NX',
        )))
    ) {
      shortCode = generateShortCode(6);
    }
    const now = Date.now();
    const record: PairingTokenRecord = {
      token,
      shortCode,
      sessionId: session.sessionId,
      createdAt: now,
      expiresAt: now + PAIRING_TTL_MS,
      consumed: false,
    };
    pairingTokens.set(token, record);
    shortCodeIndex.set(shortCode, token);
    if (redis) {
      await redis.publisher.set(
        `loopa:companion:pairing:${token}`,
        JSON.stringify(record),
        'EX',
        Math.ceil(PAIRING_TTL_MS / 1000),
      );
      await redis.publisher.sadd(
        `loopa:companion:session-pairings:${session.sessionId}`,
        token,
      );
      await redis.publisher.expire(
        `loopa:companion:session-pairings:${session.sessionId}`,
        SESSION_TTL_SECONDS,
      );
    }
    return record;
  };

  const createPairingForSession = async (
    sessionId: string,
    hostSecret: string,
  ): Promise<{ sessionId: string; token: string; hostName: string }> => {
    const session = await loadSession(sessionId);
    if (!session || !safeEqualSecret(session.hostSecret, hostSecret)) {
      throw new Error('La sesión Companion principal no está disponible.');
    }
    const pairing = await issuePairingTokenForSession(session);
    return {
      sessionId: session.sessionId,
      token: pairing.token,
      hostName: session.hostName,
    };
  };

  const getPairingRecord = async (token: string): Promise<PairingTokenRecord | null> => {
    if (!redis) return pairingTokens.get(token) ?? null;
    const raw = await redis.publisher.get(`loopa:companion:pairing:${token}`);
    return typeof raw === 'string' ? (JSON.parse(raw) as PairingTokenRecord) : null;
  };

  const getPairingTokenForCode = async (shortCode: string): Promise<string | null> => {
    if (!redis) return shortCodeIndex.get(shortCode) ?? null;
    const token = await redis.publisher.get(`loopa:companion:code:${shortCode}`);
    return typeof token === 'string' ? token : null;
  };

  const consumePairingRecord = async (
    token: string,
    shortCode: string,
  ): Promise<PairingTokenRecord | null> => {
    if (!redis) {
      const record = pairingTokens.get(token);
      if (!record) return null;
      pairingTokens.delete(token);
      shortCodeIndex.delete(shortCode);
      return record;
    }
    const result = await redis.publisher.eval(
      "local raw = redis.call('GET', KEYS[1]); if not raw then return nil end; redis.call('DEL', KEYS[1]); redis.call('DEL', KEYS[2]); redis.call('SREM', KEYS[3], ARGV[1]); return raw",
      3,
      `loopa:companion:pairing:${token}`,
      `loopa:companion:code:${shortCode}`,
      `loopa:companion:session-pairings:${(await getPairingRecord(token))?.sessionId ?? ''}`,
      token,
    );
    return typeof result === 'string' ? (JSON.parse(result) as PairingTokenRecord) : null;
  };

  const deletePairingTokensForSession = async (sessionId: string): Promise<void> => {
    if (!redis) {
      for (const [token, record] of pairingTokens) {
        if (record.sessionId !== sessionId) continue;
        pairingTokens.delete(token);
        shortCodeIndex.delete(record.shortCode);
      }
      return;
    }
    const indexKey = `loopa:companion:session-pairings:${sessionId}`;
    const tokens = await redis.publisher.smembers(indexKey);
    for (const token of tokens) {
      const record = await getPairingRecord(token);
      await redis.publisher.del(`loopa:companion:pairing:${token}`);
      if (record) {
        await redis.publisher.del(`loopa:companion:code:${record.shortCode}`);
      }
    }
    await redis.publisher.del(indexKey);
  };

  const getDeviceTokenRecord = async (token: string): Promise<DeviceTokenRecord | null> => {
    if (!redis) return deviceTokens.get(token) ?? null;
    const raw = await redis.publisher.get(`loopa:companion:device:${token}`);
    return typeof raw === 'string' ? (JSON.parse(raw) as DeviceTokenRecord) : null;
  };

  const saveDeviceTokenRecord = async (record: DeviceTokenRecord): Promise<void> => {
    deviceTokens.set(record.deviceToken, record);
    if (!redis) return;
    await redis.publisher.set(
      `loopa:companion:device:${record.deviceToken}`,
      JSON.stringify(record),
      'EX',
      SESSION_TTL_SECONDS,
    );
  };

  const deleteDeviceTokenRecord = async (token: string): Promise<void> => {
    deviceTokens.delete(token);
    if (redis) await redis.publisher.del(`loopa:companion:device:${token}`);
  };

  const getPublicDevices = (session: BridgeSession): CompanionDeviceInfo[] =>
    Array.from(session.companions.values()).map((entry) => ({ ...entry.device }));

  function sendEnvelope(socket: WebSocket | null | undefined, envelope: CompanionEnvelope) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(envelope));
  }

  const sendConnectionError = (
    socket: WebSocket,
    sessionId: string,
    payload: ConnectionErrorPayload,
  ) => {
    sendEnvelope(socket, createCompanionEnvelope('CONNECTION_ERROR', sessionId, payload));
  };

  const recordMessageId = (session: BridgeSession, messageId: string): boolean => {
    if (session.recentMessageSet.has(messageId)) {
      return false;
    }
    session.recentMessageSet.add(messageId);
    session.recentMessageIds.push(messageId);
    if (session.recentMessageIds.length > MAX_RECENT_MESSAGES) {
      const oldest = session.recentMessageIds.shift();
      if (oldest) {
        session.recentMessageSet.delete(oldest);
      }
    }
    return true;
  };

  const sendToHost = async (session: BridgeSession, envelope: CompanionEnvelope) => {
    sendEnvelope(session.hostSocket, envelope);
    if (session.hostConnected) await publishEnvelope(session, 'host', envelope);
  };

  const broadcastToCompanions = async (
    session: BridgeSession,
    envelope: CompanionEnvelope,
    excludeDeviceId?: string,
  ): Promise<void> => {
    for (const [devId, entry] of session.companions.entries()) {
      if (excludeDeviceId && devId === excludeDeviceId) continue;
      sendEnvelope(entry.socket, envelope);
    }
    await publishEnvelope(session, 'companions', envelope, excludeDeviceId);
  };

  const disconnectCompanionEntry = async (
    session: BridgeSession,
    deviceId: string,
    reason: string,
    revokeDeviceToken = false,
  ): Promise<void> => {
    const entry = session.companions.get(deviceId);
    if (!entry) return;

    if (revokeDeviceToken) {
      await deleteDeviceTokenRecord(entry.deviceToken);
      session.companions.delete(deviceId);
    } else {
      entry.device.status = 'disconnected';
      entry.device.lastSeenAt = Date.now();
    }
    await saveSession(session);

    const sock = entry.socket;
    entry.socket = null;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sendConnectionError(sock, session.sessionId, {
        code: 'UNAUTHORIZED',
        message: reason,
      });
      sock.close(4001, reason);
    }

    const payload = {
      deviceId,
      reason,
      devices: getPublicDevices(session),
    };
    const env = createCompanionEnvelope('DEVICE_DISCONNECTED', session.sessionId, payload);
    await sendToHost(session, env);
    await broadcastToCompanions(session, env);
  };

  const router = Router();
  router.use(express.json({ limit: '64kb' }));
  const asyncRoute = (
    handler: (req: Request, res: express.Response) => Promise<void>,
  ) => (req: Request, res: express.Response, next: express.NextFunction) => {
    void handler(req, res).catch(next);
  };

  router.get('/health', (_req, res) => {
    pruneExpiredTokens();
    res.json({
      ok: true,
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      activeSessions: sessions.size,
    });
  });

  router.post('/pairing', asyncRoute(async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      sessionId?: unknown;
      hostName?: unknown;
    };
    const requestedSessionId =
      typeof body.sessionId === 'string' && body.sessionId.trim()
        ? body.sessionId.trim()
        : null;
    const hostName = sanitizeDeviceName(body.hostName, 'LOOPA 2.1 Desktop');
    const providedSecret =
      typeof req.headers['x-loopa-host-secret'] === 'string'
        ? req.headers['x-loopa-host-secret']
        : '';

    if (requestedSessionId) {
      const existing = await loadSession(requestedSessionId);
      if (!existing) {
        res.status(404).json({ error: 'Sesión no encontrada.' });
        return;
      }
      if (!providedSecret || !safeEqualSecret(existing.hostSecret, providedSecret)) {
        res.status(403).json({ error: 'No autorizado para regenerar el emparejamiento.' });
        return;
      }
      existing.hostName = hostName;
      await saveSession(existing);
      const pairing = await issuePairingTokenForSession(existing);
      res.json({
        sessionId: existing.sessionId,
        hostName: existing.hostName,
        token: pairing.token,
        shortCode: pairing.shortCode,
        expiresAt: pairing.expiresAt,
        pairingUrl: buildPairingUrl(
          req,
          existing.sessionId,
          pairing.token,
          existing.hostName,
        ),
      });
      return;
    }

    const sessionId = `loopa-${crypto.randomBytes(8).toString('hex')}`;
    const hostSecret = generateCryptoToken(24);
    const session: BridgeSession = {
      sessionId,
      hostSecret,
      hostName,
      createdAt: Date.now(),
      hostSocket: null,
      hostConnected: false,
      hostConnectionId: null,
      lastSnapshot: null,
      companions: new Map(),
      recentMessageIds: [],
      recentMessageSet: new Set(),
    };
    await saveSession(session);
    const pairing = await issuePairingTokenForSession(session);
    res.status(201).json({
      sessionId,
      hostSecret,
      hostName: session.hostName,
      token: pairing.token,
      shortCode: pairing.shortCode,
      expiresAt: pairing.expiresAt,
      pairingUrl: buildPairingUrl(
        req,
        session.sessionId,
        pairing.token,
        session.hostName,
      ),
    });
  }));

  router.post('/resolve-code', asyncRoute(async (req, res) => {
    pruneExpiredTokens();
    const clientIp = req.ip || 'local';
    const now = Date.now();
    const attemptState = shortCodeAttempts.get(clientIp);
    let attempts = 0;
    if (redis) {
      const key = `loopa:companion:resolve-attempts:${clientIp}`;
      attempts = await redis.publisher.incr(key);
      if (attempts === 1) await redis.publisher.expire(key, 60);
    } else if (attemptState && attemptState.resetAt > now) {
      attempts = attemptState.count + 1;
      shortCodeAttempts.set(clientIp, { ...attemptState, count: attempts });
    } else {
      attempts = 1;
      shortCodeAttempts.set(clientIp, { count: attempts, resetAt: now + 60_000 });
    }
    if (attempts > 20) {
      res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
      return;
    }

    const rawCode =
      req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).shortCode === 'string'
        ? (req.body as Record<string, string>).shortCode.trim().toUpperCase()
        : '';
    if (!rawCode || rawCode.length < 4 || rawCode.length > 12) {
      res.status(400).json({ error: 'Código de emparejamiento inválido.' });
      return;
    }
    const tokenKey = await getPairingTokenForCode(rawCode);
    const record = tokenKey ? await getPairingRecord(tokenKey) : null;
    if (!record || record.consumed || record.expiresAt <= now) {
      res.status(404).json({ error: 'Código inválido o caducado.' });
      return;
    }
    const session = await loadSession(record.sessionId);
    if (!session) {
      res.status(404).json({ error: 'La sesión principal ya no está disponible.' });
      return;
    }
    res.json({
      sessionId: session.sessionId,
      token: record.token,
      hostName: session.hostName,
      expiresAt: record.expiresAt,
    });
  }));

  router.get('/sessions/:sessionId/devices', asyncRoute(async (req, res) => {
    const session = await loadSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Sesión no encontrada.' });
      return;
    }
    const providedSecret =
      typeof req.headers['x-loopa-host-secret'] === 'string'
        ? req.headers['x-loopa-host-secret']
        : '';
    if (!providedSecret || !safeEqualSecret(session.hostSecret, providedSecret)) {
      res.status(403).json({ error: 'Credencial de sesión inválida.' });
      return;
    }
    res.json({
      sessionId: session.sessionId,
      hostConnected:
        session.hostConnected ||
        Boolean(session.hostSocket && session.hostSocket.readyState === WebSocket.OPEN),
      devices: getPublicDevices(session),
    });
  }));

  router.post('/sessions/:sessionId/disconnect', asyncRoute(async (req, res) => {
    const session = await loadSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Sesión no encontrada.' });
      return;
    }
    const providedSecret =
      typeof req.headers['x-loopa-host-secret'] === 'string'
        ? req.headers['x-loopa-host-secret']
        : '';
    if (!providedSecret || !safeEqualSecret(session.hostSecret, providedSecret)) {
      res.status(403).json({ error: 'Credencial de sesión inválida.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      deviceId?: unknown;
      revokeAll?: unknown;
    };

    if (body.revokeAll === true) {
      await deletePairingTokensForSession(session.sessionId);
      for (const deviceId of Array.from(session.companions.keys())) {
        await disconnectCompanionEntry(session, deviceId, 'Sesión revocada desde LOOPA 2.1.', true);
      }
      res.json({ ok: true, devices: [] });
      return;
    }

    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    if (!deviceId || !session.companions.has(deviceId)) {
      res.status(404).json({ error: 'Dispositivo no encontrado en la sesión.' });
      return;
    }

    await disconnectCompanionEntry(session, deviceId, 'Desconectado desde LOOPA 2.1.', true);
    res.json({ ok: true, devices: getPublicDevices(session) });
  }));

  const handlePairingHandshake = async (
    ws: WebSocket,
    envelope: CompanionEnvelope<'DEVICE_PAIRING', PairingHandshakePayload>,
  ): Promise<void> => {
    const payload = envelope.payload;
    if (!payload || typeof payload !== 'object') {
      sendConnectionError(ws, envelope.sessionId, {
        code: 'INVALID_MESSAGE',
        message: 'Solicitud de emparejamiento inválida.',
      });
      ws.close(4000, 'Invalid pairing payload');
      return;
    }

    const session = await loadSession(payload.sessionId || envelope.sessionId);
    if (!session) {
      sendConnectionError(ws, envelope.sessionId, {
        code: 'SESSION_NOT_FOUND',
        message: 'La sesión de LOOPA 2.1 no existe o ha expirado.',
      });
      ws.close(4004, 'Session not found');
      return;
    }

    if (payload.role === 'host') {
      const secret = typeof payload.hostSecret === 'string' ? payload.hostSecret : '';
      if (!secret || !safeEqualSecret(session.hostSecret, secret)) {
        sendConnectionError(ws, session.sessionId, {
          code: 'UNAUTHORIZED',
          message: 'Secreto de sesión host inválido.',
        });
        ws.close(4003, 'Unauthorized host');
        return;
      }
      if (session.hostSocket && session.hostSocket !== ws && session.hostSocket.readyState === WebSocket.OPEN) {
        session.hostSocket.close(1000, 'Replaced by new host connection');
      }
      const connectionId = crypto.randomUUID();
      session.hostSocket = ws;
      session.hostConnected = true;
      session.hostConnectionId = connectionId;
      await saveSession(session);
      socketContexts.set(ws, {
        role: 'host',
        sessionId: session.sessionId,
        connectionId,
        isAlive: true,
      });

      sendEnvelope(
        ws,
        createCompanionEnvelope('DEVICE_CONNECTED', session.sessionId, {
          device: {
            deviceId: 'host',
            name: session.hostName,
            platform: 'LOOPA 2.1 Host',
            connectedAt: session.createdAt,
            lastSeenAt: Date.now(),
            status: 'connected',
          },
          devices: getPublicDevices(session),
          hostName: session.hostName,
        }),
      );
      return;
    }

    // Companion pairing via single-use pairing token OR existing bound deviceToken
    let deviceId =
      typeof payload.deviceId === 'string' && payload.deviceId.trim()
        ? payload.deviceId.trim().slice(0, 64)
        : `mob-${crypto.randomBytes(6).toString('hex')}`;
    let issuedDeviceToken: string | null = null;
    const now = Date.now();

    if (typeof payload.deviceToken === 'string' && payload.deviceToken.trim()) {
      const dtRec = await getDeviceTokenRecord(payload.deviceToken.trim());
      if (!dtRec || dtRec.sessionId !== session.sessionId) {
        sendConnectionError(ws, session.sessionId, {
          code: 'INVALID_TOKEN',
          message: 'La autorización previa ya no es válida. Vuelve a escanear el código QR.',
        });
        ws.close(4003, 'Invalid device token');
        return;
      }
      deviceId = dtRec.deviceId;
      issuedDeviceToken = dtRec.deviceToken;
    } else {
      pruneExpiredTokens();
      const rawToken = typeof payload.token === 'string' ? payload.token.trim() : '';
      const tokenRecord = rawToken ? await getPairingRecord(rawToken) : null;
      if (!tokenRecord || tokenRecord.sessionId !== session.sessionId) {
        sendConnectionError(ws, session.sessionId, {
          code: 'INVALID_TOKEN',
          message: 'Token de emparejamiento inválido o ya utilizado.',
        });
        ws.close(4003, 'Invalid pairing token');
        return;
      }
      if (tokenRecord.consumed) {
        sendConnectionError(ws, session.sessionId, {
          code: 'INVALID_TOKEN',
          message: 'Este código QR ya fue utilizado. Genera uno nuevo.',
        });
        ws.close(4003, 'Pairing token already consumed');
        return;
      }
      if (tokenRecord.expiresAt <= now) {
        pairingTokens.delete(rawToken);
        if (redis) {
          await redis.publisher.del(
            `loopa:companion:pairing:${rawToken}`,
            `loopa:companion:code:${tokenRecord.shortCode}`,
          );
        }
        sendConnectionError(ws, session.sessionId, {
          code: 'TOKEN_EXPIRED',
          message: 'El código QR ha expirado. Genera un nuevo código en LOOPA.',
        });
        ws.close(4003, 'Pairing token expired');
        return;
      }

      // Single-use token consumption
      const consumedRecord = await consumePairingRecord(rawToken, tokenRecord.shortCode);
      if (!consumedRecord) {
        sendConnectionError(ws, session.sessionId, {
          code: 'INVALID_TOKEN',
          message: 'Este código QR ya fue utilizado. Genera uno nuevo.',
        });
        ws.close(4003, 'Pairing token already consumed');
        return;
      }
      pairingTokens.delete(rawToken);
      if (shortCodeIndex.get(tokenRecord.shortCode) === rawToken) {
        shortCodeIndex.delete(tokenRecord.shortCode);
      }

      issuedDeviceToken = generateCryptoToken(24);
      await saveDeviceTokenRecord({
        deviceToken: issuedDeviceToken,
        deviceId,
        sessionId: session.sessionId,
        createdAt: now,
      });
    }
    if (!issuedDeviceToken) {
      throw new Error('No se pudo emitir el token del dispositivo Companion.');
    }

    const prevEntry = session.companions.get(deviceId);
    if (prevEntry?.socket && prevEntry.socket !== ws && prevEntry.socket.readyState === WebSocket.OPEN) {
      prevEntry.socket.close(1000, 'Reconnected');
    }

    const deviceInfo: CompanionDeviceInfo = {
      deviceId,
      name: sanitizeDeviceName(payload.deviceName, prevEntry?.device.name ?? 'LOOPA Companion'),
      platform: sanitizeDeviceName(payload.platform, prevEntry?.device.platform ?? 'Móvil'),
      connectedAt: prevEntry?.device.connectedAt ?? now,
      lastSeenAt: now,
      status: 'connected',
    };
    const connectionId = crypto.randomUUID();

    session.companions.set(deviceId, {
      device: deviceInfo,
      socket: ws,
      deviceToken: issuedDeviceToken,
      connectionId,
    });
    await saveSession(session);
    socketContexts.set(ws, {
      role: 'companion',
      sessionId: session.sessionId,
      connectionId,
      deviceId,
      isAlive: true,
    });

    const devicesSnapshot = getPublicDevices(session);
    // Acknowledge to the connecting companion (including reconnect deviceToken)
    sendEnvelope(
      ws,
      createCompanionEnvelope('DEVICE_CONNECTED', session.sessionId, {
        device: deviceInfo,
        devices: devicesSnapshot,
        deviceToken: issuedDeviceToken,
        hostName: session.hostName,
      }),
    );

    // Notify host and sibling companions
    const publicAnnouncement = createCompanionEnvelope('DEVICE_CONNECTED', session.sessionId, {
      device: deviceInfo,
      devices: devicesSnapshot,
      hostName: session.hostName,
    });
    await sendToHost(session, publicAnnouncement);
    await broadcastToCompanions(session, publicAnnouncement, deviceId);

    // Immediately push latest authoritative snapshot if available
    if (session.lastSnapshot) {
      sendEnvelope(
        ws,
        createCompanionEnvelope('STATE_RESYNC', session.sessionId, session.lastSnapshot),
      );
    }
  };

  const handleAuthenticatedMessage = async (
    ws: WebSocket,
    ctx: SocketContext,
    envelope: CompanionEnvelope,
  ): Promise<void> => {
    const cachedSession = sessions.get(ctx.sessionId);
    const isCachedConnection =
      ctx.role === 'host'
        ? cachedSession?.hostSocket === ws &&
          cachedSession.hostConnectionId === ctx.connectionId
        : Boolean(
            ctx.deviceId &&
              cachedSession?.companions.get(ctx.deviceId)?.socket === ws &&
              cachedSession.companions.get(ctx.deviceId)?.connectionId === ctx.connectionId,
          );
    const session = isCachedConnection
      ? cachedSession
      : await loadSession(ctx.sessionId);
    if (!session) {
      sendConnectionError(ws, ctx.sessionId, {
        code: 'SESSION_NOT_FOUND',
        message: 'La sesión finalizó.',
      });
      ws.close(4004, 'Session closed');
      return;
    }

    const activeConnection =
      ctx.role === 'host'
        ? session.hostConnectionId === ctx.connectionId
        : Boolean(
            ctx.deviceId &&
              session.companions.get(ctx.deviceId)?.connectionId === ctx.connectionId,
          );
    if (!activeConnection) {
      sendConnectionError(ws, ctx.sessionId, {
        code: 'UNAUTHORIZED',
        message: 'Esta conexión fue reemplazada por otra.',
      });
      ws.close(4003, 'Connection replaced');
      return;
    }

    if (envelope.sessionId !== ctx.sessionId) {
      sendConnectionError(ws, ctx.sessionId, {
        code: 'UNAUTHORIZED',
        message: 'Identificador de sesión incompatible.',
      });
      return;
    }

    if (!recordMessageId(session, envelope.messageId)) {
      return; // Duplicate messageId suppressed
    }

    if (ctx.role === 'host') {
      if (envelope.type === 'PROJECT_STATE') {
        if (envelope.payload && typeof envelope.payload === 'object') {
          session.lastSnapshot = envelope.payload as CompanionProjectSnapshot;
        }
        await broadcastToCompanions(session, envelope);
        scheduleSessionSave(session);
        return;
      }

      if (envelope.type === 'STATE_RESYNC') {
        if (envelope.payload && typeof envelope.payload === 'object') {
          session.lastSnapshot = envelope.payload as CompanionProjectSnapshot;
        }
        await saveSession(session);
        await broadcastToCompanions(session, envelope);
        return;
      }

      if (
        envelope.type === 'OBJECT_LIST_UPDATED' ||
        envelope.type === 'OBJECT_SELECTED' ||
        envelope.type === 'OBJECT_UPDATED' ||
        envelope.type === 'TOOL_CHANGED' ||
        envelope.type === 'TRANSFORM_UPDATED' ||
        envelope.type === 'MODIFIER_UPDATED' ||
        envelope.type === 'COMMAND_RESULT'
      ) {
        await saveSession(session);
        await broadcastToCompanions(session, envelope);
        return;
      }
      await saveSession(session);
      return;
    }

    // Companion-originated message
    if (ctx.deviceId) {
      const comp = session.companions.get(ctx.deviceId);
      if (comp) {
        comp.device.lastSeenAt = Date.now();
      }
    }
    await saveSession(session);

    if (envelope.type === 'STATE_RESYNC') {
      if (session.lastSnapshot) {
        sendEnvelope(
          ws,
          createCompanionEnvelope('STATE_RESYNC', session.sessionId, session.lastSnapshot),
        );
      } else if (session.hostConnected) {
        await sendToHost(
          session,
          createCompanionEnvelope('COMMAND_REQUEST', session.sessionId, {
            commandId: createCompanionMessageId('resync'),
            deviceId: ctx.deviceId ?? 'companion',
            action: { type: 'RESYNC_REQUEST' },
          }),
        );
      }
      return;
    }

    if (envelope.type === 'COMMAND_REQUEST') {
      const payload = envelope.payload as Partial<CommandRequestPayload> | null;
      const commandId =
        payload && typeof payload.commandId === 'string' && payload.commandId.trim()
          ? payload.commandId.trim()
          : envelope.messageId;
      const validation = validateCommandAction(payload?.action);
      if (!validation.ok) {
        sendEnvelope(
          ws,
          createCompanionEnvelope('COMMAND_RESULT', session.sessionId, {
            commandId,
            ok: false,
            actionType: (payload?.action as { type?: string } | undefined)?.type ?? 'UNKNOWN',
            error: validation.error,
          }),
        );
        return;
      }

      if (!session.hostConnected) {
        sendEnvelope(
          ws,
          createCompanionEnvelope('COMMAND_RESULT', session.sessionId, {
            commandId,
            ok: false,
            actionType: validation.action.type,
            error: 'LOOPA 2.1 no está conectado en este momento.',
          }),
        );
        return;
      }

      await sendToHost(
        session,
        createCompanionEnvelope(
          'COMMAND_REQUEST',
          session.sessionId,
          {
            commandId,
            deviceId: ctx.deviceId ?? 'companion',
            action: validation.action,
          },
          envelope.messageId,
        ),
      );
      return;
    }

    sendConnectionError(ws, ctx.sessionId, {
      code: 'COMMAND_REJECTED',
      message: `Tipo de mensaje no permitido desde Companion: ${envelope.type}`,
    });
  };

  const attachToServer = (httpServer: HttpServer): WebSocketServer => {
    wss = new WebSocketServer({
      noServer: true,
      maxPayload: 12 * 1024 * 1024,
    });

    httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
      const rawUrl = request.url ?? '/';
      let pathname = '/';
      try {
        pathname = new URL(rawUrl, 'http://localhost').pathname;
      } catch {
        return;
      }
      if (pathname !== '/ws/companion') {
        return; // Allow Vite HMR or other upgrade listeners to handle it
      }

      wss!.handleUpgrade(request, socket, head, (ws) => {
        wss!.emit('connection', ws, request);
      });
    });

    wss.on('connection', (ws) => {
      const authTimeout = setTimeout(() => {
        if (!socketContexts.has(ws) && ws.readyState === WebSocket.OPEN) {
          sendConnectionError(ws, 'unpaired', {
            code: 'UNAUTHORIZED',
            message: 'Tiempo de espera de emparejamiento agotado.',
          });
          ws.close(4008, 'Pairing timeout');
        }
      }, 10_000);

      ws.on('pong', () => {
        const ctx = socketContexts.get(ws);
        if (ctx) ctx.isAlive = true;
      });

      ws.on('message', (data) => {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const envelope = parseCompanionEnvelope(text);
        if (!envelope) {
          sendConnectionError(ws, 'unknown', {
            code: 'INVALID_MESSAGE',
            message: 'Mensaje WebSocket inválido o mal formado.',
          });
          return;
        }

        const existingCtx = socketContexts.get(ws);
        if (!existingCtx) {
          if (envelope.type !== 'DEVICE_PAIRING') {
            sendConnectionError(ws, envelope.sessionId, {
              code: 'UNAUTHORIZED',
              message: 'Debes completar DEVICE_PAIRING antes de enviar mensajes.',
            });
            ws.close(4003, 'Handshake required');
            return;
          }
          clearTimeout(authTimeout);
          void handlePairingHandshake(
            ws,
            envelope as CompanionEnvelope<'DEVICE_PAIRING', PairingHandshakePayload>,
          ).catch((error) => {
            console.error('Companion pairing failed:', error);
            sendConnectionError(ws, envelope.sessionId, {
              code: 'INTERNAL_ERROR',
              message: 'No se pudo completar el emparejamiento.',
            });
            ws.close(1011, 'Pairing failed');
          });
          return;
        }

        void handleAuthenticatedMessage(ws, existingCtx, envelope).catch((error) => {
          console.error('Companion message handling failed:', error);
          sendConnectionError(ws, existingCtx.sessionId, {
            code: 'INTERNAL_ERROR',
            message: 'No se pudo procesar el mensaje de Companion.',
          });
        });
      });

      ws.on('close', () => {
        clearTimeout(authTimeout);
        const ctx = socketContexts.get(ws);
        if (!ctx) return;
        const disconnect = (async () => {
          const session = await loadSession(ctx.sessionId);
          if (!session) return;

          if (ctx.role === 'host') {
            if (
              session.hostSocket !== ws ||
              session.hostConnectionId !== ctx.connectionId
            ) {
              return;
            }
            session.hostSocket = null;
            session.hostConnected = false;
            session.hostConnectionId = null;
            await saveSession(session);
            await broadcastToCompanions(
              session,
              createCompanionEnvelope('CONNECTION_ERROR', session.sessionId, {
                code: 'HOST_OFFLINE',
                message: 'LOOPA 2.1 se desconectó temporalmente.',
              }),
            );
            return;
          }

          if (!ctx.deviceId) return;
          const entry = session.companions.get(ctx.deviceId);
          if (!entry || entry.socket !== ws || entry.connectionId !== ctx.connectionId) {
            return;
          }
          entry.socket = null;
          entry.device.status = 'disconnected';
          entry.device.lastSeenAt = Date.now();
          await saveSession(session);
          const env = createCompanionEnvelope('DEVICE_DISCONNECTED', session.sessionId, {
            deviceId: ctx.deviceId,
            reason: 'Conexión cerrada',
            devices: getPublicDevices(session),
          });
          await sendToHost(session, env);
          await broadcastToCompanions(session, env, ctx.deviceId);
        })();
        pendingDisconnects.add(disconnect);
        void disconnect
          .catch((error) => {
            console.error('Companion disconnect handling failed:', error);
          })
          .finally(() => pendingDisconnects.delete(disconnect));
      });
    });

    heartbeatTimer = setInterval(() => {
      if (!wss) return;
      for (const client of wss.clients) {
        const ctx = socketContexts.get(client);
        if (!ctx) continue;
        if (!ctx.isAlive) {
          client.terminate();
          continue;
        }
        ctx.isAlive = false;
        client.ping();
      }
      pruneExpiredTokens();
    }, HEARTBEAT_INTERVAL_MS);

    return wss;
  };

  const shutdown = async (): Promise<void> => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    const activeWss = wss;
    wss = null;
    if (activeWss) {
      const clients = Array.from(activeWss.clients);
      const closed = clients.map(
        (client) =>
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
    while (pendingDisconnects.size > 0) {
      await Promise.all(Array.from(pendingDisconnects));
    }
    const pendingSaveSessions = Array.from(pendingSessionSaves.keys())
      .map((sessionId) => sessions.get(sessionId))
      .filter((session): session is BridgeSession => Boolean(session));
    for (const timer of pendingSessionSaves.values()) clearTimeout(timer);
    pendingSessionSaves.clear();
    await Promise.all(pendingSaveSessions.map((session) => saveSession(session)));
    await closeRealtimeRedis(redis);
  };

  return {
    router,
    ready,
    attachToServer,
    shutdown,
    getSessionCount: () => sessions.size,
    createPairingForSession,
  };
}
