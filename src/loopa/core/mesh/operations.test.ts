import { describe, expect, it } from 'vitest';
import { EditableMesh } from './EditableMesh';
import {
  appendMeshGeometry,
  duplicateSelectedGeometry,
  selectConnectedComponents,
} from './operations';

function createSeparatedTriangles() {
  const mesh = new EditableMesh();
  const first = [
    mesh.addVertex(0, 0, 0),
    mesh.addVertex(1, 0, 0),
    mesh.addVertex(0, 1, 0),
  ];
  const second = [
    mesh.addVertex(3, 0, 0),
    mesh.addVertex(4, 0, 0),
    mesh.addVertex(3, 1, 0),
  ];
  const firstFace = mesh.addFace(first.map((vertex) => vertex.id), 'first');
  const secondFace = mesh.addFace(second.map((vertex) => vertex.id), 'second');
  if (!firstFace || !secondFace) throw new Error('Failed to create test faces');
  firstFace.uvs = [[0, 0], [1, 0], [0, 1]];
  return { mesh, firstFace, secondFace };
}

describe('mesh component selection and duplication', () => {
  it('appends primitive geometry using new component identifiers', () => {
    const { mesh: source, firstFace } = createSeparatedTriangles();
    const target = new EditableMesh();
    const targetVertices = [
      target.addVertex(-1, 0, 0),
      target.addVertex(-2, 0, 0),
      target.addVertex(-1, 1, 0),
    ];
    target.addFace(targetVertices.map((vertex) => vertex.id));

    const appended = appendMeshGeometry(target, source);

    expect(target.vertices).toHaveLength(source.vertices.length + 3);
    expect(target.edges).toHaveLength(source.edges.length + 3);
    expect(target.faces).toHaveLength(source.faces.length + 1);
    expect(appended.faceIds.get(firstFace.id)).not.toBe(firstFace.id);
  });

  it('selects only the disconnected island containing the seed component', () => {
    const { mesh, firstFace, secondFace } = createSeparatedTriangles();

    expect(
      selectConnectedComponents(mesh, 'face', new Set([firstFace.id])),
    ).toEqual(new Set([firstFace.id]));
    expect(firstFace.id).not.toBe(secondFace.id);
  });

  it('duplicates selected faces with independent vertices and face data', () => {
    const { mesh, firstFace, secondFace } = createSeparatedTriangles();

    const duplicates = duplicateSelectedGeometry(
      mesh,
      'face',
      new Set([firstFace.id]),
    );

    expect(mesh.faces).toHaveLength(3);
    expect(mesh.vertices).toHaveLength(9);
    expect(mesh.edges).toHaveLength(9);
    expect(mesh.getFace(duplicates.faceIds.get(firstFace.id)!)?.materialId).toBe(
      'first',
    );
    expect(mesh.getFace(duplicates.faceIds.get(firstFace.id)!)?.uvs).toEqual(
      firstFace.uvs,
    );
    expect(duplicates.faceIds.has(secondFace.id)).toBe(false);
    expect(new Set(duplicates.vertexIds.values()).size).toBe(3);
  });
});
