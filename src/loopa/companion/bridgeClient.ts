import {
  CommandResultPayload,
  CompanionCommandAction,
  CompanionDeviceInfo,
  CompanionProjectSnapshot,
  ConnectionErrorPayload,
  createCompanionEnvelope,
  createCompanionMessageId,
  DeviceConnectedPayload,
  DeviceDisconnectedPayload,
  parseCompanionEnvelope,
} from './protocol';
import {
  assembleCompanionMeshPreview,
  CompanionMeshPreview,
  CompanionMeshPreviewHeader,
  decodeCompanionMeshPreviewFrame,
} from './meshPreview';
import {
  getCompanionApiUrl,
  getCompanionWebSocketUrl,
} from './companionConnection';

export type CompanionConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface CompanionCredentials {
  sessionId: string;
  token?: string;
  deviceToken?: string;
  deviceId?: string;
  hostName?: string;
}

export interface CompanionClientCallbacks {
  onStatusChange: (status: CompanionConnectionStatus) => void;
  onSnapshot: (snapshot: CompanionProjectSnapshot) => void;
  onMeshPreview?: (preview: CompanionMeshPreview) => void;
  onCommandResult: (result: CommandResultPayload) => void;
  onError: (message: string) => void;
  onDevicesChange?: (devices: CompanionDeviceInfo[]) => void;
  onCredentialsPersisted?: (creds: CompanionCredentials) => void;
}

const STORAGE_KEY = 'loopa_companion_session_v1';

export function collectCompleteMeshPreviewChunks(
  chunks: readonly (Uint8Array | undefined)[],
): Uint8Array[] | null {
  const completeChunks: Uint8Array[] = [];
  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index];
    if (chunk === undefined) return null;
    completeChunks.push(chunk);
  }
  return completeChunks;
}

export function saveCompanionCredentials(creds: CompanionCredentials | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!creds) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(creds));
  } catch {
    // ignore storage limits
  }
}

export function loadSavedCompanionCredentials(): CompanionCredentials | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CompanionCredentials>;
    if (!parsed.sessionId || (!parsed.token && !parsed.deviceToken)) return null;
    return {
      sessionId: parsed.sessionId,
      token: parsed.token,
      deviceToken: parsed.deviceToken,
      deviceId: parsed.deviceId,
      hostName: parsed.hostName,
    };
  } catch {
    return null;
  }
}

export async function resolvePairingInput(
  rawInput: string,
): Promise<CompanionCredentials> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Ingresa un enlace QR o código de emparejamiento.');
  }

  // Case 1: Full URL or query string containing session + token
  if (trimmed.includes('session=') && trimmed.includes('token=')) {
    const url = trimmed.startsWith('http')
      ? new URL(trimmed)
      : new URL(
          trimmed.startsWith('?') ? `http://local${trimmed}` : `http://local?${trimmed}`,
        );
    const sessionId = url.searchParams.get('session')?.trim() ?? '';
    const token = url.searchParams.get('token')?.trim() ?? '';
    const hostName = url.searchParams.get('host')?.trim() ?? undefined;
    if (!sessionId || !token) {
      throw new Error('El enlace QR no contiene credenciales válidas.');
    }
    return { sessionId, token, hostName };
  }

  // Case 2: JSON payload
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        sessionId?: string;
        token?: string;
        hostName?: string;
      };
      if (parsed.sessionId && parsed.token) {
        return {
          sessionId: parsed.sessionId,
          token: parsed.token,
          hostName: parsed.hostName,
        };
      }
    } catch {
      // fall through
    }
  }

  // Case 3: Short 4-12 character pairing code
  const code = trimmed.toUpperCase();
  const res = await fetch(getCompanionApiUrl('/resolve-code'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shortCode: code }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    sessionId?: string;
    token?: string;
    hostName?: string;
    error?: string;
  };
  if (!res.ok || !data.sessionId || !data.token) {
    throw new Error(data.error || 'Código inválido o expirado.');
  }
  return {
    sessionId: data.sessionId,
    token: data.token,
    hostName: data.hostName,
  };
}

function detectPlatformLabel(): string {
  if (typeof navigator === 'undefined') return 'Móvil';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPod/i.test(ua)) return 'iPhone / Safari';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  return 'Navegador móvil';
}

export class CompanionBridgeClient {
  private ws: WebSocket | null = null;
  private creds: CompanionCredentials | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private intentionallyClosed = false;
  private callbacks: CompanionClientCallbacks;
  private deviceName: string;
  private meshPreviewTransfers = new Map<
    string,
    {
      header: CompanionMeshPreviewHeader;
      chunks: Array<Uint8Array | undefined>;
      receivedBytes: number;
    }
  >();

  constructor(callbacks: CompanionClientCallbacks, deviceName = 'LOOPA Companion') {
    this.callbacks = callbacks;
    this.deviceName = deviceName;
  }

  connect(creds: CompanionCredentials, customDeviceName?: string) {
    if (customDeviceName && customDeviceName.trim()) {
      this.deviceName = customDeviceName.trim();
    }
    this.intentionallyClosed = false;
    this.creds = { ...creds };
    this.openSocket();
  }

  private openSocket() {
    if (!this.creds) return;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Reconnecting');
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.callbacks.onStatusChange(
      this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting',
    );

    const ws = new WebSocket(getCompanionWebSocketUrl());
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const activeCreds = this.creds;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      ws.send(
        JSON.stringify(
          createCompanionEnvelope('DEVICE_PAIRING', activeCreds.sessionId, {
            role: 'companion',
            sessionId: activeCreds.sessionId,
            ...(activeCreds.deviceToken
              ? {
                  deviceToken: activeCreds.deviceToken,
                  deviceId: activeCreds.deviceId,
                }
              : { token: activeCreds.token }),
            deviceName: this.deviceName,
            platform: detectPlatformLabel(),
          }),
        ),
      );
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      if (event.data instanceof ArrayBuffer) {
        this.receiveMeshPreviewChunk(event.data);
        return;
      }
      const envelope = parseCompanionEnvelope(
        typeof event.data === 'string' ? event.data : '',
      );
      if (!envelope) return;

      switch (envelope.type) {
        case 'DEVICE_CONNECTED': {
          const payload = envelope.payload as DeviceConnectedPayload;
          this.reconnectAttempts = 0;
          if (payload.deviceToken && this.creds) {
            this.creds = {
              sessionId: this.creds.sessionId,
              deviceToken: payload.deviceToken,
              deviceId: payload.device?.deviceId ?? this.creds.deviceId,
              hostName: payload.hostName ?? this.creds.hostName,
            };
            saveCompanionCredentials(this.creds);
            this.callbacks.onCredentialsPersisted?.(this.creds);
          }
          this.callbacks.onStatusChange('connected');
          if (Array.isArray(payload.devices)) {
            this.callbacks.onDevicesChange?.(payload.devices);
          }
          break;
        }

        case 'DEVICE_DISCONNECTED': {
          const payload = envelope.payload as DeviceDisconnectedPayload;
          if (Array.isArray(payload.devices)) {
            this.callbacks.onDevicesChange?.(payload.devices);
          }
          break;
        }

        case 'PROJECT_STATE':
        case 'STATE_RESYNC': {
          if (envelope.payload && typeof envelope.payload === 'object') {
            this.callbacks.onSnapshot(
              envelope.payload as CompanionProjectSnapshot,
            );
          }
          break;
        }

        case 'COMMAND_RESULT': {
          if (envelope.payload && typeof envelope.payload === 'object') {
            this.callbacks.onCommandResult(
              envelope.payload as CommandResultPayload,
            );
          }
          break;
        }

        case 'CONNECTION_ERROR': {
          const payload = envelope.payload as ConnectionErrorPayload;
          this.callbacks.onError(
            payload?.message ?? 'Error de conexión con LOOPA 2.1.',
          );
          if (
            payload?.code === 'INVALID_TOKEN' ||
            payload?.code === 'TOKEN_EXPIRED' ||
            payload?.code === 'SESSION_NOT_FOUND' ||
            payload?.code === 'UNAUTHORIZED'
          ) {
            this.intentionallyClosed = true;
            saveCompanionCredentials(null);
            this.callbacks.onStatusChange('error');
          }
          break;
        }
      }
    };

    ws.onclose = (evt) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.intentionallyClosed) {
        if (evt.code !== 4003 && evt.code !== 4004) {
          this.callbacks.onStatusChange('disconnected');
        }
        return;
      }
      if (evt.code === 4001 || evt.code === 4003 || evt.code === 4004) {
        saveCompanionCredentials(null);
        this.callbacks.onStatusChange('error');
        this.callbacks.onError(
          evt.reason || 'Sesión cerrada. Vuelve a emparejar con LOOPA 2.1.',
        );
        return;
      }

      if (this.creds?.deviceToken) {
        this.reconnectAttempts += 1;
        const delayMs = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts));
        this.callbacks.onStatusChange('reconnecting');
        this.reconnectTimer = window.setTimeout(() => {
          this.openSocket();
        }, delayMs);
      } else {
        this.callbacks.onStatusChange('disconnected');
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.callbacks.onError('No se pudo conectar al servidor WebSocket.');
    };
  }

  private receiveMeshPreviewChunk(frameBytes: ArrayBuffer) {
    const frame = decodeCompanionMeshPreviewFrame(frameBytes);
    if (!frame) return;
    const { header, bytes } = frame;
    if (header.vertexCount * 9 > 96 * 1024 * 1024) return;

    let transfer = this.meshPreviewTransfers.get(header.transferId);
    if (!transfer) {
      if (header.chunkIndex !== 0) return;
      transfer = {
        header,
        chunks: new Array(header.chunkCount),
        receivedBytes: 0,
      };
      this.meshPreviewTransfers.clear();
      this.meshPreviewTransfers.set(header.transferId, transfer);
    }

    if (
      transfer.header.objectId !== header.objectId ||
      transfer.header.chunkCount !== header.chunkCount ||
      transfer.header.vertexCount !== header.vertexCount ||
      transfer.header.triangleCount !== header.triangleCount ||
      header.chunkIndex >= transfer.chunks.length ||
      transfer.chunks[header.chunkIndex]
    ) {
      return;
    }
    transfer.chunks[header.chunkIndex] = bytes;
    transfer.receivedBytes += bytes.byteLength;
    if (transfer.receivedBytes > 96 * 1024 * 1024) {
      this.meshPreviewTransfers.delete(header.transferId);
      return;
    }

    const completeChunks = collectCompleteMeshPreviewChunks(transfer.chunks);
    if (completeChunks) {
      const completed = assembleCompanionMeshPreview(
        transfer.header,
        completeChunks,
      );
      this.meshPreviewTransfers.delete(header.transferId);
      if (completed) this.callbacks.onMeshPreview?.(completed);
    }
  }

  sendCommand(action: CompanionCommandAction): string | null {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.creds) {
      this.callbacks.onError('Sin conexión activa con LOOPA 2.1.');
      return null;
    }
    const commandId = createCompanionMessageId('cmd');
    const envelope = createCompanionEnvelope('COMMAND_REQUEST', this.creds.sessionId, {
      commandId,
      deviceId: this.creds.deviceId ?? 'companion',
      action,
    });
    this.ws.send(JSON.stringify(envelope));
    return commandId;
  }

  requestResync() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.creds) return;
    this.ws.send(
      JSON.stringify(
        createCompanionEnvelope('STATE_RESYNC', this.creds.sessionId, {}),
      ),
    );
  }

  disconnect() {
    this.intentionallyClosed = true;
    this.creds = null;
    this.meshPreviewTransfers.clear();
    saveCompanionCredentials(null);
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Companion disconnected');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange('disconnected');
  }
}
