import React from 'react';
import { SculptBrushType } from '../core/project/types';
import { SCULPT_BRUSH_DEFS } from '../core/mesh/sculptBrushes';

interface SculptBrushThumbnailProps {
  brush: SculptBrushType;
  active: boolean;
  compact?: boolean;
}

const BRUSH_ROLE_SHORT: Record<SculptBrushType, string> = {
  draw: 'Volumen',
  smooth: 'Suavizar',
  grab: 'Arrastrar',
  clay: 'Arcilla',
  inflate: 'Inflar',
  crease: 'Pliegue',
  flatten: 'Aplanar',
  pinch: 'Pellizcar',
  draw_sharp: 'Filo',
  clay_strips: 'Tiras',
};

export const SculptBrushThumbnail: React.FC<SculptBrushThumbnailProps> = ({
  brush,
  active,
  compact = false,
}) => {
  const def = SCULPT_BRUSH_DEFS.find((item) => item.id === brush);
  const accent = def?.accentColor ?? '#fbbf24';
  const roleLabel = BRUSH_ROLE_SHORT[brush];
  const gradId = `clay-grad-${brush}-${compact ? 'c' : 'f'}`;
  const clipId = `clay-clip-${brush}-${compact ? 'c' : 'f'}`;

  const sizeClass = compact ? 'w-8 h-8' : 'w-full h-11';

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden rounded-md ${sizeClass}`}
      style={{
        background: active
          ? 'linear-gradient(180deg, rgba(24,27,34,0.92) 0%, rgba(16,18,24,0.96) 100%)'
          : 'linear-gradient(180deg, rgba(24,27,34,0.75) 0%, rgba(14,16,21,0.95) 100%)',
      }}
    >
      <svg
        viewBox="0 0 64 44"
        className="w-full h-full"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={gradId} cx="34%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#d7c5b3" />
            <stop offset="48%" stopColor="#94745c" />
            <stop offset="86%" stopColor="#4f3b31" />
            <stop offset="100%" stopColor="#261d19" />
          </radialGradient>
          <clipPath id={clipId}>
            <rect x="2" y="2" width="60" height="40" rx="5" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          {/* Base 3D clay sphere/surface horizon */}
          {brush === 'grab' ? (
            <>
              <path
                d="M8 38 C12 21, 20 12, 32 11 C40 10, 48 6, 56 12 C58 18, 55 29, 53 38 Z"
                fill={`url(#${gradId})`}
              />
              <path
                d="M15 26 C23 23, 30 19, 39 14 C44 11, 49 10, 53 12"
                fill="none"
                stroke="#f5e6d8"
                strokeOpacity={0.35}
                strokeWidth={1.3}
              />
              <path
                d="M36 17 L50 9 M50 9 L44 9 M50 9 L48 14"
                fill="none"
                stroke={accent}
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : brush === 'inflate' ? (
            <>
              <ellipse cx="32" cy="24" rx="23" ry="15" fill={`url(#${gradId})`} />
              <circle
                cx="32"
                cy="21"
                r="9.5"
                fill="#e2cdb9"
                fillOpacity={0.28}
                stroke={accent}
                strokeWidth={1.6}
                strokeDasharray="3 2"
              />
              <path
                d="M32 6 L32 12 M32 6 L29.5 8.5 M32 6 L34.5 8.5 M16 21 L21 21 M16 21 L18.5 18.8 M16 21 L18.5 23.2 M48 21 L43 21 M48 21 L45.5 18.8 M48 21 L45.5 23.2"
                fill="none"
                stroke={accent}
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : brush === 'flatten' ? (
            <>
              <path
                d="M8 36 C10 20, 17 13, 24 12 L40 12 C47 13, 54 20, 56 36 Z"
                fill={`url(#${gradId})`}
              />
              <line
                x1="15"
                y1="12"
                x2="49"
                y2="12"
                stroke={accent}
                strokeWidth={2.3}
                strokeLinecap="round"
              />
              <path
                d="M32 4 L32 10 M29.5 7.5 L32 10 L34.5 7.5"
                fill="none"
                stroke={accent}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <ellipse cx="32" cy="15.5" rx="11" ry="2.2" fill="#f7ebdf" fillOpacity={0.28} />
            </>
          ) : brush === 'pinch' ? (
            <>
              <path
                d="M8 36 C11 19, 19 13, 27 17 C30 18.5, 31 11, 32 9 C33 11, 34 18.5, 37 17 C45 13, 53 19, 56 36 Z"
                fill={`url(#${gradId})`}
              />
              <path
                d="M16 14 L26 17.5 M26 17.5 L22.5 14 M26 17.5 L22 19.5 M48 14 L38 17.5 M38 17.5 L41.5 14 M38 17.5 L42 19.5"
                fill="none"
                stroke={accent}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <line x1="32" y1="8" x2="32" y2="33" stroke="#fff3e6" strokeOpacity={0.35} strokeWidth={1.1} />
            </>
          ) : brush === 'crease' ? (
            <>
              <path
                d="M7 36 C10 17, 21 10, 29 14 L32 23 L35 14 C43 10, 54 17, 57 36 Z"
                fill={`url(#${gradId})`}
              />
              <path
                d="M27 13 L32 24 L37 13"
                fill="none"
                stroke="#1d1411"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M25 12 L32 23 L39 12"
                fill="none"
                stroke={accent}
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : brush === 'draw_sharp' ? (
            <>
              <path
                d="M7 36 C11 21, 22 16, 28 14 L32 5 L36 14 C42 16, 53 21, 57 36 Z"
                fill={`url(#${gradId})`}
              />
              <path
                d="M28 14 L32 5 L36 14"
                fill="#f6e7d8"
                fillOpacity={0.3}
                stroke={accent}
                strokeWidth={1.8}
                strokeLinejoin="round"
              />
              <line x1="32" y1="6" x2="32" y2="33" stroke={accent} strokeOpacity={0.65} strokeWidth={1.2} />
            </>
          ) : brush === 'smooth' ? (
            <>
              <path
                d="M7 36 C11 19, 20 12, 32 12 C44 12, 53 19, 57 36 Z"
                fill={`url(#${gradId})`}
              />
              <path
                d="M13 21 C20 21, 24 21, 32 21 C40 21, 44 21, 51 21"
                fill="none"
                stroke={accent}
                strokeWidth={2}
                strokeLinecap="round"
              />
              <path
                d="M15 27 C23 26, 41 26, 49 27"
                fill="none"
                stroke="#f8ecdf"
                strokeOpacity={0.45}
                strokeWidth={1.4}
                strokeLinecap="round"
              />
              <path
                d="M15 16 C20 13, 24 17, 29 14 C34 11, 39 16, 49 15"
                fill="none"
                stroke={accent}
                strokeOpacity={0.4}
                strokeWidth={1.1}
                strokeDasharray="2.5 2.5"
              />
            </>
          ) : brush === 'clay' ? (
            <>
              <ellipse cx="32" cy="25" rx="23" ry="14" fill={`url(#${gradId})`} />
              <path
                d="M16 20 C21 13, 43 13, 48 20 C48 24, 16 24, 16 20 Z"
                fill="#cbb39e"
                fillOpacity={0.75}
                stroke={accent}
                strokeWidth={1.5}
              />
              <path
                d="M21 17 H43"
                stroke="#fff4e8"
                strokeOpacity={0.45}
                strokeWidth={1.4}
                strokeLinecap="round"
              />
            </>
          ) : brush === 'clay_strips' ? (
            <>
              <ellipse cx="32" cy="25" rx="23" ry="14" fill={`url(#${gradId})`} />
              <rect
                x="15"
                y="12"
                width="34"
                height="5.5"
                rx="2"
                transform="rotate(-8 32 15)"
                fill="#cbb39e"
                stroke={accent}
                strokeWidth={1.3}
              />
              <rect
                x="14"
                y="20"
                width="36"
                height="5.5"
                rx="2"
                transform="rotate(-8 32 23)"
                fill="#bda18b"
                stroke={accent}
                strokeWidth={1.2}
                strokeOpacity={0.85}
              />
              <rect
                x="16"
                y="28"
                width="32"
                height="5"
                rx="2"
                transform="rotate(-8 32 30)"
                fill="#9e806b"
                stroke={accent}
                strokeWidth={1}
                strokeOpacity={0.6}
              />
            </>
          ) : (
            /* draw (default organic raised ridge on clay sphere) */
            <>
              <ellipse cx="32" cy="25" rx="23" ry="14" fill={`url(#${gradId})`} />
              <path
                d="M16 25 C22 14, 29 11, 35 16 C40 20, 45 19, 49 14"
                fill="none"
                stroke="#312119"
                strokeOpacity={0.45}
                strokeWidth={6}
                strokeLinecap="round"
              />
              <path
                d="M16 24 C22 13, 29 10, 35 15 C40 19, 45 18, 49 13"
                fill="none"
                stroke="#e7d4c2"
                strokeWidth={3.6}
                strokeLinecap="round"
              />
              <path
                d="M16 24 C22 13, 29 10, 35 15 C40 19, 45 18, 49 13"
                fill="none"
                stroke={accent}
                strokeOpacity={0.9}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            </>
          )}
        </g>

        {/* Crisp corner role dot/marker when expanded */}
        {!compact && (
          <text
            x="59"
            y="40"
            textAnchor="end"
            fontSize="7.5"
            fontWeight="700"
            fill={active ? accent : '#cbd5e1'}
            fillOpacity={active ? 0.98 : 0.78}
          >
            {roleLabel}
          </text>
        )}
      </svg>
    </div>
  );
};
