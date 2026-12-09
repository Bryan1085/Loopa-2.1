import { describe, expect, it, vi } from 'vitest';
import {
  createMaterialAsset,
  createProjectFromTemplate,
  getActiveScene,
} from '../core/project/hierarchy';
import type { CompanionBridgeAdapterStore } from './useCompanionBridge';
import { buildCompanionProjectSnapshot } from './useCompanionBridge';

describe('Companion project preview', () => {
  it('sends renderable triangle positions for the selected scene objects', () => {
    const project = createProjectFromTemplate({
      name: 'Preview',
      templateId: 'cube',
    });
    const activeScene = getActiveScene(project);
    const [object] = activeScene.objects;
    object.shading = 'smooth';
    const textureUrl = 'data:image/png;base64,dGVzdA==';
    const material = createMaterialAsset({
      id: 'material-textured',
      name: 'Textured',
      textureDataUrl: textureUrl,
    });
    project.materials = [material];
    object.materialId = material.id;
    const store: CompanionBridgeAdapterStore = {
      project,
      activeScene,
      renderedObjects: activeScene.objects,
      selectedObjectId: object.id,
      selectedObjectIds: new Set([object.id]),
      selectedComponentIds: new Set(),
      activeTool: 'select',
      setDisplayMode: vi.fn(),
      moveSubMode: 'free',
      axisConstraint: 'free',
      workMode: 'object',
      editSelectionMode: 'vertex',
      vertexSelectionTool: 'single',
      edgeSelectionTool: 'single',
      faceSelectionTool: 'single',
      settings: {
        displayMode: 'solid',
        showGrid: true,
        cleanBlackViewport: false,
        proportionalEditing: {
          enabled: false,
          connectedOnly: false,
          radius: 1,
          falloff: 'smooth',
        },
      },
      sculptSettings: {
        brush: 'draw',
        radius: 0.45,
        strength: 0.45,
        invert: false,
      },
      selectObject: vi.fn(),
      selectAllSceneObjects: vi.fn(),
      deselectAllSceneObjects: vi.fn(),
      renameObject: vi.fn(),
      toggleObjectVisibility: vi.fn(),
      toggleObjectLock: vi.fn(),
      deleteObject: vi.fn(),
      duplicateObjectById: vi.fn(),
      setObjectShading: vi.fn(),
      setActiveTool: vi.fn(),
      setMoveSubMode: vi.fn(),
      setAxisConstraint: vi.fn(),
      changeEditSelectionMode: vi.fn(),
      setVertexSelectionTool: vi.fn(),
      setEdgeSelectionTool: vi.fn(),
      setFaceSelectionTool: vi.fn(),
      selectAllEditComponents: vi.fn(),
      deselectAllEditComponents: vi.fn(),
      selectConnectedEditComponents: vi.fn(),
      toggleFaceOrientation: vi.fn(),
      toggleXrayDisplayMode: vi.fn(),
      executeRecalculateOutside: vi.fn(),
      executeFlipNormals: vi.fn(),
      updateSettings: vi.fn(),
      toggleProportionalEditing: vi.fn(),
      toggleProportionalConnected: vi.fn(),
      setProportionalRadius: vi.fn(),
      toggleWorkMode: vi.fn(),
      setSculptBrush: vi.fn(),
      updateSculptSettings: vi.fn(),
      addPrimitive: vi.fn(),
      duplicateSelectedObject: vi.fn(),
      assignMaterialToObjects: vi.fn(),
      updateObjectTransform: vi.fn(),
      addModifier: vi.fn(),
      updateModifier: vi.fn(),
      removeModifier: vi.fn(),
      startEditOperator: vi.fn(),
      showToast: vi.fn(),
    };
    const snapshot = buildCompanionProjectSnapshot(
      store,
      'modeler',
      undefined,
      {
        uvQuickState: {
          hasMesh: true,
          selectionMode: 'island',
          uvSubMode: 'single',
          transformTool: 'move',
          boxSelectActive: false,
          showChecker: true,
          multiSelectMode: false,
          keepConnected: true,
          selectedCount: 2,
          canSyncTo3D: true,
          zoomPercent: 100,
        },
        nodeInteractionMode: 'connect',
        selectedMaterialId: 'material-1',
      },
    );

    expect(snapshot.objects).toHaveLength(1);
    expect(snapshot.objects[0].previewPositions?.length).toBeGreaterThan(0);
    expect(snapshot.objects[0].previewPositions?.length).toBeGreaterThanOrEqual(9);
    expect(snapshot.objects[0].previewPositions?.every(Number.isFinite)).toBe(true);
    expect(snapshot.objects[0].shading).toBe('smooth');
    expect(snapshot.objects[0].previewNormals?.length).toBe(
      snapshot.objects[0].previewPositions?.length,
    );
    expect(snapshot.objects[0].previewNormals?.every(Number.isFinite)).toBe(true);
    expect(snapshot.objects[0].material.baseColorTextureUrl).toBe(textureUrl);
    expect(snapshot.objects[0].previewUvs?.length).toBe(
      ((snapshot.objects[0].previewPositions?.length ?? 0) / 3) * 2,
    );
    const previewIndices = snapshot.objects[0].previewIndices ?? [];
    const previewVertexCount =
      (snapshot.objects[0].previewPositions?.length ?? 0) / 3;
    expect(previewIndices.length).toBeGreaterThan(0);
    expect(previewIndices.length % 3).toBe(0);
    expect(
      previewIndices.every(
        (index) => index >= 0 && index < previewVertexCount,
      ),
    ).toBe(true);
    expect(snapshot.viewportBackgroundColor).toBe('#1d1f24');
    expect(snapshot.toolState.uvQuickState?.selectedCount).toBe(2);
    expect(snapshot.toolState.nodeInteractionMode).toBe('connect');
    expect(snapshot.toolState.vertexSelectionTool).toBe('single');

    const denseTriangleCount = 20_001;
    object.mesh = {
      vertices: Array.from({ length: denseTriangleCount * 3 }, (_, index) => {
        const triangleIndex = Math.floor(index / 3);
        const cornerIndex = index % 3;
        const x = (triangleIndex % 100) * 2;
        const y = Math.floor(triangleIndex / 100) * 2;
        const position: [number, number, number] =
          cornerIndex === 0
            ? [x, y, 0]
            : cornerIndex === 1
              ? [x + 1, y, 0]
              : [x, y + 1, 0];
        return { id: `dense-v${index}`, position };
      }),
      edges: [],
      faces: Array.from({ length: denseTriangleCount }, (_, index) => ({
        id: `dense-f${index}`,
        vertexIds: [
          `dense-v${index * 3}`,
          `dense-v${index * 3 + 1}`,
          `dense-v${index * 3 + 2}`,
        ],
      })),
      nextVertexNum: denseTriangleCount * 3 + 1,
      nextEdgeNum: 1,
      nextFaceNum: denseTriangleCount + 1,
    };

    const denseSnapshot = buildCompanionProjectSnapshot(store, 'modeler');
    expect(denseSnapshot.objects[0].previewIndices?.length).toBe(
      denseTriangleCount * 3,
    );
  });
});
