/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Cpu, Sparkles } from 'lucide-react';
import { ProceduralNodeGraph, createDefaultProceduralGraph } from '../core/nodes/nodeGraphTypes';
import { NodeEditorCanvas } from './NodeEditorCanvas';

interface NodeWorkspaceProps {
  reserveTopLeftCorner?: boolean;
  toolbarVisible: boolean;
  onGraphChange?: (graph: ProceduralNodeGraph) => void;
}

export const NodeWorkspace: React.FC<NodeWorkspaceProps> = ({
  reserveTopLeftCorner = false,
  toolbarVisible,
  onGraphChange,
}) => {
  const [graph, setGraph] = useState<ProceduralNodeGraph>(createDefaultProceduralGraph());

  const handleGraphChange = (nextGraph: ProceduralNodeGraph) => {
    setGraph(nextGraph);
    onGraphChange?.(nextGraph);
  };

  return (
    <div
      data-testid="node-workspace-panel"
      aria-hidden={!toolbarVisible}
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#121418] relative"
    >
      {reserveTopLeftCorner && (
        <div
          aria-hidden="true"
          className="h-12 shrink-0 border-b border-[#272b34] bg-[#16181d]"
        />
      )}
      <NodeEditorCanvas
        graph={graph}
        onChange={handleGraphChange}
        toolbarStart={
          <div className="flex items-center gap-2 px-2">
            <Cpu className="w-4 h-4 text-[#5ecd6e]" />
            <span className="text-xs font-bold text-white">LOOPA Nodes</span>
          </div>
        }
      />
    </div>
  );
};
