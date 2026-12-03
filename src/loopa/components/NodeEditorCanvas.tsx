/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useCallback } from 'react';
import { Plus, Trash2, Copy, Play, Sparkles, Layers, Box, Cpu } from 'lucide-react';
import {
  ProceduralNodeGraph,
  ProceduralNodeItem,
  ProceduralNodeLink,
  ProceduralNodeType,
  ProceduralSocketType,
} from '../core/nodes/nodeGraphTypes';

interface NodeEditorCanvasProps {
  graph: ProceduralNodeGraph;
  onChange: (nextGraph: ProceduralNodeGraph) => void;
  toolbarStart?: React.ReactNode;
  onUndo?: () => void;
  onRedo?: () => void;
}

export const NodeEditorCanvas: React.FC<NodeEditorCanvasProps> = ({
  graph,
  onChange,
  toolbarStart,
  onUndo,
  onRedo,
}) => {
  const [pan, setPan] = useState({ x: 40, y: 40 });
  const [zoom, setZoom] = useState(1.0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<{ nodeId: string; socketId: string; type: ProceduralSocketType } | null>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const isDraggingCanvas = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const draggingNodeId = useRef<string | null>(null);
  const nodeOffset = useRef({ x: 0, y: 0 });

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.node-card') || (e.target as HTMLElement).closest('.socket')) {
      return;
    }
    isDraggingCanvas.current = true;
    dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    setMousePos({ x: e.clientX, y: e.clientY });
    if (isDraggingCanvas.current) {
      setPan({ x: e.clientX - dragStart.current.x, y: e.clientY - dragStart.current.y });
    } else if (draggingNodeId.current) {
      const dx = e.movementX / zoom;
      const dy = e.movementY / zoom;
      const nextNodes = graph.nodes.map((n) => {
        if (n.id === draggingNodeId.current) {
          return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } };
        }
        return n;
      });
      onChange({ ...graph, nodes: nextNodes });
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    isDraggingCanvas.current = false;
    draggingNodeId.current = null;
    if (connecting) {
      setConnecting(null);
    }
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const handleAddNode = (type: ProceduralNodeType, title: string, category: any) => {
    setAddMenuOpen(false);
    const newNode: ProceduralNodeItem = {
      id: `node_${Date.now()}`,
      type,
      title,
      category,
      position: {
        x: (-pan.x + 250) / zoom,
        y: (-pan.y + 200) / zoom,
      },
      inputs: [
        { id: 'geometry', name: 'Geometry', type: 'geometry', isInput: true },
      ],
      outputs: [
        { id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false },
      ],
      params: {},
    };
    onChange({ ...graph, nodes: [...graph.nodes, newNode] });
  };

  const handleDeleteSelected = () => {
    if (!selectedNodeId) return;
    const nextNodes = graph.nodes.filter((n) => n.id !== selectedNodeId);
    const nextLinks = graph.links.filter((l) => l.fromNodeId !== selectedNodeId && l.toNodeId !== selectedNodeId);
    setSelectedNodeId(null);
    onChange({ nodes: nextNodes, links: nextLinks });
  };

  return (
    <div
      ref={canvasRef}
      className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#121418] select-none touch-none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={(e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        setZoom((z) => Math.max(0.4, Math.min(2.2, z * factor)));
      }}
    >
      {/* Top Toolbar */}
      <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-1.5 bg-[#16181d]/95 border border-[#2b2e36] p-1.5 rounded-lg shadow-xl backdrop-blur-sm">
          {toolbarStart}
          <div className="relative">
            <button
              type="button"
              onClick={() => setAddMenuOpen((v) => !v)}
              className="h-8 px-3 rounded bg-[#5ecd6e] hover:bg-[#4bc05b] text-[#111317] font-bold text-xs flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Añadir Nodo</span>
            </button>

            {addMenuOpen && (
              <div className="absolute left-0 mt-2 w-64 rounded-lg bg-[#181a20] border border-[#2f3542] shadow-2xl overflow-hidden divide-y divide-[#222732] z-50">
                <div className="px-3 py-2 text-[10px] font-semibold text-[#8e95a2] uppercase tracking-wider">
                  Nodos Procedurales
                </div>
                <div className="max-h-72 overflow-y-auto cad-scroll">
                  {[
                    { type: 'cube', title: 'Cube', cat: 'geometry' },
                    { type: 'uv_sphere', title: 'UV Sphere', cat: 'geometry' },
                    { type: 'cylinder', title: 'Cylinder', cat: 'geometry' },
                    { type: 'grid', title: 'Grid', cat: 'geometry' },
                    { type: 'transform_geometry', title: 'Transform Geometry', cat: 'transform' },
                    { type: 'set_position', title: 'Set Position', cat: 'transform' },
                    { type: 'join_geometry', title: 'Join Geometry', cat: 'operations' },
                    { type: 'subdivide_mesh', title: 'Subdivide Mesh', cat: 'operations' },
                    { type: 'extrude_mesh', title: 'Extrude Mesh', cat: 'operations' },
                    { type: 'distribute_points_on_faces', title: 'Distribute Points', cat: 'distribution' },
                    { type: 'instance_on_points', title: 'Instance on Points', cat: 'distribution' },
                    { type: 'group_output', title: 'Group Output', cat: 'output' },
                  ].map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => handleAddNode(item.type as ProceduralNodeType, item.title, item.cat)}
                      className="w-full px-3 py-2 text-left hover:bg-[#232936] text-xs text-[#e4e6eb] flex items-center justify-between transition-colors"
                    >
                      <span>{item.title}</span>
                      <span className="text-[9px] font-mono text-[#8e95a2] uppercase">{item.cat}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {selectedNodeId && (
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="h-8 px-2.5 rounded bg-[#2a171b] hover:bg-[#3d1f25] border border-[#ef4444]/40 text-[#fca5a5] text-xs font-semibold flex items-center gap-1 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Eliminar nodo</span>
            </button>
          )}
        </div>
      </div>

      {/* Canvas Transform Wrapper */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {/* SVG Links */}
        <svg className="absolute inset-0 w-[5000px] h-[5000px] pointer-events-none overflow-visible">
          {graph.links.map((link) => {
            const fromNode = graph.nodes.find((n) => n.id === link.fromNodeId);
            const toNode = graph.nodes.find((n) => n.id === link.toNodeId);
            if (!fromNode || !toNode) return null;
            const x1 = fromNode.position.x + 220;
            const y1 = fromNode.position.y + 60;
            const x2 = toNode.position.x;
            const y2 = toNode.position.y + 60;
            const cx1 = x1 + 60;
            const cx2 = x2 - 60;
            return (
              <path
                key={link.id}
                d={`M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="#5ecd6e"
                strokeWidth="3"
                className="transition-colors hover:stroke-[#86efac] cursor-pointer pointer-events-auto"
                onClick={() => {
                  onChange({ ...graph, links: graph.links.filter((l) => l.id !== link.id) });
                }}
              />
            );
          })}
        </svg>

        {/* Nodes */}
        {graph.nodes.map((node) => {
          const isSelected = selectedNodeId === node.id;
          return (
            <div
              key={node.id}
              className={`node-card absolute rounded-xl bg-[#181b22] border shadow-2xl transition-shadow w-56 flex flex-col overflow-hidden pointer-events-auto ${
                isSelected ? 'border-[#5ecd6e] ring-2 ring-[#5ecd6e]/30' : 'border-[#2e3442]'
              }`}
              style={{ transform: `translate(${node.position.x}px, ${node.position.y}px)` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelectedNodeId(node.id);
                draggingNodeId.current = node.id;
              }}
            >
              {/* Node Header */}
              <div className="px-3 py-2 bg-[#202530] border-b border-[#2e3442] flex items-center justify-between cursor-move">
                <span className="text-xs font-bold text-white truncate">{node.title}</span>
                <span className="text-[9px] font-mono text-[#8e95a2] uppercase tracking-wider">{node.category}</span>
              </div>

              {/* Sockets Body */}
              <div className="p-3 space-y-2.5">
                {node.inputs.map((socket) => (
                  <div key={socket.id} className="socket flex items-center gap-2 text-[11px] text-[#cbd5e1]">
                    <button
                      type="button"
                      className="w-3 h-3 rounded-full bg-[#16181d] border-2 border-[#5ecd6e] hover:bg-[#5ecd6e] transition-colors shrink-0"
                      onClick={() => {
                        if (connecting) {
                          if (connecting.nodeId !== node.id) {
                            const newLink = {
                              id: `link_${Date.now()}`,
                              fromNodeId: connecting.nodeId,
                              fromSocketId: connecting.socketId,
                              toNodeId: node.id,
                              toSocketId: socket.id,
                            };
                            onChange({ ...graph, links: [...graph.links, newLink] });
                          }
                          setConnecting(null);
                        } else {
                          setConnecting({ nodeId: node.id, socketId: socket.id, type: socket.type });
                        }
                      }}
                    />
                    <span className="truncate">{socket.name}</span>
                  </div>
                ))}

                {node.outputs.map((socket) => (
                  <div key={socket.id} className="socket flex items-center justify-end gap-2 text-[11px] text-[#cbd5e1]">
                    <span className="truncate">{socket.name}</span>
                    <button
                      type="button"
                      className="w-3 h-3 rounded-full bg-[#16181d] border-2 border-[#38bdf8] hover:bg-[#38bdf8] transition-colors shrink-0"
                      onClick={() => {
                        setConnecting({ nodeId: node.id, socketId: socket.id, type: socket.type });
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
