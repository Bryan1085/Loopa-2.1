import { useEffect, useRef, useState } from 'react';
import { BrowserQRCodeReader } from '@zxing/browser';
import {
  Camera,
  Check,
  Copy,
  Link2,
  LoaderCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import type { ProjectData } from '../core/project/types';
import {
  createProjectSyncSession,
  joinProjectCompanion,
  linkProjectSyncCompanion,
  loadProjectSyncCredentials,
  type ProjectSyncCredentials,
  type ProjectSyncCompanionLink,
  rotateProjectSyncJoinCode,
  saveProjectSyncCredentials,
} from '../cloud-sync/client';
import type { CompanionPairingInfo } from '../companion/useCompanionBridge';

type ProjectSyncMode = 'host' | 'join';

interface ProjectSyncModalProps {
  mode: ProjectSyncMode;
  project: ProjectData;
  onClose: () => void;
  onSessionReady: (credentials: ProjectSyncCredentials) => void;
  onEnsureCompanionPairing: () => Promise<CompanionPairingInfo | null>;
}

const JOIN_CODE_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;

export function buildCompanionConnectUrl(pairing: {
  sessionId: string;
  token: string;
  hostName: string;
}): string {
  const params = new URLSearchParams({
    session: pairing.sessionId,
    token: pairing.token,
    host: pairing.hostName,
  });
  return `/companion?${params.toString()}`;
}

function normalizeJoinCode(value: string): string {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    const code =
      url.searchParams.get('projectSyncCode') ??
      url.searchParams.get('joinCode') ??
      url.searchParams.get('code');
    if (code) return code.replace(/[\s-]/g, '').toUpperCase();
  } catch {
    // The QR payload may be the code itself rather than a URL.
  }
  return trimmed.replace(/[\s-]/g, '').toUpperCase();
}

function getDeviceName(): string {
  const platform =
    typeof navigator !== 'undefined' && navigator.userAgent
      ? navigator.userAgent.includes('iPad')
        ? 'iPad'
        : navigator.userAgent.includes('Android')
          ? 'Android'
          : navigator.userAgent.includes('iPhone')
            ? 'iPhone'
            : 'Equipo'
      : 'Dispositivo';
  return `LOOPA · ${platform}`;
}

function formatRemainingTime(expiresAt: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function ProjectSyncModal({
  mode,
  project,
  onClose,
  onSessionReady,
  onEnsureCompanionPairing,
}: ProjectSyncModalProps) {
  const [credentials, setCredentials] = useState<ProjectSyncCredentials | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const projectRef = useRef(project);
  const onSessionReadyRef = useRef(onSessionReady);
  const scannerStopRef = useRef<(() => void) | null>(null);
  const scannerAttemptRef = useRef(0);

  projectRef.current = project;
  onSessionReadyRef.current = onSessionReady;

  const persistSession = (next: ProjectSyncCredentials) => {
    saveProjectSyncCredentials(next);
    setCredentials(next);
    onSessionReadyRef.current(next);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (mode !== 'host') {
      setCredentials(null);
      setError(null);
      return;
    }

    let cancelled = false;
    const initializeHostSession = async () => {
      setBusy(true);
      setError(null);
      try {
        const pairing = await onEnsureCompanionPairing();
        if (!pairing) {
          throw new Error('No se pudo preparar la conexión Companion del dispositivo principal.');
        }
        const companionLink: ProjectSyncCompanionLink = {
          sessionId: pairing.sessionId,
          hostSecret: pairing.hostSecret,
          hostName: pairing.hostName,
        };
        const existing = loadProjectSyncCredentials(project.id);
        if (existing && !existing.ownerToken) {
          throw new Error(
            'Este dispositivo está vinculado como secundario. Genera el código desde el dispositivo principal.',
          );
        }

        let next = existing;
        if (!next) {
          next = await createProjectSyncSession(
            projectRef.current,
            getDeviceName(),
            companionLink,
          );
        } else if (
          !JOIN_CODE_PATTERN.test(normalizeJoinCode(next.joinCode ?? '')) ||
          !next.joinCodeExpiresAt ||
          next.joinCodeExpiresAt <= Date.now()
        ) {
          const rotated = await rotateProjectSyncJoinCode(next);
          next = { ...next, ...rotated };
        } else {
          next = { ...next, joinCode: normalizeJoinCode(next.joinCode ?? '') };
        }

        if (existing) {
          await linkProjectSyncCompanion(next, companionLink);
        }
        if (!cancelled) persistSession(next);
      } catch (reason) {
        if (!cancelled) {
          setError(
            reason instanceof Error ? reason.message : 'No se pudo iniciar la sincronización.',
          );
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    };

    void initializeHostSession();
    return () => {
      cancelled = true;
    };
  }, [mode, project.id]);

  useEffect(() => {
    if (!credentials?.joinCode || mode !== 'host') {
      setQrDataUrl(null);
      return;
    }

    let cancelled = false;
    void QRCode.toDataURL(credentials.joinCode, {
      width: 240,
      margin: 1,
      color: { dark: '#111317', light: '#f8fafc' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(
            reason instanceof Error
              ? `No se pudo generar el código QR: ${reason.message}`
              : 'No se pudo generar el código QR.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [credentials?.joinCode, mode]);

  useEffect(() => {
    if (mode !== 'host' || !credentials?.joinCodeExpiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [credentials?.joinCodeExpiresAt, mode]);

  useEffect(
    () => () => {
      scannerAttemptRef.current += 1;
      scannerStopRef.current?.();
    },
    [],
  );

  const joinSession = async (rawCode = joinCodeInput) => {
    const code = normalizeJoinCode(rawCode);
    if (!JOIN_CODE_PATTERN.test(code)) {
      setError('Escribe o escanea el código de 6 caracteres.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
    const pairing = await joinProjectCompanion(code);
    window.location.replace(buildCompanionConnectUrl(pairing));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo unir al proyecto.');
    } finally {
      setBusy(false);
    }
  };

  const startQrScanner = async () => {
    setError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('La cámara requiere una conexión segura. Puedes escribir el código manualmente.');
      return;
    }
    setScanning(true);
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });

    const video = videoRef.current;
    if (!video) {
      setScanning(false);
      setError('No se pudo preparar la cámara. Escribe el código manualmente.');
      return;
    }

    const attempt = ++scannerAttemptRef.current;
    let qrFound = false;
    try {
      const controls = await new BrowserQRCodeReader().decodeFromVideoDevice(
        undefined,
        video,
        (result, _decodeError, scannerControls) => {
          if (!result || qrFound || attempt !== scannerAttemptRef.current) return;
          qrFound = true;
          scannerControls.stop();
          scannerStopRef.current = null;
          setScanning(false);
          const code = normalizeJoinCode(result.getText());
          if (!JOIN_CODE_PATTERN.test(code)) {
            setError('El QR no contiene un código de sincronización LOOPA válido.');
            return;
          }
          setJoinCodeInput(code);
          void joinSession(code);
        },
      );
      if (qrFound || attempt !== scannerAttemptRef.current) {
        controls.stop();
      } else {
        scannerStopRef.current = () => controls.stop();
      }
    } catch (reason) {
      setScanning(false);
      setError(
        reason instanceof Error
          ? `No se pudo abrir la cámara: ${reason.message}. También puedes escribir el código.`
          : 'No se pudo abrir la cámara. También puedes escribir el código.',
      );
    }
  };

  const stopQrScanner = () => {
    scannerAttemptRef.current += 1;
    scannerStopRef.current?.();
    scannerStopRef.current = null;
    setScanning(false);
  };

  const rotateCode = async () => {
    if (!credentials?.ownerToken) return;
    setBusy(true);
    setError(null);
    try {
      const result = await rotateProjectSyncJoinCode(credentials);
      persistSession({ ...credentials, ...result });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo renovar el código.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!credentials?.joinCode) return;
    try {
      await navigator.clipboard.writeText(credentials.joinCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? `No se pudo copiar el código: ${reason.message}`
          : 'No se pudo copiar el código; selecciónalo y cópialo manualmente.',
      );
    }
  };

  const isExpired = Boolean(
    credentials?.joinCodeExpiresAt && credentials.joinCodeExpiresAt <= now,
  );

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-sync-title"
      onClick={onClose}
    >
      <section
        className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">
              <Link2 className="h-3.5 w-3.5" /> Sincronización de proyecto
            </div>
            <h2 id="project-sync-title" className="text-base font-bold">
              {mode === 'host' ? project.name : 'Unirse a un proyecto'}
            </h2>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={onClose}
            aria-label="Cerrar sincronización"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === 'host' ? (
          <>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              En el otro dispositivo abre esta galería y escanea el QR o escribe el código de 6
              caracteres. Solo un dispositivo podrá editar a la vez.
            </p>

            <div className="mt-5 flex flex-col items-center gap-3 rounded-xl border border-border bg-background p-4">
              <div className="flex h-52 w-52 items-center justify-center rounded-xl border border-border bg-white p-2">
                {busy || !qrDataUrl ? (
                  <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
                ) : (
                  <img
                    src={qrDataUrl}
                    alt="Código QR para sincronizar este proyecto"
                    className={isExpired ? 'h-full w-full opacity-25' : 'h-full w-full'}
                  />
                )}
              </div>
              {credentials?.joinCode && (
                <div className="w-full">
                  <p className="text-center text-[11px] text-muted-foreground">
                    Código para el otro dispositivo
                  </p>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="flex-1 select-all rounded-lg bg-surface-raised px-3 py-2 text-center text-xl font-bold tracking-[0.3em] text-foreground">
                      {credentials.joinCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyCode()}
                      className="rounded-lg border border-border p-2.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label="Copiar código"
                    >
                      {copied ? (
                        <Check className="h-4 w-4 text-primary" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  {credentials.joinCodeExpiresAt && (
                    <p className="mt-2 text-center text-[10px] text-muted-foreground">
                      {isExpired
                        ? 'Código vencido'
                        : `Vence en ${formatRemainingTime(credentials.joinCodeExpiresAt, now)}`}
                    </p>
                  )}
                  {credentials.ownerToken && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void rotateCode()}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-primary disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                      Generar código nuevo
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Escanea el QR que aparece en el dispositivo principal o escribe su código de 6
              caracteres para guardar y sincronizar ese proyecto aquí.
            </p>

            {scanning ? (
              <div className="mt-5 overflow-hidden rounded-xl border border-border bg-black">
                <video
                  ref={videoRef}
                  className="aspect-video w-full object-cover"
                  muted
                  playsInline
                />
                <button
                  type="button"
                  onClick={stopQrScanner}
                  className="w-full border-t border-border bg-surface-raised px-3 py-2 text-xs font-semibold text-foreground"
                >
                  Detener cámara
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void startQrScanner()}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-primary-foreground disabled:opacity-50"
              >
                {busy ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                Escanear código QR
              </button>
            )}

            <div className="my-4 flex items-center gap-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              o escribe el código
              <span className="h-px flex-1 bg-border" />
            </div>
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void joinSession();
              }}
            >
              <input
                value={joinCodeInput}
                onChange={(event) =>
                  setJoinCodeInput(normalizeJoinCode(event.target.value).slice(0, 6))
                }
                placeholder="ABC123"
                aria-label="Código de sincronización de 6 caracteres"
                autoComplete="one-time-code"
                maxLength={6}
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-center text-sm font-bold tracking-[0.3em] outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={busy || !JOIN_CODE_PATTERN.test(normalizeJoinCode(joinCodeInput))}
                className="rounded-xl border border-border bg-surface-raised px-3.5 py-2 text-xs font-bold text-foreground hover:bg-accent disabled:opacity-50"
              >
                {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : 'Sincronizar'}
              </button>
            </form>
          </>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
