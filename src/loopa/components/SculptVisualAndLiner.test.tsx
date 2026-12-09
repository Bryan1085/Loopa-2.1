import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODELER_SETTINGS, createDefaultTouchSettings } from '../core/project/storage';
import { createDefaultSceneObject, isManuallyEditableMeshObject } from '../core/project/hierarchy';
import { createDefaultProceduralGraph } from '../core/nodes/nodeGraphTypes';
import { LeftToolSidebar } from './LeftToolSidebar';
import { ViewportDisplaySelector } from './ViewportDisplaySelector';
import { ModifierStackPanel } from './ModifierStackPanel';
import { useModelerStore } from '../state/useModelerStore';
import { DEFAULT_SCULPT_SETTINGS, SCULPT_BRUSH_DEFS } from '../core/mesh/sculptBrushes';

describe('LOOPA Sculpt Visual Brushes, Quick Remesh & Wireframe Overlay UI', () => {
  it('renders illustrative 3D brush cards and quick Remesh button in both expanded and compact sidebar modes', () => {
    const onRunVoxelRemesh = vi.fn().mockResolvedValue({ ok: true });
    const onSelectSculptBrush = vi.fn();
    const cube = createDefaultSceneObject('col_default');

    const baseProps = {
      displayMode: 'expanded' as const,
      barhomeVisible: true,
      moduleOrder: ['sculptBrushes' as const],
      expandedModules: {
        tools: true,
        selection: true,
        editOps: true,
        uvs: true,
        normals: true,
        shading: true,
        view: true,
        proportional: true,
        sculptBrushes: true,
        additional: true,
        nodesTools: true,
        nodesCreate: true,
        nodesView: true,
      },
      onToggleModuleExpanded: vi.fn(),
      onReorderModules: vi.fn(),
      onResetModuleLayout: vi.fn(),
      workMode: 'sculpt' as const,
      editSelectionMode: 'vertex' as const,
      vertexSelectionTool: 'single' as const,
      edgeSelectionTool: 'single' as const,
      faceSelectionTool: 'single' as const,
      activeTool: 'select' as const,
      moveSubMode: 'standard' as const,
      axisConstraint: 'none' as const,
      activeOperatorType: null,
      canEditSelected: true,
      hasSelectedObject: true,
      hasSelectedComponents: false,
      multiSelectTouch: false,
      xrayEditMode: false,
      showFaceOrientation: false,
      showGrid: true,
      proportionalConfig: DEFAULT_MODELER_SETTINGS.proportionalEditing,
      touchSettings: createDefaultTouchSettings(),
      onSelectTool: vi.fn(),
      onSelectMoveSubMode: vi.fn(),
      onChangeAxisConstraint: vi.fn(),
      onGQuickTapMove: vi.fn(),
      onGHoldSlide: vi.fn(),
      onChangeEditSelectionMode: vi.fn(),
      onChangeVertexSelectionTool: vi.fn(),
      onChangeEdgeSelectionTool: vi.fn(),
      onChangeFaceSelectionTool: vi.fn(),
      onToggleMultiSelectTouch: vi.fn(),
      onSelectAll: vi.fn(),
      onDeselectAll: vi.fn(),
      onSelectConnected: vi.fn(),
      onStartOperator: vi.fn(),
      onFillSelection: vi.fn(),
      onConnectVertexPath: vi.fn(),
      onExecuteContextualDelete: vi.fn(),
      onToggleFaceOrientation: vi.fn(),
      onRecalculateOutside: vi.fn(),
      onFlipNormals: vi.fn(),
      onToggleXray: vi.fn(),
      onToggleGrid: vi.fn(),
      onMarkSeams: vi.fn(),
      onSelectSeams: vi.fn(),
      onDeselectSeams: vi.fn(),
      onToggleProportional: vi.fn(),
      onToggleProportionalConnected: vi.fn(),
      onChangeProportionalFalloff: vi.fn(),
      onChangeProportionalRadius: vi.fn(),
      onAddPrimitive: vi.fn(),
      sculptSettings: DEFAULT_SCULPT_SETTINGS,
      selectedMeshObject: cube,
      onSelectSculptBrush,
      onUpdateSculptSettings: vi.fn(),
      onRunVoxelRemesh,
      onDuplicateObject: vi.fn(),
      onApplyObjectTransform: vi.fn(),
      onCenterObjectOrigin: vi.fn(),
      onSeparateSelectedGeometry: vi.fn(),
      onFocusCamera: vi.fn(),
      onOpenToolSettings: vi.fn(),
    };

    const { rerender } = render(<LeftToolSidebar {...baseProps} />);

    // All 10 brushes render SVG clay thumbnails and respond to click
    for (const brush of SCULPT_BRUSH_DEFS) {
      const btn = screen.getByTestId(`sculpt-brush-${brush.id}`);
      expect(btn.querySelector('svg')).not.toBeNull();
    }
    fireEvent.click(screen.getByTestId('sculpt-brush-clay_strips'));
    expect(onSelectSculptBrush).toHaveBeenCalledWith('clay_strips');

    // Quick Remesh button is visible and opens confirmation in expanded mode
    fireEvent.click(screen.getByTestId('sculpt-quick-remesh-btn'));
    fireEvent.click(screen.getByTestId('voxel-remesh-execute-btn'));
    expect(onRunVoxelRemesh).toHaveBeenCalledWith(cube.id, 0.08, true);

    const onDuplicateSelectedComponents = vi.fn();
    rerender(
      <LeftToolSidebar
        {...baseProps}
        workMode="edit"
        hasSelectedComponents
        moduleOrder={['additional']}
        onDuplicateSelectedComponents={onDuplicateSelectedComponents}
      />,
    );
    fireEvent.click(screen.getByTestId('sidebar-duplicate-selection'));
    expect(onDuplicateSelectedComponents).toHaveBeenCalledTimes(1);

    // Compact mode also exposes quick Remesh & visual brush thumbnails
    rerender(<LeftToolSidebar {...baseProps} displayMode="compact" />);
    expect(screen.getByTestId('sculpt-quick-remesh-btn')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sculpt-quick-remesh-btn'));
    fireEvent.click(screen.getByTestId('voxel-remesh-compact-apply-btn'));
    expect(onRunVoxelRemesh).toHaveBeenCalledTimes(2);
  });

  it('renders wireframe overlay toggle right beside Solid mode and toggles state cleanly', () => {
    const onToggleWireframeOverlay = vi.fn();
    render(
      <ViewportDisplaySelector
        displayMode="solid"
        xrayTransparency={50}
        showWireframeOverlay={false}
        onSelectDisplayMode={vi.fn()}
        onChangeXrayTransparency={vi.fn()}
        onToggleWireframeOverlay={onToggleWireframeOverlay}
      />,
    );

    const toggle = screen.getByTestId('viewport-wireframe-overlay-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(onToggleWireframeOverlay).toHaveBeenCalledTimes(1);
  });
});

describe('Geometry Nodes in Liner Modifiers + Aplicar Bake', () => {
  it('renders Geometry Nodes card inside ModifierStackPanel and fires onApplyProceduralNodesModifier', () => {
    const proceduralObj = createDefaultSceneObject('col_default');
    proceduralObj.name = 'ProceduralGrid';
    proceduralObj.proceduralNodeGraph = createDefaultProceduralGraph();

    const onApplyProceduralNodesModifier = vi.fn();
    render(
      <ModifierStackPanel
        selectedObject={proceduralObj}
        sceneObjects={[proceduralObj]}
        diagnostics={{}}
        evaluatedVertexCount={8}
        evaluatedFaceCount={6}
        hasActiveModifiers={false}
        onAddModifier={vi.fn()}
        onUpdateModifier={vi.fn()}
        onReorderModifier={vi.fn()}
        onRemoveModifier={vi.fn()}
        onApplyModifier={vi.fn()}
        onApplyProceduralNodesModifier={onApplyProceduralNodesModifier}
        onOpenObjectInNodes={vi.fn()}
      />,
    );

    expect(screen.getByTestId('geometry-nodes-modifier-card')).toBeInTheDocument();
    expect(screen.queryByText(/Sin modificadores activos/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('liner-apply-geometry-nodes-btn'));
    expect(onApplyProceduralNodesModifier).toHaveBeenCalledWith(proceduralObj.id);
  });

  it('duplicates selected edit geometry and adds primitives to the same mesh in Edit Mode', () => {
    const { result } = renderHook(() => useModelerStore());

    act(() => {
      result.current.addPrimitive('cube');
    });

    const objectId = result.current.selectedObjectId;
    expect(objectId).toBeTruthy();
    const originalObject = result.current.renderedObjects.find(
      (object) => object.id === objectId,
    );
    const originalFaceCount = originalObject?.mesh.faces.length ?? 0;
    expect(originalFaceCount).toBeGreaterThan(0);

    act(() => {
      result.current.toggleWorkMode('edit');
    });
    act(() => {
      result.current.changeEditSelectionMode('face');
    });
    act(() => {
      result.current.selectAllEditComponents();
    });
    act(() => {
      result.current.duplicateSelectedEditComponents();
    });

    expect(result.current.workMode).toBe('edit');
    expect(result.current.selectedComponentIds.size).toBe(originalFaceCount);
    expect(
      result.current.renderedObjects.find((object) => object.id === objectId)?.mesh
        .faces.length,
    ).toBe(originalFaceCount * 2);

    act(() => {
      result.current.addPrimitive('plane');
    });

    expect(result.current.workMode).toBe('edit');
    expect(
      result.current.renderedObjects.find((object) => object.id === objectId)?.mesh
        .faces.length,
    ).toBe(originalFaceCount * 2 + 1);
    expect(result.current.selectedComponentIds.size).toBe(1);
  });

  it('bakes procedural Geometry Nodes object into an editable standard mesh with undo support', () => {
    const { result } = renderHook(() => useModelerStore());

    let procId = '';
    act(() => {
      procId = result.current.createProceduralObject(
        createDefaultProceduralGraph(),
        'MiMallaProcedural',
      );
    });

    const beforeObj = result.current.renderedObjects.find((o) => o.id === procId);
    expect(beforeObj?.proceduralNodeGraph).toBeDefined();
    expect(isManuallyEditableMeshObject(beforeObj, result.current.renderedObjects)).toBe(false);

    // Toggle wireframe overlay setting in store
    expect(Boolean(result.current.settings.showWireframeOverlay)).toBe(false);
    act(() => {
      result.current.toggleWireframeOverlay();
    });
    expect(result.current.settings.showWireframeOverlay).toBe(true);

    // Apply Geometry Nodes modifier
    act(() => {
      result.current.applyProceduralNodesModifier(procId);
    });

    const afterObj = result.current.renderedObjects.find((o) => o.id === procId);
    expect(afterObj?.proceduralNodeGraph).toBeUndefined();
    expect(afterObj?.geometryOrigin).toBe('original');
    expect(afterObj?.mesh.vertices.length).toBeGreaterThan(0);
    expect(isManuallyEditableMeshObject(afterObj, result.current.renderedObjects)).toBe(true);

    // Undo restores procedural state
    act(() => {
      result.current.undo();
    });
    const undoneObj = result.current.renderedObjects.find((o) => o.id === procId);
    expect(undoneObj?.proceduralNodeGraph).toBeDefined();
    expect(isManuallyEditableMeshObject(undoneObj, result.current.renderedObjects)).toBe(false);
  });
});
