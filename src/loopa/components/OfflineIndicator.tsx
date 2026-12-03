import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-[#b45309] border border-[#f59e0b]/50 px-3 py-2 text-xs font-semibold text-[#fef3c7] shadow-xl">
      <WifiOff className="w-4 h-4 text-[#fbbf24] shrink-0 animate-pulse" />
      <span>Modo Offline — LOOPA funciona sin internet con almacenamiento local.</span>
    </div>
  );
};
