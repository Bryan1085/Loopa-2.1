/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  connectProceduralNodeSockets,
  createDefaultProceduralGraph,
  createNoiseDeformDemoProceduralGraph,
  createProceduralNode,
  createSecondDemoProceduralGraph,
  getProceduralNodeDefinitionForNode,
  ProceduralNodeGraph,
  validateProceduralNodeGraph,
} from './nodeGraphTypes';
import { evaluateMathOperationValue, evaluateProceduralNodeGraph } from './evaluateNodeGraph';
import { realizeProceduralInstanceBatches } from './instanceUtils';
import { normalizeProjectHierarchy } from '../project/hierarchy';
import { EditableMesh } from '../mesh/EditableMesh';
import { createCubeMesh } from '../mesh/primitives';
import type { SceneObjectData } from '../project/types';

function wire(
  graph: ProceduralNodeGraph,
  fromId: string,
  fromSocket: string,
  toId: string,
  toSocket: string,
): ProceduralNodeGraph {
  const connected = connectProceduralNodeSockets(
    graph,
    fromId,
    fromSocket,
    toId,
    toSocket,
  );
  if (!connected) {
    throw new Error(`Failed to wire ${fromId}:${fromSocket} -> ${toId}:${toSocket}`);
  }
  return connected;
}

describe('LOOPA Nodes procedural engine & graph validation', () => {
  it('evaluates the default procedural graph (Cube -> Transform -> Subdivide -> Output)', () => {
    const graph = createDefaultProceduralGraph();
    const res = evaluateProceduralNodeGraph(graph);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.mesh).not.toBeNull();
    // 1x subdivision of 6 quad faces yields 24 quad faces and 26 vertices
    expect(res.faceCount).toBe(24);
    expect(res.vertexCount).toBe(26);
  });

  it('generates subdivided Cube, UV Sphere, open/capped Cylinder, and Z-up Grid', () => {
    // Subdivided cube (3x3x3 -> 4 quads per face = 24 quads)
    const cube = createProceduralNode('cube', { x: 0, y: 0 }, 'c1');
    cube.params = {
      size_x: 3,
      size_y: 2,
      size_z: 4,
      vertices_x: 3,
      vertices_y: 3,
      vertices_z: 3,
    };
    const out1 = createProceduralNode('group_output', { x: 200, y: 0 }, 'o1');
    const g1 = wire({ nodes: [cube, out1], links: [] }, 'c1', 'geometry', 'o1', 'geometry');
    const r1 = evaluateProceduralNodeGraph(g1);
    expect(r1.ok).toBe(true);
    expect(r1.faceCount).toBe(24);
    const xs = r1.mesh!.vertices.map((v) => v.position[0]);
    const zs = r1.mesh!.vertices.map((v) => v.position[2]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3, 4);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(4, 4);

    // UV Sphere
    const sphere = createProceduralNode('uv_sphere', { x: 0, y: 0 }, 's1');
    sphere.params = { radius: 2, segments: 12, rings: 8 };
    const out2 = createProceduralNode('group_output', { x: 200, y: 0 }, 'o2');
    const g2 = wire({ nodes: [sphere, out2], links: [] }, 's1', 'geometry', 'o2', 'geometry');
    const r2 = evaluateProceduralNodeGraph(g2);
    expect(r2.ok).toBe(true);
    expect(r2.vertexCount).toBeGreaterThan(20);
    const maxR = Math.max(...r2.mesh!.vertices.map((v) => Math.hypot(...v.position)));
    expect(maxR).toBeCloseTo(2, 3);

    // Cylinder open vs capped
    const cylCap = createProceduralNode('cylinder', { x: 0, y: 0 }, 'cy1');
    cylCap.params = { radius: 1, depth: 3, verts: 8, fill_caps: true };
    const out3 = createProceduralNode('group_output', { x: 200, y: 0 }, 'o3');
    const rCap = evaluateProceduralNodeGraph(
      wire({ nodes: [cylCap, out3], links: [] }, 'cy1', 'geometry', 'o3', 'geometry'),
    );
    expect(rCap.ok).toBe(true);
    expect(rCap.faceCount).toBe(10); // 8 sides + 2 caps

    const cylOpen = createProceduralNode('cylinder', { x: 0, y: 0 }, 'cy2');
    cylOpen.params = { radius: 1, depth: 3, verts: 8, fill_caps: false };
    const rOpen = evaluateProceduralNodeGraph(
      wire({ nodes: [cylOpen, out3], links: [] }, 'cy2', 'geometry', 'o3', 'geometry'),
    );
    expect(rOpen.ok).toBe(true);
    expect(rOpen.faceCount).toBe(8);

    // Z-up Grid (5x4 vertices -> 4*3 = 12 quads on Z=0 plane)
    const grid = createProceduralNode('grid', { x: 0, y: 0 }, 'gr1');
    grid.params = { size_x: 4, size_y: 6, verts_x: 5, verts_y: 4 };
    const rGrid = evaluateProceduralNodeGraph(
      wire({ nodes: [grid, out3], links: [] }, 'gr1', 'geometry', 'o3', 'geometry'),
    );
    expect(rGrid.ok).toBe(true);
    expect(rGrid.vertexCount).toBe(20);
    expect(rGrid.faceCount).toBe(12);
    expect(rGrid.mesh!.vertices.every((v) => Math.abs(v.position[2]) < 1e-6)).toBe(true);
  });

  it('supports Transform Geometry, Extrude Mesh, and multi-input Join Geometry with unique IDs', () => {
    const cube = createProceduralNode('cube', { x: 0, y: 0 }, 'c1');
    const cyl = createProceduralNode('cylinder', { x: 0, y: 120 }, 'cy1');
    cyl.params = { radius: 0.5, depth: 2, verts: 8, fill_caps: true };
    const tr = createProceduralNode('transform_geometry', { x: 180, y: 120 }, 'tr1');
    tr.params = { translation: [3, 0, 1], rotation: [0, 0, 45], scale: [1, 1, 2] };
    const extrude = createProceduralNode('extrude_mesh', { x: 180, y: 0 }, 'ex1');
    extrude.params = { distance: 0.5, individual: true };
    const join = createProceduralNode('join_geometry', { x: 360, y: 60 }, 'j1');
    const out = createProceduralNode('group_output', { x: 540, y: 60 }, 'o1');

    let g: ProceduralNodeGraph = { nodes: [cube, cyl, tr, extrude, join, out], links: [] };
    g = wire(g, 'c1', 'geometry', 'ex1', 'geometry');
    g = wire(g, 'cy1', 'geometry', 'tr1', 'geometry');
    g = wire(g, 'ex1', 'geometry', 'j1', 'geometry');
    g = wire(g, 'tr1', 'geometry', 'j1', 'geometry');
    g = wire(g, 'j1', 'geometry', 'o1', 'geometry');

    const res = evaluateProceduralNodeGraph(g);
    expect(res.ok).toBe(true);
    expect(res.faceCount).toBeGreaterThan(6 + 10);
    // Ensure combined mesh has unique vertex/face/edge IDs and valid topology
    const editable = EditableMesh.fromJSON(res.mesh!);
    expect(new Set(res.mesh!.vertices.map((v) => v.id)).size).toBe(
      res.mesh!.vertices.length,
    );
    expect(new Set(res.mesh!.faces.map((f) => f.id)).size).toBe(
      res.mesh!.faces.length,
    );
    expect(editable.vertices.length).toBe(res.mesh!.vertices.length);
    expect(editable.faces.length).toBe(res.mesh!.faces.length);
    const maxZ = Math.max(...res.mesh!.vertices.map((v) => v.position[2]));
    expect(maxZ).toBeGreaterThan(2.5);
  });

  it('deforms vertices per-vertex with Noise Texture and Random Value into Set Position', () => {
    const noiseGraph = createNoiseDeformDemoProceduralGraph();
    const resNoise = evaluateProceduralNodeGraph(noiseGraph);
    expect(resNoise.ok).toBe(true);
    expect(resNoise.mesh).not.toBeNull();
    // Radii should vary across vertices due to per-vertex fractal noise field
    const radii = resNoise.mesh!.vertices.map((v) => Math.hypot(...v.position));
    const minR = Math.min(...radii);
    const maxR = Math.max(...radii);
    expect(maxR - minR).toBeGreaterThan(0.05);

    // Random Value driving Set Position offset
    const grid = createProceduralNode('grid', { x: 0, y: 0 }, 'g1');
    grid.params = { size_x: 4, size_y: 4, verts_x: 5, verts_y: 5 };
    const rand = createProceduralNode('random_value', { x: 0, y: 150 }, 'rv1');
    rand.params = { min: 0.1, max: 1.5, seed: 42 };
    const setPos = createProceduralNode('set_position', { x: 200, y: 60 }, 'sp1');
    const out = createProceduralNode('group_output', { x: 400, y: 60 }, 'o1');
    let g: ProceduralNodeGraph = { nodes: [grid, rand, setPos, out], links: [] };
    g = wire(g, 'g1', 'geometry', 'sp1', 'geometry');
    g = wire(g, 'rv1', 'vector', 'sp1', 'offset');
    g = wire(g, 'sp1', 'geometry', 'o1', 'geometry');

    const resRand = evaluateProceduralNodeGraph(g);
    expect(resRand.ok).toBe(true);
    const zs = resRand.mesh!.vertices.map((v) => v.position[2]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.1);
  });

  it('distributes points on faces and instances geometry with Set Material', () => {
    const demo2 = createSecondDemoProceduralGraph();
    const matNode = createProceduralNode('set_material', { x: 860, y: 160 }, 'mat_1');
    matNode.params = { material: 'mat_custom_cyan' };
    const output = demo2.nodes.find((n) => n.type === 'group_output')!;
    const inst = demo2.nodes.find((n) => n.type === 'instance_on_points')!;
    let g: ProceduralNodeGraph = {
      nodes: [...demo2.nodes, matNode],
      links: demo2.links.filter((l) => l.toNodeId !== output.id),
    };
    g = wire(g, inst.id, 'geometry', matNode.id, 'geometry');
    g = wire(g, matNode.id, 'geometry', output.id, 'geometry');

    const res = evaluateProceduralNodeGraph(g);
    expect(res.ok).toBe(true);
    expect(res.instances?.length).toBeGreaterThan(0);
    expect(res.materialId).toBe('mat_custom_cyan');
    expect(res.faceCount).toBeGreaterThan(50);
    expect(res.mesh!.faces.every((f) => f.materialId === 'mat_custom_cyan')).toBe(true);
  });

  it('rejects cycles and missing Group Output in validation', () => {
    const tr = createProceduralNode('transform_geometry', { x: 0, y: 0 }, 't1');
    const sub = createProceduralNode('subdivide_mesh', { x: 200, y: 0 }, 's1');
    const gNoCycle = wire({ nodes: [tr, sub], links: [] }, 't1', 'geometry', 's1', 'geometry');
    // Attempting to close a cycle returns null
    expect(connectProceduralNodeSockets(gNoCycle, 's1', 'geometry', 't1', 'geometry')).toBeNull();
    // Missing group_output fails validation and evaluation
    const errs = validateProceduralNodeGraph(gNoCycle);
    expect(errs.length).toBeGreaterThan(0);
    const evalRes = evaluateProceduralNodeGraph(gNoCycle);
    expect(evalRes.ok).toBe(false);
    expect(evalRes.mesh).toBeNull();
  });

  it('preserves proceduralNodeGraph through normalizeProjectHierarchy round-trip', () => {
    const graph = createDefaultProceduralGraph();
    const res = evaluateProceduralNodeGraph(graph);
    const normalized = normalizeProjectHierarchy({
      id: 'proj_1',
      name: 'Procedural Test',
      createdAt: 1,
      updatedAt: 1,
      activeSceneId: 'scene_1',
      scenes: [
        {
          id: 'scene_1',
          name: 'Scene',
          activeCollectionId: 'col_1',
          collections: [{ id: 'col_1', name: 'Collection', parentId: null, expanded: true }],
          objects: [
            {
              id: 'obj_proc_1',
              name: 'Cubo Procedural',
              objectType: 'mesh',
              primitiveType: 'cube',
              collectionId: 'col_1',
              mesh: res.mesh!,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              visible: true,
              locked: false,
              shading: 'flat',
              modifiers: [],
              proceduralNodeGraph: graph,
            },
          ],
        },
      ],
    });
    const obj = normalized.scenes![0].objects[0];
    expect(obj.proceduralNodeGraph).toBeDefined();
    expect(obj.proceduralNodeGraph!.nodes.length).toBe(graph.nodes.length);
    expect(obj.proceduralNodeGraph!.links.length).toBe(graph.links.length);
  });

  it('supports Set Position and Transform Geometry directly on PointCloud payloads before Instance on Points', () => {
    const grid = createProceduralNode('grid', { x: 0, y: 0 }, 'g1');
    grid.params = { size_x: 4, size_y: 4, verts_x: 4, verts_y: 4 };
    const dist = createProceduralNode('distribute_points_on_faces', { x: 180, y: 0 }, 'd1');
    dist.params = { density: 10, seed: 5, alignToNormal: true };
    const noise = createProceduralNode('noise_texture', { x: 180, y: 180 }, 'n1');
    noise.params = { scale: 2.0, detail: 2, roughness: 0.5, distortion: 0, amplitude: 0.8 };
    const setPos = createProceduralNode('set_position', { x: 360, y: 0 }, 'sp1');
    const tr = createProceduralNode('transform_geometry', { x: 540, y: 0 }, 'tr1');
    tr.params = { translation: [0, 0, 5], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const cube = createProceduralNode('cube', { x: 540, y: 180 }, 'c1');
    cube.params = { size_x: 0.2, size_y: 0.2, size_z: 0.2, vertices_x: 2, vertices_y: 2, vertices_z: 2 };
    const inst = createProceduralNode('instance_on_points', { x: 720, y: 0 }, 'i1');
    const out = createProceduralNode('group_output', { x: 900, y: 0 }, 'o1');

    let g: ProceduralNodeGraph = {
      nodes: [grid, dist, noise, setPos, tr, cube, inst, out],
      links: [],
    };
    g = wire(g, 'g1', 'geometry', 'd1', 'mesh');
    g = wire(g, 'd1', 'points', 'sp1', 'geometry');
    g = wire(g, 'n1', 'vector', 'sp1', 'offset');
    g = wire(g, 'sp1', 'geometry', 'tr1', 'geometry');
    g = wire(g, 'tr1', 'geometry', 'i1', 'points');
    g = wire(g, 'c1', 'geometry', 'i1', 'geometry');
    g = wire(g, 'i1', 'geometry', 'o1', 'geometry');

    const res = evaluateProceduralNodeGraph(g);
    expect(res.ok).toBe(true);
    expect(res.instances?.length).toBe(10);
    // Point cloud was translated +5 in Z before instancing; combined with noise offset all instances sit around Z >= 3.5
    const minZ = Math.min(...res.mesh!.vertices.map((v) => v.position[2]));
    expect(minZ).toBeGreaterThan(3.5);
  });

  it('rounds Random Value vector outputs in integer mode and decorrelates instance rotation vs scale', () => {
    const grid = createProceduralNode('grid', { x: 0, y: 0 }, 'g1');
    grid.params = { size_x: 4, size_y: 4, verts_x: 4, verts_y: 4 };
    const dist = createProceduralNode('distribute_points_on_faces', { x: 180, y: 0 }, 'd1');
    dist.params = { density: 8, seed: 3, alignToNormal: false };
    const rvInt = createProceduralNode('random_value', { x: 180, y: 180 }, 'rv1');
    rvInt.params = { dataType: 'integer', min: 1, max: 4, seed: 7 };
    const cube = createProceduralNode('cube', { x: 180, y: 340 }, 'c1');
    cube.params = { size_x: 1, size_y: 1, size_z: 1, vertices_x: 2, vertices_y: 2, vertices_z: 2 };
    const inst = createProceduralNode('instance_on_points', { x: 420, y: 0 }, 'i1');
    const out = createProceduralNode('group_output', { x: 640, y: 0 }, 'o1');

    let g: ProceduralNodeGraph = { nodes: [grid, dist, rvInt, cube, inst, out], links: [] };
    g = wire(g, 'g1', 'geometry', 'd1', 'mesh');
    g = wire(g, 'd1', 'points', 'i1', 'points');
    g = wire(g, 'c1', 'geometry', 'i1', 'geometry');
    g = wire(g, 'rv1', 'vector', 'i1', 'rotation');
    g = wire(g, 'rv1', 'vector', 'i1', 'scale');
    g = wire(g, 'i1', 'geometry', 'o1', 'geometry');

    const res = evaluateProceduralNodeGraph(g);
    expect(res.ok).toBe(true);
    expect(res.instances?.length).toBe(8);
    for (const instance of res.instances!) {
      // Both rotation and scale vectors must be exact integers in [1, 4] and not identical across axes/sockets
      for (const component of [...instance.rotation, ...instance.scale]) {
        expect(Number.isInteger(component)).toBe(true);
        expect(component).toBeGreaterThanOrEqual(1);
        expect(component).toBeLessThanOrEqual(4);
      }
    }
    const anyDifferent = res.instances!.some(
      (i) => i.rotation[0] !== i.scale[0] || i.rotation[1] !== i.scale[1] || i.rotation[2] !== i.scale[2],
    );
    expect(anyDifferent).toBe(true);
  });

  it('returns null mesh and explicit diagnostic when Group Output is disconnected', () => {
    const cube = createProceduralNode('cube', { x: 0, y: 0 }, 'c1');
    const out = createProceduralNode('group_output', { x: 240, y: 0 }, 'o1');
    const res = evaluateProceduralNodeGraph({ nodes: [cube, out], links: [] });
    expect(res.ok).toBe(false);
    expect(res.mesh).toBeNull();
    expect(res.vertexCount).toBe(0);
    expect(res.faceCount).toBe(0);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('evaluates Separate XYZ from Object Info location and default vectors into Math and Cube sizes', () => {
    const refObj: SceneObjectData = {
      id: 'ref_obj_1',
      name: 'Reference',
      objectType: 'mesh',
      primitiveType: 'cube',
      collectionId: 'col_1',
      mesh: createCubeMesh(2).toJSON(),
      transform: { position: [3, 4, 5], rotation: [0, 0, 0], scale: [1, 1, 1] },
      visible: true,
      locked: false,
      shading: 'flat',
      modifiers: [],
    };

    const objInfo = createProceduralNode('object_info', { x: 0, y: 0 }, 'oi1');
    objInfo.params = { targetObjectId: 'ref_obj_1', as_instance: false };
    const sep = createProceduralNode('separate_xyz', { x: 200, y: 0 }, 'sep1');
    const mathNode = createProceduralNode('math', { x: 400, y: 0 }, 'm1');
    mathNode.params = { operation: 'multiply', a: 0, b: 2 };
    const prim = createProceduralNode('primitive_generator', { x: 600, y: 0 }, 'p1');
    prim.params = {
      primitive: 'cube',
      size_x: 1,
      size_y: 1,
      size_z: 1,
      vertices_x: 2,
      vertices_y: 2,
      vertices_z: 2,
    };
    const out = createProceduralNode('group_output', { x: 820, y: 0 }, 'o1');

    let g: ProceduralNodeGraph = { nodes: [objInfo, sep, mathNode, prim, out], links: [] };
    g = wire(g, 'oi1', 'location', 'sep1', 'vector');
    g = wire(g, 'sep1', 'x', 'm1', 'a'); // 3 * 2 = 6
    g = wire(g, 'm1', 'value', 'p1', 'size_x');
    g = wire(g, 'sep1', 'y', 'p1', 'size_y'); // 4
    g = wire(g, 'sep1', 'z', 'p1', 'size_z'); // 5
    g = wire(g, 'p1', 'geometry', 'o1', 'geometry');

    const res = evaluateProceduralNodeGraph(g, [], [refObj]);
    expect(res.ok).toBe(true);
    const xs = res.mesh!.vertices.map((v) => v.position[0]);
    const ys = res.mesh!.vertices.map((v) => v.position[1]);
    const zs = res.mesh!.vertices.map((v) => v.position[2]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(6, 4);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(4, 4);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(5, 4);

    // Unconnected Separate XYZ uses its default vector
    const sepDefault = createProceduralNode('separate_xyz', { x: 0, y: 0 }, 'sepd');
    sepDefault.params = { vector: [2.5, 1.5, 3.5] };
    const cube2 = createProceduralNode('cube', { x: 200, y: 0 }, 'c2');
    const out2 = createProceduralNode('group_output', { x: 400, y: 0 }, 'o2');
    let gDef: ProceduralNodeGraph = { nodes: [sepDefault, cube2, out2], links: [] };
    gDef = wire(gDef, 'sepd', 'z', 'c2', 'size_z');
    gDef = wire(gDef, 'c2', 'geometry', 'o2', 'geometry');
    const resDef = evaluateProceduralNodeGraph(gDef);
    expect(resDef.ok).toBe(true);
    const zs2 = resDef.mesh!.vertices.map((v) => v.position[2]);
    expect(Math.max(...zs2) - Math.min(...zs2)).toBeCloseTo(3.5, 4);
  });

  it('evaluates all Math operations safely with dynamic sockets and field propagation', () => {
    // Dynamic socket definitions
    const mathAdd = createProceduralNode('math', { x: 0, y: 0 }, 'm_dyn');
    expect(getProceduralNodeDefinitionForNode(mathAdd).inputs.map((i) => i.id)).toEqual(['a', 'b']);

    mathAdd.params = { operation: 'sqrt', a: 9 };
    expect(getProceduralNodeDefinitionForNode(mathAdd).inputs.map((i) => i.id)).toEqual(['a']);

    mathAdd.params = { operation: 'clamp', a: 5, min: 0, max: 2 };
    expect(getProceduralNodeDefinitionForNode(mathAdd).inputs.map((i) => i.id)).toEqual([
      'a',
      'min',
      'max',
    ]);

    mathAdd.params = { operation: 'compare', a: 1, b: 1.05, epsilon: 0.1 };
    const cmpDef = getProceduralNodeDefinitionForNode(mathAdd);
    expect(cmpDef.inputs.map((i) => i.id)).toEqual(['a', 'b', 'epsilon']);
    expect(cmpDef.outputs[0].type).toBe('boolean');

    // Core arithmetic & advanced math verification
    expect(evaluateMathOperationValue('add', 2, 3, 0, 1, 0.001, 0.5)).toBe(5);
    expect(evaluateMathOperationValue('subtract', 7, 4, 0, 1, 0.001, 0.5)).toBe(3);
    expect(evaluateMathOperationValue('multiply', 3, 4, 0, 1, 0.001, 0.5)).toBe(12);
    expect(evaluateMathOperationValue('divide', 10, 2, 0, 1, 0.001, 0.5)).toBe(5);
    expect(evaluateMathOperationValue('divide', 10, 0, 0, 1, 0.001, 0.5)).toBe(0);
    expect(evaluateMathOperationValue('power', 2, 5, 0, 1, 0.001, 0.5)).toBe(32);
    expect(evaluateMathOperationValue('modulo', 10, 3, 0, 1, 0.001, 0.5)).toBe(1);
    expect(evaluateMathOperationValue('modulo', 10, 0, 0, 1, 0.001, 0.5)).toBe(0);
    expect(evaluateMathOperationValue('minimum', 3, -2, 0, 1, 0.001, 0.5)).toBe(-2);
    expect(evaluateMathOperationValue('maximum', 3, -2, 0, 1, 0.001, 0.5)).toBe(3);
    expect(evaluateMathOperationValue('sqrt', 16, 0, 0, 1, 0.001, 0.5)).toBe(4);
    expect(evaluateMathOperationValue('sqrt', -9, 0, 0, 1, 0.001, 0.5)).toBe(0);
    expect(evaluateMathOperationValue('abs', -4.5, 0, 0, 1, 0.001, 0.5)).toBe(4.5);
    expect(evaluateMathOperationValue('negate', 4.5, 0, 0, 1, 0.001, 0.5)).toBe(-4.5);
    expect(evaluateMathOperationValue('round', 2.6, 0, 0, 1, 0.001, 0.5)).toBe(3);
    expect(evaluateMathOperationValue('floor', 2.9, 0, 0, 1, 0.001, 0.5)).toBe(2);
    expect(evaluateMathOperationValue('ceil', 2.1, 0, 0, 1, 0.001, 0.5)).toBe(3);
    expect(evaluateMathOperationValue('fraction', 2.75, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(0.75, 6);
    expect(evaluateMathOperationValue('exp', 0, 0, 0, 1, 0.001, 0.5)).toBe(1);
    expect(evaluateMathOperationValue('log', Math.E, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(1, 6);
    expect(evaluateMathOperationValue('log', -5, 0, 0, 1, 0.001, 0.5)).toBe(0);
    expect(evaluateMathOperationValue('log10', 100, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(2, 6);
    expect(evaluateMathOperationValue('log10', 0, 0, 0, 1, 0.001, 0.5)).toBe(0);
    expect(evaluateMathOperationValue('sin', Math.PI / 2, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(1, 6);
    expect(evaluateMathOperationValue('cos', 0, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(1, 6);
    expect(evaluateMathOperationValue('tan', 0, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(0, 6);
    expect(evaluateMathOperationValue('asin', 2, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(Math.PI / 2, 6);
    expect(evaluateMathOperationValue('acos', -2, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(Math.PI, 6);
    expect(evaluateMathOperationValue('atan', 1, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(Math.PI / 4, 6);
    expect(evaluateMathOperationValue('clamp', 5, 0, 1, 3, 0.001, 0.5)).toBe(3);
    expect(evaluateMathOperationValue('snap', 2.7, 0.5, 0, 1, 0.001, 0.5)).toBeCloseTo(2.5, 6);
    expect(evaluateMathOperationValue('ping_pong', 1.5, 1, 0, 1, 0.001, 0.5)).toBeCloseTo(0.5, 6);
    expect(evaluateMathOperationValue('wrap', 1.25, 0, 0, 1, 0.001, 0.5)).toBeCloseTo(0.25, 6);
    expect(evaluateMathOperationValue('compare', 1.0, 1.05, 0, 1, 0.1, 0.5)).toBe(true);
    expect(evaluateMathOperationValue('compare', 1.0, 1.5, 0, 1, 0.1, 0.5)).toBe(false);
    expect(Number(evaluateMathOperationValue('smooth_min', 1, 1, 0, 1, 0.001, 0.5))).toBeCloseTo(0.875, 5);
    expect(Number(evaluateMathOperationValue('smooth_max', 1, 1, 0, 1, 0.001, 0.5))).toBeCloseTo(1.125, 5);

    // Chaining Noise Texture -> Separate XYZ -> Math (Sine) -> Set Position
    const grid = createProceduralNode('primitive_generator', { x: 0, y: 0 }, 'pg');
    grid.params = { primitive: 'grid', size_x: 4, size_y: 4, verts_x: 5, verts_y: 5 };
    const noise = createProceduralNode('noise_texture', { x: 0, y: 150 }, 'nt');
    const sep = createProceduralNode('separate_xyz', { x: 180, y: 150 }, 'sep');
    const sinMath = createProceduralNode('math', { x: 360, y: 150 }, 'sinm');
    sinMath.params = { operation: 'sin', a: 0 };
    const setPos = createProceduralNode('set_position', { x: 540, y: 0 }, 'sp');
    const out = createProceduralNode('group_output', { x: 740, y: 0 }, 'out');
    let fg: ProceduralNodeGraph = {
      nodes: [grid, noise, sep, sinMath, setPos, out],
      links: [],
    };
    fg = wire(fg, 'pg', 'geometry', 'sp', 'geometry');
    fg = wire(fg, 'nt', 'vector', 'sep', 'vector');
    fg = wire(fg, 'sep', 'x', 'sinm', 'a');
    fg = wire(fg, 'sinm', 'value', 'sp', 'offset');
    fg = wire(fg, 'sp', 'geometry', 'out', 'geometry');
    const fres = evaluateProceduralNodeGraph(fg);
    expect(fres.ok).toBe(true);
    const zVals = fres.mesh!.vertices.map((v) => v.position[2]);
    expect(Math.max(...zVals) - Math.min(...zVals)).toBeGreaterThan(0.05);
  });

  it('generates all 9 primitives in Primitive Generator, chains downstream, and preserves state on save/load', () => {
    const out = createProceduralNode('group_output', { x: 500, y: 0 }, 'o1');

    const evalPrim = (params: Record<string, unknown>) => {
      const p = createProceduralNode('primitive_generator', { x: 0, y: 0 }, 'pg');
      p.params = params;
      const g = wire({ nodes: [p, out], links: [] }, 'pg', 'geometry', 'o1', 'geometry');
      const res = evaluateProceduralNodeGraph(g);
      expect(res.ok).toBe(true);
      expect(res.mesh).not.toBeNull();
      return res;
    };

    // 1. Cube
    const rCube = evalPrim({
      primitive: 'cube',
      size_x: 3,
      size_y: 2,
      size_z: 4,
      vertices_x: 2,
      vertices_y: 2,
      vertices_z: 2,
    });
    expect(rCube.faceCount).toBe(6);

    // 2. UV Sphere
    const rSphere = evalPrim({ primitive: 'uv_sphere', radius: 1.5, segments: 12, rings: 8 });
    expect(rSphere.faceCount).toBeGreaterThan(50);

    // 3. Icosphere (subdivisions 0 -> 12 verts, 20 faces; subdivisions 2 -> 162 verts, 320 faces)
    const rIco0 = evalPrim({ primitive: 'icosphere', radius: 2.0, subdivisions: 0 });
    expect(rIco0.vertexCount).toBe(12);
    expect(rIco0.faceCount).toBe(20);
    const rIco2 = evalPrim({ primitive: 'icosphere', radius: 2.0, subdivisions: 2 });
    expect(rIco2.vertexCount).toBe(162);
    expect(rIco2.faceCount).toBe(320);

    // 4. Cylinder
    const rCyl = evalPrim({ primitive: 'cylinder', radius: 1, depth: 3, verts: 10, fill_caps: false });
    expect(rCyl.faceCount).toBe(10);

    // 5. Cone (pointed and frustum)
    const rConePoint = evalPrim({
      primitive: 'cone',
      radius_top: 0,
      radius_bottom: 1,
      depth: 2,
      verts: 8,
      fill_caps: true,
    });
    expect(rConePoint.faceCount).toBe(9); // 8 tris + 1 base cap
    const rConeFrustum = evalPrim({
      primitive: 'cone',
      radius_top: 0.5,
      radius_bottom: 1,
      depth: 2,
      verts: 8,
      fill_caps: true,
    });
    expect(rConeFrustum.faceCount).toBe(10); // 8 quads + 2 caps

    // 6. Torus
    const rTorus = evalPrim({
      primitive: 'torus',
      major_radius: 2,
      minor_radius: 0.4,
      major_segments: 16,
      minor_segments: 8,
    });
    expect(rTorus.faceCount).toBe(128);

    // 7. Grid
    const rGrid = evalPrim({
      primitive: 'grid',
      size_x: 5,
      size_y: 3,
      verts_x: 4,
      verts_y: 3,
    });
    expect(rGrid.vertexCount).toBe(12);
    expect(rGrid.faceCount).toBe(6);

    // 8. Circle (none, ngon, triangle_fan)
    const rCircleNone = evalPrim({ primitive: 'circle', radius: 1, verts: 12, fill_type: 'none' });
    expect(rCircleNone.faceCount).toBe(0);
    expect(rCircleNone.mesh!.edges.length).toBe(12);
    const rCircleNgon = evalPrim({ primitive: 'circle', radius: 1, verts: 12, fill_type: 'ngon' });
    expect(rCircleNgon.faceCount).toBe(1);
    const rCircleFan = evalPrim({
      primitive: 'circle',
      radius: 1,
      verts: 12,
      fill_type: 'triangle_fan',
    });
    expect(rCircleFan.faceCount).toBe(12);

    // 9. Line
    const rLine = evalPrim({
      primitive: 'line',
      start_position: [0, 0, 0],
      end_position: [0, 0, 6],
      count: 5,
    });
    expect(rLine.vertexCount).toBe(5);
    expect(rLine.faceCount).toBe(0);
    expect(rLine.mesh!.edges.length).toBe(4);

    // Chaining Primitive Generator (Icosphere) -> Transform Geometry -> Subdivide Mesh -> Group Output
    // + Save/Load normalization preserving dynamic sockets & params
    const pgChain = createProceduralNode('primitive_generator', { x: 0, y: 0 }, 'pgc');
    pgChain.params = { primitive: 'icosphere', radius: 1.2, subdivisions: 1 };
    const mathChain = createProceduralNode('math', { x: 0, y: 180 }, 'mc');
    mathChain.params = { operation: 'sqrt', a: 4 };
    const trChain = createProceduralNode('transform_geometry', { x: 240, y: 0 }, 'trc');
    const subChain = createProceduralNode('subdivide_mesh', { x: 460, y: 0 }, 'sbc');
    subChain.params = { level: 1, smoothness: 0.5 };
    let cg: ProceduralNodeGraph = { nodes: [pgChain, mathChain, trChain, subChain, out], links: [] };
    cg = wire(cg, 'pgc', 'geometry', 'trc', 'geometry');
    cg = wire(cg, 'mc', 'value', 'trc', 'scale'); // scale [2, 2, 2]
    cg = wire(cg, 'trc', 'geometry', 'sbc', 'geometry');
    cg = wire(cg, 'sbc', 'geometry', 'o1', 'geometry');

    const chainRes = evaluateProceduralNodeGraph(cg);
    expect(chainRes.ok).toBe(true);
    expect(chainRes.faceCount).toBe(320); // 80 * 4 subdivided faces

    const normalized = normalizeProjectHierarchy({
      id: 'proj_new_nodes',
      name: 'New Nodes Roundtrip',
      createdAt: 1,
      updatedAt: 1,
      activeSceneId: 'scene_1',
      scenes: [
        {
          id: 'scene_1',
          name: 'Scene',
          activeCollectionId: 'col_1',
          collections: [{ id: 'col_1', name: 'Collection', parentId: null, expanded: true }],
          objects: [
            {
              id: 'obj_new_1',
              name: 'Icosphere Procedural',
              objectType: 'mesh',
              primitiveType: 'cube',
              collectionId: 'col_1',
              mesh: chainRes.mesh!,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              visible: true,
              locked: false,
              shading: 'flat',
              modifiers: [],
              proceduralNodeGraph: cg,
            },
          ],
        },
      ],
    });
    const savedGraph = normalized.scenes![0].objects[0].proceduralNodeGraph!;
    const restoredPg = savedGraph.nodes.find((n) => n.id === 'pgc')!;
    const restoredMath = savedGraph.nodes.find((n) => n.id === 'mc')!;
    expect(restoredPg.params.primitive).toBe('icosphere');
    expect(restoredPg.inputs.map((i) => i.id)).toEqual(['radius', 'subdivisions']);
    expect(restoredMath.params.operation).toBe('sqrt');
    expect(restoredMath.inputs.map((i) => i.id)).toEqual(['a']);
  });

  it('evaluates Seleccionar Elementos across vertex/edge/face domains with index, range, invert, and Boolean masks wired to Extrude, Delete Geometry, and Set Position', () => {
    // 1. Cube has 8 vertices, 12 edges, 6 faces.
    // Select single face index 0 -> Extrude Mesh (only 1 face extruded -> 6 - 1 + 5 = 10 faces)
    const cube = createProceduralNode('cube', { x: 0, y: 0 }, 'c1');
    const selFace = createProceduralNode('geometry_selection', { x: 180, y: 0 }, 'sf');
    selFace.params = {
      ...selFace.params,
      domain: 'face',
      mode: 'index',
      index: 0,
      invert: false,
    };
    const extrude = createProceduralNode('extrude_mesh', { x: 380, y: 0 }, 'ex');
    extrude.params = { distance: 0.5, individual: true, axis: 'normal' };
    const out = createProceduralNode('group_output', { x: 580, y: 0 }, 'out');

    let gExtrude: ProceduralNodeGraph = { nodes: [cube, selFace, extrude, out], links: [] };
    gExtrude = wire(gExtrude, 'c1', 'geometry', 'sf', 'geometry');
    gExtrude = wire(gExtrude, 'sf', 'geometry', 'ex', 'geometry');
    gExtrude = wire(gExtrude, 'sf', 'selection', 'ex', 'selection');
    gExtrude = wire(gExtrude, 'ex', 'geometry', 'out', 'geometry');

    const resExSingle = evaluateProceduralNodeGraph(gExtrude);
    expect(resExSingle.ok).toBe(true);
    expect(resExSingle.faceCount).toBe(10); // 1 extruded face adds 4 side quads

    // Invert selection -> 5 of 6 faces extruded -> 6 + 5*4 = 26 faces (individual)
    selFace.params.invert = true;
    const resExInv = evaluateProceduralNodeGraph(gExtrude);
    expect(resExInv.ok).toBe(true);
    expect(resExInv.faceCount).toBe(26);

    // Verify pass-through preserves original topology & real index count when wired directly to Group Output
    let gPass: ProceduralNodeGraph = { nodes: [cube, selFace, out], links: [] };
    gPass = wire(gPass, 'c1', 'geometry', 'sf', 'geometry');
    gPass = wire(gPass, 'sf', 'geometry', 'out', 'geometry');
    const resPass = evaluateProceduralNodeGraph(gPass);
    expect(resPass.ok).toBe(true);
    expect(resPass.vertexCount).toBe(8);
    expect(resPass.faceCount).toBe(6);

    // 2. Range selection + Delete Geometry (only_faces vs all)
    const selRange = createProceduralNode('geometry_selection', { x: 180, y: 0 }, 'sr');
    selRange.params = {
      domain: 'face',
      mode: 'range',
      range_start: 0,
      range_end: 1,
      invert: false,
      mask: true,
    };
    const del = createProceduralNode('delete_geometry', { x: 380, y: 0 }, 'del');
    del.params = { domain: 'auto', delete_mode: 'only_faces' };
    let gDel: ProceduralNodeGraph = { nodes: [cube, selRange, del, out], links: [] };
    gDel = wire(gDel, 'c1', 'geometry', 'sr', 'geometry');
    gDel = wire(gDel, 'sr', 'geometry', 'del', 'geometry');
    gDel = wire(gDel, 'sr', 'selection', 'del', 'selection');
    gDel = wire(gDel, 'del', 'geometry', 'out', 'geometry');

    const resDelOnlyFaces = evaluateProceduralNodeGraph(gDel);
    expect(resDelOnlyFaces.ok).toBe(true);
    expect(resDelOnlyFaces.faceCount).toBe(4);
    expect(resDelOnlyFaces.vertexCount).toBe(8);

    // Deleting vertices by index (vertex 0 & 1) removes all incident faces
    selRange.params = {
      domain: 'vertex',
      mode: 'range',
      range_start: 0,
      range_end: 1,
      invert: false,
      mask: true,
    };
    const resDelVerts = evaluateProceduralNodeGraph(gDel);
    expect(resDelVerts.ok).toBe(true);
    expect(resDelVerts.vertexCount).toBe(6);
    expect(resDelVerts.faceCount).toBeLessThan(6);

    // Deleting edges by index
    selRange.params = {
      domain: 'edge',
      mode: 'index',
      index: 0,
      range_start: 0,
      range_end: 0,
      invert: false,
      mask: true,
    };
    const resDelEdge = evaluateProceduralNodeGraph(gDel);
    expect(resDelEdge.ok).toBe(true);
    expect(resDelEdge.mesh!.edges.length).toBeLessThan(12);

    // 3. Set Position with vertex range selection (vertices 0..3 move +3 on Y; 4..7 untouched)
    const selVertRange = createProceduralNode('geometry_selection', { x: 200, y: 0 }, 'svr');
    selVertRange.params = {
      domain: 'vertex',
      mode: 'range',
      range_start: 0,
      range_end: 3,
      invert: false,
      mask: true,
    };
    const setPos = createProceduralNode('set_position', { x: 600, y: 0 }, 'sp');
    setPos.params = { offset: [0, 3, 0], strength: 1 };

    let gSetPos: ProceduralNodeGraph = {
      nodes: [cube, selVertRange, setPos, out],
      links: [],
    };
    gSetPos = wire(gSetPos, 'c1', 'geometry', 'svr', 'geometry');
    gSetPos = wire(gSetPos, 'svr', 'geometry', 'sp', 'geometry');
    gSetPos = wire(gSetPos, 'svr', 'selection', 'sp', 'selection');
    gSetPos = wire(gSetPos, 'sp', 'geometry', 'out', 'geometry');

    const resSetPos = evaluateProceduralNodeGraph(gSetPos);
    expect(resSetPos.ok).toBe(true);
    const movedVertCount = resSetPos.mesh!.vertices.filter((v) => v.position[1] > 1.5).length;
    expect(movedVertCount).toBe(4);

    // Also test Boolean mask chaining from Object Info -> Separate XYZ -> Math Compare -> Seleccionar Elementos -> Set Position
    const refCubeObj: SceneObjectData = {
      id: 'ref_sel_obj',
      name: 'RefSelCube',
      objectType: 'mesh',
      primitiveType: 'cube',
      collectionId: 'col_1',
      mesh: createCubeMesh(1).toJSON(),
      transform: { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      visible: true,
      locked: false,
      shading: 'flat',
      modifiers: [],
    };
    const objInfo = createProceduralNode('object_info', { x: 0, y: 180 }, 'oi');
    objInfo.params = { targetObjectId: 'ref_sel_obj', as_instance: false };
    const sepNode = createProceduralNode('separate_xyz', { x: 140, y: 180 }, 'sep');
    const cmpNode = createProceduralNode('math', { x: 280, y: 180 }, 'cmp');
    cmpNode.params = { operation: 'compare', a: 0, b: 0.5, epsilon: 0.05 };
    const selMask = createProceduralNode('geometry_selection', { x: 420, y: 0 }, 'sm');
    selMask.params = { domain: 'vertex', mode: 'mask', invert: false, mask: true };

    let gMaskPos: ProceduralNodeGraph = {
      nodes: [cube, objInfo, sepNode, cmpNode, selMask, setPos, out],
      links: [],
    };
    gMaskPos = wire(gMaskPos, 'oi', 'location', 'sep', 'vector');
    gMaskPos = wire(gMaskPos, 'sep', 'y', 'cmp', 'a');
    gMaskPos = wire(gMaskPos, 'c1', 'geometry', 'sm', 'geometry');
    gMaskPos = wire(gMaskPos, 'cmp', 'value', 'sm', 'mask');
    gMaskPos = wire(gMaskPos, 'sm', 'geometry', 'sp', 'geometry');
    gMaskPos = wire(gMaskPos, 'sm', 'selection', 'sp', 'selection');
    gMaskPos = wire(gMaskPos, 'sp', 'geometry', 'out', 'geometry');

    const resMaskPos = evaluateProceduralNodeGraph(gMaskPos, [], [refCubeObj]);
    expect(resMaskPos.ok).toBe(true);
    expect(resMaskPos.mesh!.vertices.filter((v) => v.position[1] > 1.5)).toHaveLength(8);

    // Chaining Seleccionar Elementos -> Seleccionar Elementos (range 0..3 masked by index 2)
    const selOuter = createProceduralNode('geometry_selection', { x: 200, y: 0 }, 'so');
    selOuter.params = { domain: 'vertex', mode: 'range', range_start: 0, range_end: 3, invert: false };
    const selInner = createProceduralNode('geometry_selection', { x: 380, y: 0 }, 'si');
    selInner.params = { domain: 'vertex', mode: 'index', index: 2, invert: false };
    let gChainSel: ProceduralNodeGraph = { nodes: [cube, selOuter, selInner, setPos, out], links: [] };
    gChainSel = wire(gChainSel, 'c1', 'geometry', 'so', 'geometry');
    gChainSel = wire(gChainSel, 'so', 'geometry', 'si', 'geometry');
    gChainSel = wire(gChainSel, 'so', 'selection', 'si', 'mask');
    gChainSel = wire(gChainSel, 'si', 'geometry', 'sp', 'geometry');
    gChainSel = wire(gChainSel, 'si', 'selection', 'sp', 'selection');
    gChainSel = wire(gChainSel, 'sp', 'geometry', 'out', 'geometry');
    const resChainSel = evaluateProceduralNodeGraph(gChainSel);
    expect(resChainSel.ok).toBe(true);
    // Only vertex #2 moved up by +3
    expect(resChainSel.mesh!.vertices.filter((v) => v.position[1] > 1.5)).toHaveLength(1);
  });

  it('evaluates Array with linear/radial distributions, progressive transform, lightweight instancing, chaining, and realization', () => {
    const cube = createProceduralNode('cube', { x: 0, y: 0 }, 'c1');
    const arr = createProceduralNode('array', { x: 200, y: 0 }, 'arr');
    arr.params = {
      mode: 'linear',
      count: 4,
      offset: [2, 0, 0],
      spacing: 0.5,
      rotation: [0, 15, 0],
      scale: [1, 1.2, 1],
      use_instances: true,
    };
    const out = createProceduralNode('group_output', { x: 440, y: 0 }, 'out');

    // 1. Linear Instanced Array -> keeps 1 prototype, 4 transforms
    let gLin: ProceduralNodeGraph = { nodes: [cube, arr, out], links: [] };
    gLin = wire(gLin, 'c1', 'geometry', 'arr', 'geometry');
    gLin = wire(gLin, 'arr', 'geometry', 'out', 'geometry');

    const resLin = evaluateProceduralNodeGraph(gLin);
    expect(resLin.ok).toBe(true);
    expect(resLin.isInstanced).toBe(true);
    expect(resLin.instanceBatches).toHaveLength(1);
    expect(resLin.instanceBatches![0].transforms).toHaveLength(4);
    expect(resLin.instanceBatches![0].mesh.vertices).toHaveLength(8); // single shared prototype
    // Copy 2 at i=2: offset=(2+0.5)*2 = 5, rotY = 30, scaleY = 1.44
    const t2 = resLin.instanceBatches![0].transforms[2];
    expect(t2.position[0]).toBeCloseTo(5, 4);
    expect(t2.rotation[1]).toBeCloseTo(30, 3);
    expect(t2.scale[1]).toBeCloseTo(1.44, 4);

    // 2. Radial Array (full 360 around Y axis with align_to_center)
    arr.params = {
      mode: 'radial',
      count: 6,
      offset: [0, 0, 0],
      spacing: 0,
      radius: 4,
      angle: 360,
      axis: 'y',
      align_to_center: true,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      use_instances: true,
    };
    const resRad = evaluateProceduralNodeGraph(gLin);
    expect(resRad.ok).toBe(true);
    expect(resRad.isInstanced).toBe(true);
    expect(resRad.instanceBatches![0].transforms).toHaveLength(6);
    // Copy 0 at (4,0,0), Copy 3 at (-4,0,0)
    expect(resRad.instanceBatches![0].transforms[0].position[0]).toBeCloseTo(4, 4);
    expect(resRad.instanceBatches![0].transforms[3].position[0]).toBeCloseTo(-4, 4);

    // 3. Chained Array -> Array -> Transform Geometry -> Set Material -> Join Geometry -> Realize Instances
    const arr2 = createProceduralNode('array', { x: 360, y: 0 }, 'arr2');
    arr2.params = {
      mode: 'linear',
      count: 3,
      offset: [0, 3, 0],
      spacing: 0,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      use_instances: true,
    };
    const tr = createProceduralNode('transform_geometry', { x: 520, y: 0 }, 'tr');
    tr.params = { translation: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    const realize = createProceduralNode('realize_instances', { x: 700, y: 0 }, 'rlz');

    let gChainInst: ProceduralNodeGraph = { nodes: [cube, arr, arr2, tr, out], links: [] };
    gChainInst = wire(gChainInst, 'c1', 'geometry', 'arr', 'geometry');
    gChainInst = wire(gChainInst, 'arr', 'geometry', 'arr2', 'geometry');
    gChainInst = wire(gChainInst, 'arr2', 'geometry', 'tr', 'geometry');
    gChainInst = wire(gChainInst, 'tr', 'geometry', 'out', 'geometry');

    const resChainInst = evaluateProceduralNodeGraph(gChainInst);
    expect(resChainInst.ok).toBe(true);
    expect(resChainInst.isInstanced).toBe(true);
    expect(resChainInst.instanceBatches![0].transforms).toHaveLength(18); // 6 * 3 instances

    // Realize Instances converts 18 cube instances -> 18 * 8 = 144 vertices, 18 * 6 = 108 faces real mesh
    let gRealized: ProceduralNodeGraph = { nodes: [cube, arr, arr2, tr, realize, out], links: [] };
    gRealized = wire(gRealized, 'c1', 'geometry', 'arr', 'geometry');
    gRealized = wire(gRealized, 'arr', 'geometry', 'arr2', 'geometry');
    gRealized = wire(gRealized, 'arr2', 'geometry', 'tr', 'geometry');
    gRealized = wire(gRealized, 'tr', 'geometry', 'rlz', 'geometry');
    gRealized = wire(gRealized, 'rlz', 'geometry', 'out', 'geometry');

    const resRealized = evaluateProceduralNodeGraph(gRealized);
    expect(resRealized.ok).toBe(true);
    expect(resRealized.isInstanced).toBeUndefined();
    expect(resRealized.vertexCount).toBe(144);
    expect(resRealized.faceCount).toBe(108);

    // Direct store-bake helper realizes batches cleanly
    const baked = realizeProceduralInstanceBatches(resChainInst.instanceBatches!);
    expect(baked.realizedCount).toBe(18);
    expect(baked.mesh.vertices).toHaveLength(144);

    // 4. Normalization classifies procedural_instance for Array with use_instances=true
    const normInst = normalizeProjectHierarchy({
      id: 'proj_array_inst',
      name: 'Array Instanced',
      createdAt: 1,
      updatedAt: 1,
      activeSceneId: 's1',
      scenes: [
        {
          id: 's1',
          name: 'Scene',
          activeCollectionId: 'col1',
          collections: [{ id: 'col1', name: 'Col', parentId: null, expanded: true }],
          objects: [
            {
              id: 'obj_arr',
              name: 'Array Cube',
              objectType: 'mesh',
              primitiveType: 'cube',
              collectionId: 'col1',
              mesh: resChainInst.mesh!,
              proceduralInstanceBatches: resChainInst.instanceBatches,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              visible: true,
              locked: false,
              shading: 'flat',
              modifiers: [],
              proceduralNodeGraph: gChainInst,
            },
          ],
        },
      ],
    });
    expect(normInst.scenes![0].objects[0].geometryOrigin).toBe('procedural_instance');
  });

  it('evaluates Mesh Edit operations (Move, Rotate, Scale, Extrude, Inset, Bevel, Subdivide, and Delete) on real topology', () => {
    const cube = createProceduralNode('cube', { x: 0, y: 0 }, 'c1');
    const out = createProceduralNode('group_output', { x: 400, y: 0 }, 'out');

    const evalEdit = (op: string, params: Record<string, unknown> = {}) => {
      const edit = createProceduralNode('mesh_edit', { x: 200, y: 0 }, 'me');
      edit.params = { operation: op, domain: 'face', ...params };
      let g: ProceduralNodeGraph = { nodes: [cube, edit, out], links: [] };
      g = wire(g, 'c1', 'geometry', 'me', 'geometry');
      g = wire(g, 'me', 'geometry', 'out', 'geometry');
      const res = evaluateProceduralNodeGraph(g);
      expect(res.ok).toBe(true);
      return res;
    };

    const rExtrude = evalEdit('extrude', { distance: 0.5 });
    expect(rExtrude.faceCount).toBe(30); // all faces extruded

    const rInset = evalEdit('inset', { thickness: 0.3, depth: 0.2 });
    expect(rInset.faceCount).toBe(30);

    const rBevel = evalEdit('bevel', { width: 0.1, segments: 1 });
    expect(rBevel.ok).toBe(true);
    expect(rBevel.faceCount).toBeGreaterThan(6);

    const rSubdiv = evalEdit('subdivide', { cuts: 1 });
    expect(rSubdiv.ok).toBe(true);
    expect(rSubdiv.faceCount).toBe(24);

    const rMove = evalEdit('move', { translation: [0, 1, 0] });
    expect(rMove.ok).toBe(true);

    const rRotate = evalEdit('rotate', { rotation: [0, 45, 0] });
    expect(rRotate.ok).toBe(true);

    const rScale = evalEdit('scale', { scale: [1.2, 1.2, 1.2] });
    expect(rScale.ok).toBe(true);

    const rDel = evalEdit('delete', { delete_mode: 'only_faces' });
    expect(rDel.ok).toBe(true);
  });
});

