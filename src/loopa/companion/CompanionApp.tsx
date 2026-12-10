import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserQRCodeReader } from '@zxing/browser';
import { createPortal } from 'react-dom';
import {
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Eye,
  EyeOff,
  Folder,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  MoreVertical,
  Move,
  PanelRight,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scale,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  Unlock,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { LOOPA_APPS } from '../core/ecosystem/apps';
import type { LoopaAppId } from '../core/ecosystem/types';
import type {
  AxisConstraint,
  ModifierType,
  ObjectTransform,
  WorkMode,
} from '../core/project/types';
import type { BooleanOperation } from '../core/modifiers/booleanModifier';
import { SCULPT_BRUSH_DEFS } from '../core/mesh/sculptBrushes';
import { LoopaSymbol } from '../components/BrandLogo';
import { MaterialPreviewControls } from '../components/MaterialPreviewControls';
import { SculptBrushThumbnail } from '../components/SculptBrushThumbnail';
import {
  CompanionBridgeClient,
  CompanionConnectionStatus,
  CompanionCredentials,
  loadSavedCompanionCredentials,
  resolvePairingInput,
} from './bridgeClient';
import { CompanionViewport } from './CompanionViewport';
import type {
  CompanionCommandAction,
  CompanionEditOperator,
  CompanionModifierSummary,
  CompanionObjectSummary,
  CompanionProjectSnapshot,
} from './protocol';

type CompanionPanel =
  | 'viewer'
  | 'liner'
  | 'tools'
  | 'transform';

type CompanionLinerTab = 'hierarchy' | 'modifiers';

const COMPANION_APP_PRESENTATIONS: Record<
  LoopaAppId,
  {
    shortLabel: string;
    Icon: React.FC<{ className?: string }>;
    panels: CompanionPanel[];
    remoteToolsMessage: string;
  }
> = {
  modeler: {
    shortLabel: 'Modeler',
    Icon: Box,
    panels: ['viewer', 'liner', 'transform'],
    remoteToolsMessage:
      'Controles de selección, transformación, visualización, proporción y edición remota.',
  },
  sculpt: {
    shortLabel: 'Sculpt',
    Icon: Sparkles,
    panels: ['viewer', 'liner'],
    remoteToolsMessage:
      'Cambia pinceles y ajusta tamaño e intensidad; los trazos siguen ejecutándose en el dispositivo principal.',
  },
  uvs: {
    shortLabel: 'UVs',
    Icon: Scissors,
    panels: ['viewer', 'liner'],
    remoteToolsMessage:
      'Selecciona islas UV, transforma, proyecta y empaqueta desde este dispositivo.',
  },
  materials: {
    shortLabel: 'Materiales',
    Icon: SlidersHorizontal,
    panels: ['viewer', 'liner'],
    remoteToolsMessage:
      'Selecciona materiales y asígnalos a los objetos seleccionados.',
  },
  nodes: {
    shortLabel: 'Nodes',
    Icon: Layers,
    panels: ['viewer', 'liner'],
    remoteToolsMessage:
      'Cambia el modo de interacción del editor de nodos principal.',
  },
};

const COMPANION_LAYOUT_STORAGE_KEY = 'loopa_companion_visible_panels_v2';
const DEFAULT_VISIBLE_PANELS_BY_APP: Record<LoopaAppId, CompanionPanel[]> = {
  modeler: ['viewer', 'liner'],
  sculpt: ['viewer', 'liner'],
  uvs: ['viewer', 'liner'],
  materials: ['viewer', 'liner'],
  nodes: ['viewer', 'liner'],
};

function loadVisiblePanelsByApp(): Record<LoopaAppId, CompanionPanel[]> {
  const defaults = Object.fromEntries(
    Object.entries(DEFAULT_VISIBLE_PANELS_BY_APP).map(([appId, panels]) => [
      appId,
      [...panels],
    ]),
  ) as Record<LoopaAppId, CompanionPanel[]>;
  if (typeof localStorage === 'undefined') return defaults;

  try {
    const saved = localStorage.getItem(COMPANION_LAYOUT_STORAGE_KEY);
    if (!saved) return defaults;
    const parsed = JSON.parse(saved) as Partial<Record<LoopaAppId, unknown>>;
    for (const appId of Object.keys(COMPANION_APP_PRESENTATIONS) as LoopaAppId[]) {
      const allowedPanels = COMPANION_APP_PRESENTATIONS[appId].panels;
      const savedPanels = parsed[appId];
      if (!Array.isArray(savedPanels)) continue;
      const validPanels = savedPanels.filter(
        (panel): panel is CompanionPanel =>
          typeof panel === 'string' &&
          allowedPanels.includes(panel as CompanionPanel),
      );
      if (validPanels.length > 0) defaults[appId] = [...new Set(validPanels)];
    }
    return defaults;
  } catch (error) {
    console.error('No se pudo leer la distribución de paneles de Companion:', error);
    return defaults;
  }
}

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

function ToolActionButton({
  label,
  active = false,
  disabled = false,
  onClick,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-10 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'border-[#5ecd6e]/60 bg-[#16261a] text-[#5ecd6e]'
          : 'border-[#323640] bg-[#22252d] text-[#cbd5e1] hover:bg-[#2a2e38]'
      }`}
    >
      {label}
    </button>
  );
}

function CompanionRailButton({
  label,
  compactLabel,
  active = false,
  disabled = false,
  expanded,
  onClick,
}: {
  label: string;
  compactLabel: string;
  active?: boolean;
  disabled?: boolean;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-9 items-center rounded-lg border text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        expanded
          ? 'w-full justify-start px-2.5'
          : 'h-9 w-9 justify-center px-1'
      } ${
        active
          ? 'border-[#5ecd6e]/60 bg-[#16261a] text-[#5ecd6e]'
          : 'border-transparent text-[#9ca3af] hover:bg-[#22252d] hover:text-white'
      }`}
    >
      {expanded ? label : compactLabel}
    </button>
  );
}

function roundDisplay(val: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function getCollectionDepth(
  collectionId: string,
  collectionById: ReadonlyMap<
    string,
    CompanionProjectSnapshot['collections'][number]
  >,
): number {
  const visited = new Set([collectionId]);
  let parentId = collectionById.get(collectionId)?.parentId ?? null;
  let depth = 0;

  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    depth += 1;
    parentId = collectionById.get(parentId)?.parentId ?? null;
  }

  return Math.min(depth, 4);
}

export default function CompanionApp() {
  const [status, setStatus] = useState<CompanionConnectionStatus>(() => {
    if (typeof window === 'undefined') return 'disconnected';
    const params = new URLSearchParams(window.location.search);
    return params.has('session') && params.has('token')
      ? 'connecting'
      : 'disconnected';
  });
  const [snapshot, setSnapshot] = useState<CompanionProjectSnapshot | null>(null);
  const [hostName, setHostName] = useState<string>('LOOPA 2.1');
  const [visiblePanelsByApp, setVisiblePanelsByApp] = useState<
    Record<LoopaAppId, CompanionPanel[]>
  >(loadVisiblePanelsByApp);
  const [viewerFullscreen, setViewerFullscreen] = useState(false);
  const [toolbarExpanded, setToolbarExpanded] = useState(false);
  const [linerTab, setLinerTab] = useState<CompanionLinerTab>('hierarchy');
  const [pairingInput, setPairingInput] = useState('');
  const [deviceName, setDeviceName] = useState('Mi Teléfono');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isPairingBusy, setIsPairingBusy] = useState(false);

  // Camera QR Scanner state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const qrImageInputRef = useRef<HTMLInputElement | null>(null);
  const scannerControlsRef = useRef<{ stop: () => void } | null>(null);

  // Liner rename & collapse state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [objectActionMenuId, setObjectActionMenuId] = useState<string | null>(null);
  const [objectActionMenuPosition, setObjectActionMenuPosition] = useState<{
    left: number;
    top: number;
    maxHeight: number;
  } | null>(null);
  const objectActionMenuRef = useRef<HTMLDivElement | null>(null);
  const objectActionMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [collapsedCols, setCollapsedCols] = useState<Set<string>>(() => new Set());

  // Local draft transform while sliding/stepping to avoid cursor jumps
  const [draftTransform, setDraftTransform] = useState<ObjectTransform | null>(null);
  const transformThrottleRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const clientRef = useRef<CompanionBridgeClient | null>(null);
  const activeAppId = snapshot?.toolState.activeAppId ?? 'modeler';
  const appPresentation = COMPANION_APP_PRESENTATIONS[activeAppId];
  const visiblePanels = visiblePanelsByApp[activeAppId];

  const closeObjectActionMenu = () => {
    setObjectActionMenuId(null);
    setObjectActionMenuPosition(null);
    objectActionMenuTriggerRef.current = null;
  };

  const toggleObjectActionMenu = (
    objectId: string,
    trigger: HTMLButtonElement,
  ) => {
    if (objectActionMenuId === objectId) {
      closeObjectActionMenu();
      return;
    }

    const rect = trigger.getBoundingClientRect();
    const menuWidth = 192;
    const maxHeight = Math.max(160, Math.min(380, window.innerHeight - 16));
    const fitsBelow = rect.bottom + maxHeight + 8 <= window.innerHeight;
    setObjectActionMenuPosition({
      left: Math.max(
        8,
        Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth),
      ),
      top: fitsBelow
        ? rect.bottom + 4
        : Math.max(8, rect.top - maxHeight - 4),
      maxHeight,
    });
    objectActionMenuTriggerRef.current = trigger;
    setObjectActionMenuId(objectId);
  };

  useEffect(() => {
    if (!objectActionMenuId) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (
        objectActionMenuRef.current?.contains(target) ||
        objectActionMenuTriggerRef.current?.contains(target)
      ) {
        return;
      }
      closeObjectActionMenu();
    };
    const closeOnLayoutChange = () => closeObjectActionMenu();

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('scroll', closeOnLayoutChange, true);
    window.addEventListener('resize', closeOnLayoutChange);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('scroll', closeOnLayoutChange, true);
      window.removeEventListener('resize', closeOnLayoutChange);
    };
  }, [objectActionMenuId]);

  useEffect(() => {
    setLinerTab('hierarchy');
    setToolbarExpanded(false);
  }, [activeAppId]);

  useEffect(() => {
    if (!viewerFullscreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewerFullscreen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewerFullscreen]);

  useEffect(() => {
    try {
      localStorage.setItem(
        COMPANION_LAYOUT_STORAGE_KEY,
        JSON.stringify(visiblePanelsByApp),
      );
    } catch (error) {
      console.error('No se pudo guardar la distribución de paneles de Companion:', error);
      setErrorMsg('No se pudo guardar la distribución de paneles en este dispositivo.');
    }
  }, [visiblePanelsByApp]);

  const pushToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2400);
  }, []);

  const stopCameraScanner = useCallback(() => {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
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

  const openToolPanel = () => {
    setToolbarExpanded((expanded) => !expanded);
  };

  const togglePanelVisibility = (panel: CompanionPanel) => {
    if (!appPresentation.panels.includes(panel)) return;
    const isVisible = visiblePanels.includes(panel);
    if (isVisible && visiblePanels.length === 1) return;
    if (isVisible && panel === 'viewer') setViewerFullscreen(false);
    if (panel === 'liner') setViewerFullscreen(false);

    const nextPanels = isVisible
      ? visiblePanels.filter((item) => item !== panel)
      : [...visiblePanels, panel];
    setVisiblePanelsByApp((current) => ({
      ...current,
      [activeAppId]: nextPanels,
    }));
  };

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

  const handleQrValue = useCallback(
    async (rawValue: string) => {
      stopCameraScanner();
      setScannerError(null);
      setPairingInput(rawValue);
      setIsPairingBusy(true);
      try {
        const creds = await resolvePairingInput(rawValue);
        connectWithCredentials(creds);
      } catch (err) {
        setIsPairingBusy(false);
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo emparejar.');
      }
    },
    [connectWithCredentials, stopCameraScanner],
  );

  const handleQrImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const imageUrl = URL.createObjectURL(file);
    try {
      const result = await new BrowserQRCodeReader().decodeFromImageUrl(imageUrl);
      await handleQrValue(result.getText());
    } catch {
      setScannerError(
        'No se detectó un QR válido en la imagen. Intenta tomar otra foto con el código centrado y enfocado.',
      );
    } finally {
      URL.revokeObjectURL(imageUrl);
      input.value = '';
    }
  };

  const handleStartQrScanner = async () => {
    setScannerError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setScannerError(
        'Este navegador requiere una conexión segura para la cámara en vivo. Se abrirá la cámara para tomar una foto del QR.',
      );
      qrImageInputRef.current?.click();
      return;
    }
    setScannerOpen(true);
    try {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
      const video = videoRef.current;
      if (!video) {
        throw new Error('No se pudo preparar la vista de la cámara.');
      }
      let qrFound = false;
      const controls = await new BrowserQRCodeReader().decodeFromVideoDevice(
        undefined,
        video,
        (result, _error, scannerControls) => {
          if (!result || qrFound) return;
          qrFound = true;
          scannerControls.stop();
          scannerControlsRef.current = null;
          void handleQrValue(result.getText());
        },
      );
      if (qrFound) {
        controls.stop();
      } else {
        scannerControlsRef.current = controls;
      }
    } catch (err) {
      setScannerOpen(false);
      setScannerError(
        err instanceof Error
          ? `${err.message} También puedes usar la cámara para tomar una foto del QR.`
          : 'No se pudo acceder a la cámara. Usa la cámara para tomar una foto del QR.',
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

  const collectionDepthById = useMemo(() => {
    if (!snapshot) return new Map<string, number>();
    const collectionById = new Map(
      snapshot.collections.map((collection) => [collection.id, collection]),
    );
    return new Map(
      snapshot.collections.map((collection) => [
        collection.id,
        getCollectionDepth(collection.id, collectionById),
      ]),
    );
  }, [snapshot?.collections]);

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

  const handleReconnect = () => {
    const saved = loadSavedCompanionCredentials();
    if (!saved?.deviceToken) {
      setErrorMsg('No hay una sesión guardada. Escanea el QR del dispositivo principal.');
      return;
    }

    setErrorMsg(null);
    setIsPairingBusy(true);
    setStatus('connecting');
    if (saved.hostName) setHostName(saved.hostName);
    clientRef.current?.connect(saved);
  };

  if (status === 'connecting' && !errorMsg) {
    return (
      <div
        data-testid="companion-connecting-screen"
        className="min-h-screen bg-[#111317] text-[#e4e6eb] flex flex-col items-center justify-center p-4"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-[#2d323d] bg-[#181a1f] p-8 text-center shadow-2xl">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#5ecd6e]/40 bg-[#121418]">
            <LoopaSymbol size={28} />
          </div>
          <Loader2 className="h-6 w-6 animate-spin text-[#5ecd6e]" />
          <div>
            <h1 className="text-sm font-bold text-white">LOOPA Companion</h1>
            <p className="mt-1 text-xs text-[#9ca3af]">
              Conectando con {hostName}…
            </p>
          </div>
        </div>
      </div>
    );
  }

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
                  Apunta la cámara al QR del dispositivo principal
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
            <span>Escanear QR del principal</span>
          </button>
          <input
            ref={qrImageInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => void handleQrImage(event)}
            className="hidden"
            aria-label="Tomar una foto del código QR"
          />

          {scannerError && !scannerOpen && (
            <div className="rounded-lg bg-[#282213] border border-[#f59e0b]/40 px-3 py-2 text-[11px] text-[#fde68a]">
              {scannerError}
              <button
                type="button"
                onClick={() => qrImageInputRef.current?.click()}
                className="mt-2 block font-semibold text-[#5ecd6e] underline underline-offset-2"
              >
                Abrir cámara o elegir imagen
              </button>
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
            En el dispositivo principal abre <strong className="text-[#cbd5e1]">Suite → LOOPA Companion</strong> para vincular el control remoto. Para sincronizar proyectos, usa el botón de sincronización de la galería.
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
      <header className="shrink-0 bg-[#181a1f] border-b border-[#2b2e36] px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#121418] border border-[#5ecd6e]/50 flex items-center justify-center shrink-0">
            <LoopaSymbol size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-white">LOOPA Companion</span>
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
              <span
                data-testid="companion-active-app"
                className="font-semibold text-[#5ecd6e]"
              >
                Principal: {LOOPA_APPS[activeAppId].name}
              </span>
              <span>
                {' · '}
                {snapshot?.projectName ?? hostName}
              </span>
            </div>
          </div>
          <button
            type="button"
            data-testid="companion-viewer-toggle"
            aria-label={visiblePanels.includes('viewer') ? 'Cerrar visor 3D' : 'Abrir visor 3D'}
            aria-pressed={visiblePanels.includes('viewer')}
            title={visiblePanels.includes('viewer') ? 'Cerrar visor 3D' : 'Abrir visor 3D'}
            onClick={() => togglePanelVisibility('viewer')}
            className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold ${
              visiblePanels.includes('viewer')
                ? 'border-[#5ecd6e]/50 bg-[#16261a] text-[#5ecd6e]'
                : 'border-[#323640] bg-[#22252d] text-[#cbd5e1] hover:bg-[#2c313b]'
            }`}
          >
            <Camera className="h-4 w-4" />
            Visor
          </button>
          <button
            type="button"
            data-testid="companion-liner-toggle"
            aria-label={visiblePanels.includes('liner') ? 'Cerrar Liner' : 'Abrir Liner'}
            aria-pressed={visiblePanels.includes('liner')}
            title={visiblePanels.includes('liner') ? 'Cerrar Liner' : 'Abrir Liner'}
            onClick={() => togglePanelVisibility('liner')}
            className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold ${
              visiblePanels.includes('liner')
                ? 'border-[#5ecd6e]/50 bg-[#16261a] text-[#5ecd6e]'
                : 'border-[#323640] bg-[#22252d] text-[#cbd5e1] hover:bg-[#2c313b]'
            }`}
          >
            <PanelRight className="h-4 w-4" />
            Liner
          </button>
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
            onClick={handleReconnect}
            title="Conectar de nuevo"
            aria-label="Conectar de nuevo"
            className="w-9 h-9 rounded-lg bg-[#22252d] hover:bg-[#2c313b] border border-[#323640] text-[#cbd5e1] flex items-center justify-center"
          >
            <RotateCcw className="w-4 h-4" />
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

      <div className="flex min-h-0 flex-1">
        <aside
          aria-label={`Herramientas de ${appPresentation.shortLabel}`}
          className={`relative z-20 flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-[#2b2e36] bg-[#181a1f] py-2 ${
            toolbarExpanded
              ? 'w-64 items-stretch px-2'
              : 'w-12 items-center'
          }`}
        >
          {(
            <button
              type="button"
              aria-label={
                toolbarExpanded
                  ? `Cerrar herramientas de ${appPresentation.shortLabel}`
                  : `Abrir herramientas de ${appPresentation.shortLabel}`
              }
              aria-pressed={toolbarExpanded}
              title={
                toolbarExpanded
                  ? `Cerrar herramientas de ${appPresentation.shortLabel}`
                  : `Abrir herramientas de ${appPresentation.shortLabel}`
              }
              onClick={openToolPanel}
              className={`flex h-10 items-center rounded-lg border ${
                toolbarExpanded
                  ? 'w-full justify-start gap-2 px-3 border-[#5ecd6e]/50 bg-[#16261a] text-[#5ecd6e]'
                  : 'w-10 justify-center border-transparent text-[#8e95a2] hover:bg-[#22252d] hover:text-white'
              }`}
            >
              <Wrench className="h-4 w-4 shrink-0" />
              {toolbarExpanded && (
                <span className="text-[11px] font-semibold">
                  Herramientas {appPresentation.shortLabel}
                </span>
              )}
            </button>
          )}
          {activeAppId === 'modeler' &&
            TRANSFORM_TOOLS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={snapshot?.toolState.activeTool === id}
                title={label}
                onClick={() => sendCommand({ type: 'SET_TOOL', tool: id })}
                className={`flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
                  snapshot?.toolState.activeTool === id
                    ? 'border-[#5ecd6e]/60 bg-[#16261a] text-[#5ecd6e]'
                    : 'border-transparent text-[#8e95a2] hover:bg-[#22252d] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          {activeAppId === 'modeler' && snapshot?.toolState.workMode === 'edit' && (
            <div className="grid gap-1">
              {(
                [
                  ['vertex', 'V', 'Vértices'],
                  ['edge', 'E', 'Aristas'],
                  ['face', 'F', 'Caras'],
                ] as const
              ).map(([mode, label, title]) => (
                <button
                  key={mode}
                  type="button"
                  aria-label={title}
                  aria-pressed={snapshot.toolState.editSelectionMode === mode}
                  title={title}
                  onClick={() =>
                    sendCommand({ type: 'SET_EDIT_SELECTION_MODE', mode })
                  }
                  className={`flex h-9 w-9 items-center justify-center rounded-lg border text-[11px] font-bold ${
                    snapshot.toolState.editSelectionMode === mode
                      ? 'border-[#5ecd6e]/60 bg-[#16261a] text-[#5ecd6e]'
                      : 'border-transparent text-[#8e95a2] hover:bg-[#22252d] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {activeAppId === 'uvs' && snapshot && (
            <div className={toolbarExpanded ? 'space-y-2' : 'flex flex-col gap-1'}>
              <div className={toolbarExpanded ? 'space-y-1' : 'flex flex-col gap-1'}>
                {(
                  [
                    ['vertex', 'Vértices', 'V'],
                    ['edge', 'Aristas', 'E'],
                    ['face', 'Caras', 'F'],
                    ['island', 'Islas', 'I'],
                  ] as const
                ).map(([mode, label, compactLabel]) => (
                  <CompanionRailButton
                    key={mode}
                    label={label}
                    compactLabel={compactLabel}
                    expanded={toolbarExpanded}
                    active={snapshot.toolState.uvQuickState?.selectionMode === mode}
                    disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                    onClick={() =>
                      sendCommand({
                        type: 'UV_WORKSPACE_ACTION',
                        action: { type: 'set_selection_mode', mode },
                      })
                    }
                  />
                ))}
              </div>
              <div className={toolbarExpanded ? 'space-y-1' : 'flex flex-col gap-1'}>
                {(
                  [
                    ['move', 'Mover', 'M'],
                    ['rotate', 'Rotar', 'R'],
                    ['scale', 'Escalar', 'S'],
                  ] as const
                ).map(([tool, label, compactLabel]) => (
                  <CompanionRailButton
                    key={tool}
                    label={label}
                    compactLabel={compactLabel}
                    expanded={toolbarExpanded}
                    active={
                      snapshot.toolState.uvQuickState?.transformTool === tool
                    }
                    disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                    onClick={() =>
                      sendCommand({
                        type: 'UV_WORKSPACE_ACTION',
                        action: { type: 'set_transform_tool', tool },
                      })
                    }
                  />
                ))}
                <CompanionRailButton
                  label="Selección por caja"
                  compactLabel="□"
                  expanded={toolbarExpanded}
                  active={Boolean(snapshot.toolState.uvQuickState?.boxSelectActive)}
                  disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                  onClick={() =>
                    sendCommand({
                      type: 'UV_WORKSPACE_ACTION',
                      action: { type: 'toggle_box_select' },
                    })
                  }
                />
              </div>
              {toolbarExpanded && (
                <>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['single', 'Individual'],
                        ['loop', 'Bucle'],
                      ] as const
                    ).map(([mode, label]) => (
                      <CompanionRailButton
                        key={mode}
                        label={label}
                        compactLabel={label.slice(0, 1)}
                        expanded={toolbarExpanded}
                        active={snapshot.toolState.uvQuickState?.uvSubMode === mode}
                        disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                        onClick={() =>
                          sendCommand({
                            type: 'UV_WORKSPACE_ACTION',
                            action: { type: 'set_uv_submode', mode },
                          })
                        }
                      />
                    ))}
                  </div>
                  <div className="space-y-1">
                    {(
                      [
                        ['select_all', 'Seleccionar todo'],
                        ['deselect_all', 'Deseleccionar'],
                        ['invert_selection', 'Invertir selección'],
                        ['toggle_multi_select', 'Selección múltiple'],
                        ['toggle_keep_connected', 'Mantener conectados'],
                        ['toggle_checker', 'Textura checker'],
                        ['pack', 'Empaquetar islas'],
                      ] as const
                    ).map(([action, label]) => (
                      <CompanionRailButton
                        key={action}
                        label={label}
                        compactLabel={label.slice(0, 1)}
                        expanded={toolbarExpanded}
                        active={
                          action === 'toggle_checker' &&
                            Boolean(snapshot.toolState.uvQuickState?.showChecker) ||
                          action === 'toggle_multi_select' &&
                            Boolean(snapshot.toolState.uvQuickState?.multiSelectMode) ||
                          action === 'toggle_keep_connected' &&
                            Boolean(snapshot.toolState.uvQuickState?.keepConnected)
                        }
                        disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                        onClick={() =>
                          sendCommand({
                            type: 'UV_WORKSPACE_ACTION',
                            action: { type: action },
                          })
                        }
                      />
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['zoom_out', 'Zoom −'],
                        ['zoom_in', 'Zoom +'],
                        ['fit_01', 'Ajustar 0–1'],
                        ['frame_all', 'Encuadrar UVs'],
                        ['reset_view', 'Vista UV inicial'],
                        ['reset_3d_view', 'Centrar visor 3D'],
                      ] as const
                    ).map(([action, label]) => (
                      <CompanionRailButton
                        key={action}
                        label={label}
                        compactLabel={label.slice(0, 1)}
                        expanded={toolbarExpanded}
                        disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                        onClick={() =>
                          sendCommand({
                            type: 'UV_WORKSPACE_ACTION',
                            action: { type: action },
                          })
                        }
                      />
                    ))}
                  </div>
                  <div className="space-y-1">
                    {(
                      [
                        ['sync_from_3d', 'Sincronizar selección desde 3D'],
                        ['sync_to_3d', 'Enviar selección a 3D'],
                        ['weld_selected', 'Soldar UV seleccionados'],
                      ] as const
                    ).map(([action, label]) => (
                      <CompanionRailButton
                        key={action}
                        label={label}
                        compactLabel={label.slice(0, 1)}
                        expanded={toolbarExpanded}
                        disabled={
                          !snapshot.toolState.uvQuickState?.hasMesh ||
                          (action === 'sync_to_3d' &&
                            !snapshot.toolState.uvQuickState?.canSyncTo3D) ||
                          (action === 'weld_selected' &&
                            (snapshot.toolState.uvQuickState?.selectedCount ?? 0) < 2)
                        }
                        onClick={() =>
                          sendCommand({
                            type: 'UV_WORKSPACE_ACTION',
                            action: { type: action },
                          })
                        }
                      />
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['unwrap', 'Desplegar'],
                        ['planar', 'Plana'],
                        ['cylindrical', 'Cilíndrica'],
                        ['spherical', 'Esférica'],
                        ['view', 'Desde vista'],
                      ] as const
                    ).map(([projection, label]) => (
                      <CompanionRailButton
                        key={projection}
                        label={label}
                        compactLabel={label.slice(0, 1)}
                        expanded={toolbarExpanded}
                        disabled={!snapshot.toolState.uvQuickState?.hasMesh}
                        onClick={() =>
                          sendCommand({
                            type: 'UV_WORKSPACE_ACTION',
                            action: { type: 'unwrap', projection },
                          })
                        }
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {activeAppId === 'materials' && snapshot && (
            <div className={toolbarExpanded ? 'w-full space-y-1.5' : 'flex flex-col gap-1'}>
              {toolbarExpanded && snapshot.materials.length > 0 && (
                <label className="block px-1 text-[10px] font-semibold text-[#9ca3af]">
                  Material
                  <select
                    aria-label="Material activo"
                    value={
                      snapshot.toolState.selectedMaterialId ??
                      snapshot.materials[0].id
                    }
                    onChange={(event) =>
                      sendCommand({
                        type: 'SELECT_MATERIAL',
                        materialId: event.currentTarget.value,
                      })
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-[#323640] bg-[#111317] px-2 text-xs text-white"
                  >
                    {snapshot.materials.map((material) => (
                      <option key={material.id} value={material.id}>
                        {material.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(['solid', 'material'] as const).map((mode) => (
                <CompanionRailButton
                  key={mode}
                  label={mode === 'solid' ? 'Vista sólida' : 'Vista de material'}
                  compactLabel={mode === 'solid' ? 'S' : 'M'}
                  expanded={toolbarExpanded}
                  active={snapshot.toolState.displayMode === mode}
                  onClick={() => sendCommand({ type: 'SET_DISPLAY_MODE', mode })}
                />
              ))}
              <CompanionRailButton
                label="Asignar material a la selección"
                compactLabel="A"
                expanded={toolbarExpanded}
                disabled={
                  snapshot.materials.length === 0 ||
                  snapshot.toolState.selectedObjectIds.length === 0
                }
                onClick={() => {
                  const materialId =
                    snapshot.toolState.selectedMaterialId ??
                    snapshot.materials[0]?.id;
                  if (materialId) {
                    sendCommand({
                      type: 'ASSIGN_MATERIAL_TO_SELECTION',
                      materialId,
                    });
                  }
                }}
              />
            </div>
          )}
          {activeAppId === 'nodes' && snapshot && (
            <div className={toolbarExpanded ? 'space-y-1' : 'flex flex-col gap-1'}>
              {(
                [
                  ['select', 'Seleccionar', 'S'],
                  ['move', 'Mover', 'M'],
                  ['connect', 'Conectar', 'C'],
                  ['cut', 'Cortar enlaces', 'X'],
                ] as const
              ).map(([mode, label, compactLabel]) => (
                <CompanionRailButton
                  key={mode}
                  label={label}
                  compactLabel={compactLabel}
                  expanded={toolbarExpanded}
                  active={snapshot.toolState.nodeInteractionMode === mode}
                  onClick={() =>
                    sendCommand({ type: 'SET_NODE_INTERACTION_MODE', mode })
                  }
                />
              ))}
              {toolbarExpanded &&
                (
                  [
                    ['add', 'Añadir nodo'],
                    ['organize', 'Organizar nodos'],
                    ['center', 'Centrar grafo'],
                    ['fit', 'Ajustar vista'],
                    ['duplicate', 'Duplicar nodos'],
                    ['delete', 'Eliminar nodos'],
                  ] as const
                ).map(([action, label]) => (
                  <CompanionRailButton
                    key={action}
                    label={label}
                    compactLabel={label.slice(0, 1)}
                    expanded={toolbarExpanded}
                    disabled={
                      (action === 'duplicate' || action === 'delete') &&
                      (snapshot.toolState.selectedNodeCount ?? 0) === 0
                    }
                    onClick={() =>
                      sendCommand({ type: 'NODE_WORKSPACE_ACTION', action })
                    }
                  />
                ))}
            </div>
          )}
          {activeAppId === 'sculpt' && (
            <button
              type="button"
              aria-label="Activar modo Sculpt"
              aria-pressed={snapshot?.toolState.workMode === 'sculpt'}
              title="Modo Sculpt"
              onClick={() =>
                sendCommand({ type: 'TOGGLE_WORK_MODE', workMode: 'sculpt' })
              }
              className={`flex h-10 w-10 items-center justify-center rounded-lg border ${
                snapshot?.toolState.workMode === 'sculpt'
                  ? 'border-[#5ecd6e]/60 bg-[#16261a] text-[#5ecd6e]'
                  : 'border-transparent text-[#8e95a2] hover:bg-[#22252d] hover:text-white'
              }`}
            >
              <Sparkles className="h-4 w-4" />
            </button>
          )}
          {activeAppId === 'sculpt' && !toolbarExpanded && snapshot && (
            <div className="flex flex-col gap-1">
              {SCULPT_BRUSH_DEFS.map((brush) => {
                const label =
                  brush.label.match(/\(([^)]+)\)/)?.[1] ?? brush.shortLabel;
                const active =
                  snapshot.toolState.sculptSettings.brush === brush.id;
                return (
                  <button
                    key={brush.id}
                    type="button"
                    aria-label={label}
                    aria-pressed={active}
                    title={brush.description}
                    onClick={() =>
                      sendCommand({
                        type: 'SET_SCULPT_BRUSH',
                        brush: brush.id,
                      })
                    }
                    className={`flex h-9 w-9 items-center justify-center rounded-lg border p-0.5 ${
                      active
                        ? 'border-[#fbbf24] bg-[#2a2314]'
                        : 'border-transparent hover:border-[#2c313d] hover:bg-[#22252d]'
                    }`}
                  >
                    <SculptBrushThumbnail
                      brush={brush.id}
                      active={active}
                      compact
                    />
                  </button>
                );
              })}
            </div>
          )}
          {activeAppId === 'sculpt' && toolbarExpanded && snapshot && (
            <div className="mt-2 flex min-h-0 flex-col gap-3 overflow-y-auto px-1 pb-2">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#8e95a2]">
                Pinceles
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SCULPT_BRUSH_DEFS.map((brush) => {
                  const label =
                    brush.label.match(/\(([^)]+)\)/)?.[1] ?? brush.shortLabel;
                  const active =
                    snapshot.toolState.sculptSettings.brush === brush.id;
                  return (
                    <button
                      key={brush.id}
                      type="button"
                      aria-label={label}
                      aria-pressed={active}
                      title={brush.description}
                      onClick={() =>
                        sendCommand({
                          type: 'SET_SCULPT_BRUSH',
                          brush: brush.id,
                        })
                      }
                      className={`flex min-h-[72px] flex-col items-stretch gap-1 rounded-lg border p-1.5 text-left ${
                        active
                          ? 'border-[#fbbf24] bg-[#2a2314] text-[#fef3c7]'
                          : 'border-[#2c313d] bg-[#1a1d24] text-[#d1d5db] hover:bg-[#232732] hover:text-white'
                      }`}
                    >
                      <SculptBrushThumbnail
                        brush={brush.id}
                        active={active}
                        compact={false}
                      />
                      <span className="truncate text-[10px] font-semibold">
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <label className="block text-[10px] text-[#9ca3af]">
                Tamaño: {snapshot.toolState.sculptSettings.radius.toFixed(2)}
                <input
                  type="range"
                  aria-label="Tamaño del pincel"
                  min="0.05"
                  max="3"
                  step="0.05"
                  value={Math.min(3, snapshot.toolState.sculptSettings.radius)}
                  onChange={(event) =>
                    sendCommand({
                      type: 'SET_SCULPT_SETTINGS',
                      patch: { radius: Number(event.currentTarget.value) },
                    })
                  }
                  className="mt-1 w-full accent-[#fbbf24]"
                />
              </label>
              <label className="block text-[10px] text-[#9ca3af]">
                Intensidad: {snapshot.toolState.sculptSettings.strength.toFixed(2)}
                <input
                  type="range"
                  aria-label="Intensidad del pincel"
                  min="0.02"
                  max="1"
                  step="0.02"
                  value={snapshot.toolState.sculptSettings.strength}
                  onChange={(event) =>
                    sendCommand({
                      type: 'SET_SCULPT_SETTINGS',
                      patch: { strength: Number(event.currentTarget.value) },
                    })
                  }
                  className="mt-1 w-full accent-[#38bdf8]"
                />
              </label>
              <ToolActionButton
                label="Invertir"
                active={snapshot.toolState.sculptSettings.invert}
                onClick={() =>
                  sendCommand({
                    type: 'SET_SCULPT_SETTINGS',
                    patch: {
                      invert: !snapshot.toolState.sculptSettings.invert,
                    },
                  })
                }
              />
            </div>
          )}
        </aside>

        <main
          className={`loopa-scroll min-h-0 min-w-0 flex-1 overflow-hidden ${
            visiblePanels.includes('liner') ? 'p-3' : 'p-0'
          }`}
        >
          {!snapshot ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 py-12 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-[#5ecd6e]" />
              <p className="text-xs text-[#9ca3af]">
                Sincronizando estado de escena desde LOOPA 2.1…
              </p>
            </div>
          ) : (
            <div className="flex h-full min-h-0 min-w-0 flex-col gap-3 md:flex-row">
              {visiblePanels.includes('viewer') && (
              <section
                data-testid="companion-tab-viewer"
                className={`relative flex min-h-0 min-w-0 flex-1 flex-col gap-2 ${
                  viewerFullscreen
                    ? 'fixed inset-0 z-[100] bg-[#111317] p-3'
                    : ''
                }`}
              >
                {visiblePanels.includes('liner') && (
                <div className="flex shrink-0 items-center justify-between px-1">
                  <h2 className="text-xs font-semibold text-white">Visor 3D</h2>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Modo de visualización del visor"
                      value={snapshot.toolState.displayMode}
                      onChange={(event) =>
                        sendCommand({
                          type: 'SET_DISPLAY_MODE',
                          mode: event.currentTarget.value as
                            | 'wireframe'
                            | 'solid'
                            | 'xray'
                            | 'material',
                        })
                      }
                      className="h-9 max-w-40 rounded-lg border border-[#343a47] bg-[#181a1f] px-2 text-[10px] font-semibold text-[#cbd5e1] outline-none focus:border-[#5ecd6e]"
                    >
                      <option value="wireframe">Wireframe</option>
                      <option value="solid">Sólido</option>
                      <option value="xray">X-Ray</option>
                      <option value="material">Material Preview</option>
                    </select>
                    <button
                      type="button"
                      aria-label={
                        viewerFullscreen
                          ? 'Salir de pantalla completa'
                          : 'Expandir visor a pantalla completa'
                      }
                      title={
                        viewerFullscreen
                          ? 'Salir de pantalla completa'
                          : 'Pantalla completa'
                      }
                      onClick={() => setViewerFullscreen((fullscreen) => !fullscreen)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#343a47] bg-[#181a1f] text-[#cbd5e1] hover:bg-[#22252d]"
                    >
                      {viewerFullscreen ? (
                        <Minimize2 className="h-4 w-4" />
                      ) : (
                        <Maximize2 className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
                )}
                <div className="relative min-h-0 flex-1">
                  <CompanionViewport
                    objects={snapshot.objects}
                    selectedObjectId={snapshot.toolState.selectedObjectId}
                    backgroundColor={snapshot.viewportBackgroundColor ?? '#1d1f24'}
                    backgroundMode={snapshot.materialBackgroundMode ?? 'default'}
                    displayMode={snapshot.toolState.displayMode}
                    showGrid={snapshot.toolState.showGrid}
                    materialProfile={
                      activeAppId === 'materials' ||
                      snapshot.toolState.displayMode === 'material'
                    }
                    environmentRotation={snapshot.materialEnvironmentRotation ?? 0}
                    environmentIntensity={snapshot.materialEnvironmentIntensity ?? 1}
                    className="h-full min-h-0"
                  />
                  <MaterialPreviewControls
                      className="left-3 top-3"
                      backgroundMode={snapshot.materialBackgroundMode ?? 'default'}
                      backgroundColor={snapshot.materialBackgroundColor ?? '#15181e'}
                      environmentRotation={snapshot.materialEnvironmentRotation ?? 0}
                      environmentIntensity={snapshot.materialEnvironmentIntensity ?? 1}
                      onChangeBackgroundMode={(materialBackgroundMode) =>
                        sendCommand({
                          type: 'SET_MATERIAL_ENVIRONMENT',
                          patch: { materialBackgroundMode },
                        })
                      }
                      onChangeBackgroundColor={(materialBackgroundColor) =>
                        sendCommand({
                          type: 'SET_MATERIAL_ENVIRONMENT',
                          patch: { materialBackgroundColor },
                        })
                      }
                      onChangeEnvironmentRotation={(materialEnvironmentRotation) =>
                        sendCommand({
                          type: 'SET_MATERIAL_ENVIRONMENT',
                          patch: { materialEnvironmentRotation },
                        })
                      }
                      onChangeEnvironmentIntensity={(materialEnvironmentIntensity) =>
                        sendCommand({
                          type: 'SET_MATERIAL_ENVIRONMENT',
                          patch: { materialEnvironmentIntensity },
                        })
                      }
                  />
                </div>
                {!viewerFullscreen && visiblePanels.includes('liner') && (
                  <p className="shrink-0 px-1 text-[11px] text-[#8e95a2]">
                    Gira y acerca la cámara con gestos; la geometría se edita en LOOPA.
                  </p>
                )}
              </section>
              )}

              {visiblePanels.includes('liner') &&
                visiblePanels.some((panel) => panel !== 'viewer') && (
              <aside
                aria-label="Paneles del Liner y propiedades"
                className={`loopa-scroll flex min-h-0 w-full shrink-0 flex-col gap-3 overflow-y-auto md:max-h-full ${
                  visiblePanels.includes('viewer')
                    ? 'max-h-[35dvh] md:w-[320px] lg:w-[360px]'
                    : 'md:flex-1'
                }`}
              >
            {visiblePanels.includes('liner') && (
              <section data-testid="companion-tab-liner" className="order-1 space-y-2.5">
                <div className="flex items-center justify-between rounded-xl border border-[#2b2e36] bg-[#181a1f] px-3 py-2.5">
                  <div className="min-w-0">
                    <h2 className="text-xs font-bold text-white">Liner</h2>
                    <p className="mt-0.5 truncate text-[10px] text-[#8e95a2]">
                      Escena: {snapshot.activeSceneName}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#111317] px-2 py-1 text-[10px] font-mono-tabular text-[#9ca3af]">
                    {snapshot.objects.length} objetos
                  </span>
                </div>

                <div
                  role="tablist"
                  aria-label="Secciones del Liner"
                  className="grid grid-cols-2 gap-1 rounded-xl border border-[#2b2e36] bg-[#181a1f] p-1"
                >
                  {([
                    ['hierarchy', 'Jerarquía', Layers],
                    ['modifiers', 'Modificadores', SlidersHorizontal],
                  ] as const).map(([tab, label, Icon]) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={linerTab === tab}
                      onClick={() => setLinerTab(tab)}
                      className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg text-[11px] font-semibold ${
                        linerTab === tab
                          ? 'bg-[#2a2f3a] text-[#5ecd6e]'
                          : 'text-[#9ca3af] hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                {linerTab === 'hierarchy' && snapshot.collections.map((col) => {
                  const colObjects = snapshot.objects.filter(
                    (o) => o.collectionId === col.id,
                  );
                  const collapsed = collapsedCols.has(col.id);
                  return (
                    <div
                      key={col.id}
                      style={{
                        marginLeft: `${(collectionDepthById.get(col.id) ?? 0) * 12}px`,
                      }}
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
                                      className="relative shrink-0"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        aria-label={`Más opciones para ${obj.name}`}
                                        aria-expanded={objectActionMenuId === obj.id}
                                        onClick={(event) =>
                                          toggleObjectActionMenu(
                                            obj.id,
                                            event.currentTarget,
                                          )
                                        }
                                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#22252d] text-[#cbd5e1] hover:bg-[#2c313b]"
                                      >
                                        <MoreVertical className="h-4 w-4" />
                                      </button>
                                      {objectActionMenuId === obj.id &&
                                        objectActionMenuPosition &&
                                        typeof document !== 'undefined' &&
                                        createPortal(
                                        <div
                                          ref={objectActionMenuRef}
                                          role="menu"
                                          style={{
                                            left: objectActionMenuPosition.left,
                                            top: objectActionMenuPosition.top,
                                            maxHeight: objectActionMenuPosition.maxHeight,
                                          }}
                                          className="fixed z-[1000] w-48 overflow-y-auto rounded-xl border border-[#343a47] bg-[#181a1f] p-1.5 shadow-2xl"
                                        >
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setRenamingId(obj.id);
                                              setRenameDraft(obj.name);
                                              closeObjectActionMenu();
                                            }}
                                            className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#cbd5e1] hover:bg-[#252a33]"
                                          >
                                            <Pencil className="h-3.5 w-3.5" />
                                            Renombrar
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              sendCommand({
                                                type: 'DUPLICATE_OBJECT',
                                                objectId: obj.id,
                                              });
                                              closeObjectActionMenu();
                                            }}
                                            className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#cbd5e1] hover:bg-[#252a33]"
                                          >
                                            <Copy className="h-3.5 w-3.5" />
                                            Duplicar
                                          </button>
                                          {obj.objectType === 'mesh' && (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  sendCommand({
                                                    type: 'SET_OBJECT_SHADING',
                                                    objectId: obj.id,
                                                    shading: 'smooth',
                                                  });
                                                  closeObjectActionMenu();
                                                }}
                                                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#cbd5e1] hover:bg-[#252a33]"
                                              >
                                                <Sparkles className="h-3.5 w-3.5" />
                                                Shade Smooth
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  sendCommand({
                                                    type: 'SET_OBJECT_SHADING',
                                                    objectId: obj.id,
                                                    shading: 'flat',
                                                  });
                                                  closeObjectActionMenu();
                                                }}
                                                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#cbd5e1] hover:bg-[#252a33]"
                                              >
                                                <Box className="h-3.5 w-3.5" />
                                                Shade Flat
                                              </button>
                                            </>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              sendCommand({
                                                type: 'TOGGLE_VISIBILITY',
                                                objectId: obj.id,
                                              });
                                              closeObjectActionMenu();
                                            }}
                                            className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#cbd5e1] hover:bg-[#252a33]"
                                          >
                                            {obj.visible ? (
                                              <EyeOff className="h-3.5 w-3.5" />
                                            ) : (
                                              <Eye className="h-3.5 w-3.5" />
                                            )}
                                            {obj.visible ? 'Ocultar' : 'Mostrar'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              sendCommand({
                                                type: 'TOGGLE_OBJECT_LOCK',
                                                objectId: obj.id,
                                              });
                                              closeObjectActionMenu();
                                            }}
                                            className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#cbd5e1] hover:bg-[#252a33]"
                                          >
                                            {obj.locked ? (
                                              <Unlock className="h-3.5 w-3.5" />
                                            ) : (
                                              <Lock className="h-3.5 w-3.5" />
                                            )}
                                            {obj.locked ? 'Desbloquear selección' : 'Bloquear selección'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              sendCommand({
                                                type: 'DELETE_OBJECT',
                                                objectId: obj.id,
                                              });
                                              closeObjectActionMenu();
                                            }}
                                            className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-[#fca5a5] hover:bg-[#331e22]"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            Eliminar
                                          </button>
                                        </div>,
                                        document.body,
                                      )}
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

            {visiblePanels.includes('liner') && (
              <section data-testid="companion-tab-properties" className="order-3 max-h-[35dvh] shrink-0 space-y-3 overflow-y-auto">
                <h2 className="px-1 text-[11px] font-bold uppercase tracking-wide text-[#9ca3af]">
                  Propiedades
                </h2>
                {!selectedObject ? (
                  <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-6 text-center text-xs text-[#9ca3af]">
                    Selecciona un objeto desde Escena para consultar sus propiedades.
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5">
                      <div className="text-sm font-bold text-white">{selectedObject.name}</div>
                      <div className="mt-1 text-[11px] text-[#8e95a2]">
                        {selectedObject.objectType} · {selectedObject.visible ? 'Visible' : 'Oculto'}
                        {selectedObject.locked ? ' · Bloqueado' : ''}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5">
                      <div className="text-xs font-semibold text-white">Geometría</div>
                      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                        {[
                          ['Vértices', selectedObject.vertexCount],
                          ['Aristas', selectedObject.edgeCount],
                          ['Caras', selectedObject.faceCount],
                        ].map(([label, count]) => (
                          <div key={label} className="rounded-lg bg-[#111317] p-2">
                            <div className="text-sm font-bold text-[#5ecd6e]">{count}</div>
                            <div className="text-[10px] text-[#8e95a2]">{label}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                    {(
                      [
                        ['Posición', selectedObject.transform.position],
                        ['Rotación', selectedObject.transform.rotation.map((r) => roundDisplay(r * RAD_TO_DEG, 1))],
                        ['Escala', selectedObject.transform.scale],
                      ] as [string, number[]][]
                    ).map(([label, values]) => (
                      <div key={label} className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5">
                        <div className="text-xs font-semibold text-white">{label}</div>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {values.map((value, index) => (
                            <div key={index} className="rounded-lg bg-[#111317] px-2 py-2 text-center">
                              <div className="text-[10px] font-bold text-[#8e95a2]">{'XYZ'[index]}</div>
                              <div className="mt-1 text-xs font-mono-tabular text-white">{roundDisplay(value, 3)}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                    <div className="rounded-xl bg-[#181a1f] border border-[#2b2e36] p-3.5">
                      <div className="text-xs font-semibold text-white">Modificadores</div>
                      {selectedObject.modifiers.length === 0 ? (
                        <p className="mt-2 text-[11px] text-[#8e95a2]">Sin modificadores</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {selectedObject.modifiers.map((modifier) => (
                            <li key={modifier.id} className="flex justify-between gap-2 text-[11px]">
                              <span className="text-[#cbd5e1]">{modifier.type}</span>
                              <span className={modifier.enabled ? 'text-[#5ecd6e]' : 'text-[#8e95a2]'}>
                                {modifier.enabled ? 'Activo' : 'Pausado'}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </section>
            )}

            {/* 2. HERRAMIENTAS */}
            {visiblePanels.includes('tools') && (
              <section data-testid="companion-tab-tools" className="order-4 space-y-3">
                <div className="rounded-2xl border border-[#2b2e36] bg-[#181a1f] p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#5ecd6e]/40 bg-[#16261a] text-[#5ecd6e]">
                      <appPresentation.Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white">
                        {LOOPA_APPS[activeAppId].name}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#8e95a2]">
                        {appPresentation.remoteToolsMessage}
                      </p>
                    </div>
                  </div>
                  {activeAppId === 'modeler' && (
                    <div className="mt-4 rounded-xl border border-[#2b2e36] bg-[#111317] px-3 py-2.5">
                      <span className="text-[10px] uppercase tracking-wide text-[#8e95a2]">
                        Herramienta activa
                      </span>
                      <div className="mt-1 text-xs font-semibold text-[#5ecd6e]">
                        {TRANSFORM_TOOLS.find(
                          ({ id }) => id === snapshot.toolState.activeTool,
                        )?.label ?? 'Seleccionar'}
                      </div>
                    </div>
                  )}
                  {activeAppId !== 'modeler' && (
                    <div className="mt-4 rounded-xl border border-[#2b2e36] bg-[#111317] px-3 py-2.5">
                      <span className="text-[10px] uppercase tracking-wide text-[#8e95a2]">
                        Proyecto compartido
                      </span>
                      <div className="mt-1 text-xs font-semibold text-white">
                        {snapshot.projectName} · {snapshot.activeSceneName}
                      </div>
                    </div>
                  )}
                  {activeAppId === 'modeler' && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {TRANSFORM_TOOLS.map(({ id, label, Icon }) => {
                        const active = snapshot.toolState.activeTool === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-label={label}
                            aria-pressed={active}
                            onClick={() => sendCommand({ type: 'SET_TOOL', tool: id })}
                            className={`flex min-h-[48px] items-center gap-2 rounded-xl border px-3 text-left text-xs font-semibold ${
                              active
                                ? 'border-[#5ecd6e] bg-[#16261a] text-[#5ecd6e]'
                                : 'border-[#323640] bg-[#22252d] text-[#cbd5e1] hover:bg-[#2a2e38]'
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {activeAppId === 'modeler' && (
                    <div className="mt-4 space-y-4">
                      <div className="space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[#8e95a2]">
                          Modo y selección
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              ['vertex', 'Vértices'],
                              ['edge', 'Aristas'],
                              ['face', 'Caras'],
                            ] as const
                          ).map(([mode, label]) => (
                            <ToolActionButton
                              key={mode}
                              label={label}
                              active={
                                snapshot.toolState.workMode === 'edit' &&
                                snapshot.toolState.editSelectionMode === mode
                              }
                              onClick={() => {
                                if (snapshot.toolState.workMode !== 'edit') {
                                  sendCommand({
                                    type: 'TOGGLE_WORK_MODE',
                                    workMode: 'edit',
                                  });
                                }
                                sendCommand({ type: 'SET_EDIT_SELECTION_MODE', mode });
                              }}
                            />
                          ))}
                          <ToolActionButton
                            label="Modo objeto"
                            active={snapshot.toolState.workMode === 'object'}
                            onClick={() =>
                              sendCommand({ type: 'TOGGLE_WORK_MODE', workMode: 'object' })
                            }
                          />
                          <ToolActionButton
                            label="Todo"
                            disabled={snapshot.toolState.workMode !== 'edit'}
                            onClick={() =>
                              sendCommand({ type: 'SELECT_EDIT_COMPONENTS', action: 'all' })
                            }
                          />
                          <ToolActionButton
                            label="Nada"
                            disabled={snapshot.toolState.workMode !== 'edit'}
                            onClick={() =>
                              sendCommand({ type: 'SELECT_EDIT_COMPONENTS', action: 'none' })
                            }
                          />
                        </div>
                        {snapshot.toolState.workMode === 'edit' && (
                          <div className="grid grid-cols-3 gap-1.5">
                            {(snapshot.toolState.editSelectionMode === 'edge'
                              ? ([
                                  ['single', 'Individual'],
                                  ['loop', 'Loop'],
                                  ['ring', 'Anillo'],
                                ] as const)
                              : ([
                                  ['single', 'Individual'],
                                  ['loop', 'Loop'],
                                ] as const)
                            ).map(([tool, label]) => {
                              const currentTool =
                                snapshot.toolState.editSelectionMode === 'vertex'
                                  ? snapshot.toolState.vertexSelectionTool
                                  : snapshot.toolState.editSelectionMode === 'edge'
                                    ? snapshot.toolState.edgeSelectionTool
                                    : snapshot.toolState.faceSelectionTool;
                              return (
                                <ToolActionButton
                                  key={tool}
                                  label={label}
                                  active={currentTool === tool}
                                  onClick={() =>
                                    sendCommand({
                                      type: 'SET_COMPONENT_SELECTION_TOOL',
                                      selectionMode: snapshot.toolState.editSelectionMode,
                                      tool,
                                    })
                                  }
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[#8e95a2]">
                          Transformación y visuales
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {(['free', 'x', 'y', 'z'] as AxisConstraint[]).map((axis) => (
                            <ToolActionButton
                              key={axis}
                              label={axis === 'free' ? 'Libre' : axis.toUpperCase()}
                              active={snapshot.toolState.axisConstraint === axis}
                              disabled={snapshot.toolState.activeTool !== 'move'}
                              onClick={() =>
                                sendCommand({ type: 'SET_AXIS_CONSTRAINT', axis })
                              }
                            />
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <ToolActionButton
                            label="Cuadrícula"
                            active={snapshot.toolState.showGrid}
                            onClick={() =>
                              sendCommand({
                                type: 'TOGGLE_VIEW_SETTING',
                                setting: 'grid',
                              })
                            }
                          />
                          <ToolActionButton
                            label="Rayos X"
                            active={snapshot.toolState.displayMode === 'xray'}
                            onClick={() =>
                              sendCommand({
                                type: 'TOGGLE_VIEW_SETTING',
                                setting: 'xray',
                              })
                            }
                          />
                          <ToolActionButton
                            label="Orientación"
                            active={snapshot.toolState.showFaceOrientation}
                            onClick={() =>
                              sendCommand({
                                type: 'TOGGLE_VIEW_SETTING',
                                setting: 'faceOrientation',
                              })
                            }
                          />
                          <ToolActionButton
                            label="Recalcular normales"
                            disabled={snapshot.toolState.workMode !== 'edit'}
                            onClick={() =>
                              sendCommand({ type: 'NORMALS_ACTION', action: 'recalculate' })
                            }
                          />
                          <ToolActionButton
                            label="Invertir normales"
                            disabled={snapshot.toolState.workMode !== 'edit'}
                            onClick={() =>
                              sendCommand({ type: 'NORMALS_ACTION', action: 'flip' })
                            }
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[#8e95a2]">
                          Edición proporcional
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <ToolActionButton
                            label="Proporcional"
                            active={snapshot.toolState.proportionalSettings.enabled}
                            onClick={() =>
                              sendCommand({ type: 'TOGGLE_PROPORTIONAL_EDITING' })
                            }
                          />
                          <ToolActionButton
                            label="Solo conectados"
                            active={snapshot.toolState.proportionalSettings.connectedOnly}
                            disabled={!snapshot.toolState.proportionalSettings.enabled}
                            onClick={() =>
                              sendCommand({ type: 'TOGGLE_PROPORTIONAL_CONNECTED' })
                            }
                          />
                        </div>
                        <label className="block text-[10px] text-[#9ca3af]">
                          Radio: {snapshot.toolState.proportionalSettings.radius.toFixed(2)}
                          <input
                            type="range"
                            min="0.05"
                            max="10"
                            step="0.05"
                            value={snapshot.toolState.proportionalSettings.radius}
                            disabled={!snapshot.toolState.proportionalSettings.enabled}
                            onChange={(event) =>
                              sendCommand({
                                type: 'SET_PROPORTIONAL_RADIUS',
                                radius: Number(event.currentTarget.value),
                              })
                            }
                            className="mt-1 w-full accent-[#5ecd6e] disabled:opacity-40"
                          />
                        </label>
                      </div>

                      <div className="space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[#8e95a2]">
                          Herramientas adicionales
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <ToolActionButton
                            label="Duplicar objeto"
                            disabled={!selectedObject}
                            onClick={() =>
                              sendCommand({ type: 'DUPLICATE_SELECTED_OBJECT' })
                            }
                          />
                          {(
                            [
                              ['extrude', 'Extruir'],
                              ['inset', 'Inset'],
                              ['subdivide', 'Subdividir'],
                              ['bevel', 'Bisel'],
                              ['loop_cut', 'Loop Cut'],
                            ] as const
                          ).map(([operator, label]) => (
                            <ToolActionButton
                              key={operator}
                              label={label}
                              disabled={
                                snapshot.toolState.workMode !== 'edit' ||
                                snapshot.toolState.selectedComponentCount === 0
                              }
                              onClick={() =>
                                sendCommand({
                                  type: 'START_EDIT_OPERATOR',
                                  operator,
                                })
                              }
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  {activeAppId === 'uvs' && (
                    <div className="mt-4 space-y-3">
                      {snapshot.toolState.uvQuickState?.hasMesh ? (
                        <>
                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                ['vertex', 'Vértices'],
                                ['edge', 'Aristas'],
                                ['face', 'Caras'],
                                ['island', 'Islas'],
                              ] as const
                            ).map(([mode, label]) => (
                              <ToolActionButton
                                key={mode}
                                label={label}
                                active={
                                  snapshot.toolState.uvQuickState?.selectionMode === mode
                                }
                                onClick={() =>
                                  sendCommand({
                                    type: 'UV_WORKSPACE_ACTION',
                                    action: { type: 'set_selection_mode', mode },
                                  })
                                }
                              />
                            ))}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                ['move', 'Mover'],
                                ['rotate', 'Rotar'],
                                ['scale', 'Escalar'],
                              ] as const
                            ).map(([tool, label]) => (
                              <ToolActionButton
                                key={tool}
                                label={label}
                                active={
                                  snapshot.toolState.uvQuickState?.transformTool === tool
                                }
                                onClick={() =>
                                  sendCommand({
                                    type: 'UV_WORKSPACE_ACTION',
                                    action: { type: 'set_transform_tool', tool },
                                  })
                                }
                              />
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                ['select_all', 'Seleccionar todo'],
                                ['deselect_all', 'Deseleccionar'],
                                ['invert_selection', 'Invertir selección'],
                                ['toggle_box_select', 'Selección por caja'],
                                ['toggle_checker', 'Textura checker'],
                                ['pack', 'Empaquetar islas'],
                              ] as const
                            ).map(([action, label]) => (
                              <ToolActionButton
                                key={action}
                                label={label}
                                active={
                                  action === 'toggle_checker' &&
                                  Boolean(snapshot.toolState.uvQuickState?.showChecker)
                                }
                                onClick={() =>
                                  sendCommand({
                                    type: 'UV_WORKSPACE_ACTION',
                                    action: { type: action },
                                  })
                                }
                              />
                            ))}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                ['unwrap', 'Desplegar'],
                                ['planar', 'Planar'],
                                ['cylindrical', 'Cilíndrica'],
                                ['spherical', 'Esférica'],
                                ['view', 'Desde vista'],
                              ] as const
                            ).map(([projection, label]) => (
                              <ToolActionButton
                                key={projection}
                                label={label}
                                onClick={() =>
                                  sendCommand({
                                    type: 'UV_WORKSPACE_ACTION',
                                    action: { type: 'unwrap', projection },
                                  })
                                }
                              />
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-[#9ca3af]">
                          Selecciona una malla para habilitar las herramientas UV.
                        </p>
                      )}
                    </div>
                  )}
                  {activeAppId === 'materials' && (
                    <div className="mt-4 space-y-2">
                      {snapshot.materials.length > 0 ? (
                        <>
                          <label className="block text-[10px] font-semibold text-[#9ca3af]">
                            Material
                            <select
                              value={snapshot.toolState.selectedMaterialId ?? snapshot.materials[0].id}
                              onChange={(event) =>
                                sendCommand({
                                  type: 'SELECT_MATERIAL',
                                  materialId: event.currentTarget.value,
                                })
                              }
                              className="mt-1 h-10 w-full rounded-lg border border-[#323640] bg-[#111317] px-2 text-xs text-white"
                            >
                              {snapshot.materials.map((material) => (
                                <option key={material.id} value={material.id}>
                                  {material.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <ToolActionButton
                            label="Asignar a selección"
                            disabled={snapshot.toolState.selectedObjectIds.length === 0}
                            onClick={() => {
                              const materialId =
                                snapshot.toolState.selectedMaterialId ??
                                snapshot.materials[0]?.id;
                              if (materialId) {
                                sendCommand({
                                  type: 'ASSIGN_MATERIAL_TO_SELECTION',
                                  materialId,
                                });
                              }
                            }}
                          />
                        </>
                      ) : (
                        <p className="text-xs text-[#9ca3af]">
                          El proyecto todavía no tiene materiales.
                        </p>
                      )}
                    </div>
                  )}
                  {activeAppId === 'nodes' && (
                    <div className="mt-4 grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ['select', 'Seleccionar'],
                          ['move', 'Mover'],
                          ['connect', 'Conectar'],
                          ['cut', 'Cortar enlaces'],
                        ] as const
                      ).map(([mode, label]) => (
                        <ToolActionButton
                          key={mode}
                          label={label}
                          active={snapshot.toolState.nodeInteractionMode === mode}
                          onClick={() =>
                            sendCommand({
                              type: 'SET_NODE_INTERACTION_MODE',
                              mode,
                            })
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 3. PROPIEDADES / TRANSFORMACIÓN */}
            {visiblePanels.includes('transform') && (
              <section data-testid="companion-tab-transform" className="order-5 space-y-3">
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
            {visiblePanels.includes('liner') && linerTab === 'modifiers' && (
              <section data-testid="companion-tab-modifiers" className="order-2 space-y-3">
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
              </aside>
              )}
            </div>
          )}
        </main>
      </div>

    </div>
  );
}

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
