import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  QrCode,
  RefreshCw,
  Smartphone,
  Unplug,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  CompanionPairingInfo,
  HostBridgeStatus,
} from '../companion/useCompanionBridge';
import type { CompanionDeviceInfo } from '../companion/protocol';

interface ConnectedDevicesModalProps {
  open: boolean;
  status: HostBridgeStatus;
  error: string | null;
  pairing: CompanionPairingInfo | null;
  devices: CompanionDeviceInfo[];
  isLoadingPairing: boolean;
  onClose: () => void;
  onRefreshPairing: () => void;
  onDisconnectDevice: (deviceId: string) => void;
  onDisconnectAll: () => void;
}

function formatRemainingTime(expiresAt: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const ConnectedDevicesModal: React.FC<ConnectedDevicesModalProps> = ({
  open,
  status,
  error,
  pairing,
  devices,
  isLoadingPairing,
  onClose,
  onRefreshPairing,
  onDisconnectDevice,
  onDisconnectAll,
}) => {
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const isExpired = Boolean(pairing && pairing.expiresAt <= now);
  const connectedDevices = devices.filter((d) => d.status === 'connected');

  const handleCopyUrl = async () => {
    if (!pairing?.pairingUrl) return;
    try {
      await navigator.clipboard.writeText(pairing.pairingUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored safely
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="connected-devices-modal-title"
        data-testid="connected-devices-modal"
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto cad-scroll rounded-2xl bg-[#181a1f] border border-[#343a47] shadow-2xl text-[#e4e6eb]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#2b2e36] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#16261a] border border-[#5ecd6e]/50 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4 text-[#5ecd6e]" />
            </div>
            <div className="min-w-0">
              <h2
                id="connected-devices-modal-title"
                className="text-sm font-bold text-white truncate"
              >
                Dispositivos conectados
              </h2>
              <p className="text-[11px] text-[#8e95a2] truncate">
                LOOPA Companion Bridge 1.0 · Control remoto en tiempo real
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 ${
                status === 'connected'
                  ? 'bg-[#142619] border-[#5ecd6e]/50 text-[#5ecd6e]'
                  : status === 'connecting' || status === 'reconnecting'
                    ? 'bg-[#282213] border-[#f59e0b]/40 text-[#fbbf24]'
                    : 'bg-[#2a1a1d] border-[#ef4444]/40 text-[#fca5a5]'
              }`}
            >
              {status === 'connected' ? (
                <>
                  <Wifi className="w-3.5 h-3.5" />
                  <span>Puente activo</span>
                </>
              ) : status === 'connecting' || status === 'reconnecting' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Conectando</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5" />
                  <span>Sin conexión</span>
                </>
              )}
            </span>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ventana"
              className="w-8 h-8 rounded-lg bg-[#22252d] hover:bg-[#2c313b] text-[#9ca3af] hover:text-white flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Left: QR Code Pairing */}
          <div className="rounded-xl bg-[#121418] border border-[#2b2e36] p-4 flex flex-col items-center text-center space-y-3">
            <div className="flex items-center justify-between w-full text-xs">
              <span className="font-semibold text-[#e4e6eb] flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-[#5ecd6e]" />
                <span>Principal · mostrar QR</span>
              </span>
              {pairing && (
                <span
                  className={`font-mono-tabular text-[11px] font-semibold ${
                    isExpired ? 'text-[#fca5a5]' : 'text-[#8e95a2]'
                  }`}
                >
                  {isExpired
                    ? 'Código caducado'
                    : `Expira en ${formatRemainingTime(pairing.expiresAt, now)}`}
                </span>
              )}
            </div>

            <div className="relative w-52 h-52 rounded-xl bg-[#f8fafc] p-2.5 flex items-center justify-center border border-[#343a47] shadow-inner">
              {isLoadingPairing ? (
                <Loader2 className="w-8 h-8 animate-spin text-[#16a34a]" />
              ) : pairing?.qrDataUrl ? (
                <img
                  src={pairing.qrDataUrl}
                  alt="Código QR para conectar LOOPA Companion"
                  className={`w-full h-full object-contain ${
                    isExpired ? 'opacity-25' : ''
                  }`}
                />
              ) : (
                <span className="text-xs text-[#4b5563]">
                  Generando QR...
                </span>
              )}
            </div>

            {pairing && (
              <div className="w-full space-y-2">
                <div className="rounded-lg bg-[#181a1f] border border-[#2b2e36] px-3 py-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#8e95a2]">
                    Código manual:
                  </span>
                  <span
                    data-testid="companion-short-code"
                    className="font-mono-tabular text-sm font-bold tracking-[0.2em] text-[#5ecd6e]"
                  >
                    {pairing.shortCode}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onRefreshPairing}
                    disabled={isLoadingPairing}
                    className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#22252d] hover:bg-[#2c313b] border border-[#343a47] text-xs font-semibold text-[#e4e6eb] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[#5ecd6e] ${
                        isLoadingPairing ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Regenerar QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#16261a] hover:bg-[#1e3524] border border-[#5ecd6e]/50 text-xs font-semibold text-[#5ecd6e] flex items-center justify-center gap-1.5 transition-colors"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copiar enlace</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            <p className="text-[11px] text-[#8e95a2] leading-relaxed">
              En el dispositivo secundario abre <strong className="text-[#cbd5e1]">/companion</strong> y toca <strong className="text-[#5ecd6e]">Escanear QR del principal</strong>. Ambos deben estar en la misma red Wi-Fi.
            </p>

            {error && (
              <div className="w-full rounded-lg bg-[#331e22] border border-[#5c2c33] px-3 py-2 text-[11px] text-[#fca5a5] text-left">
                {error}
              </div>
            )}
          </div>

          {/* Right: Connected Devices List */}
          <div className="rounded-xl bg-[#121418] border border-[#2b2e36] p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#e4e6eb]">
                  Equipos emparejados ({connectedDevices.length})
                </span>
                {devices.length > 0 && (
                  <button
                    type="button"
                    onClick={onDisconnectAll}
                    className="text-[11px] font-semibold text-[#fca5a5] hover:text-[#f87171] transition-colors"
                  >
                    Revocar todos
                  </button>
                )}
              </div>

              {devices.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#2f3440] bg-[#16181d] p-5 text-center space-y-2">
                  <Smartphone className="w-6 h-6 text-[#6e7685] mx-auto" />
                  <p className="text-xs text-[#9ca3af] leading-relaxed">
                    Ningún dispositivo Companion conectado todavía. Escanea este QR desde el dispositivo secundario para vincularlo como visor y panel de control.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[260px] overflow-y-auto cad-scroll pr-0.5">
                  {devices.map((dev) => {
                    const online = dev.status === 'connected';
                    return (
                      <div
                        key={dev.deviceId}
                        className="rounded-lg bg-[#181a1f] border border-[#2b2e36] p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                online ? 'bg-[#5ecd6e]' : 'bg-[#6b7280]'
                              }`}
                            />
                            <span className="text-xs font-semibold text-white truncate">
                              {dev.name}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#8e95a2] truncate">
                            {dev.platform} ·{' '}
                            {online ? 'En línea' : 'Reconectando…'}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onDisconnectDevice(dev.deviceId)}
                          title="Desconectar dispositivo"
                          className="min-h-[32px] px-2.5 rounded-md bg-[#2a1a1d] hover:bg-[#3a2227] border border-[#5c2c33] text-[11px] font-semibold text-[#fca5a5] flex items-center gap-1 shrink-0 transition-colors"
                        >
                          <Unplug className="w-3 h-3" />
                          <span>Desconectar</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-lg bg-[#181a1f] border border-[#262932] p-3 text-[11px] text-[#9ca3af] space-y-1">
              <div className="font-semibold text-[#cbd5e1]">
                Sincronización bidireccional activa
              </div>
              <p className="leading-relaxed">
                Liner, herramientas, transformaciones X/Y/Z y modificadores se sincronizan al instante sin duplicar el motor 3D en el teléfono.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
