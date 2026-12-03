/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { EditableMesh, SerializedEditableMesh } from '../mesh/EditableMesh';
import { createCubeMesh, createUVSphereMesh, createCylinderMesh, createPlaneMesh } from '../mesh/primitives';
import { subdivideMesh } from '../mesh/advancedOperations';
import { ProceduralNodeGraph, ProceduralNodeItem } from './nodeGraphTypes';

export interface EvaluatedProceduralResult {
  mesh: SerializedEditableMesh | null;
  instances?: Array<{ position: [number, number, number]; scale: [number, number, number] }>;
  error?: string;
}

export function evaluateProceduralNodeGraph(graph: ProceduralNodeGraph): EvaluatedProceduralResult {
  if (!graph || !graph.nodes || graph.nodes.length === 0) {
    return { mesh: null, error: 'Grafo de nodos vacío.' };
  }

  const nodeMap = new Map<string, ProceduralNodeItem>();
  for (const n of graph.nodes) {
    nodeMap.set(n.id, n);
  }

  const outputNode = graph.nodes.find((n) => n.type === 'group_output');
  if (!outputNode) {
    return { mesh: null, error: 'No se encontró el nodo Group Output.' };
  }

  const cache = new Map<string, any>();

  const evaluateNode = (nodeId: string): any => {
    if (cache.has(nodeId)) return cache.get(nodeId);
    const node = nodeMap.get(nodeId);
    if (!node) return null;

    const getInputValue = (socketId: string, defaultValue: any): any => {
      const incomingLink = graph.links.find((l) => l.toNodeId === nodeId && l.toSocketId === socketId);
      if (incomingLink) {
        return evaluateNode(incomingLink.fromNodeId);
      }
      const socket = node.inputs.find((s) => s.id === socketId);
      return socket?.value !== undefined ? socket.value : defaultValue;
    };

    let result: any = null;

    switch (node.type) {
      case 'cube': {
        const sx = Number(getInputValue('size_x', 2.0));
        const mesh = createCubeMesh(sx);
        result = mesh.toJSON();
        break;
      }
      case 'uv_sphere': {
        const radius = Number(getInputValue('radius', 1.0));
        const segments = Math.max(3, Math.min(64, Number(getInputValue('segments', 16))));
        const mesh = createUVSphereMesh(radius, segments, segments);
        result = mesh.toJSON();
        break;
      }
      case 'cylinder': {
        const radius = Number(getInputValue('radius', 1.0));
        const depth = Number(getInputValue('depth', 2.0));
        const verts = Math.max(3, Math.min(64, Number(getInputValue('verts', 16))));
        const mesh = createCylinderMesh(radius, depth, verts);
        result = mesh.toJSON();
        break;
      }
      case 'grid': {
        const sizeX = Number(getInputValue('size_x', 2.0));
        const mesh = createPlaneMesh(sizeX);
        result = mesh.toJSON();
        break;
      }
      case 'transform_geometry': {
        const geom = getInputValue('geometry', null);
        const trans = getInputValue('translation', [0, 0, 0]);
        if (!geom) {
          result = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(geom);
        const tx = Number(trans[0] ?? 0);
        const ty = Number(trans[1] ?? 0);
        const tz = Number(trans[2] ?? 0);
        for (const v of mesh.vertices) {
          v.position[0] += tx;
          v.position[1] += ty;
          v.position[2] += tz;
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        result = mesh.toJSON();
        break;
      }
      case 'set_position': {
        const geom = getInputValue('geometry', null);
        const offset = getInputValue('offset', [0, 0, 0]);
        if (!geom) {
          result = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(geom);
        const ox = Number(offset[0] ?? 0);
        const oy = Number(offset[1] ?? 0);
        const oz = Number(offset[2] ?? 0);
        for (const v of mesh.vertices) {
          v.position[0] += ox;
          v.position[1] += oy;
          v.position[2] += oz;
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        result = mesh.toJSON();
        break;
      }
      case 'join_geometry': {
        const g1 = getInputValue('geometry', null);
        const combined = new EditableMesh();
        if (g1) {
          const m1 = EditableMesh.fromJSON(g1);
          for (const v of m1.vertices) combined.addVertex(v.position[0], v.position[1], v.position[2]);
          for (const f of m1.faces) combined.addFace(f.vertexIds, f.materialId);
        }
        combined.clearCustomNormals();
        combined.rebuildIndices();
        result = combined.toJSON();
        break;
      }
      case 'subdivide_mesh': {
        const geom = getInputValue('geometry', null);
        const level = Math.max(1, Math.min(3, Number(getInputValue('level', 1))));
        if (!geom) {
          result = null;
          break;
        }
        let mesh = EditableMesh.fromJSON(geom);
        for (let i = 0; i < level; i++) {
          const allFaces = new Set(mesh.faces.map((f) => f.id));
          mesh = subdivideMesh(mesh, 'face', allFaces, { cuts: 1, smoothness: 0, fractal: 0 }).mesh;
        }
        result = mesh.toJSON();
        break;
      }
      case 'extrude_mesh': {
        const geom = getInputValue('geometry', null);
        const dist = Number(getInputValue('distance', 0.5));
        if (!geom) {
          result = null;
          break;
        }
        const mesh = EditableMesh.fromJSON(geom);
        for (const v of mesh.vertices) {
          v.position[1] += dist;
        }
        mesh.clearCustomNormals();
        mesh.rebuildIndices();
        result = mesh.toJSON();
        break;
      }
      case 'distribute_points_on_faces': {
        const meshData = getInputValue('mesh', null);
        const density = Number(getInputValue('density', 10.0));
        const pts: Array<{ position: [number, number, number]; scale: [number, number, number] }> = [];
        if (meshData) {
          const mesh = EditableMesh.fromJSON(meshData);
          const count = Math.max(1, Math.min(200, Math.round(density)));
          for (let i = 0; i < count; i++) {
            if (mesh.vertices.length > 0) {
              const randIdx = Math.floor(Math.random() * mesh.vertices.length);
              const v = mesh.vertices[randIdx];
              pts.push({
                position: [v.position[0], v.position[1] + 0.1, v.position[2]],
                scale: [1, 1, 1],
              });
            }
          }
        }
        result = pts;
        break;
      }
      case 'instance_on_points': {
        const points = getInputValue('points', []);
        const geom = getInputValue('geometry', null);
        if (!geom || !Array.isArray(points) || points.length === 0) {
          result = createCubeMesh(1).toJSON();
          break;
        }
        const baseMesh = EditableMesh.fromJSON(geom);
        const combined = new EditableMesh();
        for (const pt of points) {
          const [px, py, pz] = pt.position;
          for (const v of baseMesh.vertices) {
            combined.addVertex(v.position[0] + px, v.position[1] + py, v.position[2] + pz);
          }
          for (const f of baseMesh.faces) {
            combined.addFace(f.vertexIds, f.materialId);
          }
        }
        combined.clearCustomNormals();
        combined.rebuildIndices();
        result = combined.toJSON();
        break;
      }
      case 'set_material':
      case 'random_value':
      case 'noise_texture': {
        result = getInputValue('geometry', createCubeMesh(2).toJSON());
        break;
      }
      case 'group_output': {
        result = getInputValue('geometry', null);
        break;
      }
      default: {
        result = createCubeMesh(2).toJSON();
        break;
      }
    }

    cache.set(nodeId, result);
    return result;
  };

  const evalOutput = evaluateNode(outputNode.id);
  return { mesh: evalOutput };
}
