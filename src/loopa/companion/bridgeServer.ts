import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import express, { Router } from 'express';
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
import { decodeCompanionMeshPreviewFrame } from './meshPreview.ts';
import { getConfiguredCompanionOrigins } from './companionOriginPolicy.ts';

const PAIRING_TTL_MS = 5 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const MAX_RECENT_MESSAGES = 500;
const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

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
}

interface BridgeSession {
  sessionId: string;
  hostSecret: string;
  hostName: string;
  createdAt: number;
  hostSocket: WebSocket | null;
  lastSnapshot: CompanionProjectSnapshot | null;
  companions: Map<string, ConnectedCompanionRecord>;
  recentMessageIds: string[];
  recentMessageSet: Set<string>;
}

interface SocketContext {
  role: 'host' | 'companion';
  sessionId: string;
  deviceId?: string;
  isAlive: boolean;
}

export interface CompanionBridgeRuntime {
  router: Router;
  attachToServer: (httpServer: HttpServer) => WebSocketServer;
  shutdown: () => void;
  getSessionCount: () => number;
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

export function createCompanionBridgeServer(): CompanionBridgeRuntime {
  const sessions = new Map<string, BridgeSession>();
  const allowedOrigins = getConfiguredCompanionOrigins();
  const pairingTokens = new Map<string, PairingTokenRecord>();
  const shortCodeIndex = new Map<string, string>();
  const deviceTokens = new Map<string, DeviceTokenRecord>();
  const socketContexts = new WeakMap<WebSocket, SocketContext>();
  const shortCodeAttempts = new Map<string, { count: number; resetAt: number }>();

  let wss: WebSocketServer | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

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

  const issuePairingTokenForSession = (session: BridgeSession): PairingTokenRecord => {
    pruneExpiredTokens();
    const token = generateCryptoToken(24);
    let shortCode = generateShortCode(6);
    while (shortCodeIndex.has(shortCode)) {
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
    return record;
  };

  const getPublicDevices = (session: BridgeSession): CompanionDeviceInfo[] =>
    Array.from(session.companions.values()).map((entry) => ({ ...entry.device }));

  const sendEnvelope = (socket: WebSocket | null | undefined, envelope: CompanionEnvelope) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(envelope));
  };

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

  const broadcastToCompanions = (
    session: BridgeSession,
    envelope: CompanionEnvelope,
    excludeDeviceId?: string,
  ) => {
    for (const [devId, entry] of session.companions.entries()) {
      if (excludeDeviceId && devId === excludeDeviceId) continue;
      sendEnvelope(entry.socket, envelope);
    }
  };

  const disconnectCompanionEntry = (
    session: BridgeSession,
    deviceId: string,
    reason: string,
    revokeDeviceToken = false,
  ) => {
    const entry = session.companions.get(deviceId);
    if (!entry) return;

    if (revokeDeviceToken) {
      deviceTokens.delete(entry.deviceToken);
      session.companions.delete(deviceId);
    } else {
      entry.device.status = 'disconnected';
      entry.device.lastSeenAt = Date.now();
    }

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
    sendEnvelope(session.hostSocket, env);
    broadcastToCompanions(session, env);
  };

  const router = Router();
  router.use(express.json({ limit: '64kb' }));

  router.get('/health', (_req, res) => {
    pruneExpiredTokens();
    res.json({
      ok: true,
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      activeSessions: sessions.size,
    });
  });

  router.post('/pairing', (req, res) => {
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
      const existing = sessions.get(requestedSessionId);
      if (!existing) {
        res.status(404).json({ error: 'Sesión no encontrada.' });
        return;
      }
      if (!providedSecret || !safeEqualSecret(existing.hostSecret, providedSecret)) {
        res.status(403).json({ error: 'No autorizado para regenerar el emparejamiento.' });
        return;
      }
      existing.hostName = hostName;
      const pairing = issuePairingTokenForSession(existing);
      res.json({
        sessionId: existing.sessionId,
        hostName: existing.hostName,
        token: pairing.token,
        shortCode: pairing.shortCode,
        expiresAt: pairing.expiresAt,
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
      lastSnapshot: null,
      companions: new Map(),
      recentMessageIds: [],
      recentMessageSet: new Set(),
    };
    sessions.set(sessionId, session);
    const pairing = issuePairingTokenForSession(session);
    res.status(201).json({
      sessionId,
      hostSecret,
      hostName: session.hostName,
      token: pairing.token,
      shortCode: pairing.shortCode,
      expiresAt: pairing.expiresAt,
    });
  });

  router.post('/resolve-code', (req, res) => {
    pruneExpiredTokens();
    const clientIp = req.ip || 'local';
    const now = Date.now();
    const attemptState = shortCodeAttempts.get(clientIp);
    if (attemptState && attemptState.resetAt > now && attemptState.count >= 20) {
      res.status(429).json({ error: 'Demasiados intentos. Espera un minuto.' });
      return;
    }
    if (!attemptState || attemptState.resetAt <= now) {
      shortCodeAttempts.set(clientIp, { count: 1, resetAt: now + 60_000 });
    } else {
      attemptState.count += 1;
    }

    const rawCode =
      req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).shortCode === 'string'
        ? (req.body as Record<string, string>).shortCode.trim().toUpperCase()
        : '';
    if (!rawCode || rawCode.length < 4 || rawCode.length > 12) {
      res.status(400).json({ error: 'Código de emparejamiento inválido.' });
      return;
    }
    const tokenKey = shortCodeIndex.get(rawCode);
    const record = tokenKey ? pairingTokens.get(tokenKey) : undefined;
    if (!record || record.consumed || record.expiresAt <= now) {
      res.status(404).json({ error: 'Código inválido o caducado.' });
      return;
    }
    const session = sessions.get(record.sessionId);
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
  });

  router.get('/sessions/:sessionId/devices', (req, res) => {
    const session = sessions.get(req.params.sessionId);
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
      hostConnected: Boolean(session.hostSocket && session.hostSocket.readyState === WebSocket.OPEN),
      devices: getPublicDevices(session),
    });
  });

  router.post('/sessions/:sessionId/disconnect', (req, res) => {
    const session = sessions.get(req.params.sessionId);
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
      for (const [token, rec] of pairingTokens.entries()) {
        if (rec.sessionId === session.sessionId) {
          pairingTokens.delete(token);
          if (shortCodeIndex.get(rec.shortCode) === token) {
            shortCodeIndex.delete(rec.shortCode);
          }
        }
      }
      for (const deviceId of Array.from(session.companions.keys())) {
        disconnectCompanionEntry(session, deviceId, 'Sesión revocada desde LOOPA 2.1.', true);
      }
      res.json({ ok: true, devices: [] });
      return;
    }

    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
    if (!deviceId || !session.companions.has(deviceId)) {
      res.status(404).json({ error: 'Dispositivo no encontrado en la sesión.' });
      return;
    }

    disconnectCompanionEntry(session, deviceId, 'Desconectado desde LOOPA 2.1.', true);
    res.json({ ok: true, devices: getPublicDevices(session) });
  });

  const handlePairingHandshake = (
    ws: WebSocket,
    envelope: CompanionEnvelope<'DEVICE_PAIRING', PairingHandshakePayload>,
  ) => {
    const payload = envelope.payload;
    if (!payload || typeof payload !== 'object') {
      sendConnectionError(ws, envelope.sessionId, {
        code: 'INVALID_MESSAGE',
        message: 'Solicitud de emparejamiento inválida.',
      });
      ws.close(4000, 'Invalid pairing payload');
      return;
    }

    const session = sessions.get(payload.sessionId || envelope.sessionId);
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
      session.hostSocket = ws;
      socketContexts.set(ws, {
        role: 'host',
        sessionId: session.sessionId,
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
      const dtRec = deviceTokens.get(payload.deviceToken.trim());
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
      const tokenRecord = rawToken ? pairingTokens.get(rawToken) : undefined;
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
        sendConnectionError(ws, session.sessionId, {
          code: 'TOKEN_EXPIRED',
          message: 'El código QR ha expirado. Genera un nuevo código en LOOPA.',
        });
        ws.close(4003, 'Pairing token expired');
        return;
      }

      // Single-use token consumption
      tokenRecord.consumed = true;
      pairingTokens.delete(rawToken);
      if (shortCodeIndex.get(tokenRecord.shortCode) === rawToken) {
        shortCodeIndex.delete(tokenRecord.shortCode);
      }

      issuedDeviceToken = generateCryptoToken(24);
      deviceTokens.set(issuedDeviceToken, {
        deviceToken: issuedDeviceToken,
        deviceId,
        sessionId: session.sessionId,
        createdAt: now,
      });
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

    session.companions.set(deviceId, {
      device: deviceInfo,
      socket: ws,
      deviceToken: issuedDeviceToken,
    });
    socketContexts.set(ws, {
      role: 'companion',
      sessionId: session.sessionId,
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
    sendEnvelope(session.hostSocket, publicAnnouncement);
    broadcastToCompanions(session, publicAnnouncement, deviceId);

    // Immediately push latest authoritative snapshot if available
    if (session.lastSnapshot) {
      sendEnvelope(
        ws,
        createCompanionEnvelope('STATE_RESYNC', session.sessionId, session.lastSnapshot),
      );
    }
  };

  const handleAuthenticatedMessage = (ws: WebSocket, ctx: SocketContext, envelope: CompanionEnvelope) => {
    const session = sessions.get(ctx.sessionId);
    if (!session) {
      sendConnectionError(ws, ctx.sessionId, {
        code: 'SESSION_NOT_FOUND',
        message: 'La sesión finalizó.',
      });
      ws.close(4004, 'Session closed');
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
      if (envelope.type === 'PROJECT_STATE' || envelope.type === 'STATE_RESYNC') {
        if (envelope.payload && typeof envelope.payload === 'object') {
          session.lastSnapshot = envelope.payload as CompanionProjectSnapshot;
        }
        broadcastToCompanions(session, envelope);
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
        broadcastToCompanions(session, envelope);
      }
      return;
    }

    // Companion-originated message
    if (ctx.deviceId) {
      const comp = session.companions.get(ctx.deviceId);
      if (comp) {
        comp.device.lastSeenAt = Date.now();
      }
    }

    if (envelope.type === 'STATE_RESYNC') {
      if (session.lastSnapshot) {
        sendEnvelope(
          ws,
          createCompanionEnvelope('STATE_RESYNC', session.sessionId, session.lastSnapshot),
        );
      } else if (session.hostSocket && session.hostSocket.readyState === WebSocket.OPEN) {
        sendEnvelope(
          session.hostSocket,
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

      if (!session.hostSocket || session.hostSocket.readyState !== WebSocket.OPEN) {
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

      sendEnvelope(
        session.hostSocket,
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
      maxPayload: 512 * 1024,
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
      const origin = request.headers.origin;
      if (origin && allowedOrigins.size > 0 && !allowedOrigins.has(origin)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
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

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          const ctx = socketContexts.get(ws);
          const frameBytes = Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.isBuffer(data)
              ? data
              : Buffer.from(data);
          const frame = decodeCompanionMeshPreviewFrame(frameBytes);
          if (!frame || frame.header.type !== 'MESH_PREVIEW') {
            sendConnectionError(ws, ctx?.sessionId ?? 'unknown', {
              code: 'INVALID_MESSAGE',
              message: 'Vista 3D Companion inválida.',
            });
            return;
          }
          if (!ctx || ctx.role !== 'host') {
            sendConnectionError(ws, ctx?.sessionId ?? 'unknown', {
              code: 'UNAUTHORIZED',
              message: 'Solo LOOPA 2.1 puede transmitir la geometría de vista previa.',
            });
            return;
          }
          const session = sessions.get(ctx.sessionId);
          if (!session) return;
          for (const companion of session.companions.values()) {
            if (companion.socket?.readyState === WebSocket.OPEN) {
              companion.socket.send(frameBytes, { binary: true });
            }
          }
          return;
        }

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
          handlePairingHandshake(
            ws,
            envelope as CompanionEnvelope<'DEVICE_PAIRING', PairingHandshakePayload>,
          );
          return;
        }

        handleAuthenticatedMessage(ws, existingCtx, envelope);
      });

      ws.on('close', () => {
        clearTimeout(authTimeout);
        const ctx = socketContexts.get(ws);
        if (!ctx) return;
        const session = sessions.get(ctx.sessionId);
        if (!session) return;

        if (ctx.role === 'host') {
          if (session.hostSocket === ws) {
            session.hostSocket = null;
            broadcastToCompanions(
              session,
              createCompanionEnvelope('CONNECTION_ERROR', session.sessionId, {
                code: 'HOST_OFFLINE',
                message: 'LOOPA 2.1 se desconectó temporalmente.',
              }),
            );
          }
          return;
        }

        if (ctx.deviceId) {
          const entry = session.companions.get(ctx.deviceId);
          if (entry && entry.socket === ws) {
            entry.socket = null;
            entry.device.status = 'disconnected';
            entry.device.lastSeenAt = Date.now();
            const env = createCompanionEnvelope('DEVICE_DISCONNECTED', session.sessionId, {
              deviceId: ctx.deviceId,
              reason: 'Conexión cerrada',
              devices: getPublicDevices(session),
            });
            sendEnvelope(session.hostSocket, env);
            broadcastToCompanions(session, env, ctx.deviceId);
          }
        }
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

  const shutdown = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (wss) {
      for (const client of wss.clients) {
        client.close(1001, 'Server shutting down');
      }
      wss.close();
      wss = null;
    }
  };

  return {
    router,
    attachToServer,
    shutdown,
    getSessionCount: () => sessions.size,
  };
}
