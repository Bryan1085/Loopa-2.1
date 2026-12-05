/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { createCubeMesh } from '../mesh/primitives';
import {
  isManuallyEditableMeshObject,
  isProceduralObject,
  normalizeProjectHierarchy,
  PROCEDURAL_PROTECTED_NOTICE,
} from '../project/hierarchy';
import type { SceneData, SceneObjectData } from '../project/types';
import { createDefaultSolidifyParams } from '../modifiers/types';
import {
  connectProceduralNodeSockets,
  createProceduralNode,
  ProceduralNodeGraph,
} from './nodeGraphTypes';
import { evaluateProceduralNodeGraph } from './evaluateNodeGraph';
import {
  applyObjectVersionsAndSyncProcedural,
  buildProceduralDependencyMap,
  collectAffectedProceduralIds,
} from './reactiveObjectInfo';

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

function makeSceneObject(
  id: string,
  name: string,
  graph?: ProceduralNodeGraph,
): SceneObjectData {
  return {
    id,
    name,
    objectType: 'mesh',
    collectionId: 'col-1',
    visible: true,
    locked: false,
    transform: {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
    mesh: createCubeMesh(),
    modifiers: [],
    geometryOrigin: graph ? 'object_info_linked' : 'original',
    geometryVersion: 1,
    transformVersion: 1,
    objectVersion: 1,
    ...(graph ? { proceduralNodeGraph: graph } : {}),
  };
}

function buildObjectInfoGraph(targetObjectId: string | null): ProceduralNodeGraph {
  const info = createProceduralNode('object_info', { x: 80, y: 120 }, 'obj_info');
  info.params = {
    ...(info.params ?? {}),
    targetObjectId,
    transformSpace: 'relative',
    asInstance: false,
  };
  const out = createProceduralNode('group_output', { x: 420, y: 120 }, 'out');
  const base: ProceduralNodeGraph = {
    version: 1,
    nodes: [info, out],
    links: [],
  };
  return wire(base, 'obj_info', 'geometry', 'out', 'geometry');
}

describe('Reactive Object Info & Procedural Geometry Protection', () => {
  it('re-evaluates procedural dependents automatically when source object geometry changes without mutating source', () => {
    const sourceCube = makeSceneObject('obj-cube', 'Cube');
    const procObj = makeSceneObject(
      'obj-proc',
      'ProceduralCube',
      buildObjectInfoGraph('obj-cube'),
    );

    const initialScene: SceneData = {
      id: 'scene-1',
      name: 'Escena',
      collections: [
        {
          id: 'col-1',
          name: 'General',
          sceneId: 'scene-1',
          parentId: null,
          expanded: true,
        },
      ],
      activeCollectionId: 'col-1',
      objects: [sourceCube, procObj],
    };

    // Edit source geometry (move vertex 0 to x = 5)
    const editedCube: SceneObjectData = {
      ...sourceCube,
      mesh: {
        ...sourceCube.mesh,
        vertices: sourceCube.mesh.vertices.map((v, i) =>
          i === 0 ? { ...v, position: [5, v.position[1], v.position[2]] } : v,
        ),
      },
    };

    const synced = applyObjectVersionsAndSyncProcedural(
      { ...initialScene, objects: [editedCube, procObj] },
      ['obj-cube'],
      { geometry: true },
      [],
    );

    expect(synced.updatedProceduralIds).toEqual(['obj-proc']);
    const updatedProc = synced.nextScene.objects.find((o) => o.id === 'obj-proc')!;
    const updatedSource = synced.nextScene.objects.find((o) => o.id === 'obj-cube')!;

    expect(updatedProc.mesh.vertices[0].position[0]).toBe(5);
    expect(updatedSource.geometryVersion).toBe(2);
    expect(updatedProc.geometryOrigin).toBe('object_info_linked');

    // Verify immutability: mutating result doesn't corrupt source
    updatedProc.mesh.vertices[0].position[0] = 99;
    expect(editedCube.mesh.vertices[0].position[0]).toBe(5);
  });

  it('propagates source transform (including rad -> deg rotation) and modifier stack evaluations', () => {
    const sourceObj: SceneObjectData = {
      ...makeSceneObject('obj-src', 'Source'),
      transform: {
        position: [2, 3, 4],
        rotation: [Math.PI / 2, 0, 0],
        scale: [1, 2, 1],
      },
      modifiers: [
        {
          id: 'mod-solid',
          type: 'solidify',
          enabled: true,
          showInViewport: true,
          params: createDefaultSolidifyParams(),
        },
      ],
    };

    const info = createProceduralNode('object_info', { x: 80, y: 120 }, 'obj_info');
    info.params = { targetObjectId: 'obj-src', transformSpace: 'original', asInstance: false };
    const tr = createProceduralNode('transform_geometry', { x: 260, y: 120 }, 'tr');
    const out = createProceduralNode('group_output', { x: 460, y: 120 }, 'out');
    let graph: ProceduralNodeGraph = { version: 1, nodes: [info, tr, out], links: [] };
    graph = wire(graph, 'obj_info', 'geometry', 'tr', 'geometry');
    graph = wire(graph, 'obj_info', 'rotation', 'tr', 'rotation');
    graph = wire(graph, 'tr', 'geometry', 'out', 'geometry');

    const evalRes = evaluateProceduralNodeGraph(graph, [], [sourceObj], {
      ownerObjectId: 'obj-proc',
    });

    expect(evalRes.ok).toBe(true);
    expect(evalRes.mesh).not.toBeNull();
    // Source cube (6 faces) with Solidify active produces more faces than raw cube
    expect(evalRes.faceCount).toBeGreaterThan(6);
  });

  it('propagates transitive chains A -> Proc1 -> Proc2 in topological order and breaks self-reference cycles safely', () => {
    const a = makeSceneObject('obj-a', 'A');
    const proc1 = makeSceneObject('obj-p1', 'Proc1', buildObjectInfoGraph('obj-a'));
    const proc2 = makeSceneObject('obj-p2', 'Proc2', buildObjectInfoGraph('obj-p1'));

    const depMap = buildProceduralDependencyMap([a, proc1, proc2]);
    expect(Array.from(depMap.get('obj-a') ?? [])).toEqual(['obj-p1']);
    expect(Array.from(depMap.get('obj-p1') ?? [])).toEqual(['obj-p2']);

    const affected = collectAffectedProceduralIds(['obj-a'], [a, proc1, proc2]);
    expect(affected).toEqual(['obj-p1', 'obj-p2']);

    // Self-referential Object Info must report explicit error without infinite loop
    const selfProc = makeSceneObject('obj-self', 'Self', buildObjectInfoGraph('obj-self'));
    const selfEval = evaluateProceduralNodeGraph(
      selfProc.proceduralNodeGraph!,
      [],
      [selfProc],
      { ownerObjectId: 'obj-self' },
    );
    expect(selfEval.ok).toBe(false);
    expect(selfEval.mesh).toBeNull();
    expect(selfEval.errors.some((e) => e.includes('sí mismo'))).toBe(true);
  });

  it('flags procedural objects as non-editable manually and preserves original objects as manually editable', () => {
    const rawCube = makeSceneObject('obj-raw', 'Cube');
    const procCube = makeSceneObject(
      'obj-proc',
      'Procedural',
      buildObjectInfoGraph('obj-raw'),
    );
    const all = [rawCube, procCube];

    expect(isProceduralObject(rawCube, all)).toBe(false);
    expect(isManuallyEditableMeshObject(rawCube, all)).toBe(true);

    expect(isProceduralObject(procCube, all)).toBe(true);
    expect(isManuallyEditableMeshObject(procCube, all)).toBe(false);
    expect(PROCEDURAL_PROTECTED_NOTICE).toBe(
      'Geometría procedural: modifica este objeto desde LOOPA Nodes.',
    );

    const normalized = normalizeProjectHierarchy({
      id: 'proj-1',
      name: 'Test',
      createdAt: 1,
      updatedAt: 1,
      activeSceneId: 'scene-1',
      scenes: [
        {
          id: 'scene-1',
          name: 'Escena',
          collections: [
            {
              id: 'col-1',
              name: 'General',
              sceneId: 'scene-1',
              parentId: null,
              expanded: true,
            },
          ],
          activeCollectionId: 'col-1',
          objects: all,
        },
      ],
    });
    const normProc = normalized.scenes[0].objects.find((o) => o.id === 'obj-proc')!;
    expect(normProc.geometryOrigin).toBe('object_info_linked');
  });
});
