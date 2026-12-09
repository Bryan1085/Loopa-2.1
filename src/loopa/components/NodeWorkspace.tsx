import React, { forwardRef, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  connectProceduralNodeSockets,
  createDefaultProceduralGraph,
  createProceduralNode,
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

    return (
      <div className="relative flex h-full w-full flex-col overflow-hidden">
        {!activeProceduralObj || !activeProceduralObj.proceduralNodeGraph ? (
          <div
            data-testid="procedural-node-empty-state"
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#121418] p-6 text-center"
          >
            <p className="max-w-sm text-xs text-[#cbd5e1]">
              Este objeto es una malla poligonal directa. Crea un objeto procedural
              para construir geometría mediante nodos en tiempo real.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                aria-label="Agregar primer nodo"
                onClick={() =>
                  onCreateProceduralObject(
                    createDefaultProceduralGraph(),
                    'Geometría Procedural',
                  )
                }
                className="flex h-14 w-14 items-center justify-center rounded-full border border-[#38bdf8]/70 bg-[#15202b] text-[#e0f2fe] shadow-lg hover:border-[#38bdf8] hover:bg-[#1e2f40]"
              >
                <Plus className="h-7 w-7 text-[#38bdf8]" />
              </button>
            </div>
          </div>
        ) : (
          <NodeEditorCanvas
            ref={ref}
            viewKey={activeProceduralObj.id}
            graph={activeProceduralObj.proceduralNodeGraph}
            materials={materials}
            objects={objects}
            screenModifiers={screenModifiers}
            onEffectiveModifiersChange={onEffectiveModifiersChange}
            interactionMode={interactionMode}
            onInteractionModeChange={onInteractionModeChange}
            onSelectionCountChange={onSelectionCountChange}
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
