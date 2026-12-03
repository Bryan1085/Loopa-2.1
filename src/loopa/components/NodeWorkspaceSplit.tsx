/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface NodeWorkspaceSplitProps {
  enabled: boolean;
  children: ReactNode;
  editor: ReactNode;
  reserveTopLeftCorner?: boolean;
  reserveTopLeftWrench?: boolean;
}

const MIN_SCENE_RATIO = 0.28;
const MAX_SCENE_RATIO = 0.72;

export const NodeWorkspaceSplit: React.FC<NodeWorkspaceSplitProps> = ({
  enabled,
  children,
  editor,
  reserveTopLeftCorner = false,
  reserveTopLeftWrench = false,
}) => {
  const [sceneVisible, setSceneVisible] = useState(true);
  const [sceneRatio, setSceneRatio] = useState(0.58);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  if (!enabled) return <>{children}</>;

  const resizeFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    const bounds = splitRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0) return;
    const nextRatio = (event.clientX - bounds.left) / bounds.width;
    setSceneRatio(Math.min(MAX_SCENE_RATIO, Math.max(MIN_SCENE_RATIO, nextRatio)));
  };

  const stopResizing = (event: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const fallbackButtonPositionClass =
    reserveTopLeftCorner && reserveTopLeftWrench
      ? "top-[98px] left-14 sm:top-2 sm:left-[196px]"
      : reserveTopLeftWrench
        ? "top-[50px] left-14 sm:top-2 sm:left-[196px]"
        : "top-3 left-3";

  return (
    <div
      ref={splitRef}
      data-testid="node-workspace-split"
      className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden relative"
    >
      <div
        data-testid="node-world-viewport"
        aria-label="Viewport 3D de Procedural Nodes"
        className="h-full min-h-0 min-w-[260px] overflow-hidden transition-all duration-200"
        style={{
          display: sceneVisible ? "block" : "none",
          flex: `0 0 ${sceneRatio * 100}%`,
        }}
      >
        {children}
      </div>
      <div
        role="separator"
        aria-label="Ajustar tamaño de los visores de Nodes"
        aria-orientation="vertical"
        tabIndex={0}
        className="z-20 w-2 shrink-0 cursor-col-resize touch-none bg-[#252a33] transition-colors hover:bg-[#5ecd6e] relative flex items-center justify-center"
        style={{ display: sceneVisible ? "flex" : "none" }}
        onPointerDown={(event) => {
          event.preventDefault();
          activePointerIdRef.current = event.pointerId;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={resizeFromPointer}
        onPointerUp={stopResizing}
        onPointerCancel={stopResizing}
      >
        {sceneVisible && (
          <button
            type="button"
            aria-label="Ocultar visor 3D"
            title="Ocultar visor 3D y expandir el editor de nodos"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setSceneVisible(false);
            }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex h-11 w-11 items-center justify-center rounded-full border-2 border-[#5ecd6e]/70 bg-[#181b22] text-[#cbd5e1] hover:border-[#5ecd6e] hover:bg-[#252a34] hover:text-white shadow-lg touch-manipulation"
          >
            <EyeOff className="h-5 w-5 text-[#5ecd6e]" />
          </button>
        )}
      </div>

      {!sceneVisible && (
        <button
          type="button"
          aria-label="Mostrar visor 3D"
          title="Mostrar visor 3D"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setSceneVisible(true)}
          className={`absolute ${fallbackButtonPositionClass} z-50 flex h-10 items-center gap-2 rounded-lg border-2 border-[#5ecd6e]/70 bg-[#181b22]/95 px-3.5 text-[11px] font-semibold text-[#e2e8f0] hover:border-[#5ecd6e] hover:bg-[#252a34] hover:text-white shadow-lg backdrop-blur-sm touch-manipulation`}
        >
          <Eye className="h-4 w-4 text-[#5ecd6e]" />
          <span>Mostrar visor 3D</span>
        </button>
      )}

      <div
        data-testid="node-editor-viewport"
        aria-label="Editor de nodos procedurales"
        className="h-full min-h-0 min-w-[280px] flex-1 overflow-hidden"
      >
        {editor}
      </div>
    </div>
  );
};
