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
  ProceduralNodeGraph,
  validateProceduralNodeGraph,
} from './nodeGraphTypes';
import { evaluateProceduralNodeGraph } from './evaluateNodeGraph';
import { normalizeProjectHierarchy } from '../project/hierarchy';
import { EditableMesh } from '../mesh/EditableMesh';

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
});

