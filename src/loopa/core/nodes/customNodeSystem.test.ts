import { afterEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_CUSTOM_NODE_EXAMPLES,
  createBlankCustomNodeTemplate,
  parseLoopaNodePackage,
  serializeLoopaNodePackage,
  toCustomNodeType,
  validateCustomNodePackage,
} from './customNodeTypes';
import {
  clearCustomNodeRegistry,
  duplicateCustomNode,
  installCustomNode,
  listCustomNodes,
  uninstallCustomNode,
} from './customNodeRegistry';
import { runCustomNodeInSandbox } from './customNodeSandbox';
import {
  clearCustomNodeRuntimeCache,
  computeCustomNodeEvalKey,
  setCachedCustomNodeResult,
} from './customNodeRuntime';
import { evaluateProceduralNodeGraph } from './evaluateNodeGraph';
import {
  connectProceduralNodeSockets,
  createProceduralNode,
  ProceduralNodeGraph,
} from './nodeGraphTypes';
import { normalizeProjectHierarchy } from '../project/hierarchy';

afterEach(() => {
  clearCustomNodeRegistry();
  clearCustomNodeRuntimeCache();
});

describe('LOOPA Node Creator — Schema, Registry, Sandbox & Graph Integration', () => {
  it('validates and round-trips .loopanode packages cleanly', () => {
    const stairPkg = BUILTIN_CUSTOM_NODE_EXAMPLES[0];
    const serialized = serializeLoopaNodePackage(stairPkg);
    const parsed = parseLoopaNodePackage(serialized);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pkg.id).toBe('parametric_staircase');
      expect(parsed.pkg.inputs.length).toBe(4);
      expect(parsed.pkg.outputs.length).toBe(1);
    }

    const bad = validateCustomNodePackage({
      format: 'wrong-format',
      id: 'INVALID ID!',
      name: '',
      version: 'abc',
      allowedDependencies: ['fs'],
      outputs: [],
      code: '',
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('executes valid custom node geometry inside isolated sandbox', async () => {
    const stairPkg = BUILTIN_CUSTOM_NODE_EXAMPLES[0];
    const result = await runCustomNodeInSandbox(stairPkg, {}, { steps: 6, width: 2.5 });
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.primaryGeometry).toBeTruthy();
    // 6 box steps * 8 vertices = 48 vertices, 6 * 6 faces = 36 faces
    expect(result.stats.vertexCount).toBe(48);
    expect(result.stats.faceCount).toBe(36);
    expect(result.stats.edgeCount).toBeGreaterThan(0);
  });

  it('blocks access to window/document/fetch/eval and terminates infinite loops', async () => {
    const evilPkg = {
      ...createBlankCustomNodeTemplate('Malicious'),
      id: 'evil_node',
      code: `function evaluate(ctx) {
        fetch('https://example.com');
        return { geometry: ctx.loopa.mesh.createBox(1, 1, 1) };
      }`,
    };
    const evilRes = await runCustomNodeInSandbox(evilPkg);
    expect(evilRes.ok).toBe(false);
    expect(evilRes.errors.join(' ')).toMatch(/peticiones de red|window|document/i);

    const loopPkg = {
      ...createBlankCustomNodeTemplate('Infinite'),
      id: 'loop_node',
      code: `function evaluate(ctx) {
        while (true) {}
        return { geometry: ctx.loopa.mesh.createBox(1, 1, 1) };
      }`,
    };
    const timeoutRes = await runCustomNodeInSandbox(loopPkg, {}, {}, { timeoutMs: 120 });
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.errors.length).toBeGreaterThan(0);
  });

  it('installs, duplicates, and executes custom nodes seamlessly inside evaluateProceduralNodeGraph', async () => {
    const stairPkg = BUILTIN_CUSTOM_NODE_EXAMPLES[0];
    const installed = installCustomNode(stairPkg);
    expect(installed.ok).toBe(true);
    expect(listCustomNodes().length).toBe(1);

    const copy = duplicateCustomNode(stairPkg.id);
    expect(copy).toBeTruthy();
    expect(listCustomNodes().length).toBe(2);

    const customNode = createProceduralNode(toCustomNodeType(stairPkg.id), { x: 80, y: 120 }, 'n_stair');
    customNode.params.steps = 4;
    const transformNode = createProceduralNode('transform_geometry', { x: 380, y: 120 }, 'n_xform');
    transformNode.params.translation = [0, 0, 1];
    const outNode = createProceduralNode('group_output', { x: 680, y: 120 }, 'n_out');

    let graph: ProceduralNodeGraph = {
      version: 1,
      nodes: [customNode, transformNode, outNode],
      links: [],
    };
    graph = connectProceduralNodeSockets(graph, 'n_stair', 'geometry', 'n_xform', 'geometry')!;
    graph = connectProceduralNodeSockets(graph, 'n_xform', 'geometry', 'n_out', 'geometry')!;

    // First sync call notices cache miss and provides pending request
    const firstEval = evaluateProceduralNodeGraph(graph);
    expect(firstEval.pendingCustomNodeIds).toEqual(['n_stair']);
    expect(firstEval.pendingCustomRequests?.length).toBe(1);

    // Run pending request in isolated sandbox and cache result (mimics worker runtime bridge)
    const req = firstEval.pendingCustomRequests![0];
    const sandboxResult = await runCustomNodeInSandbox(req.pkg, req.inputs, req.params);
    expect(sandboxResult.ok).toBe(true);
    const cacheKey = computeCustomNodeEvalKey(req.pkg, req.inputs, req.params);
    setCachedCustomNodeResult(cacheKey, sandboxResult);

    // Re-evaluate graph -> custom node output flows into Transform Geometry and Group Output
    const finalEval = evaluateProceduralNodeGraph(graph);
    expect(finalEval.ok).toBe(true);
    expect(finalEval.vertexCount).toBe(32); // 4 steps * 8 verts
    expect(finalEval.faceCount).toBe(24);
  });

  it('preserves uninstalled custom nodes and links when loading a saved project', () => {
    const wavePkg = BUILTIN_CUSTOM_NODE_EXAMPLES[1];
    installCustomNode(wavePkg);

    const customNode = createProceduralNode(toCustomNodeType(wavePkg.id), { x: 100, y: 120 }, 'n_wave');
    const outNode = createProceduralNode('group_output', { x: 420, y: 120 }, 'n_out');
    const graph = connectProceduralNodeSockets(
      { version: 1, nodes: [customNode, outNode], links: [] },
      'n_wave',
      'geometry',
      'n_out',
      'geometry',
    )!;

    // Now uninstall custom node before loading project on another workstation
    uninstallCustomNode(wavePkg.id);

    const project = normalizeProjectHierarchy({
      id: 'proj_custom_missing',
      name: 'Proyecto con nodo faltante',
      materials: [],
      scenes: [
        {
          id: 'scene_1',
          name: 'Scene',
          collections: [{ id: 'col_1', name: 'Collection', expanded: true }],
          activeCollectionId: 'col_1',
          objects: [
            {
              id: 'obj_proc_1',
              name: 'Onda Custom',
              objectType: 'mesh',
              primitiveType: 'custom',
              collectionId: 'col_1',
              visible: true,
              locked: false,
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
              mesh: { vertices: [], edges: [], faces: [] },
              proceduralNodeGraph: graph,
            },
          ],
        },
      ],
    });

    expect(project).toBeTruthy();
    const loadedObj = project!.scenes[0].objects[0];
    expect(loadedObj.proceduralNodeGraph).toBeTruthy();
    expect(loadedObj.proceduralNodeGraph!.nodes.length).toBe(2);
    expect(loadedObj.proceduralNodeGraph!.links.length).toBe(1);

    const evalMissing = evaluateProceduralNodeGraph(loadedObj.proceduralNodeGraph!);
    expect(evalMissing.ok).toBe(false);
    expect(evalMissing.errors.some((e) => e.includes('no está instalado'))).toBe(true);
  });

  it('validates /api/nodes/assistant structured Gemini responses and handles missing keys cleanly', async () => {
    const express = (await import('express')).default;
    const http = await import('node:http');
    const { createNodeAssistantRouter } = await import('./assistantRouter');

    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const app = express();
    app.use(express.json());
    app.use('/api/nodes/assistant', createNodeAssistantRouter());

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = http.createServer(app);
      s.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const statusRes = await fetch(`http://127.0.0.1:${addr.port}/api/nodes/assistant/status`);
      const statusJson = await statusRes.json();
      expect(statusJson.configured).toBe(false);

      const errRes = await fetch(`http://127.0.0.1:${addr.port}/api/nodes/assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Quiero un nodo escalera' }),
      });
      expect(errRes.status).toBe(503);
      const errJson = await errRes.json();
      expect(errJson.error).toMatch(/GEMINI_API_KEY/i);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
      server.close();
    }
  });
});
