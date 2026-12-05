import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Folder,
  Layers,
  Loader2,
  Lock,
  Move,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  RotateCw,
  Scale,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  Unplug,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ModifierType,
  ObjectTransform,
  SculptBrushType,
  WorkMode,
} from '../core/project/types';
import type { PrimitiveType } from '../core/mesh/primitives';
import { LOOPA_APPS, LOOPA_APP_ORDER } from '../core/ecosystem/apps';
import type { LoopaAppId } from '../core/ecosystem/types';
import { LoopaAppIcon } from '../components/ecosystem/LoopaAppIcon';
import type { BooleanOperation } from '../core/modifiers/booleanModifier';
import { LoopaSymbol } from '../components/BrandLogo';
import {
  CompanionBridgeClient,
  CompanionConnectionStatus,
  CompanionCredentials,
  loadSavedCompanionCredentials,
  resolvePairingInput,
  saveCompanionCredentials,
} from './bridgeClient';
import type {
  CompanionCommandAction,
  CompanionEditOperator,
  CompanionModifierSummary,
  CompanionObjectSummary,
  CompanionProjectSnapshot,
} from './protocol';
import { CompanionViewport3D } from './CompanionViewport3D';
import type { CompanionMeshPreview } from './meshPreview';

type CompanionTab = 'viewer' | 'liner' | 'tools' | 'transform' | 'modifiers';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

const MODIFIER_OPTIONS: { type: ModifierType; label: string }[] = [
  { type: 'mirror', label: 'Mirror' },
  { type: 'subdivision', label: 'Subdivision' },
  { type: 'bevel', label: 'Bevel' },
  { type: 'solidify', label: 'Solidify' },
  { type: 'boolean', label: 'Boolean' },
  { type: 'multires', label: 'Multires' },
  { type: 'remesh', label: 'Remesh' },
];

const TRANSFORM_TOOLS: {
  id: 'select' | 'move' | 'rotate' | 'scale';
  label: string;
  Icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'select', label: 'Seleccionar', Icon: Compass },
  { id: 'move', label: 'Mover', Icon: Move },
  { id: 'rotate', label: 'Rotar', Icon: RotateCw },
  { id: 'scale', label: 'Escalar', Icon: Scale },
];

const EDIT_OPERATORS: {
  id: CompanionEditOperator;
  label: string;
  Icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'extrude', label: 'Extrude', Icon: Box },
  { id: 'inset', label: 'Inset', Icon: Layers },
  { id: 'bevel', label: 'Bevel', Icon: Sparkles },
  { id: 'loop_cut', label: 'Loop Cut', Icon: Scissors },
];

const SCULPT_BRUSHES: { id: SculptBrushType; label: string }[] = [
  { id: 'draw', label: 'Draw' },
  { id: 'clay', label: 'Clay' },
  { id: 'inflate', label: 'Inflate' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'crease', label: 'Crease' },
  { id: 'flatten', label: 'Flatten' },
  { id: 'pinch', label: 'Pinch' },
  { id: 'grab', label: 'Grab' },
  { id: 'draw_sharp', label: 'Draw Sharp' },
  { id: 'clay_strips', label: 'Clay Strips' },
];

const PRIMITIVES: { id: PrimitiveType; label: string }[] = [
  { id: 'cube', label: 'Cubo' },
  { id: 'plane', label: 'Plano' },
  { id: 'uv_sphere', label: 'Esfera' },
  { id: 'cylinder', label: 'Cilindro' },
  { id: 'cone', label: 'Cono' },
  { id: 'torus', label: 'Toro' },
  { id: 'circle', label: 'Círculo' },
  { id: 'pyramid', label: 'Pirámide' },
  { id: 'suzanne', label: 'Suzanne' },
];

function roundDisplay(val: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export default function CompanionApp() {
  const [status, setStatus] = useState<CompanionConnectionStatus>('disconnected');
  const [snapshot, setSnapshot] = useState<CompanionProjectSnapshot | null>(null);
  const [meshPreviews, setMeshPreviews] = useState<
    Map<string, CompanionMeshPreview>
  >(() => new Map());
  const [hostName, setHostName] = useState<string>('LOOPA 2.1');
  const [activeTab, setActiveTab] = useState<CompanionTab>('liner');
  const [pairingInput, setPairingInput] = useState('');
  const [deviceName, setDeviceName] = useState('Mi Teléfono');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isPairingBusy, setIsPairingBusy] = useState(false);

  // Camera QR Scanner state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanRafRef = useRef<number | null>(null);

  // Liner rename & collapse state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(() => new Set());

  // Local draft transform while sliding/stepping to avoid cursor jumps
  const [draftTransform, setDraftTransform] = useState<ObjectTransform | null>(null);
  const transformThrottleRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const clientRef = useRef<CompanionBridgeClient | null>(null);

  const pushToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2400);
  }, []);

  const stopCameraScanner = useCallback(() => {
    if (scanRafRef.current) {
      window.cancelAnimationFrame(scanRafRef.current);
      scanRafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setScannerOpen(false);
  }, []);

  const connectWithCredentials = useCallback(
    (creds: CompanionCredentials, customName?: string) => {
      if (!clientRef.current) return;
      setErrorMsg(null);
      if (creds.hostName) setHostName(creds.hostName);
      clientRef.current.connect(creds, customName ?? deviceName);
    },
    [deviceName],
  );

  // Initialize WebSocket client & auto-pair from URL params or saved reconnect session
  useEffect(() => {
    const client = new CompanionBridgeClient({
      onStatusChange: (nextStatus) => {
        setStatus(nextStatus);
        if (nextStatus === 'connected') {
          setIsPairingBusy(false);
          setErrorMsg(null);
        }
      },
      onSnapshot: (nextSnapshot) => {
        setSnapshot(nextSnapshot);
        setDraftTransform(null);
      },
      onMeshPreview: (preview) => {
        setMeshPreviews((current) => {
          const next = new Map(current);
          next.set(preview.objectId, preview);
          return next;
        });
      },
      onCommandResult: (result) => {
        if (!result.ok && result.error) {
          pushToast(result.error);
        } else if (result.ok && result.message && result.actionType !== 'UPDATE_TRANSFORM') {
          pushToast(result.message);
        }
      },
      onError: (msg) => {
        setIsPairingBusy(false);
        setErrorMsg(msg);
      },
      onCredentialsPersisted: (creds) => {
        if (creds.hostName) setHostName(creds.hostName);
      },
    });
    clientRef.current = client;

    // Check URL query parameters (?session=...&token=...&host=...)
    const params = new URLSearchParams(window.location.search);
    const urlSession = params.get('session')?.trim();
    const urlToken = params.get('token')?.trim();
    const urlHost = params.get('host')?.trim();

    if (urlSession && urlToken) {
      if (urlHost) setHostName(urlHost);
      setIsPairingBusy(true);
      client.connect({ sessionId: urlSession, token: urlToken, hostName: urlHost ?? undefined });
      // Strip single-use token from address bar cleanly
      window.history.replaceState({}, '', '/companion');
    } else {
      const saved = loadSavedCompanionCredentials();
      if (saved?.deviceToken) {
        if (saved.hostName) setHostName(saved.hostName);
        client.connect(saved);
      }
    }

    return () => {
      if (transformThrottleRef.current) {
        window.clearTimeout(transformThrottleRef.current);
      }
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      stopCameraScanner();
      client.disconnect();
      clientRef.current = null;
    };
  }, [pushToast, stopCameraScanner]);

  const sendCommand = useCallback((action: CompanionCommandAction) => {
    clientRef.current?.sendCommand(action);
  }, []);

  const handleManualConnect = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);
    setIsPairingBusy(true);
    try {
      const creds = await resolvePairingInput(pairingInput);
      connectWithCredentials(creds);
    } catch (err) {
      setIsPairingBusy(false);
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo emparejar.');
    }
  };

  const handleStartQrScanner = async () => {
    setScannerError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setScannerError(
        'La cámara no está disponible en este navegador. Pega el enlace QR o el código manual abajo.',
      );
      return;
    }
    setScannerOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const BarcodeDetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts?: { formats?: string[] }) => {
            detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
          };
        }
      ).BarcodeDetector;

      if (!BarcodeDetectorCtor) {
        setScannerError(
          'Escáner QR automático no soportado en este navegador. Copia el código manual de LOOPA 2.1.',
        );
        return;
      }

      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      const scanFrame = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          if (videoRef.current.readyState >= 2) {
            const codes = await detector.detect(videoRef.current);
            const found = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim());
            if (found?.rawValue) {
              stopCameraScanner();
              setPairingInput(found.rawValue);
              setIsPairingBusy(true);
              const creds = await resolvePairingInput(found.rawValue);
              connectWithCredentials(creds);
              return;
            }
          }
        } catch {
          // continue scanning frames
        }
        scanRafRef.current = window.requestAnimationFrame(() => {
          void scanFrame();
        });
      };
      scanRafRef.current = window.requestAnimationFrame(() => {
        void scanFrame();
      });
    } catch {
      setScannerError(
        'No se pudo acceder a la cámara. Concede permiso o usa el código manual.',
      );
    }
  };

  const selectedObject: CompanionObjectSummary | null = useMemo(() => {
    if (!snapshot || !snapshot.toolState.selectedObjectId) return null;
    return (
      snapshot.objects.find((o) => o.id === snapshot.toolState.selectedObjectId) ??
      null
    );
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot) {
      setMeshPreviews(new Map());
      return;
    }

    const visibleMeshIds = new Set(
      snapshot.objects
        .filter((object) => object.objectType === 'mesh' && object.visible)
        .map((object) => object.id),
    );
    setMeshPreviews((current) => {
      const next = new Map(
        [...current].filter(([objectId]) => visibleMeshIds.has(objectId)),
      );
      const unchanged =
        next.size === current.size &&
        [...current.keys()].every((objectId) => next.has(objectId));
      return unchanged ? current : next;
    });
  }, [snapshot]);

  const effectiveTransform = draftTransform ?? selectedObject?.transform ?? null;

  const updateTransformLive = (
    nextTransform: ObjectTransform,
    recordHistory = false,
  ) => {
    if (!selectedObject) return;
    setDraftTransform(nextTransform);
    if (transformThrottleRef.current) {
      window.clearTimeout(transformThrottleRef.current);
    }
    const delay = recordHistory ? 0 : 45;
    transformThrottleRef.current = window.setTimeout(() => {
      transformThrottleRef.current = null;
      sendCommand({
        type: 'UPDATE_TRANSFORM',
        objectId: selectedObject.id,
        transform: nextTransform,
        recordHistory,
      });
    }, delay);
  };

  const handleDisconnect = () => {
    saveCompanionCredentials(null);
    clientRef.current?.disconnect();
    setSnapshot(null);
    setMeshPreviews(new Map());
    setDraftTransform(null);
    setErrorMsg(null);
  };

  // Pairing / Connect view when not yet connected with snapshot
  if (status !== 'connected' && status !== 'reconnecting') {
    return (
      <div
        data-testid="companion-pairing-screen"
        className="min-h-screen bg-[#111317] text-[#e4e6eb] flex flex-col items-center justify-center p-4"
      >
        <div className="w-full max-w-md rounded-2xl bg-[#181a1f] border border-[#2d323d] shadow-2xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#121418] border border-[#5ecd6e]/40 flex items-center justify-center">
                <LoopaSymbol size={24} />
              </div>
              <div>
                <h1 className="text-base font-bold text-white leading-tight">
                  LOOPA Companion
                </h1>
                <p className="text-[11px] text-[#8e95a2]">
                  Panel móvil remoto para LOOPA 2.1
                </p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded bg-[#16261a] border border-[#5ecd6e]/40 text-[10px] font-semibold text-[#5ecd6e]">
              v1.0
            </span>
          </div>

          {scannerOpen && (
            <div className="rounded-xl bg-[#111317] border border-[#343a47] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#5ecd6e]">
                  Escaneando código QR
                </span>
                <button
                  type="button"
                  onClick={stopCameraScanner}
                  className="w-7 h-7 rounded-lg bg-[#22252d] text-[#cbd5e1] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full aspect-video rounded-lg bg-black object-cover"
              />
              {scannerError && (
                <p className="text-[11px] text-[#fca5a5]">{scannerError}</p>
              )}
            </div>
          )}

          <button
            type="button"
            data-testid="companion-scan-qr-btn"
            onClick={() => {
              void handleStartQrScanner();
            }}
            className="w-full min-h-[48px] rounded-xl bg-[#5ecd6e] hover:bg-[#4ebd5f] active:bg-[#45ad54] text-[#111317] font-bold text-sm flex items-center justify-center gap-2 transition-colors touch-manipulation"
          >
            <QrCode className="w-5 h-5" />
            <span>Conectar a LOOPA</span>
          </button>

          {scannerError && !scannerOpen && (
            <div className="rounded-lg bg-[#282213] border border-[#f59e0b]/40 px-3 py-2 text-[11px] text-[#fde68a]">
              {scannerError}
            </div>
          )}

          <div className="relative flex items-center py-1">
            <div className="flex-1 border-t border-[#2b2e36]" />
            <span className="px-2.5 text-[11px] font-medium text-[#6e7685]">
              o código manual / enlace
            </span>
            <div className="flex-1 border-t border-[#2b2e36]" />
          </div>

          <form onSubmit={handleManualConnect} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[#9ca3af]">
                Nombre del dispositivo
              </span>
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                maxLength={48}
                placeholder="iPhone / Android"
                className="w-full h-11 px-3 rounded-xl bg-[#111317] border border-[#2b2e36] focus:border-[#5ecd6e] text-sm text-white outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[#9ca3af]">
                Código de 6 caracteres o enlace QR
              </span>
              <input
                type="text"
                data-testid="companion-pairing-input"
                value={pairingInput}
                onChange={(e) => setPairingInput(e.target.value)}
                placeholder="Ej. A7K9P2 o https://.../companion?..."
                className="w-full h-11 px-3 rounded-xl bg-[#111317] border border-[#2b2e36] focus:border-[#5ecd6e] text-sm font-mono-tabular text-white outline-none"
              />
            </label>

            <button
              type="submit"
              data-testid="companion-manual-connect-btn"
              disabled={isPairingBusy || status === 'connecting'}
              className="w-full min-h-[44px] rounded-xl bg-[#22252d] hover:bg-[#2c313b] border border-[#343a47] text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {isPairingBusy || status === 'connecting' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#5ecd6e]" />
                  <span>Conectando a LOOPA 2.1...</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4 text-[#5ecd6e]" />
                  <span>Emparejar con código</span>
                </>
              )}
            </button>
          </form>

          {errorMsg && (
            <div
              data-testid="companion-error-banner"
              className="rounded-xl bg-[#331e22] border border-[#5c2c33] px-3 py-2.5 text-xs text-[#fca5a5]"
            >
              {errorMsg}
            </div>
          )}

          <p className="text-[11px] text-[#7c8391] text-center leading-relaxed">
            En LOOPA 2.1 abre <strong className="text-[#cbd5e1]">Suite → Dispositivos conectados</strong> para mostrar el código QR en tu misma red Wi-Fi.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="companion-workspace"
      className="h-[100dvh] bg-[#111317] text-[#e4e6eb] flex flex-col overflow-hidden select-none"
    >
      {/* Top Bar */}
      <header className="shrink-0 bg-[#181a1f] border-b border-[#2b2e36] px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#121418] border border-[#5ecd6e]/50 flex items-center justify-center shrink-0">
            <LoopaSymbol size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-white truncate">
                {snapshot?.projectName ?? hostName}
              </span>
              <span
                className={`px-1.5 py-0.2 rounded text-[10px] font-semibold flex items-center gap-1 shrink-0 ${
                  status === 'connected'
                    ? 'bg-[#142619] text-[#5ecd6e] border border-[#5ecd6e]/40'
                    : 'bg-[#282213] text-[#fbbf24] border border-[#f59e0b]/40'
                }`}
              >
                {status === 'connected' ? (
                  <>
                    <Wifi className="w-3 h-3" />
                    <span>Conectado</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3" />
                    <span>Reconectando</span>
                  </>
                )}
              </span>
            </div>
            <div className="text-[10px] text-[#8e95a2] truncate">
              {selectedObject
                ? `Activo: ${selectedObject.name}`
                : 'Sin objeto seleccionado'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => clientRef.current?.requestResync()}
            title="Resincronizar escena"
            className="w-9 h-9 rounded-lg bg-[#22252d] hover:bg-[#2c313b] border border-[#323640] text-[#cbd5e1] flex items-center justify-center"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            title="Desconectar de LOOPA"
            className="w-9 h-9 rounded-lg bg-[#2a1a1d] hover:bg-[#3a2227] border border-[#5c2c33] text-[#fca5a5] flex items-center justify-center"
          >
            <Unplug className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Toast / Error feedback */}
      {(toastMsg || errorMsg) && (
        <div className="shrink-0 px-3 pt-2">
          <div
            className={`rounded-lg px-3 py-1.5 text-xs font-medium border ${
              errorMsg
                ? 'bg-[#331e22] border-[#5c2c33] text-[#fca5a5]'
                : 'bg-[#142619] border-[#5ecd6e]/45 text-[#86efac]'
            }`}
          >
            {errorMsg || toastMsg}
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-y-auto cad-scroll p-3 space-y-3">
        {!snapshot ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 py-12">
            <Loader2 className="w-7 h-7 animate-spin text-[#5ecd6e]" />
            <p className="text-xs text-[#9ca3af]">
              Sincronizando estado de escena desde LOOPA 2.1…
            </p>
          </div>
        ) : (
          <>
            {activeTab === 'viewer' && (
              <section data-testid="companion-tab-viewer" className="space-y-3">
                <CompanionViewport3D
                  objects={snapshot.objects}
                  previews={meshPreviews}
                  selectedObjectId={snapshot.toolState.selectedObjectId}
                />
                <p className="px-1 text-[11px] leading-relaxed text-[#8e95a2]">
                  Visor sincronizado de solo lectura. Orbita arrastrando, pellizca para zoom y usa dos dedos para desplazar.
                </p>
              </section>
            )}

            {/* 1. LINER */}
            {activeTab === 'liner' && (
              <section data-testid="companion-tab-liner" className="space-y-2.5">
                <div className="flex items-center justify-between text-xs text-[#9ca3af] px-1">
                  <span className="font-semibold text-white">
                    Escena: {snapshot.activeSceneName}
                  </span>
                  <span className="font-mono-tabular">
                    {snapshot.objects.length} objetos
                  </span>
                </div>

                {snapshot.collections.map((col) => {
                  const colObjects = snapshot.objects.filter(
                    (o) => o.collectionId === col.id,
                  );
                  const collapsed = collapsedCols.has(col.id);
                  return (
                    <div
                      key={col.id}
                      className="rounded-xl bg-[#181a1f] border border-[#2b2e36] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCollapsedCols((prev) => {
                            const next = new Set(prev);
                            if (next.has(col.id)) next.delete(col.id);
                            else next.add(col.id);
                            return next;
                          });
                        }}
                        className="w-full px-3 py-2.5 flex items-center justify-between gap-2 bg-[#1e2128] text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {collapsed ? (
                            <ChevronRight className="w-4 h-4 text-[#8e95a2]" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#8e95a2]" />
                          )}
                          <Folder className="w-4 h-4 text-[#5ecd6e] shrink-0" />
                          <span className="text-xs font-semibold text-white truncate">
                            {col.name}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono-tabular text-[#8e95a2]">
                          {colObjects.length}
                        </span>
                      </button>

                      {!collapsed && (
                        <div className="divide-y divide-[#232730]">
                          {colObjects.length === 0 ? (
                            <div className="px-3 py-2.5 text-[11px] text-[#6e7685]">
                              Colección vacía
                            </div>
                          ) : (
                            colObjects.map((obj) => {
                              const isSelected =
                                snapshot.toolState.selectedObjectId === obj.id;
                              const isRenaming = renamingId === obj.id;
                              return (
                                <div
                                  key={obj.id}
                                  data-testid={`companion-obj-${obj.id}`}
                                  onClick={() => {
                                    if (!isRenaming) {
                                      sendCommand({
                                        type: 'SELECT_OBJECT',
                                        objectId: obj.id,
                                      });
                                    }
                                  }}
                                  className={`px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-[#16261a]/70 border-l-2 border-l-[#5ecd6e]'
                                      : 'hover:bg-[#20242c]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <Box
                                      className={`w-4 h-4 shrink-0 ${
                                        isSelected ? 'text-[#5ecd6e]' : 'text-[#8e95a2]'
                                      }`}
                                    />
                                    {isRenaming ? (
                                      <div
                                        className="flex items-center gap-1 flex-1 min-w-0"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <input
                                          type="text"
                                          value={renameDraft}
                                          onChange={(e) =>
                                            setRenameDraft(e.target.value)
                                          }
                                          autoFocus
                                          className="w-full h-8 px-2 rounded bg-[#111317] border border-[#5ecd6e] text-xs text-white outline-none"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const clean = renameDraft.trim();
                                            if (clean) {
                                              sendCommand({
                                                type: 'RENAME_OBJECT',
                                                objectId: obj.id,
                                                name: clean,
                                              });
                                            }
                                            setRenamingId(null);
                                          }}
                                          className="w-8 h-8 rounded bg-[#5ecd6e] text-[#111317] flex items-center justify-center shrink-0"
                                        >
                                          <Check className="w-4 h-4" />
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                        <span
                                          className={`text-xs font-medium truncate ${
                                            !obj.visible ? 'opacity-45 line-through' : ''
                                          } ${isSelected ? 'text-white' : 'text-[#cbd5e1]'}`}
                                        >
                                          {obj.name}
                                        </span>
                                        {obj.isProcedural && (
                                          <span className="px-1 py-0.2 rounded bg-[#102536] border border-[#38bdf8]/40 text-[#7dd3fc] text-[9px] font-semibold shrink-0">
                                            Nodos
                                          </span>
                                        )}
                                        {obj.locked && (
                                          <Lock className="w-3 h-3 text-[#5ecd6e] shrink-0" />
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  {!isRenaming && (
                                    <div
                                      className="flex items-center gap-1 shrink-0"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        aria-label={`Renombrar ${obj.name}`}
                                        onClick={() => {
                                          setRenamingId(obj.id);
                                          setRenameDraft(obj.name);
                                        }}
                                        className="w-9 h-9 rounded-lg bg-[#22252d] hover:bg-[#2c313b] text-[#9ca3af] hover:text-white flex items-center justify-center"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label={
                                          obj.visible ? 'Ocultar' : 'Mostrar'
                                        }
                                        onClick={() =>
                                          sendCommand({
                                            type: 'TOGGLE_VISIBILITY',
                                            objectId: obj.id,
                                          })
                                        }
                                        className="w-9 h-9 rounded-lg bg-[#22252d] hover:bg-[#2c313b] text-[#cbd5e1] flex items-center justify-center"
                                      >
                                        {obj.visible ? (
                                          <Eye className="w-4 h-4 text-[#5ecd6e]" />
                                        ) : (
                                          <EyeOff className="w-4 h-4 text-[#6b7280]" />
                                        )}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {/* 2. HERRAMIENTAS */}
            {activeTab === 'tools' && (
              <CompanionSuiteToolbar
                snapshot={snapshot}
                selectedObject={selectedObject}
                sendCommand={sendCommand}
              />
            )}

            {/* 3. PROPIEDADES / TRANSFORMACIÓN */}
            {activeTab === 'transform' && (
              <section data-testid="companion-tab-transform" className="space-y-3">
                {!selectedObject || !effectiveTransform ? (
                  <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-6 text-center text-xs text-[#9ca3af]">
                    Selecciona un objeto desde el Liner para editar Posición, Rotación y Escala.
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-white">
                          {selectedObject.name}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-[#8e95a2]">
                          V: {selectedObject.vertexCount} · A:{' '}
                          {selectedObject.edgeCount} · C:{' '}
                          {selectedObject.faceCount}
                        </div>
                      </div>
                      {selectedObject.locked && (
                        <span className="px-2 py-0.5 rounded bg-[#2a1a1d] text-[10px] text-[#fca5a5] font-semibold">
                          Bloqueado
                        </span>
                      )}
                    </div>

                    {(
                      [
                        {
                          key: 'position' as const,
                          label: 'Posición',
                          step: 0.25,
                          toDisplay: (v: number) => roundDisplay(v, 3),
                          fromDisplay: (v: number) => v,
                        },
                        {
                          key: 'rotation' as const,
                          label: 'Rotación (°)',
                          step: 15,
                          toDisplay: (v: number) => roundDisplay(v * RAD_TO_DEG, 1),
                          fromDisplay: (v: number) => v * DEG_TO_RAD,
                        },
                        {
                          key: 'scale' as const,
                          label: 'Escala',
                          step: 0.1,
                          toDisplay: (v: number) => roundDisplay(v, 3),
                          fromDisplay: (v: number) => v,
                        },
                      ]
                    ).map((group) => (
                      <div
                        key={group.key}
                        className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5 space-y-2.5"
                      >
                        <div className="text-xs font-semibold text-[#cbd5e1]">
                          {group.label}
                        </div>
                        <div className="space-y-2">
                          {(['X', 'Y', 'Z'] as const).map((axis, idx) => {
                            const axisColor =
                              idx === 0
                                ? 'text-[#e05252]'
                                : idx === 1
                                  ? 'text-[#52b852]'
                                  : 'text-[#48bce8]';
                            const displayVal = group.toDisplay(
                              effectiveTransform[group.key][idx],
                            );
                            const applyAxisValue = (
                              nextDisplayVal: number,
                              commit: boolean,
                            ) => {
                              if (!Number.isFinite(nextDisplayVal)) return;
                              const nextGroup = [
                                ...effectiveTransform[group.key],
                              ] as [number, number, number];
                              nextGroup[idx] = group.fromDisplay(nextDisplayVal);
                              updateTransformLive(
                                {
                                  ...effectiveTransform,
                                  [group.key]: nextGroup,
                                },
                                commit,
                              );
                            };
                            return (
                              <div
                                key={axis}
                                className="flex items-center gap-2"
                              >
                                <span
                                  className={`w-5 text-xs font-bold ${axisColor}`}
                                >
                                  {axis}
                                </span>
                                <button
                                  type="button"
                                  disabled={selectedObject.locked}
                                  onClick={() =>
                                    applyAxisValue(displayVal - group.step, true)
                                  }
                                  className="w-10 h-10 rounded-lg bg-[#22252d] hover:bg-[#2c313b] border border-[#323640] text-sm font-bold text-white disabled:opacity-40"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  step={group.step}
                                  disabled={selectedObject.locked}
                                  value={displayVal}
                                  aria-label={`${group.label} ${axis}`}
                                  onChange={(e) => {
                                    const parsed = parseFloat(e.target.value);
                                    if (!Number.isNaN(parsed)) {
                                      applyAxisValue(parsed, false);
                                    }
                                  }}
                                  onBlur={(e) => {
                                    const parsed = parseFloat(e.target.value);
                                    if (!Number.isNaN(parsed)) {
                                      applyAxisValue(parsed, true);
                                    }
                                  }}
                                  className="flex-1 h-10 px-2.5 rounded-lg bg-[#111317] border border-[#2b2e36] focus:border-[#5ecd6e] text-xs font-mono-tabular text-white text-center outline-none disabled:opacity-40"
                                />
                                <button
                                  type="button"
                                  disabled={selectedObject.locked}
                                  onClick={() =>
                                    applyAxisValue(displayVal + group.step, true)
                                  }
                                  className="w-10 h-10 rounded-lg bg-[#22252d] hover:bg-[#2c313b] border border-[#323640] text-sm font-bold text-white disabled:opacity-40"
                                >
                                  +
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </section>
            )}

            {/* 4. MODIFICADORES */}
            {activeTab === 'modifiers' && (
              <section data-testid="companion-tab-modifiers" className="space-y-3">
                {!selectedObject || selectedObject.objectType !== 'mesh' ? (
                  <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-6 text-center text-xs text-[#9ca3af]">
                    Selecciona un objeto de malla para gestionar su pila de modificadores.
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-white">
                        Añadir modificador a {selectedObject.name}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {MODIFIER_OPTIONS.map((opt) => (
                          <button
                            key={opt.type}
                            type="button"
                            disabled={selectedObject.locked}
                            data-testid={`companion-add-mod-${opt.type}`}
                            onClick={() =>
                              sendCommand({
                                type: 'ADD_MODIFIER',
                                objectId: selectedObject.id,
                                modifierType: opt.type,
                              })
                            }
                            className="min-h-[36px] px-2.5 rounded-lg bg-[#22252d] hover:bg-[#2c313b] border border-[#343a47] text-[11px] font-semibold text-[#e4e6eb] flex items-center gap-1 disabled:opacity-40"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#5ecd6e]" />
                            <span>{opt.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {selectedObject.modifiers.length === 0 ? (
                      <div className="rounded-xl bg-[#181a1f] border border-dashed border-[#2f3440] p-5 text-center text-xs text-[#8e95a2]">
                        Este objeto aún no tiene modificadores.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {selectedObject.modifiers.map((mod) => (
                          <CompanionModifierCard
                            key={mod.id}
                            objectId={selectedObject.id}
                            mod={mod}
                            allObjects={snapshot.objects}
                            locked={selectedObject.locked}
                            onUpdate={(patch, recordHistory = true) =>
                              sendCommand({
                                type: 'UPDATE_MODIFIER',
                                objectId: selectedObject.id,
                                modifierId: mod.id,
                                patch,
                                recordHistory,
                              })
                            }
                            onRemove={() =>
                              sendCommand({
                                type: 'REMOVE_MODIFIER',
                                objectId: selectedObject.id,
                                modifierId: mod.id,
                              })
                            }
                          />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <nav
        aria-label="Navegación Companion"
        className="shrink-0 bg-[#181a1f] border-t border-[#2b2e36] grid grid-cols-5 gap-1 p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]"
      >
        {(
          [
            { id: 'viewer', label: 'Vista', Icon: Eye },
            { id: 'liner', label: 'Liner', Icon: Layers },
            { id: 'tools', label: 'Apps', Icon: Wrench },
            { id: 'transform', label: 'Transform.', Icon: SlidersHorizontal },
            { id: 'modifiers', label: 'Modif.', Icon: Smartphone },
          ] as { id: CompanionTab; label: string; Icon: React.FC<{ className?: string }> }[]
        ).map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`companion-nav-${id}`}
              onClick={() => setActiveTab(id)}
              className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors touch-manipulation ${
                active
                  ? 'bg-[#16261a] text-[#5ecd6e] border border-[#5ecd6e]/50'
                  : 'text-[#9ca3af] hover:text-white border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

interface CompanionSuiteToolbarProps {
  snapshot: CompanionProjectSnapshot;
  selectedObject: CompanionObjectSummary | null;
  sendCommand: (action: CompanionCommandAction) => void;
}

const APP_SHORT_NAMES: Record<LoopaAppId, string> = {
  modeler: 'Model',
  sculpt: 'Sculpt',
  uvs: 'UVs',
  materials: 'Mat.',
  nodes: 'Nodes',
};

const TOOL_BUTTON =
  'min-h-10 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors touch-manipulation';
const TOOL_BUTTON_ACTIVE =
  'bg-[#16261a] border-[#5ecd6e] text-[#5ecd6e]';
const TOOL_BUTTON_IDLE =
  'bg-[#22252d] border-[#343a47] text-[#e4e6eb]';

const CompanionSuiteToolbar: React.FC<CompanionSuiteToolbarProps> = ({
  snapshot,
  selectedObject,
  sendCommand,
}) => {
  const activeApp = snapshot.toolState.activeAppId ?? 'modeler';
  const selectedMeshIsLocked =
    !selectedObject ||
    selectedObject.objectType !== 'mesh' ||
    selectedObject.locked ||
    selectedObject.isProcedural;

  const panel = (title: string, content: React.ReactNode) => (
    <section className="rounded-xl border border-[#2b2e36] bg-[#181a1f] p-3.5 space-y-2.5">
      <h3 className="text-xs font-semibold text-white">{title}</h3>
      {content}
    </section>
  );

  const sendWorkMode = (mode: WorkMode) => {
    sendCommand({ type: 'TOGGLE_WORK_MODE', workMode: mode });
  };

  const modeButton = (mode: WorkMode, label: string) => (
    <button
      key={mode}
      type="button"
      disabled={
        (mode === 'edit' || mode === 'sculpt') && selectedMeshIsLocked
      }
      aria-pressed={snapshot.toolState.workMode === mode}
      onClick={() => sendWorkMode(mode)}
      className={`${TOOL_BUTTON} ${
        snapshot.toolState.workMode === mode
          ? TOOL_BUTTON_ACTIVE
          : TOOL_BUTTON_IDLE
      } disabled:opacity-40`}
    >
      {label}
    </button>
  );

  return (
    <section data-testid="companion-tab-tools" className="space-y-3">
      {panel(
        'Suite LOOPA',
        <div className="grid grid-cols-5 gap-1">
          {LOOPA_APP_ORDER.map((appId) => (
            <button
              key={appId}
              type="button"
              data-testid={`companion-app-${appId}`}
              aria-pressed={activeApp === appId}
              onClick={() => sendCommand({ type: 'SWITCH_APP', appId })}
              className={`min-h-[54px] rounded-lg border flex flex-col items-center justify-center gap-1 text-[9px] font-semibold ${
                activeApp === appId
                  ? TOOL_BUTTON_ACTIVE
                  : TOOL_BUTTON_IDLE
              }`}
            >
              <LoopaAppIcon appId={appId} className="h-4 w-4" />
              <span>{APP_SHORT_NAMES[appId]}</span>
            </button>
          ))}
        </div>,
      )}

      {activeApp === 'modeler' && (
        <>
          {panel(
            'Modo de trabajo',
            <div className="grid grid-cols-2 gap-2">
              {modeButton('object', 'Objeto')}
              {modeButton('edit', 'Edición')}
            </div>,
          )}
          {panel(
            'Transformación',
            <div className="grid grid-cols-2 gap-2">
              {TRANSFORM_TOOLS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`companion-tool-${id}`}
                  aria-pressed={snapshot.toolState.activeTool === id}
                  onClick={() => sendCommand({ type: 'SET_TOOL', tool: id })}
                  className={`${TOOL_BUTTON} flex items-center justify-center gap-2 ${
                    snapshot.toolState.activeTool === id
                      ? TOOL_BUTTON_ACTIVE
                      : TOOL_BUTTON_IDLE
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>,
          )}
          {snapshot.toolState.workMode === 'edit' &&
            panel(
              'Selección de malla',
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['vertex', 'Vértices'],
                    ['edge', 'Aristas'],
                    ['face', 'Caras'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={snapshot.toolState.editSelectionMode === mode}
                    onClick={() =>
                      sendCommand({ type: 'SET_EDIT_SELECTION_MODE', mode })
                    }
                    className={`${TOOL_BUTTON} ${
                      snapshot.toolState.editSelectionMode === mode
                        ? TOOL_BUTTON_ACTIVE
                        : TOOL_BUTTON_IDLE
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>,
            )}
          {panel(
            'Añadir geometría',
            <div className="grid grid-cols-3 gap-1.5">
              {PRIMITIVES.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() =>
                    sendCommand({ type: 'ADD_PRIMITIVE', primitiveType: id })
                  }
                  className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
                >
                  {label}
                </button>
              ))}
            </div>,
          )}
          {snapshot.toolState.workMode === 'edit' &&
            panel(
              'Operadores de malla',
              <div className="grid grid-cols-2 gap-2">
                {EDIT_OPERATORS.map(({ id, label, Icon }) => {
                  const available =
                    Boolean(selectedObject) &&
                    !selectedObject?.isProcedural &&
                    !selectedObject?.locked;
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={!available}
                      onClick={() =>
                        sendCommand({ type: 'START_EDIT_OPERATOR', operator: id })
                      }
                      className={`${TOOL_BUTTON} flex items-center justify-center gap-1.5 ${
                        available ? TOOL_BUTTON_IDLE : 'opacity-40'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 text-[#5ecd6e]" />
                      {label}
                    </button>
                  );
                })}
              </div>,
            )}
        </>
      )}

      {activeApp === 'sculpt' && (
        <>
          {panel(
            'Modo de escultura',
            <div className="grid grid-cols-2 gap-2">
              {modeButton('object', 'Objeto')}
              {modeButton('sculpt', 'Esculpir')}
            </div>,
          )}
          {panel(
            'Pinceles',
            <div className="grid grid-cols-2 gap-1.5">
              {SCULPT_BRUSHES.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={snapshot.toolState.sculptBrush === id}
                  onClick={() => sendCommand({ type: 'SET_SCULPT_BRUSH', brush: id })}
                  className={`${TOOL_BUTTON} ${
                    snapshot.toolState.sculptBrush === id
                      ? TOOL_BUTTON_ACTIVE
                      : TOOL_BUTTON_IDLE
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>,
          )}
          {panel(
            'Parámetros del pincel',
            <div className="space-y-3">
              <label className="flex items-center gap-3 text-[11px] text-[#cbd5e1]">
                <span className="w-14">Radio</span>
                <input
                  type="range"
                  min="0.05"
                  max="5"
                  step="0.05"
                  value={snapshot.toolState.sculptRadius}
                  onChange={(event) =>
                    sendCommand({
                      type: 'UPDATE_SCULPT_SETTINGS',
                      patch: { radius: Number(event.currentTarget.value) },
                    })
                  }
                  className="min-w-0 flex-1 accent-[#5ecd6e]"
                />
                <span className="w-10 text-right font-mono-tabular">
                  {roundDisplay(snapshot.toolState.sculptRadius, 2)}
                </span>
              </label>
              <label className="flex items-center gap-3 text-[11px] text-[#cbd5e1]">
                <span className="w-14">Fuerza</span>
                <input
                  type="range"
                  min="0.02"
                  max="1"
                  step="0.01"
                  value={snapshot.toolState.sculptStrength}
                  onChange={(event) =>
                    sendCommand({
                      type: 'UPDATE_SCULPT_SETTINGS',
                      patch: { strength: Number(event.currentTarget.value) },
                    })
                  }
                  className="min-w-0 flex-1 accent-[#5ecd6e]"
                />
                <span className="w-10 text-right font-mono-tabular">
                  {roundDisplay(snapshot.toolState.sculptStrength, 2)}
                </span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <button
                    key={axis}
                    type="button"
                    aria-pressed={snapshot.toolState.sculptSymmetry[axis]}
                    onClick={() =>
                      sendCommand({
                        type: 'UPDATE_SCULPT_SETTINGS',
                        patch: {
                          symmetry: {
                            [axis]: !snapshot.toolState.sculptSymmetry[axis],
                          },
                        },
                      })
                    }
                    className={`${TOOL_BUTTON} uppercase ${
                      snapshot.toolState.sculptSymmetry[axis]
                        ? TOOL_BUTTON_ACTIVE
                        : TOOL_BUTTON_IDLE
                    }`}
                  >
                    Simetría {axis}
                  </button>
                ))}
              </div>
            </div>,
          )}
        </>
      )}

      {activeApp === 'uvs' && (
        <>
          {panel(
            'Selección UV',
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['vertex', 'Vértices'],
                  ['edge', 'Aristas'],
                  ['face', 'Caras'],
                  ['island', 'Islas'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => sendCommand({ type: 'SET_UV_SELECTION_MODE', mode })}
                  className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
                >
                  {label}
                </button>
              ))}
            </div>,
          )}
          {panel(
            'Transformación 2D',
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['move', 'Mover'],
                  ['rotate', 'Rotar'],
                  ['scale', 'Escalar'],
                ] as const
              ).map(([tool, label]) => (
                <button
                  key={tool}
                  type="button"
                  onClick={() =>
                    sendCommand({ type: 'SET_UV_TRANSFORM_TOOL', tool })
                  }
                  className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
                >
                  {label}
                </button>
              ))}
            </div>,
          )}
          {panel(
            'Desenvolver y empaquetar',
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['unwrap', 'Desenvolver'],
                  ['planar', 'Planar'],
                  ['cylindrical', 'Cilíndrica'],
                  ['spherical', 'Esférica'],
                ] as const
              ).map(([projection, label]) => (
                <button
                  key={projection}
                  type="button"
                  disabled={!selectedObject || selectedObject.objectType !== 'mesh'}
                  onClick={() => sendCommand({ type: 'UV_UNWRAP', projection })}
                  className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE} disabled:opacity-40`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => sendCommand({ type: 'UV_PACK' })}
                className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
              >
                Empaquetar islas
              </button>
              <button
                type="button"
                onClick={() => sendCommand({ type: 'UV_TOGGLE_CHECKER' })}
                className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
              >
                Textura checker
              </button>
            </div>,
          )}
        </>
      )}

      {activeApp === 'materials' && (
        <>
          {panel(
            'Vista de materiales',
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['solid', 'Sólido'],
                  ['material', 'Material'],
                  ['wireframe', 'Alambre'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={snapshot.toolState.displayMode === mode}
                  onClick={() => sendCommand({ type: 'SET_DISPLAY_MODE', mode })}
                  className={`${TOOL_BUTTON} ${
                    snapshot.toolState.displayMode === mode
                      ? TOOL_BUTTON_ACTIVE
                      : TOOL_BUTTON_IDLE
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>,
          )}
          {panel(
            'Materiales del proyecto',
            snapshot.materials.length === 0 ? (
              <p className="text-[11px] text-[#8e95a2]">No hay materiales disponibles.</p>
            ) : (
              <div className="space-y-2">
                {snapshot.materials.map((material) => (
                  <div
                    key={material.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#111317] p-2"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        sendCommand({
                          type: 'SELECT_MATERIAL',
                          materialId: material.id,
                        })
                      }
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span
                        className="h-6 w-6 shrink-0 rounded border border-white/15"
                        style={{ backgroundColor: material.baseColor }}
                      />
                      <span className="truncate text-[11px] font-semibold text-[#e4e6eb]">
                        {material.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!selectedObject || selectedObject.objectType !== 'mesh'}
                      onClick={() =>
                        sendCommand({
                          type: 'ASSIGN_MATERIAL',
                          objectId: selectedObject!.id,
                          materialId: material.id,
                        })
                      }
                      className="min-h-9 rounded-lg border border-[#343a47] bg-[#22252d] px-2 text-[10px] font-semibold text-[#cbd5e1] disabled:opacity-40"
                    >
                      Asignar
                    </button>
                  </div>
                ))}
              </div>
            ),
          )}
        </>
      )}

      {activeApp === 'nodes' &&
        panel(
          'Herramientas de nodos',
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['select', 'Seleccionar'],
                  ['move', 'Mover'],
                  ['connect', 'Conectar'],
                  ['cut', 'Cortar enlaces'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    sendCommand({
                      type: 'SET_NODE_INTERACTION_MODE',
                      mode,
                    })
                  }
                  className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['NODE_OPEN_ADD_MENU', 'Añadir nodo'],
                  ['NODE_FIT_GRAPH', 'Encuadrar'],
                  ['NODE_ORGANIZE', 'Organizar'],
                ] as const
              ).map(([type, label]) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => sendCommand({ type })}
                  className={`${TOOL_BUTTON} ${TOOL_BUTTON_IDLE}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>,
        )}
    </section>
  );
};

interface CompanionModifierCardProps {
  objectId: string;
  mod: CompanionModifierSummary;
  allObjects: CompanionObjectSummary[];
  locked: boolean;
  onUpdate: (
    patch: {
      enabled?: boolean;
      showInViewport?: boolean;
      params?: Record<string, unknown>;
    },
    recordHistory?: boolean,
  ) => void;
  onRemove: () => void;
}

const CompanionModifierCard: React.FC<CompanionModifierCardProps> = ({
  objectId,
  mod,
  allObjects,
  locked,
  onUpdate,
  onRemove,
}) => {
  const params = mod.params ?? {};

  return (
    <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-white uppercase tracking-wide">
          {mod.type}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={locked}
            onClick={() => onUpdate({ enabled: !mod.enabled })}
            className={`px-2.5 h-8 rounded-lg border text-[11px] font-semibold transition-colors ${
              mod.enabled
                ? 'bg-[#16261a] border-[#5ecd6e]/50 text-[#5ecd6e]'
                : 'bg-[#22252d] border-[#323640] text-[#8e95a2]'
            }`}
          >
            {mod.enabled ? 'Activo' : 'Pausado'}
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={onRemove}
            aria-label={`Eliminar modificador ${mod.type}`}
            className="w-8 h-8 rounded-lg bg-[#2a1a1d] border border-[#5c2c33] text-[#fca5a5] flex items-center justify-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {mod.type === 'mirror' && (
        <div className="space-y-2 text-xs">
          <div className="grid grid-cols-3 gap-1.5">
            {(['x', 'y', 'z'] as const).map((axis) => {
              const axesObj = (params.axes as Record<string, boolean>) ?? {
                x: true,
                y: false,
                z: false,
              };
              const on = Boolean(axesObj[axis]);
              return (
                <button
                  key={axis}
                  type="button"
                  disabled={locked}
                  onClick={() =>
                    onUpdate({
                      params: {
                        axes: { ...axesObj, [axis]: !on },
                      },
                    })
                  }
                  className={`h-9 rounded-lg border font-bold uppercase ${
                    on
                      ? 'bg-[#16261a] border-[#5ecd6e] text-[#5ecd6e]'
                      : 'bg-[#22252d] border-[#323640] text-[#9ca3af]'
                  }`}
                >
                  Eje {axis}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {mod.type === 'subdivision' && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-[#9ca3af]">Niveles</span>
          <div className="flex gap-1.5">
            {[0, 1, 2, 3].map((lvl) => (
              <button
                key={lvl}
                type="button"
                disabled={locked}
                onClick={() => onUpdate({ params: { levels: lvl } })}
                className={`w-9 h-9 rounded-lg border font-mono-tabular font-bold ${
                  Number(params.levels ?? 1) === lvl
                    ? 'bg-[#16261a] border-[#5ecd6e] text-[#5ecd6e]'
                    : 'bg-[#22252d] border-[#323640] text-[#cbd5e1]'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>
      )}

      {mod.type === 'bevel' && (
        <div className="space-y-2 text-xs">
          <label className="flex items-center justify-between gap-3">
            <span className="text-[#9ca3af]">Cantidad</span>
            <input
              type="range"
              min={0}
              max={0.8}
              step={0.02}
              disabled={locked}
              value={Number(params.amount ?? 0.1)}
              onChange={(e) =>
                onUpdate({ params: { amount: parseFloat(e.target.value) } }, false)
              }
              onPointerUp={() => onUpdate({}, true)}
              className="w-36 accent-[#5ecd6e]"
            />
            <span className="font-mono-tabular w-11 text-right">
              {roundDisplay(Number(params.amount ?? 0.1), 2)}
            </span>
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="text-[#9ca3af]">Segmentos</span>
            <input
              type="number"
              min={1}
              max={6}
              disabled={locked}
              value={Number(params.segments ?? 1)}
              onChange={(e) =>
                onUpdate({
                  params: { segments: Math.max(1, Math.min(6, parseInt(e.target.value || '1', 10))) },
                })
              }
              className="w-20 h-9 px-2 rounded-lg bg-[#111317] border border-[#2b2e36] text-right font-mono-tabular text-white"
            />
          </label>
        </div>
      )}

      {mod.type === 'solidify' && (
        <div className="space-y-2 text-xs">
          <label className="flex items-center justify-between gap-3">
            <span className="text-[#9ca3af]">Grosor</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.02}
              disabled={locked}
              value={Number(params.thickness ?? 0.2)}
              onChange={(e) =>
                onUpdate(
                  { params: { thickness: parseFloat(e.target.value) } },
                  false,
                )
              }
              onPointerUp={() => onUpdate({}, true)}
              className="w-36 accent-[#5ecd6e]"
            />
            <span className="font-mono-tabular w-11 text-right">
              {roundDisplay(Number(params.thickness ?? 0.2), 2)}
            </span>
          </label>
        </div>
      )}

      {mod.type === 'boolean' && (
        <div className="space-y-2 text-xs">
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { op: 'difference', label: 'Diferencia' },
                { op: 'union', label: 'Unión' },
                { op: 'intersection', label: 'Intersec.' },
              ] as { op: BooleanOperation; label: string }[]
            ).map(({ op, label }) => (
              <button
                key={op}
                type="button"
                disabled={locked}
                onClick={() => onUpdate({ params: { operation: op } })}
                className={`h-9 rounded-lg border font-semibold text-[11px] ${
                  (params.operation ?? 'difference') === op
                    ? 'bg-[#16261a] border-[#5ecd6e] text-[#5ecd6e]'
                    : 'bg-[#22252d] border-[#323640] text-[#cbd5e1]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            disabled={locked}
            value={
              typeof params.targetObjectId === 'string'
                ? params.targetObjectId
                : ''
            }
            onChange={(e) =>
              onUpdate({
                params: { targetObjectId: e.target.value || null },
              })
            }
            className="w-full h-9 px-2 rounded-lg bg-[#111317] border border-[#2b2e36] text-xs text-white outline-none"
          >
            <option value="">Seleccionar objeto booleano…</option>
            {allObjects
              .filter((o) => o.id !== objectId && o.objectType === 'mesh')
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
        </div>
      )}

      {(mod.type === 'remesh' || mod.type === 'multires') && (
        <div className="text-[11px] text-[#8e95a2]">
          Configuración activa en LOOPA 2.1 ({mod.type}).
        </div>
      )}
    </div>
  );
};
