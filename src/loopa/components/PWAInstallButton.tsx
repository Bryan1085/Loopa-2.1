import React, { useState, useEffect } from 'react';
import { Download, Smartphone } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const PWAInstallButton: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  if (isInstalled) return null;

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
  };

  if (deferredPrompt) {
    return (
      <button
        type="button"
        onClick={handleInstall}
        className="h-9 px-3 rounded-lg bg-[#5ecd6e]/20 hover:bg-[#5ecd6e]/30 border border-[#5ecd6e]/50 text-xs font-semibold text-[#86efac] flex items-center gap-1.5 transition-colors shadow-sm"
        title="Instalar LOOPA como aplicación nativa (PWA)"
      >
        <Download className="w-3.5 h-3.5 text-[#5ecd6e]" />
        <span className="hidden sm:inline">Instalar PWA</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="h-9 px-3 rounded-lg bg-[#22252d] hover:bg-[#2c3039] border border-[#323640] text-xs font-semibold text-[#cbd5e1] flex items-center gap-1.5 transition-colors"
        >
          <Smartphone className="w-3.5 h-3.5 text-[#38bdf8]" />
          <span>Instalar iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-xl bg-[#161920] border border-[#2e3442] p-5 space-y-3 text-white">
              <h3 className="text-sm font-bold">Instalar LOOPA en iPhone / iPad</h3>
              <p className="text-xs text-[#9ca3af] leading-relaxed">
                1. Toca el botón <strong>Compartir</strong> en la barra de Safari.<br />
                2. Desplázate y selecciona <strong>Añadir a la pantalla de inicio</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-8 rounded-lg bg-[#252b38] hover:bg-[#2e3544] text-xs font-semibold text-white"
              >
                Entendido
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
