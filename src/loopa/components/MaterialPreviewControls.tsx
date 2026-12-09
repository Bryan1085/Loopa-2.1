import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sun } from 'lucide-react';

export type MaterialBackgroundMode = 'default' | 'color' | 'transparent';

interface PopoverPosition {
  left: number;
  top: number;
  width: number;
}

interface MaterialPreviewControlsProps {
  backgroundMode: MaterialBackgroundMode;
  backgroundColor: string;
  environmentRotation: number;
  environmentIntensity: number;
  onChangeBackgroundMode: (mode: MaterialBackgroundMode) => void;
  onChangeBackgroundColor: (color: string) => void;
  onChangeEnvironmentRotation: (rotation: number) => void;
  onChangeEnvironmentIntensity: (intensity: number) => void;
  className?: string;
}

export function MaterialPreviewControls({
  backgroundMode,
  backgroundColor,
  environmentRotation,
  environmentIntensity,
  onChangeBackgroundMode,
  onChangeBackgroundColor,
  onChangeEnvironmentRotation,
  onChangeEnvironmentIntensity,
  className = '',
}: MaterialPreviewControlsProps) {
  const [open, setOpen] = useState(false);
  const [popoverPosition, setPopoverPosition] = useState<PopoverPosition | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const togglePopover = () => {
    if (open) {
      setOpen(false);
      return;
    }

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(320, viewportWidth - 24);
    const rect = triggerRef.current?.getBoundingClientRect();
    const preferredTop = (rect?.bottom ?? 12) + 8;
    const estimatedHeight = 360;
    setPopoverPosition({
      left: Math.max(12, Math.min(rect?.left ?? 12, viewportWidth - width - 12)),
      top:
        preferredTop + estimatedHeight <= viewportHeight - 12
          ? preferredTop
          : Math.max(12, (rect?.top ?? viewportHeight) - estimatedHeight - 8),
      width,
    });
    setOpen(true);
  };

  return (
    <div
      className={`absolute z-30 ${className}`}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label="Ajustes de entorno de materiales"
        aria-expanded={open}
        title="Ajustes de entorno de materiales"
        onClick={togglePopover}
        className={`flex h-9 w-9 items-center justify-center rounded-lg border shadow-lg backdrop-blur-sm ${
          open
            ? 'border-[#fbbf24]/70 bg-[#292313]/95 text-[#fbbf24]'
            : 'border-[#3b4655] bg-[#171b22]/95 text-[#cbd5e1] hover:border-[#fbbf24] hover:text-[#fbbf24]'
        }`}
      >
        <Sun className="h-4 w-4" />
      </button>
      {open &&
        popoverPosition &&
        createPortal(
          <section
            role="dialog"
            aria-label="Ajustes de entorno de materiales"
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
            style={{
              position: 'fixed',
              left: popoverPosition.left,
              top: popoverPosition.top,
              width: popoverPosition.width,
              maxHeight: 'calc(100dvh - 24px)',
              overflowY: 'auto',
            }}
            className="z-[10000] space-y-4 rounded-xl border border-[#343a47] bg-[#181a1f]/[.98] p-4 text-[#cbd5e1] shadow-2xl backdrop-blur"
          >
          <div>
            <h2 className="text-xs font-bold text-white">Fondo del visor</h2>
            <div className="mt-2 grid grid-cols-3 gap-1">
              {(
                [
                  ['default', 'Predeterminado'],
                  ['color', 'Color'],
                  ['transparent', 'Transparente'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={backgroundMode === mode}
                  onClick={() => onChangeBackgroundMode(mode)}
                  className={`min-h-8 rounded-md border px-1.5 text-[10px] ${
                    backgroundMode === mode
                      ? 'border-[#5ecd6e]/70 bg-[#1a2a1e] text-[#a7f3b2]'
                      : 'border-[#343a47] bg-[#20232b] text-[#9ca3af] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {backgroundMode === 'color' && (
              <label className="mt-2 flex items-center justify-between text-[11px] text-[#9ca3af]">
                Color personalizado
                <input
                  type="color"
                  aria-label="Color de fondo del visor de materiales"
                  value={backgroundColor}
                  onChange={(event) => onChangeBackgroundColor(event.currentTarget.value)}
                  className="h-8 w-12 cursor-pointer rounded border border-[#343a47] bg-transparent p-0.5"
                />
              </label>
            )}
          </div>
          <label className="block text-[11px] text-[#9ca3af]">
            Giro de luz: {Math.round(environmentRotation)}°
            <input
              type="range"
              aria-label="Giro de luz de ambiente"
              min="-180"
              max="180"
              step="1"
              value={environmentRotation}
              onChange={(event) =>
                onChangeEnvironmentRotation(Number(event.currentTarget.value))
              }
              className="mt-1 w-full accent-[#fbbf24]"
            />
          </label>
          <label className="block text-[11px] text-[#9ca3af]">
            Intensidad de luz: {environmentIntensity.toFixed(2)}
            <input
              type="range"
              aria-label="Intensidad de luz de ambiente"
              min="0"
              max="2.5"
              step="0.05"
              value={environmentIntensity}
              onChange={(event) =>
                onChangeEnvironmentIntensity(Number(event.currentTarget.value))
              }
              className="mt-1 w-full accent-[#38bdf8]"
            />
          </label>
          </section>,
          document.body,
        )}
    </div>
  );
}
