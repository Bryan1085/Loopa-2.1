/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ProceduralSocketType = 'geometry' | 'vector' | 'float' | 'integer' | 'boolean' | 'material' | 'color';

export interface ProceduralNodeSocket {
  id: string;
  name: string;
  type: ProceduralSocketType;
  isInput: boolean;
  value?: unknown;
}

export type ProceduralNodeType =
  | 'cube'
  | 'uv_sphere'
  | 'cylinder'
  | 'grid'
  | 'transform_geometry'
  | 'set_position'
  | 'join_geometry'
  | 'subdivide_mesh'
  | 'extrude_mesh'
  | 'instance_on_points'
  | 'distribute_points_on_faces'
  | 'set_material'
  | 'random_value'
  | 'noise_texture'
  | 'group_output';

export interface ProceduralNodeItem {
  id: string;
  type: ProceduralNodeType;
  title: string;
  category: 'geometry' | 'transform' | 'operations' | 'distribution' | 'deformation' | 'output';
  position: { x: number; y: number };
  inputs: ProceduralNodeSocket[];
  outputs: ProceduralNodeSocket[];
  params: Record<string, unknown>;
  expanded?: boolean;
}

export interface ProceduralNodeLink {
  id: string;
  fromNodeId: string;
  fromSocketId: string;
  toNodeId: string;
  toSocketId: string;
}

export interface ProceduralNodeGraph {
  nodes: ProceduralNodeItem[];
  links: ProceduralNodeLink[];
}

export function createDefaultProceduralGraph(): ProceduralNodeGraph {
  const cubeId = 'node_cube_1';
  const transformId = 'node_transform_1';
  const subdivId = 'node_subdiv_1';
  const outputId = 'node_output_1';

  return {
    nodes: [
      {
        id: cubeId,
        type: 'cube',
        title: 'Cube',
        category: 'geometry',
        position: { x: 80, y: 120 },
        inputs: [
          { id: 'size_x', name: 'Size X', type: 'float', isInput: true, value: 2.0 },
          { id: 'size_y', name: 'Size Y', type: 'float', isInput: true, value: 2.0 },
          { id: 'size_z', name: 'Size Z', type: 'float', isInput: true, value: 2.0 },
        ],
        outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false }],
        params: { sizeX: 2.0, sizeY: 2.0, sizeZ: 2.0 },
      },
      {
        id: transformId,
        type: 'transform_geometry',
        title: 'Transform Geometry',
        category: 'transform',
        position: { x: 380, y: 120 },
        inputs: [
          { id: 'geometry', name: 'Geometry', type: 'geometry', isInput: true },
          { id: 'translation', name: 'Translation', type: 'vector', isInput: true, value: [0, 0, 0] },
          { id: 'rotation', name: 'Rotation', type: 'vector', isInput: true, value: [0, 0, 0] },
          { id: 'scale', name: 'Scale', type: 'vector', isInput: true, value: [1, 1, 1] },
        ],
        outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false }],
        params: { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 },
      },
      {
        id: subdivId,
        type: 'subdivide_mesh',
        title: 'Subdivide Mesh',
        category: 'operations',
        position: { x: 680, y: 120 },
        inputs: [
          { id: 'geometry', name: 'Geometry', type: 'geometry', isInput: true },
          { id: 'level', name: 'Level', type: 'integer', isInput: true, value: 1 },
        ],
        outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false }],
        params: { level: 1 },
      },
      {
        id: outputId,
        type: 'group_output',
        title: 'Group Output',
        category: 'output',
        position: { x: 980, y: 120 },
        inputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: true }],
        outputs: [],
        params: {},
      },
    ],
    links: [
      { id: 'link_1', fromNodeId: cubeId, fromSocketId: 'geometry', toNodeId: transformId, toSocketId: 'geometry' },
      { id: 'link_2', fromNodeId: transformId, fromSocketId: 'geometry', toNodeId: subdivId, toSocketId: 'geometry' },
      { id: 'link_3', fromNodeId: subdivId, fromSocketId: 'geometry', toNodeId: outputId, toSocketId: 'geometry' },
    ],
  };
}

export function createSecondDemoProceduralGraph(): ProceduralNodeGraph {
  const gridId = 'node_grid_1';
  const distribId = 'node_distrib_1';
  const sphereId = 'node_sphere_1';
  const instanceId = 'node_instance_1';
  const outputId = 'node_output_1';

  return {
    nodes: [
      {
        id: gridId,
        type: 'grid',
        title: 'Grid',
        category: 'geometry',
        position: { x: 60, y: 80 },
        inputs: [
          { id: 'size_x', name: 'Size X', type: 'float', isInput: true, value: 5.0 },
          { id: 'size_y', name: 'Size Y', type: 'float', isInput: true, value: 5.0 },
          { id: 'verts_x', name: 'Verts X', type: 'integer', isInput: true, value: 10 },
          { id: 'verts_y', name: 'Verts Y', type: 'integer', isInput: true, value: 10 },
        ],
        outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false }],
        params: { sizeX: 5.0, sizeY: 5.0, vertsX: 10, vertsY: 10 },
      },
      {
        id: distribId,
        type: 'distribute_points_on_faces',
        title: 'Distribute Points on Faces',
        category: 'distribution',
        position: { x: 360, y: 80 },
        inputs: [
          { id: 'mesh', name: 'Mesh', type: 'geometry', isInput: true },
          { id: 'density', name: 'Density', type: 'float', isInput: true, value: 25.0 },
        ],
        outputs: [{ id: 'points', name: 'Points', type: 'geometry', isInput: false }],
        params: { density: 25.0 },
      },
      {
        id: sphereId,
        type: 'uv_sphere',
        title: 'UV Sphere',
        category: 'geometry',
        position: { x: 360, y: 320 },
        inputs: [
          { id: 'radius', name: 'Radius', type: 'float', isInput: true, value: 0.2 },
          { id: 'segments', name: 'Segments', type: 'integer', isInput: true, value: 16 },
        ],
        outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false }],
        params: { radius: 0.2, segments: 16 },
      },
      {
        id: instanceId,
        type: 'instance_on_points',
        title: 'Instance on Points',
        category: 'distribution',
        position: { x: 680, y: 180 },
        inputs: [
          { id: 'points', name: 'Points', type: 'geometry', isInput: true },
          { id: 'geometry', name: 'Geometry', type: 'geometry', isInput: true },
        ],
        outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: false }],
        params: {},
      },
      {
        id: outputId,
        type: 'group_output',
        title: 'Group Output',
        category: 'output',
        position: { x: 980, y: 180 },
        inputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry', isInput: true }],
        outputs: [],
        params: {},
      },
    ],
    links: [
      { id: 'l_grid', fromNodeId: gridId, fromSocketId: 'geometry', toNodeId: distribId, toSocketId: 'mesh' },
      { id: 'l_distrib', fromNodeId: distribId, fromSocketId: 'points', toNodeId: instanceId, toSocketId: 'points' },
      { id: 'l_sphere', fromNodeId: sphereId, fromSocketId: 'geometry', toNodeId: instanceId, toSocketId: 'geometry' },
      { id: 'l_out', fromNodeId: instanceId, fromSocketId: 'geometry', toNodeId: outputId, toSocketId: 'geometry' },
    ],
  };
}
