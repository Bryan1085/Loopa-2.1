import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Hexagon,
  Layers,
  Plus,
  Power,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Workflow,
} from 'lucide-react';
import {
  BevelLimitMethod,
  MODIFIER_LABELS,
  ModifierDiagnostic,
  ModifierSlot,
  ModifierType,
  SubdivisionLevel,
  TABLET_BEVEL_MAX_SEGMENTS,
  TABLET_SUBDIV_FACE_BUDGET,
  normalizeBevelParams,
  normalizeMirrorParams,
  normalizeMultiresParams,
  normalizeRemeshParams,
  normalizeSolidifyParams,
  normalizeSubdivisionParams,
} from '../core/modifiers/types';
import { normalizeBooleanParams } from '../core/modifiers/booleanModifier';
import { isEditableMeshObject } from '../core/project/hierarchy';
import { MultiresSubdivisionMode, SceneObjectData } from '../core/project/types';
import type { GeometryOperationResourceEstimate } from '../core/mesh/resourceManager';
import type { ActiveGeometryTaskState } from '../state/useModelerStore';

interface ModifierStackPanelProps {
  selectedObject: SceneObjectData | null;
  sceneObjects: SceneObjectData[];
  diagnostics: Record<string, ModifierDiagnostic>;
  evaluatedVertexCount: number;
  evaluatedFaceCount: number;
  hasActiveModifiers: boolean;
  onAddModifier: (objectId: string, type: ModifierType) => void;
  onUpdateModifier: (
    objectId: string,
    modifierId: string,
    patch: Partial<ModifierSlot>,
    recordHistory?: boolean,
  ) => void;
  onReorderModifier: (
    objectId: string,
    modifierId: string,
    direction: 'up' | 'down',
  ) => void;
  onRemoveModifier: (objectId: string, modifierId: string) => void;
  onApplyModifier: (objectId: string, modifierId: string) => void;
  onRecalculateNormalsOutside?: (objectId: string) => void;
  onFlipNormals?: (objectId: string) => void;
  ngonHighlightActive?: boolean;
  ngonHighlightDismissed?: boolean;
  onDismissNgonHighlight?: (modifierId: string) => void;
  onRestoreNgonHighlight?: () => void;
  activeGeometryTask?: ActiveGeometryTaskState | null;
  onCancelGeometryTask?: () => void;
  onAddMultiresLevel?: (
    objectId: string,
    mode?: MultiresSubdivisionMode,
    forceConfirm?: boolean,
  ) => Promise<{
    ok: boolean;
    requiresConfirmation?: boolean;
    estimate?: GeometryOperationResourceEstimate;
    error?: string;
  }>;
  onSetMultiresLevel?: (objectId: string, level: number) => Promise<boolean>;
  onSetMultiresViewportLevel?: (objectId: string, level: number) => void;
  onToggleMultiresAutoLod?: (objectId: string, enabled: boolean) => void;
  onSetMultiresMode?: (
    objectId: string,
    mode: MultiresSubdivisionMode,
  ) => Promise<void>;
  onDeleteMultiresHigherLevels?: (objectId: string) => void;
  onApplyMultires?: (objectId: string) => Promise<void>;
  onApplyProceduralNodesModifier?: (objectId: string) => void;
  onOpenObjectInNodes?: (objectId: string) => void;
}

function getModifierIcon(type: ModifierType | string) {
  switch (type) {
    case 'mirror':
      return <FlipHorizontal2 className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />;
    case 'solidify':
      return <Layers className="w-3.5 h-3.5 text-[#34d399] shrink-0" />;
    case 'bevel':
      return <Hexagon className="w-3.5 h-3.5 text-[#a78bfa] shrink-0" />;
    case 'multires':
      return <Sparkles className="w-3.5 h-3.5 text-[#fbbf24] shrink-0" />;
    case 'boolean':
      return <Hexagon className="w-3.5 h-3.5 text-[#f43f5e] shrink-0" />;
    case 'remesh':
      return <Hexagon className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />;
    case 'subdivision':
    default:
      return <Sparkles className="w-3.5 h-3.5 text-[#5ecd6e] shrink-0" />;
  }
}

function getModifierShortTitle(type: ModifierType | string): string {
  switch (type) {
    case 'mirror':
      return 'Mirror';
    case 'subdivision':
      return 'Subdivision';
    case 'solidify':
      return 'Solidify';
    case 'bevel':
      return 'Bevel';
    case 'multires':
      return 'Multiresolución';
    case 'boolean':
      return 'Boolean';
    case 'remesh':
      return 'Remesh';
    default:
      return type;
  }
}

export const ModifierStackPanel: React.FC<ModifierStackPanelProps> = ({
  selectedObject,
  sceneObjects,
  diagnostics,
  evaluatedVertexCount,
  evaluatedFaceCount,
  hasActiveModifiers,
  onAddModifier,
  onUpdateModifier,
  onReorderModifier,
  onRemoveModifier,
  onApplyModifier,
  onRecalculateNormalsOutside,
  onFlipNormals,
  ngonHighlightActive = false,
  ngonHighlightDismissed = false,
  onDismissNgonHighlight,
  onRestoreNgonHighlight,
  activeGeometryTask = null,
  onCancelGeometryTask,
  onAddMultiresLevel,
  onSetMultiresLevel,
  onSetMultiresViewportLevel,
  onToggleMultiresAutoLod,
  onSetMultiresMode,
  onDeleteMultiresHigherLevels,
  onApplyMultires,
  onApplyProceduralNodesModifier,
  onOpenObjectInNodes,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [geometryNodesExpanded, setGeometryNodesExpanded] = useState(true);
  const [pendingMultiresConfirm, setPendingMultiresConfirm] = useState<{
    objectId: string;
    mode: MultiresSubdivisionMode;
    estimate: GeometryOperationResourceEstimate;
  } | null>(null);
  const sliderHistoryRecordedRef = useRef(false);

  const canModify = Boolean(
    selectedObject &&
      isEditableMeshObject(selectedObject) &&
      !selectedObject.locked,
  );
  const proceduralGraph = selectedObject?.proceduralNodeGraph ?? null;
  const proceduralErrorCount = selectedObject?.proceduralErrors?.length ?? 0;
  const modifiers = selectedObject?.modifiers ?? [];
  const multires = selectedObject?.multires;
  const isTaskBusyOnSelected = Boolean(
    activeGeometryTask &&
      selectedObject &&
      activeGeometryTask.objectId === selectedObject.id,
  );

  const handleRequestAddMultires = async (
    mode: MultiresSubdivisionMode,
    forceConfirm = false,
  ) => {
    if (!selectedObject || !onAddMultiresLevel) return;
    const res = await onAddMultiresLevel(selectedObject.id, mode, forceConfirm);
    if (!res.ok && res.requiresConfirmation && res.estimate) {
      setPendingMultiresConfirm({
        objectId: selectedObject.id,
        mode,
        estimate: res.estimate,
      });
    } else {
      setPendingMultiresConfirm(null);
    }
  };

  const handleSelectAddType = (type: ModifierType) => {
    if (!selectedObject) return;
    setAddMenuOpen(false);
    onAddModifier(selectedObject.id, type);
  };

  if (!selectedObject) {
    return (
      <div className="flex-1 flex flex-col overflow-y-auto cad-scroll p-3 space-y-3">
        <div className="pb-2 border-b border-[#262931] flex items-center justify-between">
          <span className="text-xs font-semibold text-[#e4e6eb]">
            Pila de Modificadores
          </span>
        </div>
        <div className="flex-1 min-h-[160px] rounded-lg border border-dashed border-[#2f3440] bg-[#14161b] p-4 flex flex-col items-center justify-center text-center gap-2">
          <Sparkles className="w-5 h-5 text-[#6b7280]" />
          <p className="text-xs text-[#9ca3af] leading-relaxed max-w-[210px]">
            Selecciona un objeto de malla para añadir y configurar modificadores no destructivos.
          </p>
        </div>
      </div>
    );
  }

  if (!isEditableMeshObject(selectedObject)) {
    return (
      <div className="flex-1 flex flex-col overflow-y-auto cad-scroll p-3 space-y-3">
        <div className="pb-2 border-b border-[#262931] flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#e4e6eb]">
            Pila de Modificadores
          </span>
          <span className="text-[11px] text-[#8e95a2] truncate max-w-[115px]">
            {selectedObject.name}
          </span>
        </div>
        <div className="rounded-lg border border-[#2b2e36] bg-[#14161b] p-3.5 text-xs text-[#9ca3af] leading-relaxed">
          Este tipo de objeto ({selectedObject.objectType === 'reference_image' ? 'imagen de referencia' : 'no malla'}) no admite modificadores de geometría.
        </div>
      </div>
    );
  }

  const mirrorRefCandidates = sceneObjects.filter(
    (o) => o.id !== selectedObject.id,
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-y-auto cad-scroll p-2.5 space-y-2.5">
      {/* Header + Stats */}
      <div className="pb-2 border-b border-[#262931] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#e4e6eb]">
            Modificadores
          </span>
          <span className="text-[11px] text-[#5ecd6e] font-medium truncate max-w-[125px]">
            {selectedObject.name}
          </span>
        </div>

        <div className="flex items-center justify-between text-[10px] text-[#8e95a2] font-mono-tabular">
          <span>
            Base: {selectedObject.mesh.vertices.length}v ·{' '}
            {selectedObject.mesh.faces.length}c
          </span>
          {hasActiveModifiers && (
            <span className="text-[#38bdf8]">
              Final: {evaluatedVertexCount}v · {evaluatedFaceCount}c
            </span>
          )}
        </div>
      </div>

      {/* Add Modifier Selector */}
      <div className="relative">
        <button
          type="button"
          disabled={!canModify}
          onClick={() => setAddMenuOpen((v) => !v)}
          className="w-full h-9 px-3 rounded-lg bg-[#222630] hover:bg-[#2a2f3c] disabled:opacity-45 border border-[#343947] text-xs font-semibold text-[#f3f4f6] flex items-center justify-between gap-2 transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-[#5ecd6e]" />
            <span>Agregar modificador</span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#9ca3af] transition-transform ${
              addMenuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {addMenuOpen && (
          <div className="mt-1.5 rounded-lg bg-[#12141a] border border-[#2f3440] shadow-xl overflow-hidden divide-y divide-[#222630]">
            <button
              type="button"
              onClick={() => handleSelectAddType('mirror')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <FlipHorizontal2 className="w-4 h-4 text-[#38bdf8] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.mirror}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Simetría en tiempo real sobre X / Y / Z
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectAddType('solidify')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <Layers className="w-4 h-4 text-[#34d399] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.solidify}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Convierte superficies en paredes o láminas con volumen
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectAddType('bevel')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <Hexagon className="w-4 h-4 text-[#a78bfa] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.bevel}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Biselado y redondeo de aristas con control de segmentos
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectAddType('subdivision')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <Sparkles className="w-4 h-4 text-[#5ecd6e] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.subdivision}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Catmull-Clark optimizado para tablet (0–3)
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectAddType('multires')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <Sparkles className="w-4 h-4 text-[#fbbf24] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.multires}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Esculpido progresivo y niveles de detalle multinivel
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectAddType('boolean')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <Hexagon className="w-4 h-4 text-[#f43f5e] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.boolean}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Operaciones CSG (Unión, Diferencia, Intersección)
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => handleSelectAddType('remesh')}
              className="w-full px-3 py-2.5 text-left hover:bg-[#1e2330] flex items-center gap-2.5 transition-colors"
            >
              <Hexagon className="w-4 h-4 text-[#38bdf8] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#e4e6eb]">
                  {MODIFIER_LABELS.remesh}
                </div>
                <div className="text-[10px] text-[#8e95a2]">
                  Limpieza topológica en malla de cuadros uniformes (Quads)
                </div>
              </div>
            </button>
          </div>
        )}
      </div>

      {selectedObject.locked && (
        <div className="rounded-md bg-[#2a2115] border border-[#f59e0b]/40 px-2.5 py-2 text-[11px] text-[#fbbf24]">
          Objeto bloqueado. Desbloquéalo en Jerarquía para editar modificadores.
        </div>
      )}

      {/* Multiresolución (Esculpido Progresivo) */}
      {onAddMultiresLevel && (
        <div
          data-testid="multires-card"
          className="rounded-lg border border-[#2d3442] bg-[#141821] p-2.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-[#fbbf24] shrink-0" />
              <span className="text-[11px] font-semibold text-[#eceef2] truncate">
                Multiresolución
              </span>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-[#232834] text-[10px] font-mono-tabular text-[#fbbf24] shrink-0">
              {multires
                ? `N${multires.currentLevel}/${multires.maxLevel}`
                : 'Base (N0)'}
            </span>
          </div>

          {isTaskBusyOnSelected && activeGeometryTask && (
            <div
              data-testid="multires-progress-box"
              className="rounded-md bg-[#101319] border border-[#38bdf8]/50 p-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="text-[#7dd3fc] font-medium truncate">
                  {activeGeometryTask.stage || activeGeometryTask.label}
                </span>
                <span className="font-mono-tabular text-[#cbd5e1] shrink-0">
                  {Math.round(activeGeometryTask.progress * 100)}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded bg-[#1e2430] overflow-hidden">
                <div
                  className="h-full bg-[#38bdf8] transition-[width] duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, activeGeometryTask.progress * 100))}%` }}
                />
              </div>
              {onCancelGeometryTask && (
                <button
                  type="button"
                  data-testid="multires-cancel-task-btn"
                  onClick={onCancelGeometryTask}
                  className="w-full h-7 rounded bg-[#2c191c] hover:bg-[#3f2024] border border-[#ef4444]/60 text-[10px] font-semibold text-[#fca5a5]"
                >
                  Cancelar operación
                </button>
              )}
            </div>
          )}

          {pendingMultiresConfirm &&
            pendingMultiresConfirm.objectId === selectedObject.id && (
              <div
                data-testid="multires-confirm-warning"
                className="rounded-md bg-[#2a1f14] border border-[#f59e0b]/60 p-2 space-y-2 text-[10px] text-[#fde68a]"
              >
                <p className="leading-snug">{pendingMultiresConfirm.estimate.message}</p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPendingMultiresConfirm(null)}
                    className="flex-1 h-7 rounded bg-[#181b22] border border-[#343a48] text-[#cbd5e1] font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleRequestAddMultires(pendingMultiresConfirm.mode, true)
                    }
                    className="flex-1 h-7 rounded bg-[#f59e0b] text-[#111317] font-bold"
                  >
                    Continuar igual
                  </button>
                </div>
              </div>
            )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="multires-subdivide-btn"
              disabled={!canModify || isTaskBusyOnSelected}
              onClick={() =>
                void handleRequestAddMultires(multires?.mode ?? 'catmull_clark', false)
              }
              className="h-8 px-2 rounded-md bg-[#222834] hover:bg-[#2c3445] disabled:opacity-40 border border-[#363e4f] text-[11px] font-semibold text-[#f3f4f6] flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 text-[#fbbf24]" />
              <span>Subdividir</span>
            </button>

            <div className="grid grid-cols-2 gap-1 bg-[#101216] p-0.5 rounded-md border border-[#262b36]">
              {(
                [
                  { id: 'catmull_clark', label: 'Catmull' },
                  { id: 'simple', label: 'Simple' },
                ] as const
              ).map((opt) => {
                const active = (multires?.mode ?? 'catmull_clark') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!canModify || isTaskBusyOnSelected}
                    onClick={() => {
                      if (multires && onSetMultiresMode) {
                        void onSetMultiresMode(selectedObject.id, opt.id);
                      } else {
                        void handleRequestAddMultires(opt.id, false);
                      }
                    }}
                    className={`rounded text-[10px] font-semibold transition-colors ${
                      active
                        ? 'bg-[#2a3140] text-[#fbbf24]'
                        : 'text-[#8e95a2] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {multires && multires.maxLevel > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-[#242934]">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#9ca3af]">Nivel Esculpido</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!canModify || isTaskBusyOnSelected || multires.currentLevel <= 0}
                    onClick={() =>
                      void onSetMultiresLevel?.(
                        selectedObject.id,
                        multires.currentLevel - 1,
                      )
                    }
                    className="w-6 h-6 rounded bg-[#1d212a] hover:bg-[#2a303d] disabled:opacity-35 text-xs font-bold text-white"
                  >
                    −
                  </button>
                  <span className="w-9 text-center font-mono-tabular font-semibold text-[#fbbf24]">
                    {multires.currentLevel}
                  </span>
                  <button
                    type="button"
                    disabled={
                      !canModify ||
                      isTaskBusyOnSelected ||
                      multires.currentLevel >= multires.maxLevel
                    }
                    onClick={() =>
                      void onSetMultiresLevel?.(
                        selectedObject.id,
                        multires.currentLevel + 1,
                      )
                    }
                    className="w-6 h-6 rounded bg-[#1d212a] hover:bg-[#2a303d] disabled:opacity-35 text-xs font-bold text-white"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[#9ca3af]">Nivel Viewport (LOD)</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!canModify || multires.viewportLevel <= 0}
                    onClick={() =>
                      onSetMultiresViewportLevel?.(
                        selectedObject.id,
                        multires.viewportLevel - 1,
                      )
                    }
                    className="w-6 h-6 rounded bg-[#1d212a] hover:bg-[#2a303d] disabled:opacity-35 text-xs font-bold text-white"
                  >
                    −
                  </button>
                  <span className="w-9 text-center font-mono-tabular font-semibold text-[#38bdf8]">
                    {multires.viewportLevel}
                  </span>
                  <button
                    type="button"
                    disabled={
                      !canModify || multires.viewportLevel >= multires.currentLevel
                    }
                    onClick={() =>
                      onSetMultiresViewportLevel?.(
                        selectedObject.id,
                        multires.viewportLevel + 1,
                      )
                    }
                    className="w-6 h-6 rounded bg-[#1d212a] hover:bg-[#2a303d] disabled:opacity-35 text-xs font-bold text-white"
                  >
                    +
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 text-[11px] text-[#cbd5e1] cursor-pointer py-0.5">
                <span>Auto-LOD al rotar cámara</span>
                <input
                  type="checkbox"
                  checked={multires.autoViewportLod}
                  onChange={(e) =>
                    onToggleMultiresAutoLod?.(selectedObject.id, e.target.checked)
                  }
                  className="w-4 h-4 accent-[#38bdf8]"
                />
              </label>

              <div className="flex items-center gap-1.5 pt-1">
                {multires.currentLevel < multires.maxLevel && (
                  <button
                    type="button"
                    disabled={!canModify || isTaskBusyOnSelected}
                    onClick={() => onDeleteMultiresHigherLevels?.(selectedObject.id)}
                    className="flex-1 h-7 px-2 rounded bg-[#2a1a1d] hover:bg-[#3b2226] disabled:opacity-40 border border-[#ef4444]/40 text-[10px] font-semibold text-[#fca5a5]"
                  >
                    Eliminar superiores
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canModify || isTaskBusyOnSelected}
                  onClick={() => void onApplyMultires?.(selectedObject.id)}
                  className="flex-1 h-7 px-2 rounded bg-[#1c2a21] hover:bg-[#5ecd6e] hover:text-[#111317] disabled:opacity-40 border border-[#5ecd6e]/50 text-[10px] font-semibold text-[#86efac]"
                >
                  Aplicar base
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modifier Stack */}
      {proceduralGraph && (
        <div
          data-testid="geometry-nodes-modifier-card"
          className={`rounded-lg border transition-colors ${
            proceduralErrorCount > 0
              ? 'bg-[#1a1416] border-[#ef4444]/50'
              : 'bg-[#131a22] border-[#38bdf8]/45'
          }`}
        >
          <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-b border-[#222c38]">
            <button
              type="button"
              onClick={() => setGeometryNodesExpanded((v) => !v)}
              className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-1"
            >
              {geometryNodesExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#8e95a2] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#8e95a2] shrink-0" />
              )}
              <Workflow className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
              <span className="text-[11px] font-semibold text-[#e4e6eb] truncate">
                Geometry Nodes
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#1d2a38] text-[10px] font-mono-tabular text-[#7dd3fc] shrink-0">
                {proceduralGraph.nodes.length}n
              </span>
            </button>

            {onOpenObjectInNodes && (
              <button
                type="button"
                data-testid="liner-open-geometry-nodes-btn"
                onClick={() => onOpenObjectInNodes(selectedObject.id)}
                title="Abrir grafo en LOOPA Nodes"
                className="h-7 px-2 rounded bg-[#1a222d] hover:bg-[#233040] border border-[#2f3d4f] text-[10px] font-semibold text-[#93c5fd] shrink-0 transition-colors"
              >
                Abrir nodos
              </button>
            )}
          </div>

          {geometryNodesExpanded && (
            <div className="p-2.5 space-y-2">
              <div className="text-[11px] text-[#cbd5e1] leading-snug">
                Geometría generada por grafo procedural ({proceduralGraph.nodes.length}{' '}
                {proceduralGraph.nodes.length === 1 ? 'nodo' : 'nodos'} ·{' '}
                {proceduralGraph.links.length}{' '}
                {proceduralGraph.links.length === 1 ? 'conexión' : 'conexiones'}).
              </div>

              {proceduralErrorCount > 0 && (
                <div className="rounded-md bg-[#2c191c] border border-[#ef4444]/50 px-2 py-1.5 flex items-start gap-1.5 text-[10px] text-[#fca5a5]">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    {selectedObject.proceduralErrors?.[0] ??
                      'El grafo contiene advertencias de evaluación.'}
                  </span>
                </div>
              )}

              <div className="pt-1 flex items-center justify-between gap-2 border-t border-[#222c38]">
                <span className="text-[10px] font-mono-tabular text-[#8e95a2]">
                  {selectedObject.mesh.vertices.length}v ·{' '}
                  {selectedObject.mesh.faces.length}c
                </span>

                {onApplyProceduralNodesModifier && (
                  <button
                    type="button"
                    data-testid="liner-apply-geometry-nodes-btn"
                    disabled={!canModify || isTaskBusyOnSelected}
                    onClick={() => onApplyProceduralNodesModifier(selectedObject.id)}
                    title="Convertir la geometría procedural en una malla estándar editable"
                    className="h-7 px-2.5 rounded-md bg-[#1d2c3b] hover:bg-[#5ecd6e] hover:text-[#111317] disabled:opacity-40 border border-[#38bdf8]/55 hover:border-[#5ecd6e] text-[11px] font-semibold text-[#bae6fd] flex items-center gap-1 transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Aplicar</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {modifiers.length === 0 && !proceduralGraph ? (
        <div className="rounded-lg border border-dashed border-[#2b2e36] bg-[#14161b] px-3 py-5 text-center space-y-1.5">
          <p className="text-xs text-[#9ca3af]">
            Sin modificadores activos.
          </p>
          <p className="text-[11px] text-[#6b7280] leading-relaxed">
            La geometría original permanece intacta hasta que decidas aplicar un modificador.
          </p>
        </div>
      ) : modifiers.length > 0 ? (
        <div className="space-y-2">
          {modifiers.map((mod, idx) => {
            const diag = diagnostics[mod.id];
            const isExpanded = mod.expanded !== false;
            const showPreview = mod.showInViewport !== false;
            const hasBlockingError = diag?.status === 'error';
            const mirrorParams =
              mod.type === 'mirror' ? normalizeMirrorParams(mod.params) : null;
            const subdivParams =
              mod.type === 'subdivision'
                ? normalizeSubdivisionParams(mod.params)
                : null;
            const solidifyParams =
              mod.type === 'solidify'
                ? normalizeSolidifyParams(mod.params)
                : null;
            const bevelParams =
              mod.type === 'bevel' ? normalizeBevelParams(mod.params) : null;
            const booleanParams =
              mod.type === 'boolean' ? normalizeBooleanParams(mod.params) : null;
            const multiresParams =
              mod.type === 'multires' ? normalizeMultiresParams(mod.params) : null;
            const remeshParams =
              mod.type === 'remesh' ? normalizeRemeshParams(mod.params) : null;

            return (
              <div
                key={mod.id}
                className={`rounded-lg border transition-colors ${
                  hasBlockingError
                    ? 'bg-[#1a1416] border-[#ef4444]/50'
                    : mod.enabled
                      ? 'bg-[#151820] border-[#2e3340]'
                      : 'bg-[#13151a] border-[#232630] opacity-75'
                }`}
              >
                {/* Card Header */}
                <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-b border-[#232733]">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateModifier(
                        selectedObject.id,
                        mod.id,
                        { expanded: !isExpanded },
                        false,
                      )
                    }
                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-1"
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[#8e95a2] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[#8e95a2] shrink-0" />
                    )}
                    {getModifierIcon(mod.type)}
                    <span className="text-[11px] font-semibold text-[#e4e6eb] truncate">
                      {getModifierShortTitle(mod.type)}
                    </span>
                    {subdivParams && (
                      <span className="px-1.5 py-0.5 rounded bg-[#232734] text-[10px] font-mono-tabular text-[#cbd5e1] shrink-0">
                        N{subdivParams.levels}
                      </span>
                    )}
                    {solidifyParams && (
                      <span className="px-1.5 py-0.5 rounded bg-[#232734] text-[10px] font-mono-tabular text-[#cbd5e1] shrink-0">
                        {solidifyParams.thickness.toFixed(2)}
                      </span>
                    )}
                    {bevelParams && (
                      <span className="px-1.5 py-0.5 rounded bg-[#232734] text-[10px] font-mono-tabular text-[#cbd5e1] shrink-0">
                        {bevelParams.segments}s
                      </span>
                    )}
                  </button>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={!canModify}
                      onClick={() =>
                        onUpdateModifier(selectedObject.id, mod.id, {
                          showInViewport: !showPreview,
                        })
                      }
                      title={
                        showPreview
                          ? 'Ocultar vista previa en viewport'
                          : 'Mostrar resultado en viewport'
                      }
                      aria-label="Mostrar resultado en viewport"
                      className={`w-7 h-7 rounded flex items-center justify-center transition-colors ${
                        showPreview
                          ? 'text-[#38bdf8] hover:bg-[#232834]'
                          : 'text-[#6b7280] hover:bg-[#232834]'
                      }`}
                    >
                      {showPreview ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={!canModify}
                      onClick={() =>
                        onUpdateModifier(selectedObject.id, mod.id, {
                          enabled: !mod.enabled,
                        })
                      }
                      title={
                        mod.enabled
                          ? 'Desactivar modificador'
                          : 'Activar modificador'
                      }
                      aria-label="Activar o desactivar modificador"
                      className={`w-7 h-7 rounded flex items-center justify-center transition-colors ${
                        mod.enabled
                          ? 'text-[#34d399] hover:bg-[#232834]'
                          : 'text-[#6b7280] hover:bg-[#232834]'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={!canModify || idx === 0}
                      onClick={() =>
                        onReorderModifier(selectedObject.id, mod.id, 'up')
                      }
                      title="Subir en la pila"
                      aria-label="Subir modificador"
                      className="w-7 h-7 rounded text-[#9ca3af] hover:text-white hover:bg-[#232834] disabled:opacity-30 flex items-center justify-center"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={!canModify || idx === modifiers.length - 1}
                      onClick={() =>
                        onReorderModifier(selectedObject.id, mod.id, 'down')
                      }
                      title="Bajar en la pila"
                      aria-label="Bajar modificador"
                      className="w-7 h-7 rounded text-[#9ca3af] hover:text-white hover:bg-[#232834] disabled:opacity-30 flex items-center justify-center"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={!canModify}
                      onClick={() =>
                        onRemoveModifier(selectedObject.id, mod.id)
                      }
                      title="Eliminar modificador sin alterar la malla base"
                      aria-label="Eliminar modificador"
                      className="w-7 h-7 rounded text-[#9ca3af] hover:text-[#f87171] hover:bg-[#2c1d21] disabled:opacity-30 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Card Body */}
                {isExpanded && (
                  <div className="p-2.5 space-y-2.5">
                    {mirrorParams && (
                      <>
                        {/* Axes X / Y / Z */}
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-[#9ca3af]">
                            Ejes de simetría
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(['x', 'y', 'z'] as const).map((axis) => {
                              const active = mirrorParams.axes[axis];
                              const accent =
                                axis === 'x'
                                  ? 'border-[#e05252]/70 bg-[#e05252]/20 text-[#fca5a5]'
                                  : axis === 'y'
                                    ? 'border-[#52b852]/70 bg-[#52b852]/20 text-[#86efac]'
                                    : 'border-[#48bce8]/70 bg-[#48bce8]/20 text-[#7dd3fc]';
                              return (
                                <button
                                  key={axis}
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onUpdateModifier(
                                      selectedObject.id,
                                      mod.id,
                                      {
                                        params: {
                                          ...mirrorParams,
                                          axes: {
                                            ...mirrorParams.axes,
                                            [axis]: !active,
                                          },
                                        },
                                      },
                                    )
                                  }
                                  className={`h-8 rounded-md text-xs font-bold uppercase border transition-colors ${
                                    active
                                      ? accent
                                      : 'bg-[#101216] border-[#292d38] text-[#9ca3af] hover:text-white'
                                  }`}
                                >
                                  {axis.toUpperCase()}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Bisect X / Y / Z */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[#9ca3af]">
                              Bisect (cortar plano)
                            </span>
                            {(mirrorParams.bisect.x ||
                              mirrorParams.bisect.y ||
                              mirrorParams.bisect.z) && (
                              <span className="text-[10px] text-[#6b7280]">
                                Lado opuesto
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(['x', 'y', 'z'] as const).map((axis) => {
                              const active = mirrorParams.bisect[axis];
                              const flipped = mirrorParams.flipBisect[axis];
                              return (
                                <div key={axis} className="flex gap-1">
                                  <button
                                    type="button"
                                    disabled={!canModify}
                                    onClick={() =>
                                      onUpdateModifier(
                                        selectedObject.id,
                                        mod.id,
                                        {
                                          params: {
                                            ...mirrorParams,
                                            bisect: {
                                              ...mirrorParams.bisect,
                                              [axis]: !active,
                                            },
                                          },
                                        },
                                      )
                                    }
                                    className={`flex-1 h-8 rounded-md text-[11px] font-semibold uppercase border transition-colors ${
                                      active
                                        ? 'bg-[#2a2f3a] border-[#5ecd6e]/70 text-[#5ecd6e]'
                                        : 'bg-[#101216] border-[#292d38] text-[#9ca3af] hover:text-white'
                                    }`}
                                  >
                                    {axis.toUpperCase()}
                                  </button>
                                  {active && (
                                    <button
                                      type="button"
                                      disabled={!canModify}
                                      onClick={() =>
                                        onUpdateModifier(
                                          selectedObject.id,
                                          mod.id,
                                          {
                                            params: {
                                              ...mirrorParams,
                                              flipBisect: {
                                                ...mirrorParams.flipBisect,
                                                [axis]: !flipped,
                                              },
                                            },
                                          },
                                        )
                                      }
                                      title={`Invertir lado de corte en ${axis.toUpperCase()}`}
                                      className={`w-7 h-8 rounded-md text-[10px] font-bold border transition-colors ${
                                        flipped
                                          ? 'bg-[#16261a] border-[#5ecd6e] text-[#7def8e]'
                                          : 'bg-[#101216] border-[#292d38] text-[#9ca3af]'
                                      }`}
                                    >
                                      ±
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Merge & Clipping */}
                        <div className="space-y-2 pt-0.5">
                          <label className="flex items-center justify-between gap-2 min-h-[32px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Fusionar vértices (Merge)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={mirrorParams.merge}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...mirrorParams,
                                    merge: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#5ecd6e]"
                            />
                          </label>

                          {mirrorParams.merge && (
                            <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[#9ca3af]">
                                  Distancia de fusión
                                </span>
                                <span className="font-mono-tabular text-[#e4e6eb]">
                                  {mirrorParams.mergeDistance.toFixed(4)}
                                </span>
                              </div>
                              <input
                                type="range"
                                disabled={!canModify}
                                min={0.0005}
                                max={0.1}
                                step={0.0005}
                                value={Math.min(0.1, mirrorParams.mergeDistance)}
                                onPointerDown={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onPointerUp={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onPointerCancel={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onBlur={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onChange={(e) => {
                                  const shouldRecord =
                                    !sliderHistoryRecordedRef.current;
                                  sliderHistoryRecordedRef.current = true;
                                  onUpdateModifier(
                                    selectedObject.id,
                                    mod.id,
                                    {
                                      params: {
                                        ...mirrorParams,
                                        mergeDistance: Number(e.target.value),
                                      },
                                    },
                                    shouldRecord,
                                  );
                                }}
                                className="w-full accent-[#5ecd6e]"
                              />
                            </div>
                          )}

                          <label className="flex items-center justify-between gap-2 min-h-[32px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Clipping (bloquear plano)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={mirrorParams.clipping}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...mirrorParams,
                                    clipping: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#5ecd6e]"
                            />
                          </label>
                        </div>

                        {/* Mirror Object Reference */}
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-[#9ca3af]">
                            Objeto de simetría
                          </label>
                          <select
                            disabled={!canModify}
                            value={mirrorParams.mirrorObjectId ?? ''}
                            onChange={(e) =>
                              onUpdateModifier(selectedObject.id, mod.id, {
                                params: {
                                  ...mirrorParams,
                                  mirrorObjectId: e.target.value || null,
                                },
                              })
                            }
                            className="w-full h-8 px-2 rounded-md bg-[#101216] border border-[#292d38] focus:border-[#5ecd6e] text-[11px] text-[#e4e6eb] outline-none"
                          >
                            <option value="">Origen del objeto (Local)</option>
                            {mirrorRefCandidates.map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                {cand.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    )}

                    {solidifyParams && (
                      <>
                        {/* Thickness */}
                        <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9ca3af]">Thickness (Grosor)</span>
                            <input
                              type="number"
                              disabled={!canModify}
                              step={0.02}
                              min={-5}
                              max={5}
                              value={solidifyParams.thickness}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (!Number.isNaN(val)) {
                                  onUpdateModifier(selectedObject.id, mod.id, {
                                    params: { ...solidifyParams, thickness: val },
                                  });
                                }
                              }}
                              className="w-16 h-6 px-1.5 rounded bg-[#181b22] border border-[#2f3544] text-right text-[11px] font-mono-tabular text-[#e4e6eb] outline-none focus:border-[#34d399]"
                            />
                          </div>
                          <input
                            type="range"
                            disabled={!canModify}
                            min={-1.5}
                            max={1.5}
                            step={0.01}
                            value={Math.max(-1.5, Math.min(1.5, solidifyParams.thickness))}
                            onPointerDown={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerUp={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerCancel={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onBlur={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onChange={(e) => {
                              const shouldRecord = !sliderHistoryRecordedRef.current;
                              sliderHistoryRecordedRef.current = true;
                              onUpdateModifier(
                                selectedObject.id,
                                mod.id,
                                {
                                  params: {
                                    ...solidifyParams,
                                    thickness: Number(e.target.value),
                                  },
                                },
                                shouldRecord,
                              );
                            }}
                            className="w-full accent-[#34d399]"
                          />
                        </div>

                        {/* Offset (-1..1) */}
                        <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9ca3af]">Offset</span>
                            <input
                              type="number"
                              disabled={!canModify}
                              step={0.1}
                              min={-1}
                              max={1}
                              value={solidifyParams.offset}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (!Number.isNaN(val)) {
                                  onUpdateModifier(selectedObject.id, mod.id, {
                                    params: { ...solidifyParams, offset: val },
                                  });
                                }
                              }}
                              className="w-16 h-6 px-1.5 rounded bg-[#181b22] border border-[#2f3544] text-right text-[11px] font-mono-tabular text-[#e4e6eb] outline-none focus:border-[#34d399]"
                            />
                          </div>
                          <input
                            type="range"
                            disabled={!canModify}
                            min={-1}
                            max={1}
                            step={0.05}
                            value={solidifyParams.offset}
                            onPointerDown={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerUp={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerCancel={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onBlur={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onChange={(e) => {
                              const shouldRecord = !sliderHistoryRecordedRef.current;
                              sliderHistoryRecordedRef.current = true;
                              onUpdateModifier(
                                selectedObject.id,
                                mod.id,
                                {
                                  params: {
                                    ...solidifyParams,
                                    offset: Number(e.target.value),
                                  },
                                },
                                shouldRecord,
                              );
                            }}
                            className="w-full accent-[#34d399]"
                          />
                          <div className="grid grid-cols-3 gap-1">
                            {[
                              { label: 'Interior (-1)', value: -1 },
                              { label: 'Centro (0)', value: 0 },
                              { label: 'Exterior (1)', value: 1 },
                            ].map((preset) => {
                              const active =
                                Math.abs(solidifyParams.offset - preset.value) < 0.02;
                              return (
                                <button
                                  key={preset.value}
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onUpdateModifier(selectedObject.id, mod.id, {
                                      params: {
                                        ...solidifyParams,
                                        offset: preset.value,
                                      },
                                    })
                                  }
                                  className={`h-7 rounded text-[10px] font-medium border transition-colors ${
                                    active
                                      ? 'bg-[#19332b] border-[#34d399]/70 text-[#6ee7b7]'
                                      : 'bg-[#151820] border-[#262b36] text-[#9ca3af] hover:text-white'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Even Thickness, Fill Rim, Only Rim */}
                        <div className="space-y-1.5">
                          <label className="flex items-center justify-between gap-2 min-h-[34px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Even Thickness (Grosor uniforme)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={solidifyParams.evenThickness}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...solidifyParams,
                                    evenThickness: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#34d399]"
                            />
                          </label>

                          <label className="flex items-center justify-between gap-2 min-h-[34px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Fill Rim (Cerrar bordes)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={solidifyParams.fillRim}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...solidifyParams,
                                    fillRim: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#34d399]"
                            />
                          </label>

                          <label className="flex items-center justify-between gap-2 min-h-[34px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Only Rim (Solo bordes laterales)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={solidifyParams.onlyRim}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...solidifyParams,
                                    onlyRim: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#34d399]"
                            />
                          </label>
                        </div>

                        {/* Clamp */}
                        <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9ca3af]">
                              Clamp (0 = Desactivado)
                            </span>
                            <input
                              type="number"
                              disabled={!canModify}
                              step={0.05}
                              min={0}
                              max={2}
                              value={solidifyParams.clamp}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (!Number.isNaN(val)) {
                                  onUpdateModifier(selectedObject.id, mod.id, {
                                    params: { ...solidifyParams, clamp: val },
                                  });
                                }
                              }}
                              className="w-16 h-6 px-1.5 rounded bg-[#181b22] border border-[#2f3544] text-right text-[11px] font-mono-tabular text-[#e4e6eb] outline-none focus:border-[#34d399]"
                            />
                          </div>
                          <input
                            type="range"
                            disabled={!canModify}
                            min={0}
                            max={1.5}
                            step={0.05}
                            value={Math.min(1.5, solidifyParams.clamp)}
                            onPointerDown={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerUp={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerCancel={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onBlur={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onChange={(e) => {
                              const shouldRecord = !sliderHistoryRecordedRef.current;
                              sliderHistoryRecordedRef.current = true;
                              onUpdateModifier(
                                selectedObject.id,
                                mod.id,
                                {
                                  params: {
                                    ...solidifyParams,
                                    clamp: Number(e.target.value),
                                  },
                                },
                                shouldRecord,
                              );
                            }}
                            className="w-full accent-[#34d399]"
                          />
                        </div>
                      </>
                    )}

                    {bevelParams && (
                      <>
                        {/* Amount */}
                        <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9ca3af]">Amount (Anchura)</span>
                            <input
                              type="number"
                              disabled={!canModify}
                              step={0.01}
                              min={0}
                              max={2}
                              value={bevelParams.amount}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (!Number.isNaN(val)) {
                                  onUpdateModifier(selectedObject.id, mod.id, {
                                    params: { ...bevelParams, amount: val },
                                  });
                                }
                              }}
                              className="w-16 h-6 px-1.5 rounded bg-[#181b22] border border-[#2f3544] text-right text-[11px] font-mono-tabular text-[#e4e6eb] outline-none focus:border-[#a78bfa]"
                            />
                          </div>
                          <input
                            type="range"
                            disabled={!canModify}
                            min={0}
                            max={0.6}
                            step={0.005}
                            value={Math.min(0.6, bevelParams.amount)}
                            onPointerDown={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerUp={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerCancel={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onBlur={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onChange={(e) => {
                              const shouldRecord = !sliderHistoryRecordedRef.current;
                              sliderHistoryRecordedRef.current = true;
                              onUpdateModifier(
                                selectedObject.id,
                                mod.id,
                                {
                                  params: {
                                    ...bevelParams,
                                    amount: Number(e.target.value),
                                  },
                                },
                                shouldRecord,
                              );
                            }}
                            className="w-full accent-[#a78bfa]"
                          />
                        </div>

                        {/* Segments (1..6) */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-[#9ca3af]">
                              Segments (Segmentos)
                            </span>
                            <span className="text-[10px] font-mono-tabular text-[#8e95a2]">
                              Máx: {TABLET_BEVEL_MAX_SEGMENTS}
                            </span>
                          </div>
                          <div className="grid grid-cols-6 gap-1">
                            {[1, 2, 3, 4, 5, 6].map((seg) => {
                              const active = bevelParams.segments === seg;
                              return (
                                <button
                                  key={seg}
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onUpdateModifier(selectedObject.id, mod.id, {
                                      params: { ...bevelParams, segments: seg },
                                    })
                                  }
                                  className={`h-8 rounded-md text-xs font-semibold font-mono-tabular border transition-colors ${
                                    active
                                      ? 'bg-[#251f38] border-[#a78bfa] text-[#ddd6fe]'
                                      : 'bg-[#101216] border-[#292d38] text-[#9ca3af] hover:text-white'
                                  }`}
                                >
                                  {seg}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Limit Method */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-medium text-[#9ca3af]">
                            Limit Method (Método límite)
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {(
                              [
                                { id: 'angle', label: 'Angle' },
                                { id: 'all', label: 'All Edges' },
                                { id: 'weight', label: 'Weight' },
                              ] as { id: BevelLimitMethod; label: string }[]
                            ).map((opt) => {
                              const active = bevelParams.limitMethod === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onUpdateModifier(selectedObject.id, mod.id, {
                                      params: {
                                        ...bevelParams,
                                        limitMethod: opt.id,
                                      },
                                    })
                                  }
                                  className={`h-8 rounded-md text-[11px] font-semibold border transition-colors ${
                                    active
                                      ? 'bg-[#251f38] border-[#a78bfa] text-[#ddd6fe]'
                                      : 'bg-[#101216] border-[#292d38] text-[#9ca3af] hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          {bevelParams.limitMethod === 'angle' && (
                            <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-[#9ca3af]">
                                  Angle Limit (°)
                                </span>
                                <input
                                  type="number"
                                  disabled={!canModify}
                                  step={1}
                                  min={0}
                                  max={180}
                                  value={bevelParams.angleLimit}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value);
                                    if (!Number.isNaN(val)) {
                                      onUpdateModifier(selectedObject.id, mod.id, {
                                        params: {
                                          ...bevelParams,
                                          angleLimit: val,
                                        },
                                      });
                                    }
                                  }}
                                  className="w-16 h-6 px-1.5 rounded bg-[#181b22] border border-[#2f3544] text-right text-[11px] font-mono-tabular text-[#e4e6eb] outline-none focus:border-[#a78bfa]"
                                />
                              </div>
                              <input
                                type="range"
                                disabled={!canModify}
                                min={0}
                                max={180}
                                step={1}
                                value={bevelParams.angleLimit}
                                onPointerDown={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onPointerUp={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onPointerCancel={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onBlur={() => {
                                  sliderHistoryRecordedRef.current = false;
                                }}
                                onChange={(e) => {
                                  const shouldRecord =
                                    !sliderHistoryRecordedRef.current;
                                  sliderHistoryRecordedRef.current = true;
                                  onUpdateModifier(
                                    selectedObject.id,
                                    mod.id,
                                    {
                                      params: {
                                        ...bevelParams,
                                        angleLimit: Number(e.target.value),
                                      },
                                    },
                                    shouldRecord,
                                  );
                                }}
                                className="w-full accent-[#a78bfa]"
                              />
                            </div>
                          )}
                        </div>

                        {/* Profile */}
                        <div className="px-2 py-1.5 rounded-md bg-[#101216] border border-[#242832] space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9ca3af]">Profile (Perfil)</span>
                            <input
                              type="number"
                              disabled={!canModify}
                              step={0.05}
                              min={0.05}
                              max={1}
                              value={bevelParams.profile}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (!Number.isNaN(val)) {
                                  onUpdateModifier(selectedObject.id, mod.id, {
                                    params: { ...bevelParams, profile: val },
                                  });
                                }
                              }}
                              className="w-16 h-6 px-1.5 rounded bg-[#181b22] border border-[#2f3544] text-right text-[11px] font-mono-tabular text-[#e4e6eb] outline-none focus:border-[#a78bfa]"
                            />
                          </div>
                          <input
                            type="range"
                            disabled={!canModify}
                            min={0.05}
                            max={1}
                            step={0.05}
                            value={bevelParams.profile}
                            onPointerDown={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerUp={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onPointerCancel={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onBlur={() => {
                              sliderHistoryRecordedRef.current = false;
                            }}
                            onChange={(e) => {
                              const shouldRecord = !sliderHistoryRecordedRef.current;
                              sliderHistoryRecordedRef.current = true;
                              onUpdateModifier(
                                selectedObject.id,
                                mod.id,
                                {
                                  params: {
                                    ...bevelParams,
                                    profile: Number(e.target.value),
                                  },
                                },
                                shouldRecord,
                              );
                            }}
                            className="w-full accent-[#a78bfa]"
                          />
                        </div>

                        {/* Clamp Overlap & Harden Normals */}
                        <div className="space-y-1.5">
                          <label className="flex items-center justify-between gap-2 min-h-[34px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Clamp Overlap (Evitar cruces)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={bevelParams.clampOverlap}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...bevelParams,
                                    clampOverlap: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#a78bfa]"
                            />
                          </label>

                          <label className="flex items-center justify-between gap-2 min-h-[34px] px-2 rounded-md bg-[#101216] border border-[#242832] cursor-pointer">
                            <span className="text-[11px] text-[#d1d5db]">
                              Harden Normals (Normales limpias)
                            </span>
                            <input
                              type="checkbox"
                              disabled={!canModify}
                              checked={bevelParams.hardenNormals}
                              onChange={(e) =>
                                onUpdateModifier(selectedObject.id, mod.id, {
                                  params: {
                                    ...bevelParams,
                                    hardenNormals: e.target.checked,
                                  },
                                })
                              }
                              className="w-4 h-4 accent-[#a78bfa]"
                            />
                          </label>
                        </div>
                      </>
                    )}

                    {subdivParams && (
                      <>
                        {/* Subdivision Levels 0..3 */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-[#9ca3af]">
                              Niveles (Tablet)
                            </span>
                            <span className="text-[10px] font-mono-tabular text-[#8e95a2]">
                              Máx: 3 ({TABLET_SUBDIV_FACE_BUDGET.toLocaleString()} c)
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            {([0, 1, 2, 3] as SubdivisionLevel[]).map((lvl) => {
                              const active = subdivParams.levels === lvl;
                              return (
                                <button
                                  key={lvl}
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onUpdateModifier(
                                      selectedObject.id,
                                      mod.id,
                                      {
                                        params: { levels: lvl },
                                      },
                                    )
                                  }
                                  className={`h-8 rounded-md text-xs font-semibold font-mono-tabular border transition-colors ${
                                    active
                                      ? lvl === 3
                                        ? 'bg-[#3b2914] border-[#f59e0b] text-[#fbbf24]'
                                        : 'bg-[#2a2f3a] border-[#5ecd6e] text-[#5ecd6e]'
                                      : 'bg-[#101216] border-[#292d38] text-[#9ca3af] hover:text-white'
                                  }`}
                                >
                                  {lvl}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </>
                    )}

                    {booleanParams && (
                      <div className="space-y-2">
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-[#9ca3af]">Operación Booleana</div>
                          <div className="grid grid-cols-3 gap-1">
                            {(['difference', 'union', 'intersection'] as const).map((op) => {
                              const active = booleanParams.operation === op;
                              return (
                                <button
                                  key={op}
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onUpdateModifier(selectedObject.id, mod.id, {
                                      params: { ...booleanParams, operation: op },
                                    })
                                  }
                                  className={`h-8 rounded text-[11px] font-semibold uppercase border transition-colors ${
                                    active
                                      ? 'bg-[#3b1c24] border-[#f43f5e] text-[#fda4af]'
                                      : 'bg-[#101216] border-[#292d38] text-[#9ca3af] hover:text-white'
                                  }`}
                                >
                                  {op === 'difference' ? 'Diferencia' : op === 'union' ? 'Unión' : 'Intersección'}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-[#9ca3af]">Objeto Cortador (Cutter)</label>
                          <select
                            disabled={!canModify}
                            value={booleanParams.targetObjectId ?? ''}
                            onChange={(e) =>
                              onUpdateModifier(selectedObject.id, mod.id, {
                                params: { ...booleanParams, targetObjectId: e.target.value || null },
                              })
                            }
                            className="w-full h-8 px-2 rounded-md bg-[#101216] border border-[#292d38] text-[11px] text-[#e4e6eb] outline-none"
                          >
                            <option value="">Selecciona objeto cortador...</option>
                            {sceneObjects
                              .filter((o) => o.id !== selectedObject.id)
                              .map((obj) => (
                                <option key={obj.id} value={obj.id}>
                                  {obj.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>
                    )}

                    {multiresParams && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-medium text-[#9ca3af]">Modo Subdivisión Multires</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(['catmull_clark', 'simple'] as const).map((m) => {
                            const active = multiresParams.mode === m;
                            return (
                              <button
                                key={m}
                                type="button"
                                disabled={!canModify}
                                onClick={() =>
                                  onUpdateModifier(selectedObject.id, mod.id, {
                                    params: { ...multiresParams, mode: m },
                                  })
                                }
                                className={`h-8 rounded text-xs font-semibold border transition-colors ${
                                  active
                                    ? 'bg-[#332813] border-[#fbbf24] text-[#fde68a]'
                                    : 'bg-[#101216] border-[#292d38] text-[#9ca3af]'
                                }`}
                              >
                                {m === 'catmull_clark' ? 'Catmull-Clark' : 'Simple'}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {remeshParams && (
                      <div className="space-y-2">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-[#9ca3af]">Tamaño de Vóxel (Resolución de Cuadros)</span>
                            <span className="font-mono-tabular text-[#38bdf8]">{remeshParams.voxelSize.toFixed(3)}</span>
                          </div>
                          <input
                            type="range"
                            disabled={!canModify}
                            min={0.01}
                            max={0.3}
                            step={0.01}
                            value={remeshParams.voxelSize}
                            onChange={(e) =>
                              onUpdateModifier(selectedObject.id, mod.id, {
                                params: { ...remeshParams, voxelSize: parseFloat(e.target.value) },
                              })
                            }
                            className="w-full accent-[#38bdf8]"
                          />
                        </div>
                      </div>
                    )}

                    {/* Diagnostics (Errors / Warnings) */}
                    {diag?.status === 'error' && diag.message && (
                      <div
                        data-testid={
                          diag.code === 'ngons_detected'
                            ? 'subdiv-ngon-warning'
                            : undefined
                        }
                        className="rounded-md bg-[#2a1518] border border-[#ef4444]/60 px-2.5 py-2 space-y-2 text-[11px] text-[#fca5a5] leading-snug"
                      >
                        <div className="flex items-start gap-2">
                          <ShieldAlert className="w-4 h-4 text-[#f87171] shrink-0 mt-0.5" />
                          <span>{diag.message}</span>
                        </div>
                        {diag.code === 'ngons_detected' &&
                          (diag.ngonFaceIds?.length ?? diag.ngonCount) > 0 && (
                            <div className="pt-1 border-t border-[#ef4444]/25 flex items-center justify-between gap-2">
                              <span className="text-[10px] font-medium text-[#fda4af]">
                                {ngonHighlightActive && !ngonHighlightDismissed
                                  ? `${diag.ngonCount} N-gon(s) resaltado(s) en 3D`
                                  : 'Resaltado 3D oculto'}
                              </span>
                              {(onDismissNgonHighlight || onRestoreNgonHighlight) && (
                                <button
                                  type="button"
                                  data-testid="ngon-highlight-toggle-btn"
                                  onClick={() => {
                                    if (ngonHighlightDismissed) {
                                      onRestoreNgonHighlight?.();
                                    } else {
                                      onDismissNgonHighlight?.(mod.id);
                                    }
                                  }}
                                  className="h-6 px-2 rounded bg-[#3b1c22] hover:bg-[#4d242c] border border-[#fb7185]/45 text-[10px] font-semibold text-[#ffe4e6] transition-colors shrink-0"
                                >
                                  {ngonHighlightDismissed
                                    ? 'Resaltar en 3D'
                                    : 'Ocultar aviso'}
                                </button>
                              )}
                            </div>
                          )}
                      </div>
                    )}

                    {diag?.status === 'warning' && diag.message && (
                      <div className="rounded-md bg-[#292114] border border-[#f59e0b]/50 px-2.5 py-2 space-y-2 text-[11px] text-[#fcd34d] leading-snug">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-[#fbbf24] shrink-0 mt-0.5" />
                          <span>{diag.message}</span>
                        </div>
                        {diag.code === 'normals_warning' &&
                          (onRecalculateNormalsOutside || onFlipNormals) && (
                            <div className="flex items-center gap-1.5 pt-0.5">
                              {onRecalculateNormalsOutside && (
                                <button
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onRecalculateNormalsOutside(selectedObject.id)
                                  }
                                  className="flex-1 h-7 px-2 rounded bg-[#3b2a14] hover:bg-[#4f3819] border border-[#f59e0b]/50 text-[10px] font-semibold text-[#fde68a] flex items-center justify-center gap-1 transition-colors"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Recalcular afuera</span>
                                </button>
                              )}
                              {onFlipNormals && (
                                <button
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() =>
                                    onFlipNormals(selectedObject.id)
                                  }
                                  className="h-7 px-2 rounded bg-[#272017] hover:bg-[#382d1e] border border-[#f59e0b]/40 text-[10px] font-semibold text-[#fde68a] transition-colors"
                                >
                                  Invertir
                                </button>
                              )}
                            </div>
                          )}
                      </div>
                    )}

                    {/* Card Footer: Step Counts + Apply */}
                    <div className="pt-1 flex items-center justify-between gap-2 border-t border-[#232733]">
                      <span className="text-[10px] font-mono-tabular text-[#8e95a2]">
                        {diag
                          ? `${diag.vertexCount}v · ${diag.faceCount}c`
                          : 'Vista previa desactivada'}
                      </span>

                      <button
                        type="button"
                        disabled={!canModify || hasBlockingError}
                        onClick={() =>
                          onApplyModifier(selectedObject.id, mod.id)
                        }
                        title={
                          hasBlockingError
                            ? 'Corrige los errores de topología antes de aplicar'
                            : 'Aplicar modificador definitivamente a la malla base'
                        }
                        className="h-7 px-2.5 rounded-md bg-[#222834] hover:bg-[#5ecd6e] hover:text-[#111317] disabled:opacity-40 disabled:hover:bg-[#222834] disabled:hover:text-[#9ca3af] border border-[#343b4a] text-[11px] font-semibold text-[#e4e6eb] flex items-center gap-1 transition-colors"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Aplicar</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

