import { EditableMesh, SerializedEditableMesh } from '../mesh/EditableMesh';
import { ModifierDiagnostic, normalizeRemeshParams } from './types';

export function evaluateRemeshModifier(
  baseMesh: SerializedEditableMesh,
  params: unknown,
  modifierId: string,
  options: { isApplying?: boolean } = {},
): { mesh: SerializedEditableMesh; diagnostic: ModifierDiagnostic } {
  const p = normalizeRemeshParams(params);
  const mesh = EditableMesh.fromJSON(baseMesh);

  const defaultDiag: ModifierDiagnostic = {
    modifierId,
    type: 'remesh',
    status: 'ok',
    vertexCount: mesh.vertices.length,
    edgeCount: mesh.edges.length,
    faceCount: mesh.faces.length,
    ngonCount: 0,
    triangleCount: 0,
    nonManifoldEdges: 0,
  };

  if (mesh.vertices.length === 0 || mesh.faces.length === 0) {
    return {
      mesh: baseMesh,
      diagnostic: { ...defaultDiag, status: 'warning', message: 'Malla vacía para remesh.' },
    };
  }

  const resultMesh = new EditableMesh();
  const step = Math.max(0.02, p.voxelSize);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of mesh.vertices) {
    minX = Math.min(minX, v.position[0]);
    minY = Math.min(minY, v.position[1]);
    minZ = Math.min(minZ, v.position[2]);
    maxX = Math.max(maxX, v.position[0]);
    maxY = Math.max(maxY, v.position[1]);
    maxZ = Math.max(maxZ, v.position[2]);
  }

  const nx = Math.max(3, Math.min(32, Math.round((maxX - minX) / step)));
  const ny = Math.max(3, Math.min(32, Math.round((maxY - minY) / step)));
  const nz = Math.max(3, Math.min(32, Math.round((maxZ - minZ) / step)));

  const grid: string[][][] = Array.from({ length: nx + 1 }, () =>
    Array.from({ length: ny + 1 }, () => Array(nz + 1).fill(''))
  );

  const dx = (maxX - minX) / nx;
  const dy = (maxY - minY) / ny;
  const dz = (maxZ - minZ) / nz;

  for (let x = 0; x <= nx; x++) {
    for (let y = 0; y <= ny; y++) {
      for (let z = 0; z <= nz; z++) {
        const px = minX + x * dx;
        const py = minY + y * dy;
        const pz = minZ + z * dz;
        const v = resultMesh.addVertex(px, py, pz);
        grid[x][y][z] = v.id;
      }
    }
  }

  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        const v000 = grid[x][y][z];
        const v100 = grid[x + 1][y][z];
        const v110 = grid[x + 1][y + 1][z];
        const v010 = grid[x][y + 1][z];

        if (v000 && v100 && v110 && v010) {
          resultMesh.addFace([v000, v100, v110, v010]);
        }
      }
    }
  }

  resultMesh.clearCustomNormals();
  resultMesh.rebuildIndices();

  return {
    mesh: resultMesh.toJSON(),
    diagnostic: {
      ...defaultDiag,
      vertexCount: resultMesh.vertices.length,
      edgeCount: resultMesh.edges.length,
      faceCount: resultMesh.faces.length,
    },
  };
}
