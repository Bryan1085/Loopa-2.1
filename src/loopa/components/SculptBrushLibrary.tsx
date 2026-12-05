import { useId, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { SculptBrushType } from '../core/project/types';
import { SCULPT_BRUSH_DEFS } from '../core/mesh/sculptBrushes';

interface SculptBrushLibraryProps {
  selectedBrush: SculptBrushType;
  compact: boolean;
  onSelectBrush: (brush: SculptBrushType) => void;
}

function SculptBrushThumbnail({
  brush,
  accentColor,
}: {
  brush: SculptBrushType;
  accentColor: string;
}) {
  const rawId = useId();
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const effects: Record<SculptBrushType, ReactNode> = {
    draw: (
      <g>
        <ellipse cx="48" cy="38" rx="19" ry="5" fill="#05080d" opacity="0.55" filter={`url(#${id}-shadow)`} />
        <path d="M27 38c4-7 9-17 21-18 12 1 17 12 21 18-11-4-31-4-42 0Z" fill={`url(#${id}-accent)`} />
        <path d="M32 34c5-7 10-10 16-11m-2 17c5-8 12-10 19-9" fill="none" stroke="#fff" strokeOpacity="0.48" strokeWidth="1.2" />
      </g>
    ),
    smooth: (
      <g>
        <ellipse cx="48" cy="39" rx="23" ry="4" fill="#05080d" opacity="0.52" filter={`url(#${id}-shadow)`} />
        <path d="M22 38c7-2 8-11 17-11 7 0 7 7 14 7 8 0 10-8 20-6 4 1 6 6 9 10-15-3-45-3-60 0Z" fill={`url(#${id}-accent)`} />
        <path d="M31 34c5-4 9-5 13-4m9 2c5 0 9-4 14-4" fill="none" stroke="#fff" strokeOpacity="0.56" strokeWidth="1.1" />
      </g>
    ),
    grab: (
      <g>
        <ellipse cx="56" cy="39" rx="19" ry="4" fill="#05080d" opacity="0.55" filter={`url(#${id}-shadow)`} />
        <path d="M34 38c4-7 5-16 13-17 5 0 5 7 10 8 5 1 7-5 13-3 5 2 6 8 10 12-14-4-32-3-46 0Z" fill={`url(#${id}-accent)`} />
        <path d="M43 32c4-6 7-7 10-6m8 7c5-2 8-1 12 2" fill="none" stroke="#fff" strokeOpacity="0.54" strokeWidth="1.1" />
        <path d="M62 15h15m-4-4 4 4-4 4" fill="none" stroke={accentColor} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    ),
    clay: (
      <g>
        <ellipse cx="49" cy="40" rx="25" ry="4" fill="#05080d" opacity="0.56" filter={`url(#${id}-shadow)`} />
        <path d="m25 37 8-10 7-2h18l7 3 8 9c-15-3-33-3-48 0Z" fill={`url(#${id}-accent)`} />
        <path d="M33 27h25m-18-2v3m17-2v3M31 32c12-3 25-3 36 0" fill="none" stroke="#fff" strokeOpacity="0.52" strokeWidth="1.1" />
      </g>
    ),
    inflate: (
      <g>
        <ellipse cx="48" cy="40" rx="20" ry="4" fill="#05080d" opacity="0.58" filter={`url(#${id}-shadow)`} />
        <path d="M27 39c2-13 9-22 21-22s19 9 21 22c-12-5-30-5-42 0Z" fill={`url(#${id}-accent)`} />
        <path d="M35 34c2-7 6-12 12-14m5 1c6 4 9 9 10 15" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.2" />
      </g>
    ),
    crease: (
      <g>
        <path d="M25 33c8-7 13-8 19 1 3 5 6 5 9 0 6-9 12-9 19-1l-4 7c-8-4-12-5-16 2-4 7-8 7-12 0-4-7-8-6-15-2Z" fill={`url(#${id}-accent)`} />
        <path d="M42 36c3 2 5 8 7 10 2-2 4-8 7-10" fill="none" stroke="#05080d" strokeOpacity="0.85" strokeWidth="2.4" />
        <path d="M31 33c5-4 9-3 13 1m11 0c4-5 9-5 14-1" fill="none" stroke="#fff" strokeOpacity="0.62" strokeWidth="1.2" />
      </g>
    ),
    flatten: (
      <g>
        <ellipse cx="48" cy="40" rx="25" ry="4" fill="#05080d" opacity="0.54" filter={`url(#${id}-shadow)`} />
        <path d="m24 38 8-9 7-2h18l7 2 8 9-9-2H33Z" fill={`url(#${id}-accent)`} />
        <path d="M39 27h18m-24 5c9-2 27-2 36 0" fill="none" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.2" />
      </g>
    ),
    pinch: (
      <g>
        <ellipse cx="48" cy="40" rx="20" ry="4" fill="#05080d" opacity="0.56" filter={`url(#${id}-shadow)`} />
        <path d="M27 38c8-2 13-5 17-13 2-4 4-6 6-6s4 2 6 6c4 8 9 11 17 13-14-3-32-3-46 0Z" fill={`url(#${id}-accent)`} />
        <path d="M43 30c2-4 4-8 7-10 3 2 5 6 7 10m-29 8c5-1 9-2 13-5m18 0c4 3 8 4 13 5" fill="none" stroke="#fff" strokeOpacity="0.56" strokeWidth="1.1" />
      </g>
    ),
    draw_sharp: (
      <g>
        <ellipse cx="48" cy="40" rx="21" ry="4" fill="#05080d" opacity="0.58" filter={`url(#${id}-shadow)`} />
        <path d="m25 38 14-5 7-16 6 16 19 5c-15-3-31-3-46 0Z" fill={`url(#${id}-accent)`} />
        <path d="m39 33 7-16 6 16" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="1.2" />
      </g>
    ),
    clay_strips: (
      <g>
        <ellipse cx="48" cy="41" rx="25" ry="4" fill="#05080d" opacity="0.54" filter={`url(#${id}-shadow)`} />
        <path d="M24 37c6-7 10-7 16 0-5-2-11-2-16 0Zm13-5c7-8 12-8 19 0-7-2-12-2-19 0Zm17 5c7-7 12-7 18 0-7-2-11-2-18 0Z" fill={`url(#${id}-accent)`} />
        <path d="M27 35c4-3 7-3 10 0m5-5c5-3 8-3 12 0m5 6c5-3 8-3 12 0" fill="none" stroke="#fff" strokeOpacity="0.64" strokeWidth="1.1" />
      </g>
    ),
  };

  return (
    <svg
      data-testid={`sculpt-brush-thumbnail-${brush}`}
      aria-hidden="true"
      viewBox="0 0 96 64"
      preserveAspectRatio="xMidYMid meet"
      className="block h-full w-full"
    >
      <defs>
        <linearGradient id={`${id}-surface`} x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#263647" />
          <stop offset="1" stopColor="#101720" />
        </linearGradient>
        <linearGradient id={`${id}-accent`} x1="0" y1="0" x2="0.7" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.76" />
          <stop offset="0.24" stopColor={accentColor} stopOpacity="0.96" />
          <stop offset="1" stopColor={accentColor} stopOpacity="0.24" />
        </linearGradient>
        <filter id={`${id}-shadow`} x="-30%" y="-70%" width="160%" height="250%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      <rect x="1" y="1" width="94" height="62" rx="8" fill="#0b1017" />
      <path
        d="M7 37c22-11 60-11 82 0v11c-23 13-59 13-82 0Z"
        fill={`url(#${id}-surface)`}
        stroke="#506176"
        strokeOpacity="0.65"
        strokeWidth="0.8"
      />
      <path d="M9 42c21-9 57-9 78 0M9 47c21-8 57-8 78 0M25 33c-3 5-3 12 0 18m23-22v27m23-23c3 5 3 12 0 18" fill="none" stroke="#9fb4ca" strokeOpacity="0.2" strokeWidth="0.7" />
      {effects[brush]}
      <path d="M9 37c22-11 60-11 78 0" fill="none" stroke={accentColor} strokeOpacity="0.8" strokeWidth="0.9" />
    </svg>
  );
}

function getBrushDisplayName(id: SculptBrushType, shortLabel: string): string {
  if (id === 'draw_sharp') return 'Draw Sharp';
  if (id === 'clay_strips') return 'Clay Strips';
  return shortLabel;
}

export function SculptBrushLibrary({
  selectedBrush,
  compact,
  onSelectBrush,
}: SculptBrushLibraryProps) {
  return (
    <div
      data-testid="sculpt-brush-library"
      data-compact={compact}
      role="group"
      aria-label="Biblioteca de pinceles de esculpido"
      className={`grid ${
        compact ? 'grid-cols-1 gap-1' : 'grid-cols-2 gap-1.5'
      }`}
    >
      {SCULPT_BRUSH_DEFS.map((brush) => {
        const active = selectedBrush === brush.id;
        const label = getBrushDisplayName(brush.id, brush.shortLabel);
        const localizedName = brush.label.match(/\(([^)]+)\)$/)?.[1] ?? '';
        return (
          <button
            key={brush.id}
            type="button"
            data-testid={`sculpt-brush-${brush.id}`}
            onClick={() => onSelectBrush(brush.id)}
            aria-pressed={active}
            aria-label={`${brush.label}: ${brush.description}`}
            title={`${brush.label} — ${brush.description}`}
            className={`group relative flex min-w-0 flex-col items-center gap-1 rounded-lg border p-1 transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fbbf24] ${
              compact ? 'min-h-[72px]' : 'min-h-[84px]'
            } ${
              active
                ? 'border-[#fbbf24] bg-[#2b2618] shadow-[inset_0_0_0_1px_#fbbf2440,0_0_12px_#fbbf241a]'
                : 'border-[#303744] bg-[#171b22] hover:border-[#526174] hover:bg-[#202630]'
            }`}
          >
            <span
              className={`relative block w-full overflow-hidden rounded-md border ${
                compact ? 'h-[34px]' : 'h-[48px]'
              } ${active ? 'border-[#fbbf24]/60' : 'border-[#ffffff0d]'}`}
            >
              <SculptBrushThumbnail brush={brush.id} accentColor={brush.accentColor} />
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#fbbf24] text-[#111215] shadow-md"
                >
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
              )}
            </span>
            <span className="w-full min-w-0 px-0.5 text-center leading-3">
              <span
                className={`block truncate font-semibold ${
                  compact ? 'text-[9px]' : 'text-[10px] sm:text-[11px]'
                } ${active ? 'text-[#fde68a]' : 'text-[#cbd5e1]'}`}
              >
                {label}
              </span>
              <span className="block truncate text-[8px] text-[#8994a5]">
                {localizedName}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
