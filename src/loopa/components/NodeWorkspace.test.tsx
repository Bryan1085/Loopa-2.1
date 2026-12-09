import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createDefaultProceduralGraph } from "../core/nodes/nodeGraphTypes";
import { evaluateProceduralNodeGraph } from "../core/nodes/evaluateNodeGraph";
import { createMaterialAsset } from "../core/project/hierarchy";
import type { SceneObjectData } from "../core/project/types";
import { NodeWorkspace } from "./NodeWorkspace";
import { NodeWorkspaceSplit } from "./NodeWorkspaceSplit";
import { ProjectEcosystemLauncherModal } from "./ProjectEcosystemLauncherModal";

if (!window.PointerEvent) {
  class PointerEventForTests extends MouseEvent {
    pointerId: number;

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    value: PointerEventForTests,
  });
}

function makeProceduralObject(): SceneObjectData {
  const graph = createDefaultProceduralGraph();
  const evalRes = evaluateProceduralNodeGraph(graph);
  return {
    id: "proc-obj-1",
    name: "Cubo Procedural",
    objectType: "mesh",
    primitiveType: "cube",
    collectionId: "col_1",
    mesh: evalRes.mesh!,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    visible: true,
    locked: false,
    shading: "flat",
    modifiers: [],
    proceduralNodeGraph: graph,
  };
}

function addNodeFromCatalog(searchText: string, nodeTitle: string) {
  fireEvent.click(screen.getByRole("button", { name: "Agregar nodo" }));
  const search = screen.getByRole("textbox", {
    name: "Buscar nodo por nombre o categoría",
  });
  fireEvent.change(search, { target: { value: searchText } });
  const popup = screen.getByTestId("procedural-node-spawn-popup");
  fireEvent.click(within(popup).getByText(nodeTitle, { exact: true }));
}

describe("NodeWorkspace & NodeWorkspaceSplit", () => {
  it("removes the separate new-graph action while keeping node insertion", () => {
    const obj = makeProceduralObject();
    render(
      <NodeWorkspace
        selectedObject={obj}
        objects={[obj]}
        materials={[]}
        onSelectObject={vi.fn()}
        onCreateProceduralObject={vi.fn()}
        onUpdateObjectProceduralGraph={vi.fn()}
        onPushNodeHistory={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /nuevo grafo/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Agregar nodo" }),
    ).toBeInTheDocument();
  });

  it("opens the node catalog in a centered overlay outside the zoomable canvas", () => {
    const obj = makeProceduralObject();
    render(
      <NodeWorkspace
        selectedObject={obj}
        objects={[obj]}
        materials={[]}
        onSelectObject={vi.fn()}
        onCreateProceduralObject={vi.fn()}
        onUpdateObjectProceduralGraph={vi.fn()}
        onPushNodeHistory={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Agregar nodo" }));
    const dialog = screen.getByRole("dialog", { name: "Agregar nodo" });
    expect(dialog.parentElement).toHaveClass(
      "fixed",
      "inset-0",
      "flex",
      "items-center",
      "justify-center",
    );
    expect(dialog.parentElement?.parentElement).toBe(document.body);
  });

  it("renders dual viewports (Mundo 3D + Editor de Nodos), resizes divider, and toggles 3D visibility", () => {
    const obj = makeProceduralObject();
    const mat = createMaterialAsset({ id: "mat-node-1", name: "Cian" });
    render(
      <NodeWorkspaceSplit
        enabled
        reserveTopLeftCorner
        reserveTopLeftWrench
        editor={
          <NodeWorkspace
            selectedObject={obj}
            objects={[obj]}
            materials={[mat]}
            onSelectObject={vi.fn()}
            onCreateProceduralObject={vi.fn()}
            onUpdateObjectProceduralGraph={vi.fn()}
            onPushNodeHistory={vi.fn()}
          />
        }
      >
        <main>Mundo 3D</main>
      </NodeWorkspaceSplit>,
    );

    expect(screen.getByTestId("node-world-viewport")).toBeVisible();
    expect(screen.getByTestId("node-editor-viewport")).toBeVisible();
    expect(screen.getByText("Mundo 3D")).toBeVisible();
    expect(screen.getAllByText("Cube")[0]).toBeVisible();
    expect(screen.getAllByText("Transform Geometry")[0]).toBeVisible();
    expect(screen.getAllByText("Subdivide Mesh")[0]).toBeVisible();
    expect(screen.getAllByText("Group Output")[0]).toBeVisible();

    const split = screen.getByTestId("node-workspace-split");
    Object.defineProperty(split, "getBoundingClientRect", {
      value: () =>
        ({
          left: 0,
          right: 1000,
          top: 0,
          bottom: 600,
          width: 1000,
          height: 600,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    });

    const divider = screen.getByTestId("node-workspace-divider");
    fireEvent.pointerDown(divider, {
      pointerId: 3,
      button: 0,
      clientX: 540,
    });
    fireEvent.pointerMove(divider, { pointerId: 3, clientX: 640 });
    expect(divider).toHaveAttribute("aria-valuenow", "64");
    fireEvent.pointerUp(divider, { pointerId: 3, clientX: 640 });

    const toggleBtn = screen.getByTestId("node-toggle-3d-viewport");
    fireEvent.click(toggleBtn);
    expect(screen.getByTestId("node-world-viewport")).toHaveStyle({
      display: "none",
    });

    fireEvent.click(screen.getByTestId("node-toggle-3d-viewport"));
    expect(screen.getByTestId("node-world-viewport")).toHaveStyle({
      display: "block",
    });
  });

  it("removes graph, template, and node-creator toolbar controls", () => {
    const obj = makeProceduralObject();
    render(
      <NodeWorkspace
        selectedObject={obj}
        objects={[obj]}
        materials={[]}
        onSelectObject={vi.fn()}
        onCreateProceduralObject={vi.fn()}
        onUpdateObjectProceduralGraph={vi.fn()}
        onPushNodeHistory={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText("Objeto procedural activo")).toBeNull();
    expect(screen.queryByLabelText("Plantillas procedurales")).toBeNull();
    expect(screen.queryByTestId("open-node-creator-btn")).toBeNull();
    expect(screen.getByRole("button", { name: "Agregar nodo" })).toBeVisible();
  });

  it("includes LOOPA Nodes in ProjectEcosystemLauncherModal", () => {
    const onLaunchApp = vi.fn();
    render(
      <ProjectEcosystemLauncherModal
        isOpen
        project={{
          id: "p1",
          name: "Escena Procedural",
          createdAt: 1,
          updatedAt: 1,
          objectCount: 1,
          folderId: null,
        }}
        onClose={vi.fn()}
        onLaunchApp={onLaunchApp}
      />,
    );

    const nodesBtn = screen.getByTestId("launcher-app-nodes");
    expect(nodesBtn).toBeVisible();
    fireEvent.click(nodesBtn);
    expect(onLaunchApp).toHaveBeenCalledWith("nodes");
  });

  it("supports tap-to-connect socket wiring and disconnecting selected cables", () => {
    const initialObj = makeProceduralObject();
    const initialLinkCount = initialObj.proceduralNodeGraph!.links.length;
    const onUpdateSpy = vi.fn();
    const onPushHistory = vi.fn();

    const StatefulHarness = () => {
      const [objState, setObjState] = useState(initialObj);
      return (
        <NodeWorkspace
          selectedObject={objState}
          objects={[objState]}
          materials={[createMaterialAsset({ id: "mat-node-1", name: "Cian" })]}
          onSelectObject={vi.fn()}
          onCreateProceduralObject={vi.fn()}
          onUpdateObjectProceduralGraph={(id, graph, recordHistory) => {
            onUpdateSpy(id, graph, recordHistory);
            setObjState((prev) => ({ ...prev, proceduralNodeGraph: graph }));
          }}
          onPushNodeHistory={onPushHistory}
        />
      );
    };

    render(<StatefulHarness />);

    const viewport = screen.getByTestId("procedural-node-canvas-viewport");
    const linkHits = document.querySelectorAll('[data-node-link-hit="true"]');
    expect(linkHits.length).toBe(initialLinkCount);
    fireEvent.pointerDown(linkHits[0], { pointerId: 10, button: 0, clientX: 50, clientY: 50 });
    fireEvent.keyDown(viewport, { key: "Delete" });

    expect(onPushHistory).toHaveBeenCalledTimes(1);
    expect(onUpdateSpy).toHaveBeenCalledTimes(1);
    const [, graphAfterDisconnect] = onUpdateSpy.mock.calls[0];
    expect(graphAfterDisconnect.links.length).toBe(initialLinkCount - 1);

    const cubeNodeId = initialObj.proceduralNodeGraph!.nodes.find((n) => n.type === "cube")!.id;
    const outputNodeId = initialObj.proceduralNodeGraph!.nodes.find((n) => n.type === "group_output")!.id;

    const cubeOutSocket = document.querySelector(
      `[data-node-output-socket="true"][data-node-id="${cubeNodeId}"][data-socket-id="geometry"]`,
    ) as HTMLElement;
    const outputInSocket = document.querySelector(
      `[data-node-input-socket="true"][data-node-id="${outputNodeId}"][data-socket-id="geometry"]`,
    ) as HTMLElement;
    expect(cubeOutSocket).toBeTruthy();
    expect(outputInSocket).toBeTruthy();

    fireEvent.pointerDown(cubeOutSocket, { pointerId: 11, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(viewport, { pointerId: 11, button: 0, clientX: 100, clientY: 100 });

    fireEvent.pointerDown(outputInSocket, { pointerId: 12, button: 0, clientX: 200, clientY: 200 });
    fireEvent.pointerUp(viewport, { pointerId: 12, button: 0, clientX: 200, clientY: 200 });

    expect(onUpdateSpy).toHaveBeenCalledTimes(2);
    const [, graphAfterWire] = onUpdateSpy.mock.calls[1];
    expect(
      graphAfterWire.links.some(
        (l: { fromNodeId: string; toNodeId: string }) =>
          l.fromNodeId === cubeNodeId && l.toNodeId === outputNodeId,
      ),
    ).toBe(true);
  });

  it("updates Set Material and Extrude Axis node parameters with history", () => {
    const initialObj = makeProceduralObject();
    const matA = createMaterialAsset({ id: "mat-a", name: "Acero" });
    const matB = createMaterialAsset({ id: "mat-b", name: "Cobre" });
    const onUpdateSpy = vi.fn();
    const onPushHistory = vi.fn();

    const StatefulHarness = () => {
      const [objState, setObjState] = useState(initialObj);
      return (
        <NodeWorkspace
          selectedObject={objState}
          objects={[objState]}
          materials={[matA, matB]}
          onSelectObject={vi.fn()}
          onCreateProceduralObject={vi.fn()}
          onUpdateObjectProceduralGraph={(id, graph, recordHistory) => {
            onUpdateSpy(id, graph, recordHistory);
            setObjState((prev) => ({ ...prev, proceduralNodeGraph: graph }));
          }}
          onPushNodeHistory={onPushHistory}
        />
      );
    };

    render(<StatefulHarness />);

    addNodeFromCatalog("set material", "Set Material");
    addNodeFromCatalog("extrude mesh", "Extrude Mesh");

    const matSelect = screen.getByLabelText("Material asignado");
    fireEvent.change(matSelect, { target: { value: "mat-b" } });

    const axisSelect = screen.getByLabelText("Extrude Axis");
    fireEvent.change(axisSelect, { target: { value: "z" } });

    const lastCall = onUpdateSpy.mock.calls.at(-1);
    expect(lastCall).toBeDefined();
    const updatedGraph = lastCall![1];
    const matNode = updatedGraph.nodes.find((n: { type: string }) => n.type === "set_material");
    const extrudeNode = updatedGraph.nodes.find((n: { type: string }) => n.type === "extrude_mesh");
    expect(matNode.params.material).toBe("mat-b");
    expect(extrudeNode.params.axis).toBe("z");
    expect(onPushHistory).toHaveBeenCalled();
  });

  it("adds Separate XYZ, Math, and Primitive Generator with dynamic socket & parameter switching", () => {
    const initialObj = makeProceduralObject();
    const onUpdateSpy = vi.fn();

    const StatefulHarness = () => {
      const [objState, setObjState] = useState(initialObj);
      return (
        <NodeWorkspace
          selectedObject={objState}
          objects={[objState]}
          materials={[]}
          onSelectObject={vi.fn()}
          onCreateProceduralObject={vi.fn()}
          onUpdateObjectProceduralGraph={(id, graph, recordHistory) => {
            onUpdateSpy(id, graph, recordHistory);
            setObjState((prev) => ({ ...prev, proceduralNodeGraph: graph }));
          }}
          onPushNodeHistory={vi.fn()}
        />
      );
    };

    render(<StatefulHarness />);

    addNodeFromCatalog("separate xyz", "Separate XYZ");
    addNodeFromCatalog("math", "Math");
    addNodeFromCatalog("primitive generator", "Primitive Generator");

    expect(screen.getAllByText("Separate XYZ").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Math").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Primitive Generator").length).toBeGreaterThan(0);

    // Math starts at Add (A & B sliders visible)
    expect(screen.getByLabelText("Math A")).toBeVisible();
    expect(screen.getByLabelText("Math B")).toBeVisible();

    const mathOpSelect = screen.getByLabelText("Operación Math");
    // Switch to Square Root -> B disappears dynamically
    fireEvent.change(mathOpSelect, { target: { value: "sqrt" } });
    expect(screen.queryByLabelText("Math B")).toBeNull();

    // Switch to Sine -> radian hint appears
    fireEvent.change(mathOpSelect, { target: { value: "sin" } });
    expect(screen.getByText(/Unidades: radianes/i)).toBeVisible();

    // Switch to Clamp -> Value, Min, Max sliders appear
    fireEvent.change(mathOpSelect, { target: { value: "clamp" } });
    expect(screen.getByLabelText("Math Value")).toBeVisible();
    expect(screen.getByLabelText("Math Min")).toBeVisible();
    expect(screen.getByLabelText("Math Max")).toBeVisible();

    // Primitive Generator starts at Cube, switches to Icosphere, then Line
    expect(screen.getByLabelText("Primitive Cube Size X")).toBeVisible();
    const primSelect = screen.getByLabelText("Tipo de primitiva");
    fireEvent.change(primSelect, { target: { value: "icosphere" } });
    expect(screen.queryByLabelText("Primitive Cube Size X")).toBeNull();
    expect(screen.getByLabelText("Primitive Icosphere Subdivisions")).toBeVisible();

    fireEvent.change(primSelect, { target: { value: "line" } });
    expect(screen.getByLabelText("Primitive Line Count")).toBeVisible();
  });

  it("adds Seleccionar Elementos, Delete Geometry, Array, and Realize Instances with dynamic mode switching", () => {
    const initialObj = makeProceduralObject();

    const StatefulHarness = () => {
      const [objState, setObjState] = useState(initialObj);
      return (
        <NodeWorkspace
          selectedObject={objState}
          objects={[objState]}
          materials={[]}
          onSelectObject={vi.fn()}
          onCreateProceduralObject={vi.fn()}
          onUpdateObjectProceduralGraph={(_id, graph) => {
            setObjState((prev) => ({ ...prev, proceduralNodeGraph: graph }));
          }}
          onPushNodeHistory={vi.fn()}
        />
      );
    };

    render(<StatefulHarness />);

    addNodeFromCatalog("seleccionar elementos", "Seleccionar Elementos");
    addNodeFromCatalog("delete geometry", "Delete Geometry");
    addNodeFromCatalog("array", "Array");
    addNodeFromCatalog("realize instances", "Realize Instances");

    expect(screen.getAllByText("Seleccionar Elementos").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Delete Geometry").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Array").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Realize Instances").length).toBeGreaterThan(0);

    // Seleccionar Elementos starts in 'index' mode -> index input visible, switch to 'range' -> range inputs appear
    expect(screen.getByLabelText("Índice de selección")).toBeVisible();
    const selModeSelect = screen.getByLabelText("Modo de selección");
    fireEvent.change(selModeSelect, { target: { value: "range" } });
    expect(screen.queryByLabelText("Índice de selección")).toBeNull();
    expect(screen.getByLabelText("Inicio de rango")).toBeVisible();
    expect(screen.getByLabelText("Fin de rango")).toBeVisible();
    expect(screen.getByLabelText("Invertir selección")).toBeVisible();

    // Array starts in 'linear' mode -> switch to 'radial' exposes Radius, Angle, Axis, Align to Center
    expect(screen.queryByLabelText("Array Radius")).toBeNull();
    const arrayModeSelect = screen.getByLabelText("Modo Array");
    fireEvent.change(arrayModeSelect, { target: { value: "radial" } });
    expect(screen.getByLabelText("Array Radius")).toBeVisible();
    expect(screen.getByLabelText("Array Angle")).toBeVisible();
    expect(screen.getByLabelText("Eje radial Array")).toBeVisible();
    expect(screen.getByLabelText("Alinear copias al centro")).toBeVisible();
    expect(screen.getByLabelText("Usar instancias en Array")).toBeChecked();
  });

  it("adds Mesh Edit node with dynamic operation switching", () => {
    const initialObj = makeProceduralObject();

    const StatefulHarness = () => {
      const [objState, setObjState] = useState(initialObj);
      return (
        <NodeWorkspace
          selectedObject={objState}
          objects={[objState]}
          materials={[]}
          onSelectObject={vi.fn()}
          onCreateProceduralObject={vi.fn()}
          onUpdateObjectProceduralGraph={(_id, graph) => {
            setObjState((prev) => ({ ...prev, proceduralNodeGraph: graph }));
          }}
          onPushNodeHistory={vi.fn()}
        />
      );
    };

    render(<StatefulHarness />);

    const addSelect = screen.getByLabelText("Tipo de nodo procedural para añadir");
    fireEvent.change(addSelect, { target: { value: "mesh_edit" } });

    expect(screen.getAllByText("Mesh Edit").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Mesh Edit Distance")).toBeVisible();

    const opSelect = screen.getByLabelText("Operación Mesh Edit");
    fireEvent.change(opSelect, { target: { value: "move" } });
    expect(screen.queryByLabelText("Mesh Edit Distance")).toBeNull();
    expect(screen.getByLabelText("Translation X")).toBeVisible();

    fireEvent.change(opSelect, { target: { value: "inset" } });
    expect(screen.getByLabelText("Mesh Edit Thickness")).toBeVisible();
    expect(screen.getByLabelText("Mesh Edit Depth")).toBeVisible();
  });
});

