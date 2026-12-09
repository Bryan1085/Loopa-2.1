import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Maximize2,
  Network,
  PanelTop,
  PanelTopClose,
  Plus,
  Scan,
  Trash2,
  X,
} from 'lucide-react';
import { doesSegmentIntersectLink, Point2D } from '../core/materials/nodeLinkCut';
import {
  areProceduralSocketTypesCompatible,
  connectProceduralNodeSockets,
  createProceduralNode,
  getAllProceduralNodeDefinitions,
  getMathOperationMeta,
  getProceduralNodeCategoryColor,
  getProceduralNodeDefinition,
  getProceduralNodeDefinitionForNode,
  getProceduralNumericParamSpec,
  getProceduralSocketColor,
  MATH_OPERATION_GROUPS,
  normalizeMathOperationId,
  normalizeMeshEditOperation,
  normalizePrimitiveGeneratorKind,
  PRIMITIVE_GENERATOR_OPTIONS,
  PROCEDURAL_CATEGORY_LABELS,
  ProceduralNodeCategory,
  ProceduralNodeGraph,
  ProceduralNodeItem,
  ProceduralNodeType,
  ProceduralSocketType,
  resolveDynamicProceduralNodeDefinition,
} from '../core/nodes/nodeGraphTypes';
import {
  getCustomNodeByType,
  subscribeCustomNodeRegistry,
} from '../core/nodes/customNodeRegistry';
import { subscribeCustomNodeRuntime } from '../core/nodes/customNodeRuntime';
import { extractCustomNodeId, isCustomNodeType } from '../core/nodes/customNodeTypes';
import { evaluateProceduralNodeGraph } from '../core/nodes/evaluateNodeGraph';
import {
  normalizeArrayAxis,
  normalizeArrayDistributionMode,
} from '../core/nodes/instanceUtils';
import {
  normalizeDeleteGeometryDomain,
  normalizeDeleteGeometryMode,
  normalizeGeometrySelectionDomain,
  normalizeGeometrySelectionMode,
} from '../core/nodes/selectionUtils';
import type {
  MaterialAsset,
  SceneObjectData,
  TouchModifierState,
} from '../core/project/types';
import { useNodeWorkspaceSplit } from './NodeWorkspaceSplit';
import { NumericFieldInput } from './NumericFieldInput';

export type NodeEditorInteractionMode = 'select' | 'move' | 'connect' | 'cut';

export interface NodeEditorCanvasHandle {
  addNode: (type: ProceduralNodeType) => void;
  organizeNodes: () => void;
  centerGraph: () => void;
  fitGraph: () => void;
  duplicateSelection: () => void;
  removeSelectedNodes: () => void;
  setInteractionMode: (mode: NodeEditorInteractionMode) => void;
  zoomBy: (delta: number) => void;
  openAddNodePopup: () => void;
}

interface NodeEditorCanvasProps {
  graph: ProceduralNodeGraph;
  viewKey?: string;
  materials?: MaterialAsset[];
  objects?: SceneObjectData[];
  onChange: (graph: ProceduralNodeGraph) => void;
  onBeginEdit: () => void;
  screenModifiers?: TouchModifierState;
  onEffectiveModifiersChange?: (modifiers: TouchModifierState) => void;
  interactionMode?: NodeEditorInteractionMode;
  onInteractionModeChange?: (mode: NodeEditorInteractionMode) => void;
  onSelectionCountChange?: (count: number) => void;
  onOpenCustomNodeCreator?: (customNodeId: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

function getSocketKey(
  nodeId: string,
  socketId: string,
  direction: 'input' | 'output',
): string {
  return `${direction}:${nodeId}:${socketId}`;
}

function getNodeDisplayTitle(node: ProceduralNodeItem): string {
  const custom = typeof node.label === 'string' ? node.label.trim() : '';
  return custom || node.title || getProceduralNodeDefinitionForNode(node).title;
}

interface ParamSliderRowProps {
  label: string;
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  clampMin?: number;
  clampMax?: number;
  connected?: boolean;
  onBeginEdit: () => void;
  onChange: (next: number) => void;
}

const ParamSliderRow: React.FC<ParamSliderRowProps> = ({
  label,
  ariaLabel,
  value,
  min,
  max,
  step,
  decimals = 2,
  clampMin,
  clampMax,
  connected = false,
  onBeginEdit,
  onChange,
}) => {
  const safeVal = Number.isFinite(value) ? value : min;
  const sliderVal = Math.max(min, Math.min(max, safeVal));
  const dragStartedRef = useRef(false);

  useEffect(() => {
    const resetDrag = () => {
      dragStartedRef.current = false;
    };
    window.addEventListener('pointerup', resetDrag);
    window.addEventListener('pointercancel', resetDrag);
    return () => {
      window.removeEventListener('pointerup', resetDrag);
      window.removeEventListener('pointercancel', resetDrag);
    };
  }, []);

  const commit = (raw: number) => {
    let next = raw;
    if (typeof clampMin === 'number') next = Math.max(clampMin, next);
    if (typeof clampMax === 'number') next = Math.min(clampMax, next);
    if (decimals === 0) next = Math.round(next);
    onChange(next);
  };

  return (
    <div className="space-y-0.5 text-[10px]">
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate text-[#9aa3b2]">{label}</span>
        {connected ? (
          <span className="rounded bg-[#222731] px-1.5 py-0.5 text-[9px] text-[#7dd3fc]">
            conectado
          </span>
        ) : (
          <NumericFieldInput
            value={safeVal}
            decimals={decimals}
            ariaLabel={ariaLabel}
            onCommit={(val) => {
              onBeginEdit();
              commit(val);
            }}
            className="h-5 w-16 rounded border border-[#2f3440] bg-[#121418] px-1 text-right text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
          />
        )}
      </div>
      {!connected && (
        <input
          type="range"
          aria-label={`${ariaLabel} deslizador`}
          min={min}
          max={max}
          step={step}
          value={sliderVal}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (!dragStartedRef.current) {
              dragStartedRef.current = true;
              onBeginEdit();
            }
          }}
          onPointerUp={() => {
            dragStartedRef.current = false;
          }}
          onPointerCancel={() => {
            dragStartedRef.current = false;
          }}
          onBlur={() => {
            dragStartedRef.current = false;
          }}
          onChange={(e) => commit(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer accent-[#38bdf8]"
        />
      )}
    </div>
  );
};

interface VectorParamRowsProps {
  label: string;
  nodeType: ProceduralNodeType;
  paramKey: string;
  value: unknown;
  connected?: boolean;
  onBeginEdit: () => void;
  onChange: (next: [number, number, number]) => void;
}

const VectorParamRows: React.FC<VectorParamRowsProps> = ({
  label,
  nodeType,
  paramKey,
  value,
  connected = false,
  onBeginEdit,
  onChange,
}) => {
  const arr: [number, number, number] = Array.isArray(value)
    ? [Number(value[0] ?? 0), Number(value[1] ?? 0), Number(value[2] ?? 0)]
    : [0, 0, 0];
  const spec = getProceduralNumericParamSpec(nodeType, paramKey);
  const axes = ['X', 'Y', 'Z'] as const;

  return (
    <div className="space-y-1 text-[10px]">
      <div className="flex items-center justify-between">
        <span className="font-medium text-[#9aa3b2]">{label}</span>
        {connected && (
          <span className="rounded bg-[#222731] px-1.5 py-0.5 text-[9px] text-[#7dd3fc]">
            conectado
          </span>
        )}
      </div>
      {!connected && (
        <div className="grid grid-cols-3 gap-1">
          {axes.map((axis, idx) => (
            <label key={axis} className="flex items-center gap-0.5">
              <span
                className={`text-[9px] font-bold ${
                  idx === 0
                    ? 'text-[#f87171]'
                    : idx === 1
                      ? 'text-[#4ade80]'
                      : 'text-[#60a5fa]'
                }`}
              >
                {axis}
              </span>
              <NumericFieldInput
                value={arr[idx]}
                decimals={spec.decimals ?? 2}
                ariaLabel={`${label} ${axis}`}
                onCommit={(val) => {
                  onBeginEdit();
                  const next: [number, number, number] = [...arr];
                  next[idx] = val;
                  onChange(next);
                }}
                className="h-5 w-full min-w-0 rounded border border-[#2f3440] bg-[#121418] px-1 text-right text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
};

export const NodeEditorCanvas = forwardRef<
  NodeEditorCanvasHandle,
  NodeEditorCanvasProps
>(
  (
    {
      graph,
      viewKey,
      materials = [],
      objects = [],
      onChange,
      onBeginEdit,
      screenModifiers,
      onEffectiveModifiersChange,
      interactionMode = 'select',
      onInteractionModeChange,
      onSelectionCountChange,
      onOpenCustomNodeCreator,
      onUndo,
      onRedo,
    },
    ref,
  ) => {
    const [customTick, setCustomTick] = useState(0);
    useEffect(() => {
      const unsubReg = subscribeCustomNodeRegistry(() =>
        setCustomTick((t) => t + 1),
      );
      const unsubRun = subscribeCustomNodeRuntime(() =>
        setCustomTick((t) => t + 1),
      );
      return () => {
        unsubReg();
        unsubRun();
      };
    }, []);
    const allNodeDefinitions = useMemo(
      () => getAllProceduralNodeDefinitions(),
      [customTick],
    );
    const [zoom, setZoom] = useState(0.95);
    const [pan, setPan] = useState({ x: 32, y: 58 });
    const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
    const [autoPanSpeed, setAutoPanSpeed] = useState(1);
    const autoPanSpeedRef = useRef(autoPanSpeed);
    autoPanSpeedRef.current = autoPanSpeed;
    const splitContext = useNodeWorkspaceSplit();
    const registerInlineToggle = splitContext?.registerInlineToggle;
    useEffect(() => {
      if (!registerInlineToggle) return;
      return registerInlineToggle();
    }, [registerInlineToggle]);

    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
    const [dragPositions, setDragPositions] = useState<Record<
      string,
      { x: number; y: number }
    > | null>(null);
    const [selectionBox, setSelectionBox] = useState<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(null);

    const [connectionDrag, setConnectionDrag] = useState<{
      fromNodeId: string;
      fromSocketId: string;
      direction: 'output' | 'input';
      sourceType: ProceduralSocketType;
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startTime: number;
      x: number;
      y: number;
      clientX: number;
      clientY: number;
    } | null>(null);

    const [pendingConnectSocket, setPendingConnectSocket] = useState<{
      nodeId: string;
      socketId: string;
      direction: 'output' | 'input';
      socketType: ProceduralSocketType;
      label: string;
    } | null>(null);

    const [snapTargetSocket, setSnapTargetSocket] = useState<{
      nodeId: string;
      socketId: string;
      direction: 'input' | 'output';
      x: number;
      y: number;
    } | null>(null);

    const [spawnPopup, setSpawnPopup] = useState<{
      fromNodeId?: string;
      fromSocketId?: string;
      direction?: 'output' | 'input';
      socketType?: ProceduralSocketType;
      canvasPos: Point2D;
    } | null>(null);
    const [spawnSearchQuery, setSpawnSearchQuery] = useState('');
    const [connectionError, setConnectionError] = useState('');
    const [spacePressed, setSpacePressed] = useState(false);

    const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');

    const [physicalModifiers, setPhysicalModifiers] = useState<TouchModifierState>({
      shift: false,
      ctrl: false,
      alt: false,
    });
    const [holdModifiers, setHoldModifiers] = useState<TouchModifierState>({
      shift: false,
      ctrl: false,
      alt: false,
    });

    const [candidateInsertLinkId, setCandidateInsertLinkId] = useState<string | null>(null);
    const candidateInsertLinkIdRef = useRef<string | null>(null);

    const [cutTrail, setCutTrail] = useState<Point2D[] | null>(null);
    const [cutFlashes, setCutFlashes] = useState<
      Array<{
        id: string;
        x: number;
        y: number;
        startX: number;
        startY: number;
        endX: number;
        endY: number;
      }>
    >([]);

    const [socketPositions, setSocketPositions] = useState<
      Record<string, { x: number; y: number }>
    >({});

    const canvasViewportRef = useRef<HTMLDivElement | null>(null);
    const nodePlaneRef = useRef<HTMLDivElement | null>(null);
    const latestGraphRef = useRef(graph);
    latestGraphRef.current = graph;
    const socketPositionsRef = useRef(socketPositions);
    socketPositionsRef.current = socketPositions;
    const panRef = useRef(pan);
    panRef.current = pan;
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const dragPositionsRef = useRef(dragPositions);
    dragPositionsRef.current = dragPositions;
    const physicalModifiersRef = useRef(physicalModifiers);
    physicalModifiersRef.current = physicalModifiers;
    const screenModifiersRef = useRef(screenModifiers);
    screenModifiersRef.current = screenModifiers;
    const holdModifiersRef = useRef(holdModifiers);
    holdModifiersRef.current = holdModifiers;

    const holdTimerRef = useRef<number | null>(null);
    const activePointersRef = useRef(
      new Map<number, { clientX: number; clientY: number }>(),
    );
    const multiTouchRef = useRef<{
      maxCount: number;
      startTime: number;
      prevMid: Point2D;
      prevDist: number;
      totalMidMovement: number;
      totalPinchChange: number;
      holdActivated: boolean;
    } | null>(null);

    const cutStrokeRef = useRef<{
      pointerId: number;
      startClientX: number;
      startClientY: number;
      lastCanvasPoint: Point2D;
      points: Point2D[];
      historyPushed: boolean;
      cutLinkIds: Set<string>;
      pendingFromNodeBody: boolean;
    } | null>(null);
    const flashTimersRef = useRef<number[]>([]);

    const navigationRef = useRef<{
      pointerId: number;
      pointerX: number;
      pointerY: number;
      panX: number;
      panY: number;
    } | null>(null);

    const boxSelectionRef = useRef<{
      pointerId: number;
      startCanvas: Point2D;
      startClientX: number;
      startClientY: number;
      additive: boolean;
      baseSelectedIds: Set<string>;
    } | null>(null);

    const lastEmptyTapRef = useRef<{
      time: number;
      clientX: number;
      clientY: number;
    } | null>(null);
    const emptyTapCandidateRef = useRef<{
      time: number;
      clientX: number;
      clientY: number;
    } | null>(null);

    const headerPressRef = useRef<{
      pointerId: number;
      nodeId: string;
      startX: number;
      startY: number;
      startTime: number;
      startedOnTitle: boolean;
    } | null>(null);
    const lastTitleTapRef = useRef<{
      nodeId: string;
      time: number;
      clientX: number;
      clientY: number;
    } | null>(null);

    const dragStateRef = useRef<{
      nodeIds: string[];
      pointerId: number;
      pointerX: number;
      pointerY: number;
      positions: Record<string, { x: number; y: number }>;
      moved: boolean;
    } | null>(null);

    const connectionDragRef = useRef<typeof connectionDrag>(null);
    const connectionPointerClientRef = useRef<{
      clientX: number;
      clientY: number;
    } | null>(null);

    const effectiveShift =
      physicalModifiers.shift ||
      Boolean(screenModifiers?.shift) ||
      holdModifiers.shift ||
      interactionMode === 'cut';
    const effectiveCtrl =
      physicalModifiers.ctrl ||
      Boolean(screenModifiers?.ctrl) ||
      holdModifiers.ctrl;
    const effectiveAlt =
      physicalModifiers.alt ||
      Boolean(screenModifiers?.alt) ||
      holdModifiers.alt;

    const evaluation = useMemo(
      () => evaluateProceduralNodeGraph(graph, materials, objects),
      [graph, materials, objects, customTick],
    );

    useEffect(() => {
      onSelectionCountChange?.(selectedNodeIds.size);
    }, [onSelectionCountChange, selectedNodeIds.size]);

    useEffect(() => {
      onEffectiveModifiersChange?.({
        shift: effectiveShift,
        ctrl: effectiveCtrl,
        alt: effectiveAlt,
      });
    }, [effectiveAlt, effectiveCtrl, effectiveShift, onEffectiveModifiersChange]);

    const clearHoldTimer = useCallback(() => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }, []);

    useEffect(() => {
      const syncModifiers = (event: KeyboardEvent) => {
        setPhysicalModifiers({
          shift: event.shiftKey,
          ctrl: event.ctrlKey || event.metaKey,
          alt: event.altKey,
        });
        if (event.key === 'Escape') {
          if (connectionDragRef.current) {
            connectionDragRef.current = null;
            connectionPointerClientRef.current = null;
            setConnectionDrag(null);
            setSnapTargetSocket(null);
          }
          if (pendingConnectSocket) {
            setPendingConnectSocket(null);
          }
          if (selectedLinkId) {
            setSelectedLinkId(null);
          }
          if (boxSelectionRef.current) {
            boxSelectionRef.current = null;
            setSelectionBox(null);
          }
          setSpawnPopup(null);
        }
      };
      const clearModifiers = () => {
        setPhysicalModifiers({ shift: false, ctrl: false, alt: false });
        setHoldModifiers({ shift: false, ctrl: false, alt: false });
        clearHoldTimer();
        setSpacePressed(false);
      };
      window.addEventListener('keydown', syncModifiers);
      window.addEventListener('keyup', syncModifiers);
      window.addEventListener('blur', clearModifiers);
      return () => {
        window.removeEventListener('keydown', syncModifiers);
        window.removeEventListener('keyup', syncModifiers);
        window.removeEventListener('blur', clearModifiers);
      };
    }, [clearHoldTimer, pendingConnectSocket, selectedLinkId]);

    useEffect(() => {
      return () => {
        clearHoldTimer();
        for (const timer of flashTimersRef.current) {
          window.clearTimeout(timer);
        }
        flashTimersRef.current = [];
      };
    }, [clearHoldTimer]);

    const getNodePosition = useCallback(
      (node: ProceduralNodeItem) => dragPositions?.[node.id] ?? node.position,
      [dragPositions],
    );

    const canvasSize = useMemo(
      () =>
        graph.nodes.reduce(
          (size, node) => {
            const position = getNodePosition(node);
            return {
              width: Math.max(size.width, position.x + 360),
              height: Math.max(size.height, position.y + 420),
            };
          },
          { width: 1200, height: 760 },
        ),
      [getNodePosition, graph.nodes],
    );

    const measureSocketPositions = useCallback(() => {
      const viewport = canvasViewportRef.current;
      const plane = nodePlaneRef.current;
      if (!viewport || !plane) return;
      const viewportRect = viewport.getBoundingClientRect();
      const next: Record<string, { x: number; y: number }> = {};

      plane.querySelectorAll<HTMLElement>('[data-socket-key]').forEach((element) => {
        const key = element.dataset.socketKey;
        if (!key) return;
        if (element.offsetWidth > 0 && element.offsetHeight > 0) {
          let ox = element.offsetWidth / 2;
          let oy = element.offsetHeight / 2;
          let cur: HTMLElement | null = element;
          let reachedPlane = false;
          while (cur && cur !== plane) {
            const parent = cur.offsetParent as HTMLElement | null;
            ox += cur.offsetLeft;
            oy += cur.offsetTop;
            if (parent === plane) {
              reachedPlane = true;
              break;
            }
            if (parent) {
              ox += parent.clientLeft - parent.scrollLeft;
              oy += parent.clientTop - parent.scrollTop;
            }
            cur = parent;
          }
          if (reachedPlane) {
            next[key] = { x: ox, y: oy };
            return;
          }
        }
        const rect = element.getBoundingClientRect();
        next[key] = {
          x: (rect.left + rect.width / 2 - viewportRect.left - pan.x) / zoom,
          y: (rect.top + rect.height / 2 - viewportRect.top - pan.y) / zoom,
        };
      });

      setSocketPositions((current) => {
        const keys = Object.keys(next);
        if (
          keys.length === Object.keys(current).length &&
          keys.every(
            (key) =>
              current[key] &&
              Math.abs(current[key].x - next[key].x) < 0.05 &&
              Math.abs(current[key].y - next[key].y) < 0.05,
          )
        ) {
          return current;
        }
        return next;
      });
    }, [pan.x, pan.y, zoom]);

    useLayoutEffect(() => {
      measureSocketPositions();
    }, [
      canvasSize.height,
      canvasSize.width,
      dragPositions,
      graph.links,
      graph.nodes,
      measureSocketPositions,
      renamingNodeId,
    ]);

    useEffect(() => {
      if (!canvasViewportRef.current || typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(() => {
        measureSocketPositions();
      });
      observer.observe(canvasViewportRef.current);
      if (nodePlaneRef.current) {
        observer.observe(nodePlaneRef.current);
      }
      return () => observer.disconnect();
    }, [measureSocketPositions]);

    const fittedSignatureRef = useRef<string | null>(null);
    const nodeSignature = useMemo(
      () => graph.nodes.map((n) => n.id).sort().join('|'),
      [graph.nodes],
    );
    useEffect(() => {
      setPendingConnectSocket(null);
      setSelectedLinkId(null);
    }, [viewKey]);

    useEffect(() => {
      const targetKey = `${viewKey ?? 'default'}::${nodeSignature}`;
      if (fittedSignatureRef.current === targetKey) return;
      const viewport = canvasViewportRef.current;
      if (!viewport) return;

      const tryFit = () => {
        const rect = viewport.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 120) return false;
        fittedSignatureRef.current = targetKey;
        const cur = latestGraphRef.current;
        if (cur.nodes.length === 0) return true;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of cur.nodes) {
          minX = Math.min(minX, n.position.x);
          minY = Math.min(minY, n.position.y);
          maxX = Math.max(maxX, n.position.x + 255);
          maxY = Math.max(maxY, n.position.y + 270);
        }
        const pad = 76;
        const w = Math.max(200, maxX - minX);
        const h = Math.max(200, maxY - minY);
        const nextZoom = Math.min(
          1.15,
          Math.max(0.32, Math.min((rect.width - pad) / w, (rect.height - pad) / h)),
        );
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        zoomRef.current = nextZoom;
        setZoom(nextZoom);
        setPan({
          x: rect.width / 2 - cx * nextZoom,
          y: rect.height / 2 - cy * nextZoom,
        });
        return true;
      };

      if (tryFit()) return;
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        if (tryFit()) {
          observer.disconnect();
        }
      });
      observer.observe(viewport);
      return () => observer.disconnect();
    }, [nodeSignature, viewKey]);

    const clientToCanvas = useCallback((clientX: number, clientY: number) => {
      const bounds = canvasViewportRef.current?.getBoundingClientRect();
      if (!bounds) return { x: 0, y: 0 };
      return {
        x: (clientX - bounds.left - panRef.current.x) / zoomRef.current,
        y: (clientY - bounds.top - panRef.current.y) / zoomRef.current,
      };
    }, []);

    // Edge auto-pan while dragging connection wire
    const isConnectionDragging = Boolean(connectionDrag);
    useEffect(() => {
      if (!isConnectionDragging) return;
      let rafId = 0;
      let lastTime = performance.now();
      const EDGE_MARGIN = 52;
      const BASE_MAX_SPEED = 14;

      const tick = (now: number) => {
        const activeConn = connectionDragRef.current;
        const clientPt = connectionPointerClientRef.current;
        const viewport = canvasViewportRef.current;
        if (!activeConn || !clientPt || !viewport) return;

        const bounds = viewport.getBoundingClientRect();
        if (bounds.width > 0 && bounds.height > 0) {
          const dtScale = Math.min(3, Math.max(0.25, (now - lastTime) / 16.67));
          lastTime = now;

          const distLeft = clientPt.clientX - bounds.left;
          const distRight = bounds.right - clientPt.clientX;
          const distTop = clientPt.clientY - bounds.top;
          const distBottom = bounds.bottom - clientPt.clientY;

          let vx = 0;
          let vy = 0;
          const speed = BASE_MAX_SPEED * autoPanSpeedRef.current * dtScale;

          if (distLeft < EDGE_MARGIN) {
            vx = speed * Math.min(1.5, Math.max(0.1, (EDGE_MARGIN - distLeft) / EDGE_MARGIN));
          } else if (distRight < EDGE_MARGIN) {
            vx = -speed * Math.min(1.5, Math.max(0.1, (EDGE_MARGIN - distRight) / EDGE_MARGIN));
          }
          if (distTop < EDGE_MARGIN) {
            vy = speed * Math.min(1.5, Math.max(0.1, (EDGE_MARGIN - distTop) / EDGE_MARGIN));
          } else if (distBottom < EDGE_MARGIN) {
            vy = -speed * Math.min(1.5, Math.max(0.1, (EDGE_MARGIN - distBottom) / EDGE_MARGIN));
          }

          if (Math.abs(vx) > 0.01 || Math.abs(vy) > 0.01) {
            const nextPan = {
              x: panRef.current.x + vx,
              y: panRef.current.y + vy,
            };
            panRef.current = nextPan;
            setPan(nextPan);
            const canvasPt = {
              x: (clientPt.clientX - bounds.left - nextPan.x) / zoomRef.current,
              y: (clientPt.clientY - bounds.top - nextPan.y) / zoomRef.current,
            };
            const updated = { ...activeConn, ...canvasPt };
            connectionDragRef.current = updated;
            setConnectionDrag(updated);
          }
        }
        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }, [isConnectionDragging]);

    const updateNodeParams = useCallback(
      (nodeId: string, patch: Record<string, unknown>) => {
        const cur = latestGraphRef.current;
        const removedInputIds = new Set<string>();
        const removedOutputIds = new Set<string>();

        const nextNodes = cur.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          const nextParams: Record<string, unknown> = { ...node.params, ...patch };

          if (node.type === 'math' && patch.operation !== undefined) {
            const prevMeta = getMathOperationMeta(node.params?.operation);
            const nextMeta = getMathOperationMeta(patch.operation);
            const prevDefaultB = prevMeta.inputs.find((i) => i.id === 'b')?.defaultValue;
            const nextDefaultB = nextMeta.inputs.find((i) => i.id === 'b')?.defaultValue;
            if (
              prevDefaultB !== undefined &&
              nextDefaultB !== undefined &&
              patch.b === undefined &&
              node.params?.b === prevDefaultB
            ) {
              nextParams.b = nextDefaultB;
            }
            for (const inp of nextMeta.inputs) {
              if (nextParams[inp.id] === undefined && inp.defaultValue !== undefined) {
                nextParams[inp.id] = inp.defaultValue;
              }
            }
            const nextInIds = new Set(nextMeta.inputs.map((i) => i.id));
            const nextOutIds = new Set(nextMeta.outputs.map((o) => o.id));
            node.inputs.forEach((i) => {
              if (!nextInIds.has(i.id)) removedInputIds.add(i.id);
            });
            node.outputs.forEach((o) => {
              if (!nextOutIds.has(o.id)) removedOutputIds.add(o.id);
            });
            const dynamicDef = resolveDynamicProceduralNodeDefinition(
              getProceduralNodeDefinition(node.type),
              nextParams,
            );
            return {
              ...node,
              params: nextParams,
              inputs: dynamicDef.inputs.map((inp) => ({
                id: inp.id,
                name: inp.name,
                type: inp.type,
                isInput: true,
                ...(nextParams[inp.id] !== undefined
                  ? { value: nextParams[inp.id] }
                  : inp.defaultValue !== undefined
                    ? { value: inp.defaultValue }
                    : {}),
              })),
              outputs: dynamicDef.outputs.map((outp) => ({
                id: outp.id,
                name: outp.name,
                type: outp.type,
                isInput: false,
              })),
            };
          }

          if (node.type === 'primitive_generator' && patch.primitive !== undefined) {
            const dynamicDef = resolveDynamicProceduralNodeDefinition(
              getProceduralNodeDefinition(node.type),
              nextParams,
            );
            for (const inp of dynamicDef.inputs) {
              if (nextParams[inp.id] === undefined && inp.defaultValue !== undefined) {
                nextParams[inp.id] = Array.isArray(inp.defaultValue)
                  ? [...inp.defaultValue]
                  : inp.defaultValue;
              }
            }
            const nextInIds = new Set(dynamicDef.inputs.map((i) => i.id));
            const nextOutIds = new Set(dynamicDef.outputs.map((o) => o.id));
            node.inputs.forEach((i) => {
              if (!nextInIds.has(i.id)) removedInputIds.add(i.id);
            });
            node.outputs.forEach((o) => {
              if (!nextOutIds.has(o.id)) removedOutputIds.add(o.id);
            });
            return {
              ...node,
              params: nextParams,
              inputs: dynamicDef.inputs.map((inp) => ({
                id: inp.id,
                name: inp.name,
                type: inp.type,
                isInput: true,
                ...(nextParams[inp.id] !== undefined
                  ? { value: nextParams[inp.id] }
                  : inp.defaultValue !== undefined
                    ? {
                        value: Array.isArray(inp.defaultValue)
                          ? [...inp.defaultValue]
                          : inp.defaultValue,
                      }
                    : {}),
              })),
              outputs: dynamicDef.outputs.map((outp) => ({
                id: outp.id,
                name: outp.name,
                type: outp.type,
                isInput: false,
              })),
            };
          }

          if (node.type === 'mesh_edit' && patch.operation !== undefined) {
            const dynamicDef = resolveDynamicProceduralNodeDefinition(
              getProceduralNodeDefinition(node.type),
              nextParams,
            );
            for (const inp of dynamicDef.inputs) {
              if (nextParams[inp.id] === undefined && inp.defaultValue !== undefined) {
                nextParams[inp.id] = Array.isArray(inp.defaultValue)
                  ? [...inp.defaultValue]
                  : inp.defaultValue;
              }
            }
            const nextInIds = new Set(dynamicDef.inputs.map((i) => i.id));
            const nextOutIds = new Set(dynamicDef.outputs.map((o) => o.id));
            node.inputs.forEach((i) => {
              if (!nextInIds.has(i.id)) removedInputIds.add(i.id);
            });
            node.outputs.forEach((o) => {
              if (!nextOutIds.has(o.id)) removedOutputIds.add(o.id);
            });
            return {
              ...node,
              params: nextParams,
              inputs: dynamicDef.inputs.map((inp) => ({
                id: inp.id,
                name: inp.name,
                type: inp.type,
                isInput: true,
                ...(nextParams[inp.id] !== undefined
                  ? { value: nextParams[inp.id] }
                  : inp.defaultValue !== undefined
                    ? {
                        value: Array.isArray(inp.defaultValue)
                          ? [...inp.defaultValue]
                          : inp.defaultValue,
                      }
                    : {}),
              })),
              outputs: dynamicDef.outputs.map((outp) => ({
                id: outp.id,
                name: outp.name,
                type: outp.type,
                isInput: false,
              })),
            };
          }

          if (node.type === 'geometry_selection' && patch.mode !== undefined) {
            const dynamicDef = resolveDynamicProceduralNodeDefinition(
              getProceduralNodeDefinition(node.type),
              nextParams,
            );
            for (const inp of dynamicDef.inputs) {
              if (nextParams[inp.id] === undefined && inp.defaultValue !== undefined) {
                nextParams[inp.id] = inp.defaultValue;
              }
            }
            const nextInIds = new Set(dynamicDef.inputs.map((i) => i.id));
            const nextOutIds = new Set(dynamicDef.outputs.map((o) => o.id));
            node.inputs.forEach((i) => {
              if (!nextInIds.has(i.id)) removedInputIds.add(i.id);
            });
            node.outputs.forEach((o) => {
              if (!nextOutIds.has(o.id)) removedOutputIds.add(o.id);
            });
            return {
              ...node,
              params: nextParams,
              inputs: dynamicDef.inputs.map((inp) => ({
                id: inp.id,
                name: inp.name,
                type: inp.type,
                isInput: true,
                ...(nextParams[inp.id] !== undefined
                  ? { value: nextParams[inp.id] }
                  : inp.defaultValue !== undefined
                    ? { value: inp.defaultValue }
                    : {}),
              })),
              outputs: dynamicDef.outputs.map((outp) => ({
                id: outp.id,
                name: outp.name,
                type: outp.type,
                isInput: false,
              })),
            };
          }

          if (node.type === 'array' && patch.mode !== undefined) {
            const prevMode = normalizeArrayDistributionMode(node.params?.mode);
            const nextMode = normalizeArrayDistributionMode(patch.mode);
            if (prevMode !== nextMode && patch.offset === undefined) {
              const curOff = Array.isArray(node.params?.offset)
                ? node.params.offset
                : undefined;
              if (
                nextMode === 'radial' &&
                curOff &&
                Number(curOff[0]) === 2.2 &&
                Number(curOff[1]) === 0 &&
                Number(curOff[2]) === 0
              ) {
                nextParams.offset = [0, 0, 0];
              } else if (
                nextMode === 'linear' &&
                curOff &&
                Number(curOff[0]) === 0 &&
                Number(curOff[1]) === 0 &&
                Number(curOff[2]) === 0
              ) {
                nextParams.offset = [2.2, 0, 0];
              }
            }
            const dynamicDef = resolveDynamicProceduralNodeDefinition(
              getProceduralNodeDefinition(node.type),
              nextParams,
            );
            for (const inp of dynamicDef.inputs) {
              if (nextParams[inp.id] === undefined && inp.defaultValue !== undefined) {
                nextParams[inp.id] = Array.isArray(inp.defaultValue)
                  ? [...inp.defaultValue]
                  : inp.defaultValue;
              }
            }
            const nextInIds = new Set(dynamicDef.inputs.map((i) => i.id));
            const nextOutIds = new Set(dynamicDef.outputs.map((o) => o.id));
            node.inputs.forEach((i) => {
              if (!nextInIds.has(i.id)) removedInputIds.add(i.id);
            });
            node.outputs.forEach((o) => {
              if (!nextOutIds.has(o.id)) removedOutputIds.add(o.id);
            });
            return {
              ...node,
              params: nextParams,
              inputs: dynamicDef.inputs.map((inp) => ({
                id: inp.id,
                name: inp.name,
                type: inp.type,
                isInput: true,
                ...(nextParams[inp.id] !== undefined
                  ? { value: nextParams[inp.id] }
                  : inp.defaultValue !== undefined
                    ? {
                        value: Array.isArray(inp.defaultValue)
                          ? [...inp.defaultValue]
                          : inp.defaultValue,
                      }
                    : {}),
              })),
              outputs: dynamicDef.outputs.map((outp) => ({
                id: outp.id,
                name: outp.name,
                type: outp.type,
                isInput: false,
              })),
            };
          }

          const nextInputs = node.inputs.map((inp) =>
            patch[inp.id] !== undefined ? { ...inp, value: patch[inp.id] } : inp,
          );
          return { ...node, params: nextParams, inputs: nextInputs };
        });

        const nextLinks =
          removedInputIds.size > 0 || removedOutputIds.size > 0
            ? cur.links.filter(
                (l) =>
                  !(l.toNodeId === nodeId && removedInputIds.has(l.toSocketId)) &&
                  !(l.fromNodeId === nodeId && removedOutputIds.has(l.fromSocketId)),
              )
            : cur.links;

        onChange({
          ...cur,
          nodes: nextNodes,
          links: nextLinks,
        });
      },
      [onChange],
    );

    const addNode = useCallback(
      (type: ProceduralNodeType, pos?: { x: number; y: number }) => {
        const cur = latestGraphRef.current;
        onBeginEdit();
        const bounds = canvasViewportRef.current?.getBoundingClientRect();
        const centerPos = pos ?? {
          x: bounds
            ? Math.round(
                (bounds.width * 0.45 - panRef.current.x) / zoomRef.current +
                  ((cur.nodes.length % 4) - 1.5) * 36,
              )
            : 180 + (cur.nodes.length % 3) * 140,
          y: bounds
            ? Math.round(
                (bounds.height * 0.4 - panRef.current.y) / zoomRef.current +
                  ((cur.nodes.length % 3) - 1) * 36,
              )
            : 140 + cur.nodes.length * 48,
        };
        const created = createProceduralNode(type, centerPos);
        onChange({
          ...cur,
          nodes: [...cur.nodes, created],
        });
        setSelectedNodeIds(new Set([created.id]));
        setConnectionError('');
      },
      [onBeginEdit, onChange],
    );

    const duplicateNodes = useCallback(
      (idsToClone: string[]) => {
        const cur = latestGraphRef.current;
        const idSet = new Set(idsToClone);
        const originals = cur.nodes.filter((n) => idSet.has(n.id));
        if (originals.length === 0) return;

        onBeginEdit();
        const idMap = new Map<string, string>();
        const clones: ProceduralNodeItem[] = originals.map((orig) => {
          const fresh = createProceduralNode(orig.type, {
            x: orig.position.x + 42,
            y: orig.position.y + 42,
          });
          const cloned: ProceduralNodeItem = {
            ...JSON.parse(JSON.stringify(orig)),
            id: fresh.id,
            position: { x: orig.position.x + 42, y: orig.position.y + 42 },
          };
          idMap.set(orig.id, cloned.id);
          return cloned;
        });

        const clonedLinks = cur.links
          .filter((l) => idMap.has(l.fromNodeId) && idMap.has(l.toNodeId))
          .map((l) => {
            const fromNodeId = idMap.get(l.fromNodeId)!;
            const toNodeId = idMap.get(l.toNodeId)!;
            return {
              id: `${fromNodeId}:${l.fromSocketId}->${toNodeId}:${l.toSocketId}`,
              fromNodeId,
              fromSocketId: l.fromSocketId,
              toNodeId,
              toSocketId: l.toSocketId,
            };
          });

        onChange({
          ...cur,
          nodes: [...cur.nodes, ...clones],
          links: [...cur.links, ...clonedLinks],
        });
        setSelectedNodeIds(new Set(clones.map((c) => c.id)));
      },
      [onBeginEdit, onChange],
    );

    const duplicateSelection = useCallback(() => {
      duplicateNodes(Array.from(selectedNodeIds));
    }, [duplicateNodes, selectedNodeIds]);

    const removeNodesByIds = useCallback(
      (ids: Set<string>) => {
        if (ids.size === 0) return;
        const cur = latestGraphRef.current;
        const remaining = cur.nodes.filter(
          (n) => !ids.has(n.id) || n.type === 'group_output',
        );
        if (remaining.length === cur.nodes.length) {
          setConnectionError('Group Output no se puede eliminar del grafo.');
          return;
        }
        onBeginEdit();
        const validSet = new Set(remaining.map((n) => n.id));
        onChange({
          ...cur,
          nodes: remaining,
          links: cur.links.filter(
            (l) => validSet.has(l.fromNodeId) && validSet.has(l.toNodeId),
          ),
        });
        setSelectedNodeIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) {
            if (!validSet.has(id)) next.delete(id);
          }
          return next;
        });
      },
      [onBeginEdit, onChange],
    );

    const removeSelectedNodes = useCallback(() => {
      removeNodesByIds(selectedNodeIds);
    }, [removeNodesByIds, selectedNodeIds]);

    const organizeNodes = useCallback(() => {
      const cur = latestGraphRef.current;
      if (cur.nodes.length === 0) return;
      onBeginEdit();

      const depthMap = new Map<string, number>();
      const visiting = new Set<string>();
      const getDepth = (nodeId: string): number => {
        if (depthMap.has(nodeId)) return depthMap.get(nodeId)!;
        if (visiting.has(nodeId)) return 0;
        visiting.add(nodeId);
        const incoming = cur.links.filter((l) => l.toNodeId === nodeId);
        let d = 0;
        for (const l of incoming) {
          d = Math.max(d, getDepth(l.fromNodeId) + 1);
        }
        visiting.delete(nodeId);
        depthMap.set(nodeId, d);
        return d;
      };

      for (const n of cur.nodes) getDepth(n.id);
      const maxDepth = Math.max(0, ...Array.from(depthMap.values()));

      const columns = new Map<number, ProceduralNodeItem[]>();
      for (const n of cur.nodes) {
        const col =
          n.type === 'group_output'
            ? Math.max(maxDepth, depthMap.get(n.id) ?? 0)
            : depthMap.get(n.id) ?? 0;
        const list = columns.get(col) ?? [];
        list.push(n);
        columns.set(col, list);
      }

      const nextPos = new Map<string, { x: number; y: number }>();
      for (const [colIdx, list] of columns.entries()) {
        list.sort((a, b) => a.position.y - b.position.y);
        list.forEach((n, rowIdx) => {
          nextPos.set(n.id, {
            x: 60 + colIdx * 320,
            y: 90 + rowIdx * 280,
          });
        });
      }

      onChange({
        ...cur,
        nodes: cur.nodes.map((n) => ({
          ...n,
          position: nextPos.get(n.id) ?? n.position,
        })),
      });
      setPan({ x: 32, y: 58 });
      setZoom(0.9);
    }, [onBeginEdit, onChange]);

    const centerGraph = useCallback(() => {
      const viewport = canvasViewportRef.current;
      const cur = latestGraphRef.current;
      if (!viewport || cur.nodes.length === 0) {
        setPan({ x: 32, y: 58 });
        setZoom(0.95);
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of cur.nodes) {
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + 250);
        maxY = Math.max(maxY, n.position.y + 240);
      }
      const rect = viewport.getBoundingClientRect();
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      setPan({
        x: rect.width / 2 - cx * zoomRef.current,
        y: rect.height / 2 - cy * zoomRef.current,
      });
    }, []);

    const fitGraph = useCallback(() => {
      const viewport = canvasViewportRef.current;
      const cur = latestGraphRef.current;
      if (!viewport || cur.nodes.length === 0) {
        setPan({ x: 32, y: 58 });
        setZoom(0.95);
        return;
      }
      const rect = viewport.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 120) {
        setPan({ x: 32, y: 58 });
        setZoom(0.95);
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of cur.nodes) {
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + 255);
        maxY = Math.max(maxY, n.position.y + 270);
      }
      const pad = 80;
      const w = Math.max(200, maxX - minX);
      const h = Math.max(200, maxY - minY);
      const nextZoom = Math.min(
        1.35,
        Math.max(
          0.3,
          Math.min((rect.width - pad) / w, (rect.height - pad) / h),
        ),
      );
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      setPan({
        x: rect.width / 2 - cx * nextZoom,
        y: rect.height / 2 - cy * nextZoom,
      });
    }, []);

    const zoomBy = useCallback(
      (amount: number) => {
        const viewport = canvasViewportRef.current;
        if (!viewport) return;
        const bounds = viewport.getBoundingClientRect();
        const pointX = bounds.width / 2;
        const pointY = bounds.height / 2;
        const nextZoom = Math.min(3, Math.max(0.25, zoomRef.current + amount));
        setPan({
          x: pointX - ((pointX - panRef.current.x) / zoomRef.current) * nextZoom,
          y: pointY - ((pointY - panRef.current.y) / zoomRef.current) * nextZoom,
        });
        setZoom(nextZoom);
      },
      [],
    );

    const openAddNodePopup = useCallback(() => {
      const bounds = canvasViewportRef.current?.getBoundingClientRect();
      setSpawnSearchQuery('');
      setSpawnPopup({
        canvasPos: bounds
          ? clientToCanvas(
              bounds.left + bounds.width / 2,
              bounds.top + bounds.height / 2,
            )
          : { x: 140, y: 110 },
      });
    }, [clientToCanvas]);

    useImperativeHandle(
      ref,
      () => ({
        addNode: (type) => addNode(type),
        organizeNodes,
        centerGraph,
        fitGraph,
        duplicateSelection,
        removeSelectedNodes,
        setInteractionMode: (mode) => onInteractionModeChange?.(mode),
        zoomBy,
        openAddNodePopup,
      }),
      [
        addNode,
        centerGraph,
        duplicateSelection,
        fitGraph,
        onInteractionModeChange,
        openAddNodePopup,
        organizeNodes,
        removeSelectedNodes,
        zoomBy,
      ],
    );

    const connectToSocket = useCallback(
      (
        fromNodeId: string,
        fromSocketId: string,
        toNodeId: string,
        toSocketId: string,
      ) => {
        const next = connectProceduralNodeSockets(
          latestGraphRef.current,
          fromNodeId,
          fromSocketId,
          toNodeId,
          toSocketId,
        );
        if (!next) {
          setConnectionError('La conexión no es compatible o produciría un ciclo.');
          return false;
        }
        onBeginEdit();
        setConnectionError('');
        onChange(next);
        return true;
      },
      [onBeginEdit, onChange],
    );

    const removeLinkById = useCallback(
      (linkId: string) => {
        const cur = latestGraphRef.current;
        if (!cur.links.some((l) => l.id === linkId)) return;
        onBeginEdit();
        const nextGraph: ProceduralNodeGraph = {
          ...cur,
          links: cur.links.filter((l) => l.id !== linkId),
        };
        latestGraphRef.current = nextGraph;
        onChange(nextGraph);
        setSelectedLinkId((sel) => (sel === linkId ? null : sel));
      },
      [onBeginEdit, onChange],
    );

    const findCompatibleSnapSocket = useCallback(
      (
        canvasPoint: Point2D,
        fromNodeId: string,
        direction: 'output' | 'input',
        sourceType: ProceduralSocketType,
      ) => {
        const targetDir = direction === 'output' ? 'input' : 'output';
        const maxDist = Math.max(28, 34 / zoomRef.current);
        let best: {
          nodeId: string;
          socketId: string;
          direction: 'input' | 'output';
          x: number;
          y: number;
          dist: number;
        } | null = null;

        for (const node of latestGraphRef.current.nodes) {
          if (node.id === fromNodeId) continue;
          const def = getProceduralNodeDefinitionForNode(node);
          const sockets = targetDir === 'input' ? def.inputs : def.outputs;
          for (const sock of sockets) {
            const compat =
              direction === 'output'
                ? areProceduralSocketTypesCompatible(sourceType, sock.type)
                : areProceduralSocketTypesCompatible(sock.type, sourceType);
            if (!compat) continue;
            const pos =
              socketPositionsRef.current[getSocketKey(node.id, sock.id, targetDir)];
            if (!pos) continue;
            const dist = Math.hypot(pos.x - canvasPoint.x, pos.y - canvasPoint.y);
            if (dist <= maxDist && (!best || dist < best.dist)) {
              best = {
                nodeId: node.id,
                socketId: sock.id,
                direction: targetDir,
                x: pos.x,
                y: pos.y,
                dist,
              };
            }
          }
        }
        return best
          ? {
              nodeId: best.nodeId,
              socketId: best.socketId,
              direction: best.direction,
              x: best.x,
              y: best.y,
            }
          : null;
      },
      [],
    );

    const toggleNodeCollapsed = (nodeId: string) => {
      const cur = latestGraphRef.current;
      onChange({
        ...cur,
        nodes: cur.nodes.map((node) =>
          node.id === nodeId ? { ...node, collapsed: !node.collapsed } : node,
        ),
      });
    };

    const startNodeRename = (node: ProceduralNodeItem) => {
      setRenamingNodeId(node.id);
      setRenameDraft(getNodeDisplayTitle(node));
    };

    const commitNodeRename = (nodeId: string) => {
      const cur = latestGraphRef.current;
      const target = cur.nodes.find((n) => n.id === nodeId);
      setRenamingNodeId(null);
      if (!target) return;
      const trimmed = renameDraft.trim();
      const defaultTitle = getProceduralNodeDefinitionForNode(target).title;
      onBeginEdit();
      onChange({
        ...cur,
        nodes: cur.nodes.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                label: trimmed && trimmed !== defaultTitle ? trimmed : undefined,
              }
            : n,
        ),
      });
    };

    const spawnCutFlash = (hitPoint: Point2D, start: Point2D, end: Point2D) => {
      const id = `cut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setCutFlashes((prev) => [
        ...prev,
        {
          id,
          x: hitPoint.x,
          y: hitPoint.y,
          startX: start.x,
          startY: start.y,
          endX: end.x,
          endY: end.y,
        },
      ]);
      const timer = window.setTimeout(() => {
        setCutFlashes((prev) => prev.filter((item) => item.id !== id));
      }, 420);
      flashTimersRef.current.push(timer);
    };

    const cutLinksAlongSegment = (segStart: Point2D, segEnd: Point2D) => {
      const stroke = cutStrokeRef.current;
      if (!stroke) return;
      const currentGraph = latestGraphRef.current;
      const sockets = socketPositionsRef.current;
      const tolerance = Math.max(10, 14 / zoomRef.current);
      const hitLinks: Array<{
        id: string;
        hitPoint: Point2D;
        start: Point2D;
        end: Point2D;
      }> = [];

      for (const link of currentGraph.links) {
        if (stroke.cutLinkIds.has(link.id)) continue;
        const start = sockets[getSocketKey(link.fromNodeId, link.fromSocketId, 'output')];
        const end = sockets[getSocketKey(link.toNodeId, link.toSocketId, 'input')];
        if (!start || !end) continue;
        const result = doesSegmentIntersectLink(
          segStart,
          segEnd,
          start,
          end,
          tolerance,
        );
        if (result.hit) {
          hitLinks.push({
            id: link.id,
            hitPoint: result.hitPoint ?? {
              x: (segStart.x + segEnd.x) / 2,
              y: (segStart.y + segEnd.y) / 2,
            },
            start,
            end,
          });
        }
      }

      if (hitLinks.length === 0) return;

      if (!stroke.historyPushed) {
        stroke.historyPushed = true;
        onBeginEdit();
      }

      const removedIds = new Set(hitLinks.map((item) => item.id));
      for (const item of hitLinks) {
        stroke.cutLinkIds.add(item.id);
        spawnCutFlash(item.hitPoint, item.start, item.end);
      }

      const nextGraph: ProceduralNodeGraph = {
        ...currentGraph,
        links: currentGraph.links.filter((link) => !removedIds.has(link.id)),
      };
      latestGraphRef.current = nextGraph;
      onChange(nextGraph);
    };

    const getNodeCanvasBounds = (node: ProceduralNodeItem) => {
      const viewport = canvasViewportRef.current;
      const plane = nodePlaneRef.current;
      if (viewport && plane) {
        const cardEl = plane.querySelector<HTMLElement>(
          `[data-node-id="${node.id}"]`,
        );
        const rect = cardEl?.getBoundingClientRect();
        const viewportRect = viewport.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          return {
            x: (rect.left - viewportRect.left - panRef.current.x) / zoomRef.current,
            y: (rect.top - viewportRect.top - panRef.current.y) / zoomRef.current,
            width: rect.width / zoomRef.current,
            height: rect.height / zoomRef.current,
          };
        }
      }
      const pos = getNodePosition(node);
      return {
        x: pos.x,
        y: pos.y,
        width: 245,
        height: node.collapsed ? 80 : 250,
      };
    };

    const startNodeDrag = (
      event: React.PointerEvent<HTMLElement>,
      node: ProceduralNodeItem,
    ) => {
      if (spacePressed || effectiveShift || activePointersRef.current.size > 0) {
        return;
      }
      const target = event.target as HTMLElement;
      if (target.closest('button, input, select, textarea')) return;
      event.stopPropagation();

      const headerEl = target.closest('[data-node-header]');
      const isTitleEl = Boolean(target.closest('[data-node-title]'));
      if (headerEl) {
        headerPressRef.current = {
          pointerId: event.pointerId,
          nodeId: node.id,
          startX: event.clientX,
          startY: event.clientY,
          startTime: Date.now(),
          startedOnTitle: isTitleEl,
        };
      } else {
        headerPressRef.current = null;
      }

      const isAlreadySelected = selectedNodeIds.has(node.id);
      const isToggleKey = Boolean(event.shiftKey || effectiveCtrl || event.metaKey);
      const dragIds =
        isAlreadySelected && !isToggleKey
          ? Array.from(selectedNodeIds)
          : [node.id];

      if (!isAlreadySelected && !isToggleKey) {
        setSelectedNodeIds(new Set([node.id]));
      }

      const positions: Record<string, { x: number; y: number }> = {};
      for (const id of dragIds) {
        const targetNode = latestGraphRef.current.nodes.find((n) => n.id === id);
        if (targetNode) {
          positions[id] = { ...targetNode.position };
        }
      }

      dragStateRef.current = {
        nodeIds: dragIds,
        pointerId: event.pointerId,
        pointerX: event.clientX,
        pointerY: event.clientY,
        positions,
        moved: false,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    };

    const moveNodeDrag = (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const distPx = Math.hypot(
        event.clientX - drag.pointerX,
        event.clientY - drag.pointerY,
      );
      if (!drag.moved && distPx < 5) return;
      drag.moved = true;
      const deltaX = (event.clientX - drag.pointerX) / zoomRef.current;
      const deltaY = (event.clientY - drag.pointerY) / zoomRef.current;
      const nextPositions = Object.fromEntries(
        drag.nodeIds.map((id) => [
          id,
          {
            x: drag.positions[id].x + deltaX,
            y: drag.positions[id].y + deltaY,
          },
        ]),
      );
      setDragPositions(nextPositions);

      if (drag.nodeIds.length === 1) {
        const draggedId = drag.nodeIds[0];
        const curPos = nextPositions[draggedId];
        const draggedNode = latestGraphRef.current.nodes.find((n) => n.id === draggedId);
        if (draggedNode && curPos) {
          const draggedDef = getProceduralNodeDefinitionForNode(draggedNode);
          const nodeCenterX = curPos.x + 125;
          const nodeCenterY = curPos.y + 100;
          let bestLinkId: string | null = null;
          let minDist = 55;

          for (const link of latestGraphRef.current.links) {
            const start = socketPositionsRef.current[getSocketKey(link.fromNodeId, link.fromSocketId, 'output')];
            const end = socketPositionsRef.current[getSocketKey(link.toNodeId, link.toSocketId, 'input')];
            if (!start || !end) continue;
            const mx = (start.x + end.x) / 2;
            const my = (start.y + end.y) / 2;
            const dist = Math.hypot(nodeCenterX - mx, nodeCenterY - my);
            if (dist < minDist) {
              const fromNode = latestGraphRef.current.nodes.find((n) => n.id === link.fromNodeId);
              const toNode = latestGraphRef.current.nodes.find((n) => n.id === link.toNodeId);
              if (fromNode && toNode) {
                const fromDef = getProceduralNodeDefinitionForNode(fromNode);
                const toDef = getProceduralNodeDefinitionForNode(toNode);
                const fromSock = fromDef.outputs.find((o) => o.id === link.fromSocketId);
                const toSock = toDef.inputs.find((i) => i.id === link.toSocketId);
                if (fromSock && toSock) {
                  const inSock = draggedDef.inputs.find((i) => areProceduralSocketTypesCompatible(fromSock.type, i.type));
                  const outSock = draggedDef.outputs.find((o) => areProceduralSocketTypesCompatible(o.type, toSock.type));
                  if (inSock && outSock) {
                    minDist = dist;
                    bestLinkId = link.id;
                  }
                }
              }
            }
          }
          candidateInsertLinkIdRef.current = bestLinkId;
          setCandidateInsertLinkId(bestLinkId);
        }
      }
    };

    const finishNodeDrag = (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const latestDragPos = dragPositionsRef.current;
      const insertLinkId = candidateInsertLinkIdRef.current;

      if (drag.moved && latestDragPos) {
        onBeginEdit();
        let nextGraph = {
          ...latestGraphRef.current,
          nodes: latestGraphRef.current.nodes.map((node) =>
            drag.nodeIds.includes(node.id) && latestDragPos[node.id]
              ? { ...node, position: latestDragPos[node.id] }
              : node,
          ),
        };
        if (insertLinkId && drag.nodeIds.length === 1) {
          const draggedId = drag.nodeIds[0];
          const draggedNode = nextGraph.nodes.find((n) => n.id === draggedId);
          const targetLink = nextGraph.links.find((l) => l.id === insertLinkId);
          if (draggedNode && targetLink) {
            const fromNode = nextGraph.nodes.find((n) => n.id === targetLink.fromNodeId);
            const toNode = nextGraph.nodes.find((n) => n.id === targetLink.toNodeId);
            if (fromNode && toNode) {
              const fromDef = getProceduralNodeDefinitionForNode(fromNode);
              const toDef = getProceduralNodeDefinitionForNode(toNode);
              const draggedDef = getProceduralNodeDefinitionForNode(draggedNode);
              const fromSock = fromDef.outputs.find((o) => o.id === targetLink.fromSocketId);
              const toSock = toDef.inputs.find((i) => i.id === targetLink.toSocketId);
              if (fromSock && toSock) {
                const inSock = draggedDef.inputs.find((i) => areProceduralSocketTypesCompatible(fromSock.type, i.type));
                const outSock = draggedDef.outputs.find((o) => areProceduralSocketTypesCompatible(o.type, toSock.type));
                if (inSock && outSock) {
                  const filteredLinks = nextGraph.links.filter((l) => l.id !== targetLink.id);
                  const link1 = connectProceduralNodeSockets(
                    { ...nextGraph, links: filteredLinks },
                    targetLink.fromNodeId,
                    targetLink.fromSocketId,
                    draggedNode.id,
                    inSock.id,
                  );
                  if (link1) {
                    const link2 = connectProceduralNodeSockets(
                      link1,
                      draggedNode.id,
                      outSock.id,
                      targetLink.toNodeId,
                      targetLink.toSocketId,
                    );
                    if (link2) {
                      nextGraph = link2;
                    }
                  }
                }
              }
            }
          }
        }
        onChange(nextGraph);
      } else {
        const hp = headerPressRef.current;
        if (hp && hp.pointerId === event.pointerId) {
          const movedPx = Math.hypot(
            event.clientX - hp.startX,
            event.clientY - hp.startY,
          );
          const now = Date.now();
          if (movedPx < 6 && now - hp.startTime < 500) {
            if (hp.startedOnTitle) {
              const prevTitleTap = lastTitleTapRef.current;
              if (
                prevTitleTap &&
                prevTitleTap.nodeId === hp.nodeId &&
                now - prevTitleTap.time <= 380 &&
                Math.hypot(
                  event.clientX - prevTitleTap.clientX,
                  event.clientY - prevTitleTap.clientY,
                ) <= 24
              ) {
                lastTitleTapRef.current = null;
                const targetNode = latestGraphRef.current.nodes.find(
                  (n) => n.id === hp.nodeId,
                );
                if (targetNode) startNodeRename(targetNode);
              } else {
                lastTitleTapRef.current = {
                  nodeId: hp.nodeId,
                  time: now,
                  clientX: event.clientX,
                  clientY: event.clientY,
                };
              }
            } else {
              toggleNodeCollapsed(hp.nodeId);
            }
          }
        }
      }
      headerPressRef.current = null;
      dragStateRef.current = null;
      setDragPositions(null);
      candidateInsertLinkIdRef.current = null;
      setCandidateInsertLinkId(null);
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    };

    const startConnectionDrag = (
      event: React.PointerEvent<HTMLElement>,
      node: ProceduralNodeItem,
      socketId: string,
      direction: 'output' | 'input',
    ) => {
      if (effectiveShift) return;
      event.preventDefault();
      event.stopPropagation();
      const def = getProceduralNodeDefinitionForNode(node);
      const sock =
        direction === 'output'
          ? def.outputs.find((o) => o.id === socketId)
          : def.inputs.find((i) => i.id === socketId);
      if (!sock) return;

      const point = clientToCanvas(event.clientX, event.clientY);
      connectionPointerClientRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
      };
      const next = {
        fromNodeId: node.id,
        fromSocketId: socketId,
        direction,
        sourceType: sock.type,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startTime: Date.now(),
        clientX: event.clientX,
        clientY: event.clientY,
        ...point,
      };
      connectionDragRef.current = next;
      setConnectionDrag(next);
      setSnapTargetSocket(null);
      setConnectionError('');
      setSelectedLinkId(null);
      canvasViewportRef.current?.setPointerCapture?.(event.pointerId);
    };

    const isShiftActiveForEvent = (event?: { shiftKey?: boolean }) =>
      Boolean(event?.shiftKey) ||
      physicalModifiersRef.current.shift ||
      Boolean(screenModifiersRef.current?.shift) ||
      holdModifiersRef.current.shift ||
      interactionMode === 'cut';

    const startCanvasPointer = (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const isInteractiveControl = Boolean(
        target.closest('button, input, select, textarea, [data-node-link-hit]'),
      );
      const isNodeCard = Boolean(target.closest('[data-node-card]'));
      const shiftActive = isShiftActiveForEvent(event);

      if (isInteractiveControl) return;
      if (
        isNodeCard &&
        !spacePressed &&
        !shiftActive &&
        activePointersRef.current.size === 0
      ) {
        return;
      }
      if (event.button !== 0 && event.button !== 1) return;

      if (!isNodeCard) {
        setSpawnPopup(null);
        setSelectedLinkId(null);
      }

      activePointersRef.current.set(event.pointerId, {
        clientX: event.clientX,
        clientY: event.clientY,
      });

      if (activePointersRef.current.size >= 2) {
        clearHoldTimer();
        emptyTapCandidateRef.current = null;
        navigationRef.current = null;
        dragStateRef.current = null;
        setDragPositions(null);
        boxSelectionRef.current = null;
        setSelectionBox(null);
        if (cutStrokeRef.current) {
          cutStrokeRef.current = null;
          setCutTrail(null);
        }
        const pts = Array.from(activePointersRef.current.values());
        const prevMid: Point2D = {
          x: (pts[0].clientX + pts[1].clientX) / 2,
          y: (pts[0].clientY + pts[1].clientY) / 2,
        };
        const prevDist = Math.hypot(
          pts[1].clientX - pts[0].clientX,
          pts[1].clientY - pts[0].clientY,
        );
        const pointerCount = activePointersRef.current.size;
        const nextMt = {
          maxCount: Math.max(multiTouchRef.current?.maxCount ?? 0, pointerCount),
          startTime: multiTouchRef.current?.startTime ?? Date.now(),
          prevMid,
          prevDist,
          totalMidMovement: multiTouchRef.current?.totalMidMovement ?? 0,
          totalPinchChange: multiTouchRef.current?.totalPinchChange ?? 0,
          holdActivated: multiTouchRef.current?.holdActivated ?? false,
        };
        multiTouchRef.current = nextMt;
        if (!nextMt.holdActivated) {
          if (pointerCount === 2) {
            holdTimerRef.current = window.setTimeout(() => {
              const mt = multiTouchRef.current;
              if (
                activePointersRef.current.size === 2 &&
                mt &&
                !mt.holdActivated &&
                mt.totalMidMovement + mt.totalPinchChange < 10
              ) {
                mt.holdActivated = true;
                setHoldModifiers({ shift: false, ctrl: true, alt: false });
              }
            }, 260);
          } else if (pointerCount >= 3) {
            holdTimerRef.current = window.setTimeout(() => {
              const mt = multiTouchRef.current;
              if (
                activePointersRef.current.size >= 3 &&
                mt &&
                !mt.holdActivated &&
                mt.totalMidMovement < 12
              ) {
                mt.holdActivated = true;
                setHoldModifiers({ shift: false, ctrl: false, alt: true });
              }
            }, 260);
          }
        }
        event.preventDefault();
        return;
      }

      if (multiTouchRef.current) return;

      if (shiftActive && !spacePressed && event.button === 0) {
        const point = clientToCanvas(event.clientX, event.clientY);
        if (!isNodeCard) {
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }
        cutStrokeRef.current = {
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          lastCanvasPoint: point,
          points: [point],
          historyPushed: false,
          cutLinkIds: new Set(),
          pendingFromNodeBody: isNodeCard,
        };
        if (!isNodeCard) setCutTrail([point]);
        return;
      }

      if (isNodeCard && !spacePressed) return;

      event.preventDefault();
      setPendingConnectSocket(null);
      const additive = Boolean(effectiveCtrl || event.ctrlKey || event.metaKey);

      const prevTap = lastEmptyTapRef.current;
      const now = Date.now();
      if (
        !spacePressed &&
        interactionMode !== 'move' &&
        event.button === 0 &&
        prevTap &&
        now - prevTap.time <= 380 &&
        Math.hypot(
          event.clientX - prevTap.clientX,
          event.clientY - prevTap.clientY,
        ) <= 32
      ) {
        lastEmptyTapRef.current = null;
        emptyTapCandidateRef.current = null;
        const startCanvas = clientToCanvas(event.clientX, event.clientY);
        const baseSelectedIds = additive
          ? new Set(selectedNodeIds)
          : new Set<string>();
        if (!additive) setSelectedNodeIds(new Set());
        boxSelectionRef.current = {
          pointerId: event.pointerId,
          startCanvas,
          startClientX: event.clientX,
          startClientY: event.clientY,
          additive,
          baseSelectedIds,
        };
        setSelectionBox({
          x: startCanvas.x,
          y: startCanvas.y,
          width: 0,
          height: 0,
        });
        event.currentTarget.setPointerCapture?.(event.pointerId);
        return;
      }

      if (!spacePressed && !shiftActive && !additive && interactionMode !== 'move') {
        setSelectedNodeIds(new Set());
      }
      if (!spacePressed && event.button === 0 && interactionMode !== 'move') {
        emptyTapCandidateRef.current = {
          time: now,
          clientX: event.clientX,
          clientY: event.clientY,
        };
      } else {
        emptyTapCandidateRef.current = null;
      }

      navigationRef.current = {
        pointerId: event.pointerId,
        pointerX: event.clientX,
        pointerY: event.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };

      if (!spacePressed && !shiftActive && event.button === 0) {
        clearHoldTimer();
        const holdPointerId = event.pointerId;
        const holdClientX = event.clientX;
        const holdClientY = event.clientY;
        holdTimerRef.current = window.setTimeout(() => {
          const nav = navigationRef.current;
          const activePt = activePointersRef.current.get(holdPointerId);
          if (
            activePointersRef.current.size === 1 &&
            nav?.pointerId === holdPointerId &&
            activePt &&
            Math.hypot(
              activePt.clientX - holdClientX,
              activePt.clientY - holdClientY,
            ) < 8
          ) {
            emptyTapCandidateRef.current = null;
            navigationRef.current = null;
            setHoldModifiers({ shift: true, ctrl: false, alt: false });
            const canvasPt = clientToCanvas(activePt.clientX, activePt.clientY);
            cutStrokeRef.current = {
              pointerId: holdPointerId,
              startClientX: activePt.clientX,
              startClientY: activePt.clientY,
              lastCanvasPoint: canvasPt,
              points: [canvasPt],
              historyPushed: false,
              cutLinkIds: new Set(),
              pendingFromNodeBody: false,
            };
            setCutTrail([canvasPt]);
          }
        }, 260);
      }
      event.currentTarget.setPointerCapture?.(event.pointerId);
    };

    const moveCanvasPointer = (event: React.PointerEvent<HTMLDivElement>) => {
      if (activePointersRef.current.has(event.pointerId)) {
        activePointersRef.current.set(event.pointerId, {
          clientX: event.clientX,
          clientY: event.clientY,
        });
      }

      if (activePointersRef.current.size >= 2 && multiTouchRef.current) {
        const pts = Array.from(activePointersRef.current.values());
        const mt = multiTouchRef.current;
        if (activePointersRef.current.size === 2) {
          const mid: Point2D = {
            x: (pts[0].clientX + pts[1].clientX) / 2,
            y: (pts[0].clientY + pts[1].clientY) / 2,
          };
          const dist = Math.hypot(
            pts[1].clientX - pts[0].clientX,
            pts[1].clientY - pts[0].clientY,
          );
          const dMid = Math.hypot(mid.x - mt.prevMid.x, mid.y - mt.prevMid.y);
          const dDist = Math.abs(dist - mt.prevDist);
          mt.totalMidMovement += dMid;
          mt.totalPinchChange += dDist;
          if (mt.totalMidMovement + mt.totalPinchChange >= 10 && !mt.holdActivated) {
            clearHoldTimer();
          }
          if (!mt.holdActivated && (mt.totalMidMovement > 8 || mt.totalPinchChange > 8)) {
            const bounds = event.currentTarget.getBoundingClientRect();
            const prevZoom = zoomRef.current;
            const prevPan = panRef.current;
            const factor = mt.prevDist > 10 ? dist / mt.prevDist : 1;
            const nextZoom = Math.min(3, Math.max(0.25, prevZoom * factor));
            const canvasMidX = (mt.prevMid.x - bounds.left - prevPan.x) / prevZoom;
            const canvasMidY = (mt.prevMid.y - bounds.top - prevPan.y) / prevZoom;
            const nextPan = {
              x: mid.x - bounds.left - canvasMidX * nextZoom,
              y: mid.y - bounds.top - canvasMidY * nextZoom,
            };
            panRef.current = nextPan;
            zoomRef.current = nextZoom;
            setPan(nextPan);
            setZoom(nextZoom);
          }
          mt.prevMid = mid;
          mt.prevDist = dist;
        }
        return;
      }

      const boxSel = boxSelectionRef.current;
      if (boxSel?.pointerId === event.pointerId) {
        const currentCanvas = clientToCanvas(event.clientX, event.clientY);
        const rect = {
          x: Math.min(boxSel.startCanvas.x, currentCanvas.x),
          y: Math.min(boxSel.startCanvas.y, currentCanvas.y),
          width: Math.abs(currentCanvas.x - boxSel.startCanvas.x),
          height: Math.abs(currentCanvas.y - boxSel.startCanvas.y),
        };
        setSelectionBox(rect);
        if (
          Math.hypot(
            event.clientX - boxSel.startClientX,
            event.clientY - boxSel.startClientY,
          ) >= 4
        ) {
          const nextIds = new Set(boxSel.baseSelectedIds);
          const right = rect.x + rect.width;
          const bottom = rect.y + rect.height;
          for (const node of latestGraphRef.current.nodes) {
            const b = getNodeCanvasBounds(node);
            if (
              b.x <= right &&
              b.x + b.width >= rect.x &&
              b.y <= bottom &&
              b.y + b.height >= rect.y
            ) {
              nextIds.add(node.id);
            }
          }
          setSelectedNodeIds(nextIds);
        }
        return;
      }

      const cut = cutStrokeRef.current;
      if (cut?.pointerId === event.pointerId) {
        if (cut.pendingFromNodeBody) {
          if (
            Math.hypot(
              event.clientX - cut.startClientX,
              event.clientY - cut.startClientY,
            ) < 6
          ) {
            return;
          }
          cut.pendingFromNodeBody = false;
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }
        const nextPoint = clientToCanvas(event.clientX, event.clientY);
        cut.points.push(nextPoint);
        setCutTrail([...cut.points]);
        cutLinksAlongSegment(cut.lastCanvasPoint, nextPoint);
        cut.lastCanvasPoint = nextPoint;
        return;
      }

      const activeConnection = connectionDragRef.current;
      if (activeConnection && activeConnection.pointerId === event.pointerId) {
        connectionPointerClientRef.current = {
          clientX: event.clientX,
          clientY: event.clientY,
        };
        const point = clientToCanvas(event.clientX, event.clientY);
        const snap = findCompatibleSnapSocket(
          point,
          activeConnection.fromNodeId,
          activeConnection.direction,
          activeConnection.sourceType,
        );
        setSnapTargetSocket(snap);
        const next = {
          ...activeConnection,
          x: snap ? snap.x : point.x,
          y: snap ? snap.y : point.y,
          clientX: event.clientX,
          clientY: event.clientY,
        };
        connectionDragRef.current = next;
        setConnectionDrag(next);
        return;
      }

      const nav = navigationRef.current;
      if (nav && nav.pointerId === event.pointerId) {
        const movedDist = Math.hypot(
          event.clientX - nav.pointerX,
          event.clientY - nav.pointerY,
        );
        if (movedDist > 6) {
          clearHoldTimer();
          emptyTapCandidateRef.current = null;
        }
        setPan({
          x: nav.panX + (event.clientX - nav.pointerX),
          y: nav.panY + (event.clientY - nav.pointerY),
        });
      }
    };

    const finishCanvasPointer = (event: React.PointerEvent<HTMLDivElement>) => {
      activePointersRef.current.delete(event.pointerId);
      if (multiTouchRef.current && activePointersRef.current.size === 0) {
        const mt = multiTouchRef.current;
        const duration = Date.now() - mt.startTime;
        clearHoldTimer();
        if (
          !mt.holdActivated &&
          duration < 320 &&
          mt.totalMidMovement < 14 &&
          mt.totalPinchChange < 14
        ) {
          if (mt.maxCount === 2) onUndo?.();
          else if (mt.maxCount >= 3) onRedo?.();
        }
        multiTouchRef.current = null;
        setHoldModifiers({ shift: false, ctrl: false, alt: false });
      }

      if (boxSelectionRef.current?.pointerId === event.pointerId) {
        boxSelectionRef.current = null;
        setSelectionBox(null);
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        return;
      }

      if (cutStrokeRef.current?.pointerId === event.pointerId) {
        const pendingFromBody = cutStrokeRef.current.pendingFromNodeBody;
        cutStrokeRef.current = null;
        setCutTrail(null);
        setHoldModifiers({ shift: false, ctrl: false, alt: false });
        if (!pendingFromBody) {
          event.currentTarget.releasePointerCapture?.(event.pointerId);
          return;
        }
      }

      const activeConnection = connectionDragRef.current;
      if (activeConnection && activeConnection.pointerId === event.pointerId) {
        connectionDragRef.current = null;
        connectionPointerClientRef.current = null;
        setConnectionDrag(null);
        setSnapTargetSocket(null);

        const dragDistPx = Math.hypot(
          event.clientX - activeConnection.startClientX,
          event.clientY - activeConnection.startClientY,
        );
        const dragDuration = Date.now() - activeConnection.startTime;

        // Tap-to-connect (without dragging): supports both touchscreens and Modo Conectar
        if (dragDistPx < 6 && dragDuration < 400) {
          if (pendingConnectSocket) {
            if (
              pendingConnectSocket.nodeId === activeConnection.fromNodeId &&
              pendingConnectSocket.socketId === activeConnection.fromSocketId &&
              pendingConnectSocket.direction === activeConnection.direction
            ) {
              setPendingConnectSocket(null);
            } else if (pendingConnectSocket.direction !== activeConnection.direction) {
              const connected =
                pendingConnectSocket.direction === 'output'
                  ? connectToSocket(
                      pendingConnectSocket.nodeId,
                      pendingConnectSocket.socketId,
                      activeConnection.fromNodeId,
                      activeConnection.fromSocketId,
                    )
                  : connectToSocket(
                      activeConnection.fromNodeId,
                      activeConnection.fromSocketId,
                      pendingConnectSocket.nodeId,
                      pendingConnectSocket.socketId,
                    );
              if (connected) setPendingConnectSocket(null);
            } else {
              const fromNode = latestGraphRef.current.nodes.find(
                (n) => n.id === activeConnection.fromNodeId,
              );
              const def = fromNode ? getProceduralNodeDefinitionForNode(fromNode) : null;
              const sock =
                activeConnection.direction === 'output'
                  ? def?.outputs.find((o) => o.id === activeConnection.fromSocketId)
                  : def?.inputs.find((i) => i.id === activeConnection.fromSocketId);
              setPendingConnectSocket({
                nodeId: activeConnection.fromNodeId,
                socketId: activeConnection.fromSocketId,
                direction: activeConnection.direction,
                socketType: activeConnection.sourceType,
                label: `${fromNode ? getNodeDisplayTitle(fromNode) : ''} · ${sock?.name ?? activeConnection.fromSocketId}`,
              });
            }
          } else {
            const fromNode = latestGraphRef.current.nodes.find(
              (n) => n.id === activeConnection.fromNodeId,
            );
            const def = fromNode ? getProceduralNodeDefinitionForNode(fromNode) : null;
            const sock =
              activeConnection.direction === 'output'
                ? def?.outputs.find((o) => o.id === activeConnection.fromSocketId)
                : def?.inputs.find((i) => i.id === activeConnection.fromSocketId);
            setPendingConnectSocket({
              nodeId: activeConnection.fromNodeId,
              socketId: activeConnection.fromSocketId,
              direction: activeConnection.direction,
              socketType: activeConnection.sourceType,
              label: `${fromNode ? getNodeDisplayTitle(fromNode) : ''} · ${sock?.name ?? activeConnection.fromSocketId}`,
            });
          }
          event.currentTarget.releasePointerCapture?.(event.pointerId);
          return;
        }

        setPendingConnectSocket(null);
        const canvasPt = clientToCanvas(event.clientX, event.clientY);
        const targetEl = document.elementFromPoint(
          event.clientX,
          event.clientY,
        ) as HTMLElement | null;
        const directSelector =
          activeConnection.direction === 'output'
            ? '[data-node-input-socket]'
            : '[data-node-output-socket]';
        const rowSelector =
          activeConnection.direction === 'output'
            ? '[data-node-input-row]'
            : '[data-node-output-row]';
        const targetSocket =
          targetEl?.closest<HTMLElement>(directSelector) ??
          targetEl?.closest<HTMLElement>(rowSelector);

        let toNodeId = targetSocket?.dataset.nodeId;
        let toSocketId = targetSocket?.dataset.socketId;

        if (!toNodeId || !toSocketId) {
          const snapped = findCompatibleSnapSocket(
            canvasPt,
            activeConnection.fromNodeId,
            activeConnection.direction,
            activeConnection.sourceType,
          );
          if (snapped) {
            toNodeId = snapped.nodeId;
            toSocketId = snapped.socketId;
          }
        }

        if (toNodeId && toSocketId) {
          if (activeConnection.direction === 'output') {
            connectToSocket(
              activeConnection.fromNodeId,
              activeConnection.fromSocketId,
              toNodeId,
              toSocketId,
            );
          } else {
            connectToSocket(
              toNodeId,
              toSocketId,
              activeConnection.fromNodeId,
              activeConnection.fromSocketId,
            );
          }
        } else {
          // Released in empty canvas -> show compatible node quick-spawn menu
          const fromNode = latestGraphRef.current.nodes.find(
            (n) => n.id === activeConnection.fromNodeId,
          );
          const isAnyNodeHit = Boolean(targetEl?.closest('[data-node-card]'));
          if (fromNode && !isAnyNodeHit) {
            const def = getProceduralNodeDefinitionForNode(fromNode);
            const sock =
              activeConnection.direction === 'output'
                ? def.outputs.find((o) => o.id === activeConnection.fromSocketId)
                : def.inputs.find((i) => i.id === activeConnection.fromSocketId);
            if (sock) {
              setSpawnSearchQuery('');
              setSpawnPopup({
                fromNodeId: activeConnection.fromNodeId,
                fromSocketId: activeConnection.fromSocketId,
                direction: activeConnection.direction,
                socketType: sock.type,
                canvasPos: canvasPt,
              });
            }
          }
        }
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        return;
      }

      if (navigationRef.current?.pointerId === event.pointerId) {
        clearHoldTimer();
        navigationRef.current = null;
        const candidate = emptyTapCandidateRef.current;
        emptyTapCandidateRef.current = null;
        if (
          candidate &&
          Date.now() - candidate.time <= 300 &&
          Math.hypot(
            event.clientX - candidate.clientX,
            event.clientY - candidate.clientY,
          ) < 8
        ) {
          lastEmptyTapRef.current = {
            time: Date.now(),
            clientX: event.clientX,
            clientY: event.clientY,
          };
        }
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }
    };

    useEffect(() => {
      const viewport = canvasViewportRef.current;
      if (!viewport) return;
      const onWheel = (event: WheelEvent) => {
        event.preventDefault();
        if (
          event.ctrlKey ||
          event.metaKey ||
          Math.abs(event.deltaY) >= Math.abs(event.deltaX)
        ) {
          const bounds = viewport.getBoundingClientRect();
          const pointerX = event.clientX - bounds.left;
          const pointerY = event.clientY - bounds.top;
          const factor = event.deltaY < 0 ? 1.09 : 0.91;
          const nextZoom = Math.min(3, Math.max(0.25, zoomRef.current * factor));
          setPan({
            x: pointerX - ((pointerX - panRef.current.x) / zoomRef.current) * nextZoom,
            y: pointerY - ((pointerY - panRef.current.y) / zoomRef.current) * nextZoom,
          });
          setZoom(nextZoom);
        } else {
          setPan((cur) => ({
            x: cur.x - event.deltaX,
            y: cur.y - event.deltaY,
          }));
        }
      };
      viewport.addEventListener('wheel', onWheel, { passive: false });
      return () => viewport.removeEventListener('wheel', onWheel);
    }, []);

    const handleCanvasKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const isInputFocused = Boolean(
        target.closest('input, select, textarea, [contenteditable="true"]'),
      );
      if (isInputFocused) return;
      if (event.key === ' ') {
        event.preventDefault();
        setSpacePressed(true);
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'd' &&
        selectedNodeIds.size > 0 &&
        !isInputFocused
      ) {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !isInputFocused
      ) {
        if (selectedLinkId) {
          event.preventDefault();
          removeLinkById(selectedLinkId);
          return;
        }
        if (selectedNodeIds.size > 0) {
          event.preventDefault();
          removeSelectedNodes();
        }
      }
    };

    const spawnNodeFromPopup = (type: ProceduralNodeType) => {
      if (!spawnPopup) return;
      const cur = latestGraphRef.current;
      const created = createProceduralNode(type, {
        x: Math.round(spawnPopup.canvasPos.x - 100),
        y: Math.round(spawnPopup.canvasPos.y - 40),
      });
      let nextGraph: ProceduralNodeGraph = {
        ...cur,
        nodes: [...cur.nodes, created],
      };

      if (
        spawnPopup.fromNodeId &&
        spawnPopup.fromSocketId &&
        spawnPopup.direction &&
        spawnPopup.socketType
      ) {
        const def = getProceduralNodeDefinition(type);
        if (spawnPopup.direction === 'output') {
          const compatInput = def.inputs.find((inp) =>
            areProceduralSocketTypesCompatible(spawnPopup.socketType!, inp.type),
          );
          if (compatInput) {
            const connected = connectProceduralNodeSockets(
              nextGraph,
              spawnPopup.fromNodeId,
              spawnPopup.fromSocketId,
              created.id,
              compatInput.id,
            );
            if (connected) nextGraph = connected;
          }
        } else {
          const compatOutput = def.outputs.find((outp) =>
            areProceduralSocketTypesCompatible(outp.type, spawnPopup.socketType!),
          );
          if (compatOutput) {
            const connected = connectProceduralNodeSockets(
              nextGraph,
              created.id,
              compatOutput.id,
              spawnPopup.fromNodeId,
              spawnPopup.fromSocketId,
            );
            if (connected) nextGraph = connected;
          }
        }
      }

      onBeginEdit();
      onChange(nextGraph);
      setSelectedNodeIds(new Set([created.id]));
      setSpawnPopup(null);
      setSpawnSearchQuery('');
      setConnectionError('');
    };

    const reserveWrench = Boolean(
      splitContext && !splitContext.sceneVisible && splitContext.reserveTopLeftWrench,
    );
    const reserveCorner = Boolean(
      splitContext &&
        !splitContext.sceneVisible &&
        splitContext.reserveTopLeftCorner &&
        splitContext.reserveTopLeftWrench,
    );
    const toolbarPositionClass = reserveCorner
      ? 'top-[98px] left-2 right-2 sm:top-2 sm:left-[196px]'
      : reserveWrench
        ? 'top-[50px] left-2 right-2 sm:top-2 sm:left-[196px]'
        : 'top-2 left-2 right-2';

    const addNodeSelect = (
      <label className="flex min-w-0 items-center gap-1.5">
        <span className="sr-only">Añadir nodo</span>
        <select
          aria-label="Tipo de nodo procedural para añadir"
          defaultValue=""
          onChange={(event) => {
            const type = event.currentTarget.value as ProceduralNodeType;
            if (type) addNode(type);
            event.currentTarget.value = '';
          }}
          className="h-8 min-w-0 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] outline-none focus:border-[#38bdf8]"
        >
          <option value="">Añadir nodo…</option>
          {(Object.keys(PROCEDURAL_CATEGORY_LABELS) as ProceduralNodeCategory[]).map(
            (category) => {
              const definitions = allNodeDefinitions.filter(
                (definition) => definition.category === category,
              );
              if (definitions.length === 0) return null;
              return (
                <optgroup
                  key={category}
                  label={PROCEDURAL_CATEGORY_LABELS[category]}
                >
                  {definitions.map((definition) => (
                    <option key={definition.type} value={definition.type}>
                      {definition.title}
                    </option>
                  ))}
                </optgroup>
              );
            },
          )}
        </select>
        <Plus aria-hidden="true" className="h-4 w-4 shrink-0 text-[#38bdf8]" />
      </label>
    );

    const renderNodeControls = (
      node: ProceduralNodeItem,
      isConnected: (sockId: string) => boolean,
    ) => {
      const p = node.params ?? {};
      switch (node.type) {
        case 'cube': {
          const sx = getProceduralNumericParamSpec('cube', 'size_x');
          const sy = getProceduralNumericParamSpec('cube', 'size_y');
          const sz = getProceduralNumericParamSpec('cube', 'size_z');
          const vx = getProceduralNumericParamSpec('cube', 'vertices_x');
          const vy = getProceduralNumericParamSpec('cube', 'vertices_y');
          const vz = getProceduralNumericParamSpec('cube', 'vertices_z');
          return (
            <div className="space-y-1.5">
              <ParamSliderRow
                label="Size X"
                ariaLabel="Cube Size X"
                value={Number(p.size_x ?? 2)}
                {...sx}
                connected={isConnected('size_x')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { size_x: v })}
              />
              <ParamSliderRow
                label="Size Y"
                ariaLabel="Cube Size Y"
                value={Number(p.size_y ?? 2)}
                {...sy}
                connected={isConnected('size_y')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { size_y: v })}
              />
              <ParamSliderRow
                label="Size Z"
                ariaLabel="Cube Size Z"
                value={Number(p.size_z ?? 2)}
                {...sz}
                connected={isConnected('size_z')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { size_z: v })}
              />
              <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px]">
                {(
                  [
                    ['vertices_x', 'VX', vx],
                    ['vertices_y', 'VY', vy],
                    ['vertices_z', 'VZ', vz],
                  ] as const
                ).map(([key, lbl, spec]) => (
                  <label key={key} className="space-y-0.5">
                    <span className="block text-[9px] text-[#9aa3b2]">{lbl}</span>
                    <NumericFieldInput
                      value={Number(p[key] ?? 2)}
                      decimals={0}
                      disabled={isConnected(key)}
                      ariaLabel={`Cube ${lbl}`}
                      onCommit={(val) => {
                        onBeginEdit();
                        updateNodeParams(node.id, {
                          [key]: Math.max(
                            spec.clampMin ?? 2,
                            Math.min(spec.clampMax ?? 24, Math.round(val)),
                          ),
                        });
                      }}
                      className="h-5 w-full rounded border border-[#2f3440] bg-[#121418] px-1 text-right text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                    />
                  </label>
                ))}
              </div>
            </div>
          );
        }

        case 'uv_sphere': {
          const rad = getProceduralNumericParamSpec('uv_sphere', 'radius');
          const seg = getProceduralNumericParamSpec('uv_sphere', 'segments');
          const rng = getProceduralNumericParamSpec('uv_sphere', 'rings');
          return (
            <div className="space-y-1.5">
              <ParamSliderRow
                label="Radio"
                ariaLabel="UV Sphere Radius"
                value={Number(p.radius ?? 1)}
                {...rad}
                connected={isConnected('radius')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { radius: v })}
              />
              <ParamSliderRow
                label="Segmentos"
                ariaLabel="UV Sphere Segments"
                value={Number(p.segments ?? 16)}
                {...seg}
                connected={isConnected('segments')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { segments: v })}
              />
              <ParamSliderRow
                label="Anillos"
                ariaLabel="UV Sphere Rings"
                value={Number(p.rings ?? 12)}
                {...rng}
                connected={isConnected('rings')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { rings: v })}
              />
            </div>
          );
        }

        case 'cylinder': {
          const rad = getProceduralNumericParamSpec('cylinder', 'radius');
          const dep = getProceduralNumericParamSpec('cylinder', 'depth');
          const vts = getProceduralNumericParamSpec('cylinder', 'verts');
          return (
            <div className="space-y-1.5">
              <ParamSliderRow
                label="Radio"
                ariaLabel="Cylinder Radius"
                value={Number(p.radius ?? 1)}
                {...rad}
                connected={isConnected('radius')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { radius: v })}
              />
              <ParamSliderRow
                label="Altura (Depth)"
                ariaLabel="Cylinder Depth"
                value={Number(p.depth ?? 2)}
                {...dep}
                connected={isConnected('depth')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { depth: v })}
              />
              <ParamSliderRow
                label="Lados"
                ariaLabel="Cylinder Vertices"
                value={Number(p.verts ?? 16)}
                {...vts}
                connected={isConnected('verts')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { verts: v })}
              />
              <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                <input
                  type="checkbox"
                  checked={p.fill_caps !== false}
                  disabled={isConnected('fill_caps')}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { fill_caps: e.target.checked });
                  }}
                  className="accent-[#38bdf8]"
                />
                Tapas cerradas (Fill Caps)
              </label>
            </div>
          );
        }

        case 'grid': {
          const sx = getProceduralNumericParamSpec('grid', 'size_x');
          const sy = getProceduralNumericParamSpec('grid', 'size_y');
          const vx = getProceduralNumericParamSpec('grid', 'verts_x');
          const vy = getProceduralNumericParamSpec('grid', 'verts_y');
          return (
            <div className="space-y-1.5">
              <ParamSliderRow
                label="Size X"
                ariaLabel="Grid Size X"
                value={Number(p.size_x ?? 4)}
                {...sx}
                connected={isConnected('size_x')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { size_x: v })}
              />
              <ParamSliderRow
                label="Size Y"
                ariaLabel="Grid Size Y"
                value={Number(p.size_y ?? 4)}
                {...sy}
                connected={isConnected('size_y')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { size_y: v })}
              />
              <ParamSliderRow
                label="Verts X"
                ariaLabel="Grid Verts X"
                value={Number(p.verts_x ?? 6)}
                {...vx}
                connected={isConnected('verts_x')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { verts_x: v })}
              />
              <ParamSliderRow
                label="Verts Y"
                ariaLabel="Grid Verts Y"
                value={Number(p.verts_y ?? 6)}
                {...vy}
                connected={isConnected('verts_y')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { verts_y: v })}
              />
            </div>
          );
        }

        case 'primitive_generator': {
          const primitive = normalizePrimitiveGeneratorKind(p.primitive);
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Primitiva</span>
                <select
                  aria-label="Tipo de primitiva"
                  value={primitive}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { primitive: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  {PRIMITIVE_GENERATOR_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {primitive === 'cube' && (() => {
                const sx = getProceduralNumericParamSpec('primitive_generator', 'size_x');
                const sy = getProceduralNumericParamSpec('primitive_generator', 'size_y');
                const sz = getProceduralNumericParamSpec('primitive_generator', 'size_z');
                const vx = getProceduralNumericParamSpec('primitive_generator', 'vertices_x');
                const vy = getProceduralNumericParamSpec('primitive_generator', 'vertices_y');
                const vz = getProceduralNumericParamSpec('primitive_generator', 'vertices_z');
                return (
                  <div className="space-y-1.5">
                    <ParamSliderRow
                      label="Size X"
                      ariaLabel="Primitive Cube Size X"
                      value={Number(p.size_x ?? 2)}
                      {...sx}
                      connected={isConnected('size_x')}
                      onBeginEdit={onBeginEdit}
                      onChange={(v) => updateNodeParams(node.id, { size_x: v })}
                    />
                    <ParamSliderRow
                      label="Size Y"
                      ariaLabel="Primitive Cube Size Y"
                      value={Number(p.size_y ?? 2)}
                      {...sy}
                      connected={isConnected('size_y')}
                      onBeginEdit={onBeginEdit}
                      onChange={(v) => updateNodeParams(node.id, { size_y: v })}
                    />
                    <ParamSliderRow
                      label="Size Z"
                      ariaLabel="Primitive Cube Size Z"
                      value={Number(p.size_z ?? 2)}
                      {...sz}
                      connected={isConnected('size_z')}
                      onBeginEdit={onBeginEdit}
                      onChange={(v) => updateNodeParams(node.id, { size_z: v })}
                    />
                    <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px]">
                      {(
                        [
                          ['vertices_x', 'VX', vx],
                          ['vertices_y', 'VY', vy],
                          ['vertices_z', 'VZ', vz],
                        ] as const
                      ).map(([key, lbl, spec]) => (
                        <label key={key} className="space-y-0.5">
                          <span className="block text-[9px] text-[#9aa3b2]">{lbl}</span>
                          <NumericFieldInput
                            value={Number(p[key] ?? 2)}
                            decimals={0}
                            disabled={isConnected(key)}
                            ariaLabel={`Primitive Cube ${lbl}`}
                            onCommit={(val) => {
                              onBeginEdit();
                              updateNodeParams(node.id, {
                                [key]: Math.max(
                                  spec.clampMin ?? 2,
                                  Math.min(spec.clampMax ?? 24, Math.round(val)),
                                ),
                              });
                            }}
                            className="h-5 w-full rounded border border-[#2f3440] bg-[#121418] px-1 text-right text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {primitive === 'uv_sphere' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Radio"
                    ariaLabel="Primitive UV Sphere Radius"
                    value={Number(p.radius ?? 1)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'radius')}
                    connected={isConnected('radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius: v })}
                  />
                  <ParamSliderRow
                    label="Segmentos"
                    ariaLabel="Primitive UV Sphere Segments"
                    value={Number(p.segments ?? 16)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'segments')}
                    connected={isConnected('segments')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { segments: v })}
                  />
                  <ParamSliderRow
                    label="Anillos"
                    ariaLabel="Primitive UV Sphere Rings"
                    value={Number(p.rings ?? 12)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'rings')}
                    connected={isConnected('rings')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { rings: v })}
                  />
                </div>
              )}

              {primitive === 'icosphere' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Radio"
                    ariaLabel="Primitive Icosphere Radius"
                    value={Number(p.radius ?? 1)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'radius')}
                    connected={isConnected('radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius: v })}
                  />
                  <ParamSliderRow
                    label="Subdivisiones"
                    ariaLabel="Primitive Icosphere Subdivisions"
                    value={Number(p.subdivisions ?? 2)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'subdivisions')}
                    connected={isConnected('subdivisions')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { subdivisions: v })}
                  />
                </div>
              )}

              {primitive === 'cylinder' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Radio"
                    ariaLabel="Primitive Cylinder Radius"
                    value={Number(p.radius ?? 1)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'radius')}
                    connected={isConnected('radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius: v })}
                  />
                  <ParamSliderRow
                    label="Altura (Depth)"
                    ariaLabel="Primitive Cylinder Depth"
                    value={Number(p.depth ?? 2)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'depth')}
                    connected={isConnected('depth')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { depth: v })}
                  />
                  <ParamSliderRow
                    label="Vértices"
                    ariaLabel="Primitive Cylinder Vertices"
                    value={Number(p.verts ?? 16)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'verts')}
                    connected={isConnected('verts')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { verts: v })}
                  />
                  <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                    <input
                      type="checkbox"
                      checked={p.fill_caps !== false}
                      disabled={isConnected('fill_caps')}
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { fill_caps: e.target.checked });
                      }}
                      className="accent-[#38bdf8]"
                    />
                    Tapas cerradas (Fill Caps)
                  </label>
                </div>
              )}

              {primitive === 'cone' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Radio Sup."
                    ariaLabel="Primitive Cone Radius Top"
                    value={Number(p.radius_top ?? 0)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'radius_top')}
                    connected={isConnected('radius_top')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius_top: v })}
                  />
                  <ParamSliderRow
                    label="Radio Inf."
                    ariaLabel="Primitive Cone Radius Bottom"
                    value={Number(p.radius_bottom ?? 1)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'radius_bottom')}
                    connected={isConnected('radius_bottom')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius_bottom: v })}
                  />
                  <ParamSliderRow
                    label="Altura (Depth)"
                    ariaLabel="Primitive Cone Depth"
                    value={Number(p.depth ?? 2)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'depth')}
                    connected={isConnected('depth')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { depth: v })}
                  />
                  <ParamSliderRow
                    label="Vértices"
                    ariaLabel="Primitive Cone Vertices"
                    value={Number(p.verts ?? 16)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'verts')}
                    connected={isConnected('verts')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { verts: v })}
                  />
                  <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                    <input
                      type="checkbox"
                      checked={p.fill_caps !== false}
                      disabled={isConnected('fill_caps')}
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { fill_caps: e.target.checked });
                      }}
                      className="accent-[#38bdf8]"
                    />
                    Tapas cerradas (Fill Caps)
                  </label>
                </div>
              )}

              {primitive === 'torus' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Radio Mayor"
                    ariaLabel="Primitive Torus Major Radius"
                    value={Number(p.major_radius ?? 1)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'major_radius')}
                    connected={isConnected('major_radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { major_radius: v })}
                  />
                  <ParamSliderRow
                    label="Radio Menor"
                    ariaLabel="Primitive Torus Minor Radius"
                    value={Number(p.minor_radius ?? 0.35)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'minor_radius')}
                    connected={isConnected('minor_radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { minor_radius: v })}
                  />
                  <ParamSliderRow
                    label="Seg. Mayores"
                    ariaLabel="Primitive Torus Major Segments"
                    value={Number(p.major_segments ?? 24)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'major_segments')}
                    connected={isConnected('major_segments')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { major_segments: v })}
                  />
                  <ParamSliderRow
                    label="Seg. Menores"
                    ariaLabel="Primitive Torus Minor Segments"
                    value={Number(p.minor_segments ?? 12)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'minor_segments')}
                    connected={isConnected('minor_segments')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { minor_segments: v })}
                  />
                </div>
              )}

              {primitive === 'grid' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Size X"
                    ariaLabel="Primitive Grid Size X"
                    value={Number(p.size_x ?? 4)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'size_x')}
                    connected={isConnected('size_x')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { size_x: v })}
                  />
                  <ParamSliderRow
                    label="Size Y"
                    ariaLabel="Primitive Grid Size Y"
                    value={Number(p.size_y ?? 4)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'size_y')}
                    connected={isConnected('size_y')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { size_y: v })}
                  />
                  <ParamSliderRow
                    label="Verts X"
                    ariaLabel="Primitive Grid Verts X"
                    value={Number(p.verts_x ?? 6)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'verts_x')}
                    connected={isConnected('verts_x')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { verts_x: v })}
                  />
                  <ParamSliderRow
                    label="Verts Y"
                    ariaLabel="Primitive Grid Verts Y"
                    value={Number(p.verts_y ?? 6)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'verts_y')}
                    connected={isConnected('verts_y')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { verts_y: v })}
                  />
                </div>
              )}

              {primitive === 'circle' && (
                <div className="space-y-1.5">
                  <ParamSliderRow
                    label="Radio"
                    ariaLabel="Primitive Circle Radius"
                    value={Number(p.radius ?? 1)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'radius')}
                    connected={isConnected('radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius: v })}
                  />
                  <ParamSliderRow
                    label="Vértices"
                    ariaLabel="Primitive Circle Vertices"
                    value={Number(p.verts ?? 24)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'verts')}
                    connected={isConnected('verts')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { verts: v })}
                  />
                  <label className="block space-y-0.5 text-[10px]">
                    <span className="text-[#9aa3b2]">Relleno (Fill Type)</span>
                    <select
                      aria-label="Primitive Circle Fill Type"
                      value={
                        p.fill_type === 'none' || p.fill_type === 'triangle_fan'
                          ? String(p.fill_type)
                          : 'ngon'
                      }
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { fill_type: e.target.value });
                      }}
                      className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                    >
                      <option value="ngon">N-Gon (Relleno simple)</option>
                      <option value="triangle_fan">Triangle Fan</option>
                      <option value="none">None (Solo contorno)</option>
                    </select>
                  </label>
                </div>
              )}

              {primitive === 'line' && (
                <div className="space-y-1.5">
                  <VectorParamRows
                    label="Inicio (Start)"
                    nodeType="primitive_generator"
                    paramKey="start_position"
                    value={p.start_position ?? [0, 0, 0]}
                    connected={isConnected('start_position')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { start_position: v })}
                  />
                  <VectorParamRows
                    label="Fin (End)"
                    nodeType="primitive_generator"
                    paramKey="end_position"
                    value={p.end_position ?? [0, 0, 2]}
                    connected={isConnected('end_position')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { end_position: v })}
                  />
                  <ParamSliderRow
                    label="Puntos (Count)"
                    ariaLabel="Primitive Line Count"
                    value={Number(p.count ?? 4)}
                    {...getProceduralNumericParamSpec('primitive_generator', 'count')}
                    connected={isConnected('count')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { count: v })}
                  />
                </div>
              )}
            </div>
          );
        }

        case 'transform_geometry':
          return (
            <div className="space-y-1.5">
              <VectorParamRows
                label="Traslación"
                nodeType="transform_geometry"
                paramKey="translation"
                value={p.translation}
                connected={isConnected('translation')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { translation: v })}
              />
              <VectorParamRows
                label="Rotación (°)"
                nodeType="transform_geometry"
                paramKey="rotation"
                value={p.rotation}
                connected={isConnected('rotation')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { rotation: v })}
              />
              <VectorParamRows
                label="Escala"
                nodeType="transform_geometry"
                paramKey="scale"
                value={p.scale ?? [1, 1, 1]}
                connected={isConnected('scale')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { scale: v })}
              />
            </div>
          );

        case 'set_position': {
          const strSpec = getProceduralNumericParamSpec('set_position', 'strength');
          return (
            <div className="space-y-1.5">
              <VectorParamRows
                label="Offset"
                nodeType="set_position"
                paramKey="offset"
                value={p.offset}
                connected={isConnected('offset')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { offset: v })}
              />
              <ParamSliderRow
                label="Intensidad"
                ariaLabel="Set Position Strength"
                value={Number(p.strength ?? 1)}
                {...strSpec}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { strength: v })}
              />
            </div>
          );
        }

        case 'subdivide_mesh': {
          const lvl = getProceduralNumericParamSpec('subdivide_mesh', 'level');
          const sm = getProceduralNumericParamSpec('subdivide_mesh', 'smoothness');
          return (
            <div className="space-y-1.5">
              <ParamSliderRow
                label="Nivel"
                ariaLabel="Subdivide Level"
                value={Number(p.level ?? 1)}
                {...lvl}
                connected={isConnected('level')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { level: v })}
              />
              <ParamSliderRow
                label="Suavizado"
                ariaLabel="Subdivide Smoothness"
                value={Number(p.smoothness ?? 0)}
                {...sm}
                connected={isConnected('smoothness')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { smoothness: v })}
              />
            </div>
          );
        }

        case 'extrude_mesh': {
          const dist = getProceduralNumericParamSpec('extrude_mesh', 'distance');
          const axisVal =
            p.axis === 'x' || p.axis === 'y' || p.axis === 'z' || p.axis === 'normal'
              ? String(p.axis)
              : 'normal';
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Eje de extrusión</span>
                <select
                  aria-label="Extrude Axis"
                  value={axisVal}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { axis: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="normal">Normal de cara</option>
                  <option value="x">Eje X</option>
                  <option value="y">Eje Y</option>
                  <option value="z">Eje Z</option>
                </select>
              </label>
              <ParamSliderRow
                label="Distancia"
                ariaLabel="Extrude Distance"
                value={Number(p.distance ?? 0.35)}
                {...dist}
                connected={isConnected('distance')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { distance: v })}
              />
              <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                <input
                  type="checkbox"
                  checked={p.individual !== false}
                  disabled={isConnected('individual')}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { individual: e.target.checked });
                  }}
                  className="accent-[#38bdf8]"
                />
                Caras individuales
              </label>
            </div>
          );
        }

        case 'geometry_selection': {
          const domain = normalizeGeometrySelectionDomain(p.domain);
          const mode = normalizeGeometrySelectionMode(p.mode);
          const idxSpec = getProceduralNumericParamSpec('geometry_selection', 'index');
          const startSpec = getProceduralNumericParamSpec(
            'geometry_selection',
            'range_start',
          );
          const endSpec = getProceduralNumericParamSpec(
            'geometry_selection',
            'range_end',
          );
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Elemento</span>
                <select
                  aria-label="Elemento a seleccionar"
                  value={domain}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { domain: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="vertex">Vértices</option>
                  <option value="edge">Aristas</option>
                  <option value="face">Caras</option>
                </select>
              </label>
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Modo de selección</span>
                <select
                  aria-label="Modo de selección"
                  value={mode}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { mode: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="index">Índice individual</option>
                  <option value="range">Rango de índices</option>
                  <option value="mask">Máscara Boolean</option>
                </select>
              </label>
              {mode === 'index' && (
                <ParamSliderRow
                  label="Índice"
                  ariaLabel="Índice de selección"
                  value={Number(p.index ?? 0)}
                  {...idxSpec}
                  connected={isConnected('index')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { index: Math.round(v) })}
                />
              )}
              {mode === 'range' && (
                <>
                  <ParamSliderRow
                    label="Inicio (Start)"
                    ariaLabel="Inicio de rango"
                    value={Number(p.range_start ?? 0)}
                    {...startSpec}
                    connected={isConnected('range_start')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) =>
                      updateNodeParams(node.id, { range_start: Math.round(v) })
                    }
                  />
                  <ParamSliderRow
                    label="Fin (End)"
                    ariaLabel="Fin de rango"
                    value={Number(p.range_end ?? 2)}
                    {...endSpec}
                    connected={isConnected('range_end')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) =>
                      updateNodeParams(node.id, { range_end: Math.round(v) })
                    }
                  />
                </>
              )}
              <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                <input
                  type="checkbox"
                  aria-label="Invertir selección"
                  checked={Boolean(p.invert)}
                  disabled={isConnected('invert')}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { invert: e.target.checked });
                  }}
                  className="accent-[#38bdf8]"
                />
                Invertir selección
              </label>
            </div>
          );
        }

        case 'delete_geometry': {
          const domain = normalizeDeleteGeometryDomain(p.domain);
          const deleteMode = normalizeDeleteGeometryMode(p.delete_mode);
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Dominio</span>
                <select
                  aria-label="Dominio Delete Geometry"
                  value={domain}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { domain: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="auto">Auto (según Selection)</option>
                  <option value="vertex">Vértices</option>
                  <option value="edge">Aristas</option>
                  <option value="face">Caras</option>
                </select>
              </label>
              {(domain === 'auto' || domain === 'face') && (
                <label className="block space-y-0.5 text-[10px]">
                  <span className="text-[#9aa3b2]">Limpieza de caras</span>
                  <select
                    aria-label="Modo Delete Geometry"
                    value={deleteMode}
                    onChange={(e) => {
                      onBeginEdit();
                      updateNodeParams(node.id, { delete_mode: e.target.value });
                    }}
                    className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                  >
                    <option value="all">Caras y geometría suelta</option>
                    <option value="only_faces">Solo caras</option>
                  </select>
                </label>
              )}
            </div>
          );
        }

        case 'array': {
          const mode = normalizeArrayDistributionMode(p.mode);
          const axis = normalizeArrayAxis(p.axis);
          const countSpec = getProceduralNumericParamSpec('array', 'count');
          const spacingSpec = getProceduralNumericParamSpec('array', 'spacing');
          const radiusSpec = getProceduralNumericParamSpec('array', 'radius');
          const angleSpec = getProceduralNumericParamSpec('array', 'angle');
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Distribución</span>
                <select
                  aria-label="Modo Array"
                  value={mode}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { mode: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="linear">Lineal</option>
                  <option value="radial">Radial</option>
                </select>
              </label>
              <ParamSliderRow
                label="Cantidad (Count)"
                ariaLabel="Array Count"
                value={Number(p.count ?? 4)}
                {...countSpec}
                connected={isConnected('count')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { count: Math.round(v) })}
              />
              <VectorParamRows
                label="Desplazamiento"
                nodeType="array"
                paramKey="offset"
                value={p.offset ?? (mode === 'radial' ? [0, 0, 0] : [2.2, 0, 0])}
                connected={isConnected('offset')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { offset: v })}
              />
              <ParamSliderRow
                label="Separación"
                ariaLabel="Array Spacing"
                value={Number(p.spacing ?? 0)}
                {...spacingSpec}
                connected={isConnected('spacing')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { spacing: v })}
              />
              {mode === 'radial' && (
                <>
                  <ParamSliderRow
                    label="Radio"
                    ariaLabel="Array Radius"
                    value={Number(p.radius ?? 3)}
                    {...radiusSpec}
                    connected={isConnected('radius')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { radius: v })}
                  />
                  <ParamSliderRow
                    label="Ángulo (°)"
                    ariaLabel="Array Angle"
                    value={Number(p.angle ?? 360)}
                    {...angleSpec}
                    connected={isConnected('angle')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { angle: v })}
                  />
                  <label className="block space-y-0.5 text-[10px]">
                    <span className="text-[#9aa3b2]">Eje radial</span>
                    <select
                      aria-label="Eje radial Array"
                      value={axis}
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { axis: e.target.value });
                      }}
                      className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                    >
                      <option value="z">Eje Z</option>
                      <option value="y">Eje Y</option>
                      <option value="x">Eje X</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                    <input
                      type="checkbox"
                      aria-label="Alinear copias al centro"
                      checked={p.align_to_center !== false}
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { align_to_center: e.target.checked });
                      }}
                      className="accent-[#38bdf8]"
                    />
                    Alinear al centro
                  </label>
                </>
              )}
              <VectorParamRows
                label="Rotación (°)"
                nodeType="array"
                paramKey="rotation"
                value={p.rotation ?? [0, 0, 0]}
                connected={isConnected('rotation')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { rotation: v })}
              />
              <VectorParamRows
                label="Escala"
                nodeType="array"
                paramKey="scale"
                value={p.scale ?? [1, 1, 1]}
                connected={isConnected('scale')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { scale: v })}
              />
              <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                <input
                  type="checkbox"
                  aria-label="Usar instancias en Array"
                  checked={p.use_instances !== false}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { use_instances: e.target.checked });
                  }}
                  className="accent-[#38bdf8]"
                />
                Usar instancias (Instancing)
              </label>
            </div>
          );
        }

        case 'realize_instances':
          return (
            <div className="rounded border border-[#28313f] bg-[#131720] px-2 py-1 text-[9px] text-[#94a3b8]">
              Convierte instancias ligeras en malla real editable.
            </div>
          );

        case 'mesh_edit': {
          const operation = normalizeMeshEditOperation(p.operation);
          const domain = normalizeGeometrySelectionDomain(p.domain);
          const distSpec = getProceduralNumericParamSpec('mesh_edit', 'distance');
          const thickSpec = getProceduralNumericParamSpec('mesh_edit', 'thickness');
          const depthSpec = getProceduralNumericParamSpec('mesh_edit', 'depth');
          const widthSpec = getProceduralNumericParamSpec('mesh_edit', 'width');
          const segSpec = getProceduralNumericParamSpec('mesh_edit', 'segments');
          const cutsSpec = getProceduralNumericParamSpec('mesh_edit', 'cuts');
          const smoothSpec = getProceduralNumericParamSpec('mesh_edit', 'smoothness');
          const angleSpec = getProceduralNumericParamSpec('mesh_edit', 'max_angle');
          const slideSpec = getProceduralNumericParamSpec('mesh_edit', 'slide');

          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Operación</span>
                <select
                  aria-label="Operación Mesh Edit"
                  value={operation}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { operation: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="move">Move (Mover)</option>
                  <option value="rotate">Rotate (Rotar)</option>
                  <option value="scale">Scale (Escalar)</option>
                  <option value="extrude">Extrude (Extruir)</option>
                  <option value="inset">Inset (Insertar caras)</option>
                  <option value="bevel">Bevel (Biselar)</option>
                  <option value="subdivide">Subdivide (Subdividir)</option>
                  <option value="merge">Merge (Fusionar)</option>
                  <option value="dissolve">Dissolve (Disolver)</option>
                  <option value="delete">Delete (Eliminar)</option>
                  <option value="loop_cut">Loop Cut (Corte de bucle)</option>
                  <option value="bridge">Bridge (Puente)</option>
                </select>
              </label>

              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Dominio / Modo</span>
                <select
                  aria-label="Dominio Mesh Edit"
                  value={domain}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { domain: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="face">Caras (Faces)</option>
                  <option value="edge">Aristas (Edges)</option>
                  <option value="vertex">Vértices (Vertices)</option>
                </select>
              </label>

              {operation === 'move' && (
                <VectorParamRows
                  label="Translation"
                  nodeType="mesh_edit"
                  paramKey="translation"
                  value={p.translation ?? [0, 0, 0]}
                  connected={isConnected('translation')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { translation: v })}
                />
              )}

              {operation === 'rotate' && (
                <VectorParamRows
                  label="Rotation (°)"
                  nodeType="mesh_edit"
                  paramKey="rotation"
                  value={p.rotation ?? [0, 0, 0]}
                  connected={isConnected('rotation')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { rotation: v })}
                />
              )}

              {operation === 'scale' && (
                <VectorParamRows
                  label="Scale"
                  nodeType="mesh_edit"
                  paramKey="scale"
                  value={p.scale ?? [1, 1, 1]}
                  connected={isConnected('scale')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { scale: v })}
                />
              )}

              {operation === 'extrude' && (
                <>
                  <ParamSliderRow
                    label="Distancia"
                    ariaLabel="Mesh Edit Distance"
                    value={Number(p.distance ?? 0.35)}
                    {...distSpec}
                    connected={isConnected('distance')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { distance: v })}
                  />
                  <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                    <input
                      type="checkbox"
                      checked={p.individual !== false}
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { individual: e.target.checked });
                      }}
                      className="accent-[#38bdf8]"
                    />
                    Caras individuales
                  </label>
                </>
              )}

              {operation === 'inset' && (
                <>
                  <ParamSliderRow
                    label="Thickness"
                    ariaLabel="Mesh Edit Thickness"
                    value={Number(p.thickness ?? 0.25)}
                    {...thickSpec}
                    connected={isConnected('thickness')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { thickness: v })}
                  />
                  <ParamSliderRow
                    label="Depth"
                    ariaLabel="Mesh Edit Depth"
                    value={Number(p.depth ?? 0)}
                    {...depthSpec}
                    connected={isConnected('depth')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { depth: v })}
                  />
                </>
              )}

              {operation === 'bevel' && (
                <>
                  <ParamSliderRow
                    label="Width"
                    ariaLabel="Mesh Edit Width"
                    value={Number(p.width ?? 0.2)}
                    {...widthSpec}
                    connected={isConnected('width')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { width: v })}
                  />
                  <ParamSliderRow
                    label="Segments"
                    ariaLabel="Mesh Edit Segments"
                    value={Number(p.segments ?? 1)}
                    {...segSpec}
                    connected={isConnected('segments')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { segments: Math.round(v) })}
                  />
                </>
              )}

              {operation === 'subdivide' && (
                <>
                  <ParamSliderRow
                    label="Cuts"
                    ariaLabel="Mesh Edit Cuts"
                    value={Number(p.cuts ?? 1)}
                    {...cutsSpec}
                    connected={isConnected('cuts')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { cuts: Math.round(v) })}
                  />
                  <ParamSliderRow
                    label="Smoothness"
                    ariaLabel="Mesh Edit Smoothness"
                    value={Number(p.smoothness ?? 0)}
                    {...smoothSpec}
                    connected={isConnected('smoothness')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { smoothness: v })}
                  />
                </>
              )}

              {operation === 'dissolve' && (
                <ParamSliderRow
                  label="Max Angle (°)"
                  ariaLabel="Mesh Edit Max Angle"
                  value={Number(p.max_angle ?? 5)}
                  {...angleSpec}
                  connected={isConnected('max_angle')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { max_angle: v })}
                />
              )}

              {operation === 'loop_cut' && (
                <>
                  <ParamSliderRow
                    label="Cuts"
                    ariaLabel="Mesh Edit Loop Cuts"
                    value={Number(p.cuts ?? 1)}
                    {...cutsSpec}
                    connected={isConnected('cuts')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { cuts: Math.round(v) })}
                  />
                  <ParamSliderRow
                    label="Slide"
                    ariaLabel="Mesh Edit Loop Slide"
                    value={Number(p.slide ?? 0)}
                    {...slideSpec}
                    connected={isConnected('slide')}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { slide: v })}
                  />
                </>
              )}

              {operation === 'bridge' && (
                <ParamSliderRow
                  label="Segments"
                  ariaLabel="Mesh Edit Bridge Segments"
                  value={Number(p.segments ?? 1)}
                  {...segSpec}
                  connected={isConnected('segments')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { segments: Math.round(v) })}
                />
              )}
            </div>
          );
        }

        case 'distribute_points_on_faces': {
          const dens = getProceduralNumericParamSpec(
            'distribute_points_on_faces',
            'density',
          );
          const seed = getProceduralNumericParamSpec(
            'distribute_points_on_faces',
            'seed',
          );
          return (
            <div className="space-y-1.5">
              <ParamSliderRow
                label="Densidad / Puntos"
                ariaLabel="Distribute Points Density"
                value={Number(p.density ?? 16)}
                {...dens}
                connected={isConnected('density')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { density: v })}
              />
              <ParamSliderRow
                label="Semilla (Seed)"
                ariaLabel="Distribute Points Seed"
                value={Number(p.seed ?? 1)}
                {...seed}
                connected={isConnected('seed')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { seed: v })}
              />
              <label className="flex items-center gap-1.5 pt-0.5 text-[10px] text-[#cbd5e1]">
                <input
                  type="checkbox"
                  checked={p.alignToNormal !== false}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { alignToNormal: e.target.checked });
                  }}
                  className="accent-[#38bdf8]"
                />
                Alinear a normales
              </label>
            </div>
          );
        }

        case 'instance_on_points':
          return (
            <div className="space-y-1.5">
              <VectorParamRows
                label="Rotación (°)"
                nodeType="instance_on_points"
                paramKey="rotation"
                value={p.rotation}
                connected={isConnected('rotation')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { rotation: v })}
              />
              <VectorParamRows
                label="Escala"
                nodeType="instance_on_points"
                paramKey="scale"
                value={p.scale ?? [1, 1, 1]}
                connected={isConnected('scale')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { scale: v })}
              />
            </div>
          );

        case 'object_info': {
          const targetId = String(p.targetObjectId ?? '');
          const matchingObj = objects.find((o) => o.id === targetId);
          return (
            <div className="space-y-1.5 text-[10px]">
              <label className="block space-y-0.5">
                <span className="text-[#9aa3b2]">Objeto de referencia</span>
                <select
                  aria-label="Objeto Object Info"
                  value={targetId}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { targetObjectId: e.target.value });
                  }}
                  className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="">Seleccionar objeto…</option>
                  {objects
                    .filter((o) => o.objectType === 'mesh')
                    .map((obj) => (
                      <option key={obj.id} value={obj.id}>
                        {obj.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 pt-0.5 text-[#cbd5e1]">
                <input
                  type="checkbox"
                  checked={Boolean(p.as_instance)}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { as_instance: e.target.checked });
                  }}
                  className="accent-[#38bdf8]"
                />
                Tratar como instancia (As Instance)
              </label>
              {matchingObj && (
                <div className="rounded border border-[#262c38] bg-[#161922] p-1 text-[9px] text-[#8e95a2]">
                  Pos: [{matchingObj.transform.position.map((n) => n.toFixed(1)).join(', ')}]
                </div>
              )}
            </div>
          );
        }

        case 'set_material': {
          const selectedMatId =
            typeof p.material === 'string' && p.material.trim()
              ? p.material.trim()
              : (materials[0]?.id ?? '');
          const selectedMat = materials.find((m) => m.id === selectedMatId) ?? materials[0];
          return (
            <label className="block space-y-1 text-[10px]">
              <span className="flex items-center justify-between text-[#9aa3b2]">
                <span>Material del proyecto</span>
                {selectedMat && (
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/20"
                    style={{ backgroundColor: selectedMat.baseColor }}
                  />
                )}
              </span>
              <select
                aria-label="Material asignado"
                value={selectedMatId}
                onChange={(e) => {
                  onBeginEdit();
                  updateNodeParams(node.id, { material: e.target.value });
                }}
                className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
              >
                {materials.length === 0 ? (
                  <option value="">Predeterminado</option>
                ) : (
                  materials.map((mat) => (
                    <option key={mat.id} value={mat.id}>
                      {mat.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          );
        }

        case 'random_value': {
          const minS = getProceduralNumericParamSpec('random_value', 'min');
          const maxS = getProceduralNumericParamSpec('random_value', 'max');
          const seedS = getProceduralNumericParamSpec('random_value', 'seed');
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Tipo</span>
                <select
                  aria-label="Tipo Random Value"
                  value={String(p.dataType ?? 'float')}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { dataType: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="float">Float (Decimal)</option>
                  <option value="integer">Integer (Entero)</option>
                </select>
              </label>
              <ParamSliderRow
                label="Mínimo"
                ariaLabel="Random Value Min"
                value={Number(p.min ?? 0)}
                {...minS}
                connected={isConnected('min')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { min: v })}
              />
              <ParamSliderRow
                label="Máximo"
                ariaLabel="Random Value Max"
                value={Number(p.max ?? 1)}
                {...maxS}
                connected={isConnected('max')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { max: v })}
              />
              <ParamSliderRow
                label="Semilla (Seed)"
                ariaLabel="Random Value Seed"
                value={Number(p.seed ?? 0)}
                {...seedS}
                connected={isConnected('seed')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { seed: v })}
              />
            </div>
          );
        }

        case 'noise_texture': {
          const scS = getProceduralNumericParamSpec('noise_texture', 'scale');
          const dtS = getProceduralNumericParamSpec('noise_texture', 'detail');
          const rgS = getProceduralNumericParamSpec('noise_texture', 'roughness');
          const dsS = getProceduralNumericParamSpec('noise_texture', 'distortion');
          const ampS = getProceduralNumericParamSpec('noise_texture', 'amplitude');
          const dims = String(p.dimensions ?? '3D');
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Dimensiones</span>
                <select
                  aria-label="Dimensiones Noise Texture"
                  value={dims}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { dimensions: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  <option value="1D">1D</option>
                  <option value="2D">2D</option>
                  <option value="3D">3D</option>
                  <option value="4D">4D</option>
                </select>
              </label>
              {(dims === '4D' || dims === '1D') && (
                <ParamSliderRow
                  label="W"
                  ariaLabel="Noise Texture W"
                  value={Number(p.w ?? 0)}
                  {...getProceduralNumericParamSpec('noise_texture', 'w')}
                  connected={isConnected('w')}
                  onBeginEdit={onBeginEdit}
                  onChange={(v) => updateNodeParams(node.id, { w: v })}
                />
              )}
              <ParamSliderRow
                label="Escala"
                ariaLabel="Noise Texture Scale"
                value={Number(p.scale ?? 2.2)}
                {...scS}
                connected={isConnected('scale')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { scale: v })}
              />
              <ParamSliderRow
                label="Detalle"
                ariaLabel="Noise Texture Detail"
                value={Number(p.detail ?? 2)}
                {...dtS}
                connected={isConnected('detail')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { detail: v })}
              />
              <ParamSliderRow
                label="Rugosidad"
                ariaLabel="Noise Texture Roughness"
                value={Number(p.roughness ?? 0.5)}
                {...rgS}
                connected={isConnected('roughness')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { roughness: v })}
              />
              <ParamSliderRow
                label="Distorsión"
                ariaLabel="Noise Texture Distortion"
                value={Number(p.distortion ?? 0)}
                {...dsS}
                connected={isConnected('distortion')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { distortion: v })}
              />
              <ParamSliderRow
                label="Amplitud Offset"
                ariaLabel="Noise Texture Amplitude"
                value={Number(p.amplitude ?? 0.6)}
                {...ampS}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { amplitude: v })}
              />
            </div>
          );
        }

        case 'join_geometry':
          return (
            <p className="text-[9px] text-[#8e95a2]">
              Conecta múltiples cables de geometría en la entrada verde superior.
            </p>
          );

        case 'separate_xyz':
          return (
            <div className="space-y-1.5">
              <VectorParamRows
                label="Vector"
                nodeType="separate_xyz"
                paramKey="vector"
                value={p.vector ?? [0, 0, 0]}
                connected={isConnected('vector')}
                onBeginEdit={onBeginEdit}
                onChange={(v) => updateNodeParams(node.id, { vector: v })}
              />
            </div>
          );

        case 'math': {
          const op = normalizeMathOperationId(p.operation);
          const meta = getMathOperationMeta(op);
          return (
            <div className="space-y-1.5">
              <label className="block space-y-0.5 text-[10px]">
                <span className="text-[#9aa3b2]">Operación</span>
                <select
                  aria-label="Operación Math"
                  value={op}
                  onChange={(e) => {
                    onBeginEdit();
                    updateNodeParams(node.id, { operation: e.target.value });
                  }}
                  className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                >
                  {MATH_OPERATION_GROUPS.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              {meta.isTrig && (
                <div className="rounded border border-[#28313f] bg-[#131720] px-1.5 py-0.5 text-[9px] text-[#7dd3fc]">
                  Unidades: radianes
                </div>
              )}
              {meta.inputs.map((inp) => {
                const spec = getProceduralNumericParamSpec('math', inp.id);
                const val = Number(
                  p[inp.id] !== undefined ? p[inp.id] : (inp.defaultValue ?? 0),
                );
                return (
                  <ParamSliderRow
                    key={inp.id}
                    label={inp.name}
                    ariaLabel={`Math ${inp.name}`}
                    value={val}
                    {...spec}
                    connected={isConnected(inp.id)}
                    onBeginEdit={onBeginEdit}
                    onChange={(v) => updateNodeParams(node.id, { [inp.id]: v })}
                  />
                );
              })}
            </div>
          );
        }

        case 'group_output':
          return (
            <div className="rounded border border-[#28313f] bg-[#131720] px-2 py-1 text-[9px] text-[#94a3b8]">
              {evaluation.mesh
                ? `${evaluation.vertexCount} vértices · ${evaluation.faceCount} caras${
                    evaluation.instances && evaluation.instances.length > 0
                      ? ` · ${evaluation.instances.length} inst.`
                      : ''
                  }`
                : 'Sin geometría conectada'}
            </div>
          );

        default: {
          if (!isCustomNodeType(node.type)) return null;
          const pkg = getCustomNodeByType(node.type);
          const customId = extractCustomNodeId(node.type) ?? node.type;
          const paramSpecs =
            pkg?.params ?? node.customDefinition?.paramSpecs ?? [];
          const isPending = evaluation.pendingCustomNodeIds?.includes(node.id);
          return (
            <div className="space-y-1.5">
              {!pkg && (
                <div
                  data-testid={`missing-custom-node-badge-${node.id}`}
                  className="rounded border border-[#f87171]/50 bg-[#3a1f24] px-2 py-1 text-[9px] text-[#fecaca]"
                >
                  Nodo no instalado en la biblioteca ({customId}
                  {node.customVersion ? ` v${node.customVersion}` : ''}).
                </div>
              )}
              {isPending && (
                <div className="text-[9px] text-[#7dd3fc]">
                  Evaluando en sandbox aislado…
                </div>
              )}
              {paramSpecs.map((spec) => {
                const rawVal =
                  p[spec.id] !== undefined ? p[spec.id] : spec.defaultValue;
                const conn = isConnected(spec.id);
                if (spec.type === 'float' || spec.type === 'integer') {
                  const isInt = spec.type === 'integer';
                  return (
                    <ParamSliderRow
                      key={spec.id}
                      label={spec.name}
                      ariaLabel={`${getNodeDisplayTitle(node)} ${spec.name}`}
                      value={Number(rawVal ?? 0)}
                      min={spec.min ?? (isInt ? 0 : -10)}
                      max={spec.max ?? (isInt ? 50 : 10)}
                      step={spec.step ?? (isInt ? 1 : 0.05)}
                      decimals={spec.decimals ?? (isInt ? 0 : 2)}
                      clampMin={spec.min}
                      clampMax={spec.max}
                      connected={conn}
                      onBeginEdit={onBeginEdit}
                      onChange={(v) =>
                        updateNodeParams(node.id, {
                          [spec.id]: isInt ? Math.round(v) : v,
                        })
                      }
                    />
                  );
                }
                if (spec.type === 'boolean') {
                  return (
                    <label
                      key={spec.id}
                      className="flex items-center justify-between text-[10px] text-[#cbd5e1]"
                    >
                      <span>{spec.name}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(rawVal)}
                        disabled={conn}
                        onChange={(e) => {
                          onBeginEdit();
                          updateNodeParams(node.id, {
                            [spec.id]: e.target.checked,
                          });
                        }}
                      />
                    </label>
                  );
                }
                if (spec.type === 'vector') {
                  const vec = Array.isArray(rawVal)
                    ? [
                        Number(rawVal[0] ?? 0),
                        Number(rawVal[1] ?? 0),
                        Number(rawVal[2] ?? 0),
                      ]
                    : [0, 0, 0];
                  return (
                    <VectorParamRows
                      key={spec.id}
                      label={spec.name}
                      nodeType={node.type}
                      paramKey={spec.id}
                      value={vec}
                      connected={conn}
                      onBeginEdit={onBeginEdit}
                      onChange={(nextVec: [number, number, number]) =>
                        updateNodeParams(node.id, { [spec.id]: nextVec })
                      }
                    />
                  );
                }
                if (spec.type === 'select' && spec.options?.length) {
                  return (
                    <label key={spec.id} className="block space-y-0.5 text-[10px]">
                      <span className="text-[#9aa3b2]">{spec.name}</span>
                      <select
                        value={String(rawVal ?? '')}
                        disabled={conn}
                        onChange={(e) => {
                          onBeginEdit();
                          updateNodeParams(node.id, {
                            [spec.id]: e.target.value,
                          });
                        }}
                        className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0]"
                      >
                        {spec.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                }
                if (spec.type === 'color') {
                  return (
                    <label
                      key={spec.id}
                      className="flex items-center justify-between text-[10px] text-[#cbd5e1]"
                    >
                      <span>{spec.name}</span>
                      <input
                        type="color"
                        value={typeof rawVal === 'string' && rawVal.startsWith('#') ? rawVal : '#38bdf8'}
                        disabled={conn}
                        onChange={(e) => {
                          onBeginEdit();
                          updateNodeParams(node.id, { [spec.id]: e.target.value });
                        }}
                        className="h-5 w-8 cursor-pointer rounded border border-[#2f3440] bg-transparent"
                      />
                    </label>
                  );
                }
                return (
                  <label key={spec.id} className="block space-y-0.5 text-[10px]">
                    <span className="text-[#9aa3b2]">{spec.name}</span>
                    <input
                      type="text"
                      value={String(rawVal ?? '')}
                      disabled={conn}
                      onChange={(e) => {
                        onBeginEdit();
                        updateNodeParams(node.id, { [spec.id]: e.target.value });
                      }}
                      className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-[#e2e8f0]"
                    />
                  </label>
                );
              })}
              {pkg && onOpenCustomNodeCreator && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCustomNodeCreator(pkg.id);
                  }}
                  className="mt-1 w-full rounded border border-[#2b3444] bg-[#141820] py-1 text-[9px] font-medium text-[#5eead4] hover:border-[#14b8a6]"
                >
                  Editar en Node Creator (v{pkg.version})
                </button>
              )}
            </div>
          );
        }
      }
    };

    return (
      <div
        data-testid="procedural-node-canvas-shell"
        className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#121418]"
      >
        {toolbarCollapsed ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-none absolute ${toolbarPositionClass} z-20 flex items-center gap-1.5 justify-end`}
          >
            <button
              type="button"
              data-testid="node-toolbar-add-btn"
              aria-label="Agregar nodo"
              title="Añadir nuevo nodo al grafo"
              onClick={openAddNodePopup}
              className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-md border border-[#38bdf8]/70 bg-[#16181d]/95 text-[#38bdf8] shadow-xl backdrop-blur-sm hover:border-[#38bdf8] hover:bg-[#252a34] hover:text-white"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="node-toolbar-expand-btn"
              aria-label="Mostrar botones del visor"
              title="Mostrar botones y controles del visor de nodos"
              onClick={() => setToolbarCollapsed(false)}
              className="pointer-events-auto flex h-9 items-center gap-1.5 rounded-md border border-[#38bdf8]/70 bg-[#16181d]/95 px-3 text-[11px] font-semibold text-[#e2f5e6] shadow-xl backdrop-blur-sm hover:border-[#38bdf8] hover:bg-[#252a34] hover:text-white"
            >
              <PanelTop className="h-4 w-4 text-[#38bdf8]" />
              <span>Mostrar botones</span>
            </button>
          </div>
        ) : (
          <div
            className={`pointer-events-none absolute ${toolbarPositionClass} z-20 flex flex-wrap items-center justify-between gap-2`}
          >
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex min-w-0 max-w-full flex-wrap items-center gap-1.5 rounded-md border border-[#2b2e36] bg-[#16181d]/92 p-1 shadow-md backdrop-blur-sm"
            >
              {splitContext && (
                <button
                  type="button"
                  data-testid="node-toggle-3d-viewport"
                  aria-label={
                    splitContext.sceneVisible ? 'Ocultar visor 3D' : 'Mostrar visor 3D'
                  }
                  title={
                    splitContext.sceneVisible
                      ? 'Ocultar el visor 3D y ampliar el editor de nodos'
                      : 'Mostrar el visor 3D conservando la escena y el tamaño anterior'
                  }
                  onClick={splitContext.toggleSceneVisible}
                  className="flex min-h-9 shrink-0 touch-manipulation items-center gap-1.5 rounded-md border border-[#38bdf8]/70 bg-[#15202b] px-2.5 text-[11px] font-semibold text-[#e0f2fe] shadow-sm hover:border-[#38bdf8] hover:bg-[#1e2f40] hover:text-white"
                >
                  {splitContext.sceneVisible ? (
                    <EyeOff aria-hidden="true" className="h-4 w-4 text-[#38bdf8]" />
                  ) : (
                    <Eye aria-hidden="true" className="h-4 w-4 text-[#38bdf8]" />
                  )}
                  <span>
                    {splitContext.sceneVisible ? 'Ocultar visor 3D' : 'Mostrar visor 3D'}
                  </span>
                </button>
              )}
              {addNodeSelect}
              <button
                type="button"
                data-testid="node-toolbar-add-btn"
                aria-label="Agregar nodo"
                title="Añadir nuevo nodo al grafo"
                onClick={openAddNodePopup}
                className="flex h-8 w-8 items-center justify-center rounded border border-[#38bdf8]/70 bg-[#15202b] text-[#38bdf8] hover:border-[#38bdf8] hover:bg-[#1e2f40] hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={organizeNodes}
                title="Organizar nodos automáticamente"
                className="flex h-8 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
              >
                <Network className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span className="hidden md:inline">Organizar</span>
              </button>
              <button
                type="button"
                onClick={centerGraph}
                title="Centrar vista en nodos"
                className="flex h-8 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
              >
                <Scan className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span className="hidden md:inline">Centrar</span>
              </button>
              <button
                type="button"
                onClick={fitGraph}
                title="Ajustar encuadre de todos los nodos"
                className="flex h-8 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span className="hidden md:inline">Ajustar</span>
              </button>
            </div>

            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-md border border-[#2b2e36] bg-[#16181d]/92 p-1 shadow-md backdrop-blur-sm"
            >
              <button
                type="button"
                aria-label="Ocultar botones del visor"
                title="Ocultar los botones y controles superiores para ampliar el editor de nodos"
                onClick={() => setToolbarCollapsed(true)}
                className="flex h-8 items-center gap-1 rounded border border-[#343a46] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
              >
                <PanelTopClose className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span className="hidden sm:inline">Ocultar botones</span>
              </button>
              <label
                className="hidden items-center gap-1 pr-1 text-[10px] text-[#9aa3b2] sm:flex"
                title="Velocidad de paneo automático al arrastrar cables cerca del borde"
              >
                <span>Auto-paneo</span>
                <select
                  aria-label="Velocidad de paneo automático"
                  value={String(autoPanSpeed)}
                  onChange={(e) => setAutoPanSpeed(Number(e.target.value))}
                  className="h-7 rounded border border-[#343a46] bg-[#181b22] px-1 text-[10px] text-[#cbd5e1] outline-none focus:border-[#38bdf8]"
                >
                  <option value="0.5">0.5x</option>
                  <option value="1">1x</option>
                  <option value="1.8">1.8x</option>
                </select>
              </label>
              <button
                type="button"
                aria-label="Alejar editor de nodos"
                onClick={() => zoomBy(-0.15)}
                className="h-8 w-8 rounded border border-[#343a46] bg-[#181b22] text-sm text-[#cbd5e1] hover:border-[#38bdf8]"
              >
                −
              </button>
              <button
                type="button"
                aria-label="Restablecer zoom y paneo"
                onClick={fitGraph}
                className="h-8 min-w-12 rounded border border-[#343a46] bg-[#181b22] px-1 text-[10px] text-[#cbd5e1] hover:border-[#38bdf8]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="Acercar editor de nodos"
                onClick={() => zoomBy(0.15)}
                className="h-8 w-8 rounded border border-[#343a46] bg-[#181b22] text-sm text-[#cbd5e1] hover:border-[#38bdf8]"
              >
                +
              </button>
            </div>
          </div>
        )}

        {/* Multi-selection bar */}
        {selectedNodeIds.size > 1 && (
          <div
            data-testid="procedural-node-multiselection-bar"
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-[#38bdf8]/60 bg-[#16181d]/95 px-3 py-1.5 text-[11px] text-[#e2e8f0] shadow-xl backdrop-blur-sm"
          >
            <span className="font-semibold text-[#38bdf8]">
              {selectedNodeIds.size} nodos seleccionados
            </span>
            <button
              type="button"
              aria-label="Duplicar selección"
              onClick={duplicateSelection}
              className="flex items-center gap-1 rounded border border-[#343a46] bg-[#181b22] px-2 py-1 text-[10px] hover:border-[#38bdf8]"
            >
              <Copy className="h-3 w-3" />
              Duplicar
            </button>
            <button
              type="button"
              aria-label="Eliminar selección"
              onClick={removeSelectedNodes}
              className="flex items-center gap-1 rounded border border-[#343a46] bg-[#181b22] px-2 py-1 text-[10px] text-[#fca5a5] hover:border-[#f87171]"
            >
              <Trash2 className="h-3 w-3" />
              Eliminar
            </button>
            <button
              type="button"
              aria-label="Limpiar selección"
              onClick={() => setSelectedNodeIds(new Set())}
              className="rounded p-1 text-[#8e95a2] hover:bg-[#292e38] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Selected link or pending tap-to-connect action pill */}
        {(selectedLinkId || pendingConnectSocket) && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 z-20 flex items-center gap-2 rounded-lg border border-[#38bdf8]/60 bg-[#16181d]/95 px-2.5 py-1.5 text-[10px] text-[#e2e8f0] shadow-xl backdrop-blur-sm"
          >
            {pendingConnectSocket ? (
              <>
                <span className="text-[#7dd3fc]">
                  Conectar desde <strong className="text-white">{pendingConnectSocket.label}</strong>: toca un socket compatible
                </span>
                <button
                  type="button"
                  aria-label="Cancelar conexión"
                  onClick={() => setPendingConnectSocket(null)}
                  className="rounded border border-[#343a46] bg-[#181b22] px-1.5 py-0.5 text-[10px] hover:border-[#38bdf8]"
                >
                  Cancelar
                </button>
              </>
            ) : selectedLinkId ? (
              <>
                <span className="text-[#cbd5e1]">Cable seleccionado</span>
                <button
                  type="button"
                  data-testid="procedural-node-disconnect-link"
                  onClick={() => removeLinkById(selectedLinkId)}
                  className="flex items-center gap-1 rounded border border-[#f87171]/60 bg-[#3a2226] px-2 py-0.5 text-[10px] text-[#fecaca] hover:bg-[#4c292e]"
                >
                  <Trash2 className="h-3 w-3" />
                  Desconectar
                </button>
              </>
            ) : null}
          </div>
        )}
        {/* Evaluation / connection warnings */}
        {(!evaluation.ok || evaluation.errors.length > 0 || connectionError) && (
          <div className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-[calc(100%-5rem)] space-y-1">
            {evaluation.errors.length > 0 && (
              <p
                role="alert"
                className="rounded border border-[#f87171]/40 bg-[#3b2024]/95 px-2.5 py-1.5 text-[10px] leading-snug text-[#fecaca] shadow-md"
              >
                {evaluation.errors.join(' ')}
              </p>
            )}
            {connectionError && (
              <p
                role="alert"
                className="rounded border border-[#f87171]/40 bg-[#3b2024]/95 px-2.5 py-1 text-[10px] text-[#fecaca] shadow-md"
              >
                {connectionError}
              </p>
            )}
          </div>
        )}

        {/* Interactive Node Canvas */}
        <div
          ref={canvasViewportRef}
          data-testid="procedural-node-canvas-viewport"
          data-zoom={zoom}
          data-pan-x={pan.x}
          data-pan-y={pan.y}
          data-shift-active={effectiveShift ? 'true' : 'false'}
          data-ctrl-active={effectiveCtrl ? 'true' : 'false'}
          data-alt-active={effectiveAlt ? 'true' : 'false'}
          tabIndex={0}
          onPointerDown={startCanvasPointer}
          onPointerMove={moveCanvasPointer}
          onPointerUp={finishCanvasPointer}
          onPointerCancel={finishCanvasPointer}
          onKeyDown={handleCanvasKeyDown}
          onKeyUp={(e) => {
            if (e.key === ' ') setSpacePressed(false);
          }}
          onBlur={() => setSpacePressed(false)}
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(174,180,192,0.22) 1px, transparent 1px)',
            backgroundSize: `${20 * zoom}px ${20 * zoom}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
          className={`relative h-full min-h-0 w-full flex-1 overflow-hidden outline-none touch-none ${
            effectiveShift
              ? 'cursor-crosshair'
              : interactionMode === 'move'
                ? 'cursor-grab active:cursor-grabbing'
                : ''
          }`}
        >
          <div
            ref={nodePlaneRef}
            className="relative"
            style={{
              width: canvasSize.width,
              height: canvasSize.height,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              willChange: 'transform',
            }}
          >
            {/* SVG Connections */}
            <svg
              aria-label="Conexiones entre nodos procedurales"
              data-testid="procedural-node-links"
              className="pointer-events-none absolute inset-0 overflow-visible"
              width={canvasSize.width}
              height={canvasSize.height}
            >
              {graph.links.map((link) => {
                const start =
                  socketPositions[
                    getSocketKey(link.fromNodeId, link.fromSocketId, 'output')
                  ];
                const end =
                  socketPositions[
                    getSocketKey(link.toNodeId, link.toSocketId, 'input')
                  ];
                if (!start || !end) return null;
                const fromNode = graph.nodes.find((n) => n.id === link.fromNodeId);
                const fromSockDef = fromNode
                  ? getProceduralNodeDefinitionForNode(fromNode).outputs.find(
                      (o) => o.id === link.fromSocketId,
                    )
                  : undefined;
                const isCandidateInsert = candidateInsertLinkId === link.id;
                const strokeColor = isCandidateInsert
                  ? '#5ecd6e'
                  : (fromSockDef
                    ? getProceduralSocketColor(fromSockDef.type)
                    : '#5ecd6e');
                const curve = Math.max(48, Math.abs(end.x - start.x) * 0.45);
                const pathD = `M ${start.x} ${start.y} C ${start.x + curve} ${start.y}, ${end.x - curve} ${end.y}, ${end.x} ${end.y}`;
                const isLinkSelected = selectedLinkId === link.id;
                return (
                  <g key={link.id}>
                    <path
                      data-node-link-hit="true"
                      d={pathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="14"
                      className="pointer-events-auto cursor-pointer"
                      onPointerDown={(e) => {
                        if (effectiveShift) return;
                        e.stopPropagation();
                        if (e.altKey || effectiveAlt) {
                          removeLinkById(link.id);
                          return;
                        }
                        setSelectedLinkId(link.id);
                        setSelectedNodeIds(new Set());
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (effectiveShift) {
                          removeLinkById(link.id);
                          spawnCutFlash(
                            {
                              x: (start.x + end.x) / 2,
                              y: (start.y + end.y) / 2,
                            },
                            start,
                            end,
                          );
                        }
                      }}
                    />
                    <path
                      data-testid="procedural-node-link"
                      d={pathD}
                      fill="none"
                      stroke={isCandidateInsert ? '#5ecd6e' : (isLinkSelected ? '#38bdf8' : strokeColor)}
                      strokeWidth={isCandidateInsert ? '4.2' : (isLinkSelected ? '3.4' : '2.2')}
                      strokeOpacity={isCandidateInsert ? '1' : (isLinkSelected ? '1' : '0.92')}
                      className="pointer-events-none"
                    />
                    {isCandidateInsert && (
                      <g>
                        <circle
                          cx={(start.x + end.x) / 2}
                          cy={(start.y + end.y) / 2}
                          r={7}
                          fill="#5ecd6e"
                          stroke="#121418"
                          strokeWidth={2}
                        />
                      </g>
                    )}
                  </g>
                );
              })}

              {cutFlashes.map((flash) => {
                const curve = Math.max(
                  48,
                  Math.abs(flash.endX - flash.startX) * 0.45,
                );
                return (
                  <g key={flash.id}>
                    <path
                      d={`M ${flash.startX} ${flash.startY} C ${flash.startX + curve} ${flash.startY}, ${flash.endX - curve} ${flash.endY}, ${flash.endX} ${flash.endY}`}
                      fill="none"
                      stroke="#f87171"
                      strokeOpacity="0.7"
                      strokeDasharray="6 4"
                      strokeWidth="2.5"
                    />
                    <circle
                      cx={flash.x}
                      cy={flash.y}
                      r={8}
                      fill="#f87171"
                      fillOpacity="0.25"
                      stroke="#f87171"
                      strokeWidth="2"
                    />
                  </g>
                );
              })}

              {cutTrail && cutTrail.length > 0 && (
                <path
                  data-testid="procedural-node-cut-trail"
                  d={cutTrail
                    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
                    .join(' ')}
                  fill="none"
                  stroke="#f87171"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray="6 4"
                />
              )}

              {connectionDrag &&
                (() => {
                  const startSocket =
                    socketPositions[
                      getSocketKey(
                        connectionDrag.fromNodeId,
                        connectionDrag.fromSocketId,
                        connectionDrag.direction,
                      )
                    ];
                  const sx = startSocket?.x ?? connectionDrag.x;
                  const sy = startSocket?.y ?? connectionDrag.y;
                  const ex = snapTargetSocket?.x ?? connectionDrag.x;
                  const ey = snapTargetSocket?.y ?? connectionDrag.y;
                  const dirSign = connectionDrag.direction === 'output' ? 1 : -1;
                  return (
                    <g>
                      <path
                        data-testid="procedural-node-link-preview"
                        d={`M ${sx} ${sy} C ${sx + 48 * dirSign} ${sy}, ${ex - 48 * dirSign} ${ey}, ${ex} ${ey}`}
                        fill="none"
                        stroke={snapTargetSocket ? '#38bdf8' : '#f6c453'}
                        strokeDasharray={snapTargetSocket ? undefined : '5 4'}
                        strokeWidth={snapTargetSocket ? '2.8' : '2.2'}
                      />
                      {snapTargetSocket && (
                        <circle
                          cx={snapTargetSocket.x}
                          cy={snapTargetSocket.y}
                          r={9}
                          fill="none"
                          stroke="#38bdf8"
                          strokeWidth="2"
                        />
                      )}
                    </g>
                  );
                })()}

              {selectionBox && (
                <rect
                  x={selectionBox.x}
                  y={selectionBox.y}
                  width={selectionBox.width}
                  height={selectionBox.height}
                  fill="rgba(56, 189, 248, 0.14)"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
              )}
            </svg>

            {/* Node Cards */}
            {graph.nodes.map((node) => {
              const definition = getProceduralNodeDefinitionForNode(node);
              const displayTitle = getNodeDisplayTitle(node);
              const position = getNodePosition(node);
              const categoryColor = getProceduralNodeCategoryColor(
                definition.category,
              );
              const isCollapsed = Boolean(node.collapsed);
              const isRenaming = renamingNodeId === node.id;
              const isSelected = selectedNodeIds.has(node.id);
              const isSocketConnected = (sockId: string) =>
                graph.links.some(
                  (l) => l.toNodeId === node.id && l.toSocketId === sockId,
                );

              return (
                <section
                  key={node.id}
                  data-node-card="true"
                  data-node-id={node.id}
                  onPointerDown={(e) => startNodeDrag(e, node)}
                  onPointerMove={moveNodeDrag}
                  onPointerUp={finishNodeDrag}
                  onPointerCancel={finishNodeDrag}
                  onClick={(e) => {
                    if (
                      e.target instanceof HTMLElement &&
                      e.target.closest('button, input, select, textarea')
                    ) {
                      return;
                    }
                    if (
                      e.shiftKey ||
                      e.ctrlKey ||
                      e.metaKey ||
                      effectiveShift ||
                      effectiveCtrl
                    ) {
                      setSelectedNodeIds((cur) => {
                        const next = new Set(cur);
                        if (next.has(node.id)) next.delete(node.id);
                        else next.add(node.id);
                        return next;
                      });
                    } else {
                      setSelectedNodeIds(new Set([node.id]));
                    }
                  }}
                  style={{
                    position: 'absolute',
                    left: position.x,
                    top: position.y,
                    width: 245,
                  }}
                  className={`rounded-lg border bg-[#191c24]/95 p-2.5 shadow-xl backdrop-blur-sm transition-shadow ${
                    isSelected
                      ? 'border-[#38bdf8] ring-1 ring-[#38bdf8]/50'
                      : 'border-[#2f3542]'
                  }`}
                >
                  {/* Node Header */}
                  <header
                    data-node-header="true"
                    className="mb-2 flex cursor-grab items-center justify-between gap-1.5 border-b border-[#2b303c] pb-1.5 active:cursor-grabbing"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: categoryColor }}
                      />
                      {isRenaming ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1">
                          <input
                            type="text"
                            aria-label="Renombrar nodo"
                            value={renameDraft}
                            autoFocus
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitNodeRename(node.id);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setRenamingNodeId(null);
                              }
                            }}
                            onBlur={() => commitNodeRename(node.id)}
                            className="h-5 min-w-0 flex-1 rounded border border-[#38bdf8] bg-[#121418] px-1 text-[11px] font-semibold text-white outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitNodeRename(node.id)}
                            className="rounded p-0.5 text-[#38bdf8] hover:bg-[#252a35]"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <span
                          data-node-title="true"
                          title="Doble toque para renombrar"
                          className="truncate text-[11px] font-bold text-[#e2e8f0]"
                        >
                          {displayTitle}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={isCollapsed ? 'Expandir nodo' : 'Contraer nodo'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleNodeCollapsed(node.id);
                        }}
                        className="rounded p-0.5 text-[#8e95a2] hover:bg-[#282d38] hover:text-white"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {node.type !== 'group_output' && (
                        <>
                          <button
                            type="button"
                            aria-label="Duplicar nodo"
                            onClick={(e) => {
                              e.stopPropagation();
                              duplicateNodes([node.id]);
                            }}
                            className="rounded p-0.5 text-[#8e95a2] hover:bg-[#282d38] hover:text-white"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Eliminar nodo"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeNodesByIds(new Set([node.id]));
                            }}
                            className="rounded p-0.5 text-[#8e95a2] hover:bg-[#3a2226] hover:text-[#fca5a5]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </header>

                  {/* Input Sockets */}
                  {definition.inputs.length > 0 && (
                    <div className="mb-2 space-y-1">
                      {definition.inputs.map((inp) => {
                        const connected = isSocketConnected(inp.id);
                        const activeDragSource = connectionDrag
                          ? {
                              nodeId: connectionDrag.fromNodeId,
                              direction: connectionDrag.direction,
                              socketType: connectionDrag.sourceType,
                            }
                          : pendingConnectSocket
                            ? {
                                nodeId: pendingConnectSocket.nodeId,
                                direction: pendingConnectSocket.direction,
                                socketType: pendingConnectSocket.socketType,
                              }
                            : null;
                        const isCompatTarget = Boolean(
                          activeDragSource &&
                            activeDragSource.nodeId !== node.id &&
                            activeDragSource.direction === 'output' &&
                            areProceduralSocketTypesCompatible(
                              activeDragSource.socketType,
                              inp.type,
                            ),
                        );
                        const isSnapped =
                          snapTargetSocket?.nodeId === node.id &&
                          snapTargetSocket.socketId === inp.id &&
                          snapTargetSocket.direction === 'input';
                        const isPendingSelf =
                          pendingConnectSocket?.nodeId === node.id &&
                          pendingConnectSocket.socketId === inp.id &&
                          pendingConnectSocket.direction === 'input';
                        return (
                          <div
                            key={inp.id}
                            data-node-input-row="true"
                            data-node-id={node.id}
                            data-socket-id={inp.id}
                            onPointerDown={(e) => {
                              startConnectionDrag(e, node, inp.id, 'input');
                            }}
                            className={`flex items-center gap-1.5 rounded px-0.5 text-[10px] text-[#aeb4c0] ${
                              isSnapped
                                ? 'bg-[#173046]/80 text-white'
                                : isCompatTarget
                                  ? 'bg-[#1c2636]/60 text-[#e2e8f0]'
                                  : ''
                            }`}
                          >
                            <button
                              type="button"
                              data-node-input-socket="true"
                              data-node-id={node.id}
                              data-socket-id={inp.id}
                              data-socket-key={getSocketKey(node.id, inp.id, 'input')}
                              aria-label={`Socket de entrada ${displayTitle}: ${inp.name}`}
                              title={`${inp.name} · ${inp.type}${
                                inp.multiInput ? ' (múltiples entradas)' : ''
                              }`}
                              className="flex h-6 w-5 shrink-0 touch-none items-center justify-center"
                              onPointerDown={(e) =>
                                startConnectionDrag(e, node, inp.id, 'input')
                              }
                            >
                              <span
                                className={`border border-[#111318] transition-transform hover:scale-125 ${
                                  inp.multiInput
                                    ? 'h-3 w-2 rounded-sm'
                                    : 'h-2.5 w-2.5 rounded-full'
                                } ${
                                  isSnapped || isPendingSelf
                                    ? 'scale-125 ring-2 ring-[#38bdf8]'
                                    : isCompatTarget
                                      ? 'scale-110 ring-1 ring-[#38bdf8]/70'
                                      : ''
                                }`}
                                style={{
                                  backgroundColor: getProceduralSocketColor(inp.type),
                                  boxShadow: connected
                                    ? `0 0 6px ${getProceduralSocketColor(inp.type)}`
                                    : undefined,
                                }}
                              />
                            </button>
                            <span
                              className={`truncate ${
                                connected ? 'font-medium text-[#e2e8f0]' : ''
                              }`}
                            >
                              {inp.name}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Parameter Controls */}
                  {!isCollapsed && (
                    <div className="mb-2 border-t border-[#282e39] pt-2">
                      {renderNodeControls(node, isSocketConnected)}
                    </div>
                  )}

                  {/* Output Sockets */}
                  {definition.outputs.length > 0 && (
                    <div
                      className={`space-y-1 ${
                        !isCollapsed ? 'border-t border-[#282e39] pt-1.5' : ''
                      }`}
                    >
                      {definition.outputs.map((outp) => {
                        const activeDragSource = connectionDrag
                          ? {
                              nodeId: connectionDrag.fromNodeId,
                              direction: connectionDrag.direction,
                              socketType: connectionDrag.sourceType,
                            }
                          : pendingConnectSocket
                            ? {
                                nodeId: pendingConnectSocket.nodeId,
                                direction: pendingConnectSocket.direction,
                                socketType: pendingConnectSocket.socketType,
                              }
                            : null;
                        const isCompatTarget = Boolean(
                          activeDragSource &&
                            activeDragSource.nodeId !== node.id &&
                            activeDragSource.direction === 'input' &&
                            areProceduralSocketTypesCompatible(
                              outp.type,
                              activeDragSource.socketType,
                            ),
                        );
                        const isSnapped =
                          snapTargetSocket?.nodeId === node.id &&
                          snapTargetSocket.socketId === outp.id &&
                          snapTargetSocket.direction === 'output';
                        const isPendingSelf =
                          pendingConnectSocket?.nodeId === node.id &&
                          pendingConnectSocket.socketId === outp.id &&
                          pendingConnectSocket.direction === 'output';
                        return (
                          <div
                            key={outp.id}
                            data-node-output-row="true"
                            data-node-id={node.id}
                            data-socket-id={outp.id}
                            onPointerDown={(e) => {
                              startConnectionDrag(e, node, outp.id, 'output');
                            }}
                            className={`flex items-center justify-end gap-1.5 rounded px-0.5 text-[10px] text-[#aeb4c0] ${
                              isSnapped
                                ? 'bg-[#173046]/80 text-white'
                                : isCompatTarget
                                  ? 'bg-[#1c2636]/60 text-[#e2e8f0]'
                                  : ''
                            }`}
                          >
                            <span>{outp.name}</span>
                            <button
                              type="button"
                              data-node-output-socket="true"
                              data-node-id={node.id}
                              data-socket-id={outp.id}
                              data-socket-key={getSocketKey(node.id, outp.id, 'output')}
                              aria-label={`Socket de salida ${displayTitle}: ${outp.name}`}
                              title={`${outp.name} · ${outp.type} (arrastra o toca para conectar)`}
                              className="flex h-6 w-5 shrink-0 touch-none items-center justify-center"
                              onPointerDown={(e) =>
                                startConnectionDrag(e, node, outp.id, 'output')
                              }
                            >
                              <span
                                className={`h-2.5 w-2.5 rounded-full border border-[#111318] transition-transform hover:scale-125 ${
                                  isSnapped || isPendingSelf
                                    ? 'scale-125 ring-2 ring-[#38bdf8]'
                                    : isCompatTarget
                                      ? 'scale-110 ring-1 ring-[#38bdf8]/70'
                                      : ''
                                }`}
                                style={{
                                  backgroundColor: getProceduralSocketColor(outp.type),
                                }}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            {/* Compatible Node Quick-Spawn Popup */}
            {spawnPopup && (
              createPortal(
                <div
                  className="fixed inset-0 z-[200] flex items-center justify-center bg-black/65 p-4"
                  onClick={() => {
                    setSpawnPopup(null);
                    setSpawnSearchQuery('');
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div
                    data-testid="procedural-node-spawn-popup"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Agregar nodo"
                    className="flex h-[min(78dvh,44rem)] w-[min(44rem,calc(100vw-2rem))] flex-col rounded-2xl border border-[#3b4352] bg-[#181b22] p-4 shadow-2xl sm:p-5"
                    onClick={(event) => event.stopPropagation()}
                  >
                <div className="flex items-center justify-between border-b border-[#2f3440] pb-2">
                  <span className="text-base font-bold text-[#d7dbe3]">
                    {spawnPopup.socketType
                      ? `Añadir nodo compatible (${spawnPopup.socketType})`
                      : 'Añadir nodo procedural'}
                  </span>
                  <button
                    type="button"
                    aria-label="Cerrar menú de nodos"
                    onClick={() => {
                      setSpawnPopup(null);
                      setSpawnSearchQuery('');
                    }}
                    className="rounded p-1 text-[#8e95a2] hover:bg-[#292e38] hover:text-[#d7dbe3]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="py-2">
                  <input
                    type="text"
                    inputMode="search"
                    placeholder="Buscar nodo por nombre o categoría…"
                    aria-label="Buscar nodo por nombre o categoría"
                    value={spawnSearchQuery}
                    onChange={(e) => setSpawnSearchQuery(e.target.value)}
                    className="h-12 w-full rounded-lg border border-[#343a46] bg-[#121418] px-3 text-sm text-[#cbd5e1] outline-none focus:border-[#38bdf8]"
                    autoFocus
                  />
                </div>
                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
                  {allNodeDefinitions
                    .filter((def) => {
                      if (spawnPopup.socketType && spawnPopup.direction) {
                        const isCompat =
                          spawnPopup.direction === 'output'
                            ? def.inputs.some((inp) =>
                                areProceduralSocketTypesCompatible(
                                  spawnPopup.socketType!,
                                  inp.type,
                                ),
                              )
                            : def.outputs.some((outp) =>
                                areProceduralSocketTypesCompatible(
                                  outp.type,
                                  spawnPopup.socketType!,
                                ),
                              );
                        if (!isCompat) return false;
                      }
                      if (spawnSearchQuery.trim()) {
                        const q = spawnSearchQuery.toLowerCase();
                        return (
                          def.title.toLowerCase().includes(q) ||
                          def.category.toLowerCase().includes(q) ||
                          def.description.toLowerCase().includes(q)
                        );
                      }
                      return true;
                    })
                    .map((def) => (
                      <button
                        key={def.type}
                        type="button"
                        onClick={() => spawnNodeFromPopup(def.type)}
                        className="flex min-h-14 w-full flex-col gap-1 rounded-lg border border-transparent p-3 text-left hover:border-[#38bdf8]/40 hover:bg-[#252a35]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-[#cbd5e1]">
                            {def.title}
                          </span>
                          <span
                            className="rounded px-2 py-1 text-[9px] font-semibold uppercase text-[#111318]"
                            style={{
                              backgroundColor: getProceduralNodeCategoryColor(
                                def.category,
                              ),
                            }}
                          >
                            {PROCEDURAL_CATEGORY_LABELS[def.category]}
                          </span>
                        </div>
                        <span className="text-xs text-[#8e95a2]">
                          {def.description}
                        </span>
                      </button>
                    ))}
                  {allNodeDefinitions.filter((def) => {
                    if (spawnPopup.socketType && spawnPopup.direction) {
                      const compatible =
                        spawnPopup.direction === 'output'
                          ? def.inputs.some((input) =>
                              areProceduralSocketTypesCompatible(
                                spawnPopup.socketType!,
                                input.type,
                              ),
                            )
                          : def.outputs.some((output) =>
                              areProceduralSocketTypesCompatible(
                                output.type,
                                spawnPopup.socketType!,
                              ),
                            );
                      if (!compatible) return false;
                    }
                    const query = spawnSearchQuery.trim().toLowerCase();
                    return (
                      !query ||
                      def.title.toLowerCase().includes(query) ||
                      def.category.toLowerCase().includes(query) ||
                      def.description.toLowerCase().includes(query)
                    );
                  }).length === 0 && (
                    <p className="px-3 py-8 text-center text-sm text-[#8e95a2]">
                      No se encontraron nodos con esa búsqueda.
                    </p>
                  )}
                </div>
                  </div>
                </div>,
                document.body,
              )
            )}
          </div>
        </div>
      </div>
    );
  },
);

NodeEditorCanvas.displayName = 'NodeEditorCanvas';
