import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createDefaultProceduralGraph } from '../core/nodes/nodeGraphTypes';
import { evaluateProceduralNodeGraph } from '../core/nodes/evaluateNodeGraph';
import { clearCustomNodeRegistry, listCustomNodes } from '../core/nodes/customNodeRegistry';
import { BUILTIN_CUSTOM_NODE_EXAMPLES, serializeLoopaNodePackage } from '../core/nodes/customNodeTypes';
import type { SceneObjectData } from '../core/project/types';
import { NodeWorkspace } from './NodeWorkspace';

afterEach(() => {
  clearCustomNodeRegistry();
});

function makeProcObj(): SceneObjectData {
  const graph = createDefaultProceduralGraph();
  const evalRes = evaluateProceduralNodeGraph(graph);
  return {
    id: 'proc-custom-test',
    name: 'Objeto Procedural',
    objectType: 'mesh',
    primitiveType: 'cube',
    collectionId: 'col_1',
    mesh: evalRes.mesh!,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    visible: true,
    locked: false,
    shading: 'flat',
    modifiers: [],
    proceduralNodeGraph: graph,
  };
}

describe('LOOPA Node Creator UI Integration', () => {
  it('opens Node Creator, loads example nodes, verifies .loopanode import, and inserts into active graph', async () => {
    const obj = makeProcObj();
    const onUpdateGraph = vi.fn();

    render(
      <NodeWorkspace
        selectedObject={obj}
        objects={[obj]}
        materials={[]}
        onSelectObject={vi.fn()}
        onCreateProceduralObject={vi.fn()}
        onUpdateObjectProceduralGraph={onUpdateGraph}
        onPushNodeHistory={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('open-node-creator-btn'));
    expect(screen.getByTestId('loopa-node-creator-panel')).toBeVisible();

    // Verify Import .loopanode pipeline with valid JSON package
    fireEvent.click(screen.getByTestId('node-creator-tab-import'));
    const pkgJson = serializeLoopaNodePackage(BUILTIN_CUSTOM_NODE_EXAMPLES[0]);
    const textarea = screen.getByLabelText('Contenido JSON del paquete .loopanode');
    fireEvent.change(textarea, { target: { value: pkgJson } });
    fireEvent.click(screen.getByTestId('custom-node-verify-import-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('custom-node-import-pipeline')).toBeVisible();
      expect(screen.getByTestId('custom-node-import-install-btn')).toBeEnabled();
    });

    fireEvent.click(screen.getByTestId('custom-node-import-install-btn'));
    expect(listCustomNodes().length).toBe(1);

    // Library now shows the installed custom node and lets us insert it into the graph
    const insertBtn = screen.getByTestId('insert-custom-node-parametric_staircase');
    fireEvent.click(insertBtn);

    expect(onUpdateGraph).toHaveBeenCalledTimes(1);
    const [objId, updatedGraph] = onUpdateGraph.mock.calls[0];
    expect(objId).toBe('proc-custom-test');
    expect(
      updatedGraph.nodes.some((n: { type: string }) => n.type === 'custom:parametric_staircase'),
    ).toBe(true);
  });
});
