import React, { forwardRef, useMemo, useState } from 'react';
import { Layers, Plus, Sparkles, Wrench } from 'lucide-react';
import {
  connectProceduralNodeSockets,
  createDefaultProceduralGraph,
  createNoiseDeformDemoProceduralGraph,
  createProceduralNode,
  createSecondDemoProceduralGraph,
  ProceduralNodeGraph,
} from '../core/nodes/nodeGraphTypes';
import type {
  MaterialAsset,
  SceneObjectData,
  TouchModifierState,
} from '../core/project/types';
import {
  NodeEditorCanvas,
  NodeEditorCanvasHandle,
  NodeEditorInteractionMode,
} from './NodeEditorCanvas';
import { NodeCreatorPanel, type NodeCreatorTab } from './NodeCreatorPanel';

export type NodeDemoPresetId = 'demo1' | 'demo2' | 'demo3';

interface NodeWorkspaceProps {
  selectedObject: SceneObjectData | null;
  objects: SceneObjectData[];
  materials: MaterialAsset[];
  screenModifiers?: TouchModifierState;
  onEffectiveModifiersChange?: (modifiers: TouchModifierState) => void;
  interactionMode?: NodeEditorInteractionMode;
  onInteractionModeChange?: (mode: NodeEditorInteractionMode) => void;
  onSelectionCountChange?: (count: number) => void;
  onSelectObject: (objectId: string) => void;
  onCreateProceduralObject: (
    graph?: ProceduralNodeGraph,
    name?: string,
  ) => void;
  onUpdateObjectProceduralGraph: (
    objectId: string,
    graph: ProceduralNodeGraph,
    recordHistory?: boolean,
  ) => void;
  onPushNodeHistory: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

export function getDemoProceduralGraph(
  preset: NodeDemoPresetId,
): ProceduralNodeGraph {
  switch (preset) {
    case 'demo2':
      return createSecondDemoProceduralGraph();
    case 'demo3':
      return createNoiseDeformDemoProceduralGraph();
    case 'demo1':
    default:
      return createDefaultProceduralGraph();
  }
}

export const NodeWorkspace = forwardRef<
  NodeEditorCanvasHandle,
  NodeWorkspaceProps
>(
  (
    {
      selectedObject,
      objects,
      materials,
      screenModifiers,
      onEffectiveModifiersChange,
      interactionMode,
      onInteractionModeChange,
      onSelectionCountChange,
      onSelectObject,
      onCreateProceduralObject,
      onUpdateObjectProceduralGraph,
      onPushNodeHistory,
      onUndo,
      onRedo,
    },
    ref,
  ) => {
    const proceduralObjects = useMemo(
      () =>
        objects.filter(
          (obj) => obj.objectType === 'mesh' && Boolean(obj.proceduralNodeGraph),
        ),
      [objects],
    );

    const activeProceduralObj = useMemo(() => {
      if (
        selectedObject &&
        selectedObject.objectType === 'mesh' &&
        selectedObject.proceduralNodeGraph
      ) {
        return selectedObject;
      }
      return proceduralObjects[0] ?? null;
    }, [proceduralObjects, selectedObject]);

    const [demoLoadCount, setDemoLoadCount] = useState(0);
    const [creatorOpen, setCreatorOpen] = useState(false);
    const [creatorInitialTab, setCreatorInitialTab] =
      useState<NodeCreatorTab>('library');
    const [creatorEditNodeId, setCreatorEditNodeId] = useState<string | null>(
      null,
    );

    const openCreator = (tab: NodeCreatorTab = 'library', editId: string | null = null) => {
      setCreatorEditNodeId(editId);
      setCreatorInitialTab(tab);
      setCreatorOpen(true);
    };

    const applyDemoPreset = (preset: NodeDemoPresetId) => {
      const demoGraph = getDemoProceduralGraph(preset);
      setDemoLoadCount((c) => c + 1);
      if (activeProceduralObj) {
        onUpdateObjectProceduralGraph(activeProceduralObj.id, demoGraph, true);
      } else {
        onCreateProceduralObject(demoGraph, 'Geometría Procedural');
      }
    };

    const handleInsertCustomNode = (nodeType: string) => {
      if (!activeProceduralObj || !activeProceduralObj.proceduralNodeGraph) {
        const customNode = createProceduralNode(nodeType, { x: 160, y: 140 });
        const outputNode = createProceduralNode('group_output', { x: 520, y: 150 });
        const baseGraph: ProceduralNodeGraph = {
          version: 1,
          nodes: [customNode, outputNode],
          links: [],
        };
        const outSocket = customNode.outputs.find((o) => o.type === 'geometry');
        const wired = outSocket
          ? connectProceduralNodeSockets(
              baseGraph,
              customNode.id,
              outSocket.id,
              outputNode.id,
              'geometry',
            ) ?? baseGraph
          : baseGraph;
        onCreateProceduralObject(wired, customNode.title || 'Nodo Personalizado');
        return;
      }

      const cur = activeProceduralObj.proceduralNodeGraph;
      const maxX = cur.nodes.reduce(
        (m, n) => Math.max(m, n.position?.x ?? 0),
        120,
      );
      const avgY =
        cur.nodes.length > 0
          ? Math.round(
              cur.nodes.reduce((sum, n) => sum + (n.position?.y ?? 140), 0) /
                cur.nodes.length,
            )
          : 140;
      const created = createProceduralNode(nodeType, {
        x: Math.min(maxX + 40, 620),
        y: avgY + 120,
      });
      onUpdateObjectProceduralGraph(
        activeProceduralObj.id,
        {
          ...cur,
          nodes: [...cur.nodes, created],
        },
        true,
      );
    };

    const toolbarStart = (
      <div className="flex flex-wrap items-center gap-1.5">
        {proceduralObjects.length > 0 && (
          <label className="flex items-center gap-1 text-[10px]">
            <Layers aria-hidden="true" className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span className="sr-only">Objeto procedural activo</span>
            <select
              aria-label="Objeto procedural activo"
              value={activeProceduralObj?.id ?? ''}
              onChange={(e) => {
                if (e.target.value) onSelectObject(e.target.value);
              }}
              className="h-8 max-w-[148px] rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] font-medium text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
            >
              {proceduralObjects.map((obj) => (
                <option key={obj.id} value={obj.id}>
                  {obj.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="flex items-center gap-1 text-[10px]">
          <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-[#38bdf8]" />
          <span className="sr-only">Cargar plantilla procedural</span>
          <select
            aria-label="Plantillas procedurales"
            defaultValue=""
            onChange={(e) => {
              const val = e.target.value as NodeDemoPresetId;
              if (val) applyDemoPreset(val);
              e.currentTarget.value = '';
            }}
            className="h-8 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] outline-none focus:border-[#38bdf8]"
          >
            <option value="">Plantillas…</option>
            <option value="demo1">Demo 1: Cubo + Subdivisión</option>
            <option value="demo2">Demo 2: Grid + Instancias</option>
            <option value="demo3">Demo 3: Esfera + Ruido</option>
          </select>
        </label>

        <button
          type="button"
          onClick={() =>
            onCreateProceduralObject(
              createDefaultProceduralGraph(),
              'Geometría Procedural',
            )
          }
          title="Crear un nuevo objeto con grafo procedural"
          className="flex h-8 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] font-medium text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
        >
          <Plus className="h-3.5 w-3.5 text-[#38bdf8]" />
          <span className="hidden sm:inline">Nuevo</span>
        </button>

        <button
          type="button"
          data-testid="open-node-creator-btn"
          onClick={() => openCreator('library', null)}
          title="Abrir LOOPA Node Creator para crear, importar o generar nodos con IA"
          className="flex h-8 items-center gap-1 rounded border border-[#14b8a6]/70 bg-[#122624] px-2 text-[10px] font-semibold text-[#99f6e4] hover:border-[#14b8a6] hover:bg-[#173330]"
        >
          <Wrench className="h-3.5 w-3.5 text-[#14b8a6]" />
          <span>Node Creator</span>
        </button>
      </div>
    );

    return (
      <div className="relative h-full w-full overflow-hidden">
        {!activeProceduralObj || !activeProceduralObj.proceduralNodeGraph ? (
          <div
            data-testid="procedural-node-empty-state"
            className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#121418] p-6 text-center"
          >
            <p className="max-w-sm text-xs text-[#cbd5e1]">
              Este objeto es una malla poligonal directa. Crea un objeto procedural
              para construir geometría mediante nodos en tiempo real.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onCreateProceduralObject(
                    createDefaultProceduralGraph(),
                    'Geometría Procedural',
                  )
                }
                className="flex h-9 items-center gap-1.5 rounded-md border border-[#38bdf8]/70 bg-[#15202b] px-3.5 text-xs font-semibold text-[#e0f2fe] hover:border-[#38bdf8] hover:bg-[#1e2f40]"
              >
                <Plus className="h-4 w-4 text-[#38bdf8]" />
                Crear objeto procedural
              </button>
              <button
                type="button"
                onClick={() =>
                  onCreateProceduralObject(
                    createSecondDemoProceduralGraph(),
                    'Instancias Procedurales',
                  )
                }
                className="flex h-9 items-center gap-1.5 rounded-md border border-[#343a46] bg-[#181b22] px-3.5 text-xs font-medium text-[#cbd5e1] hover:border-[#38bdf8]"
              >
                Demo Distribución e Instancias
              </button>
              <button
                type="button"
                data-testid="empty-open-node-creator-btn"
                onClick={() => openCreator('library', null)}
                className="flex h-9 items-center gap-1.5 rounded-md border border-[#14b8a6]/70 bg-[#122624] px-3.5 text-xs font-semibold text-[#99f6e4] hover:border-[#14b8a6]"
              >
                <Wrench className="h-4 w-4 text-[#14b8a6]" />
                LOOPA Node Creator
              </button>
            </div>
          </div>
        ) : (
          <NodeEditorCanvas
            ref={ref}
            viewKey={`${activeProceduralObj.id}:${demoLoadCount}`}
            graph={activeProceduralObj.proceduralNodeGraph}
            materials={materials}
            objects={objects}
            screenModifiers={screenModifiers}
            onEffectiveModifiersChange={onEffectiveModifiersChange}
            interactionMode={interactionMode}
            onInteractionModeChange={onInteractionModeChange}
            onSelectionCountChange={onSelectionCountChange}
            toolbarStart={toolbarStart}
            onOpenCustomNodeCreator={(customId) => openCreator('editor', customId)}
            onBeginEdit={onPushNodeHistory}
            onChange={(nextGraph) =>
              onUpdateObjectProceduralGraph(
                activeProceduralObj.id,
                nextGraph,
                false,
              )
            }
            onUndo={onUndo}
            onRedo={onRedo}
          />
        )}

        {creatorOpen && (
          <NodeCreatorPanel
            initialTab={creatorInitialTab}
            initialEditNodeId={creatorEditNodeId}
            onClose={() => setCreatorOpen(false)}
            onInsertNodeToGraph={handleInsertCustomNode}
          />
        )}
      </div>
    );
  },
);

NodeWorkspace.displayName = 'NodeWorkspace';
