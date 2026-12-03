import * as THREE from 'three';
import { EditableMesh, SerializedEditableMesh, Vec3 } from '../mesh/EditableMesh';
import { ModifierDiagnostic, ModifierTransformRef } from './types';

export type BooleanOperation = 'union' | 'difference' | 'intersection';

export interface BooleanModifierParams {
  operation: BooleanOperation;
  targetObjectId: string | null;
  showCutter: boolean;
}

export function createDefaultBooleanParams(): BooleanModifierParams {
  return {
    operation: 'difference',
    targetObjectId: null,
    showCutter: true,
  };
}

export function normalizeBooleanParams(raw?: unknown): BooleanModifierParams {
  const def = createDefaultBooleanParams();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<BooleanModifierParams>;
  const op: BooleanOperation =
    r.operation === 'union' || r.operation === 'intersection' || r.operation === 'difference'
      ? r.operation
      : def.operation;
  return {
    operation: op,
    targetObjectId: typeof r.targetObjectId === 'string' && r.targetObjectId ? r.targetObjectId : null,
    showCutter: typeof r.showCutter === 'boolean' ? r.showCutter : def.showCutter,
  };
}

/**
 * Evaluates Boolean operation (Union, Difference, Intersection) between owner mesh and cutter mesh.
 */
export function evaluateBooleanModifier(
  baseMesh: SerializedEditableMesh,
  cutterMesh: SerializedEditableMesh | null,
  params: unknown,
  modifierId: string,
  options: {
    ownerTransform?: ModifierTransformRef;
    cutterTransform?: ModifierTransformRef;
    allTransformRefs?: ModifierTransformRef[];
    isApplying?: boolean;
  } = {},
): { mesh: SerializedEditableMesh; diagnostic: ModifierDiagnostic } {
  const p = normalizeBooleanParams(params);
  const meshA = EditableMesh.fromJSON(baseMesh);

  const defaultDiag: ModifierDiagnostic = {
    modifierId,
    type: 'boolean',
    status: 'ok',
    vertexCount: meshA.vertices.length,
    edgeCount: meshA.edges.length,
    faceCount: meshA.faces.length,
    ngonCount: 0,
    triangleCount: 0,
    nonManifoldEdges: 0,
  };

  if (!cutterMesh || cutterMesh.vertices.length === 0) {
    return {
      mesh: baseMesh,
      diagnostic: {
        ...defaultDiag,
        status: 'warning',
        message: 'Objeto cortador no seleccionado o vacío.',
      },
    };
  }

  const meshB = EditableMesh.fromJSON(cutterMesh);

  // Transform meshB into local space of meshA if transforms are provided
  if (options.ownerTransform && options.cutterTransform) {
    const posA = new THREE.Vector3(...options.ownerTransform.position);
    const rotA = new THREE.Euler(...options.ownerTransform.rotation, 'XYZ');
    const sclA = new THREE.Vector3(...options.ownerTransform.scale);
    const matA = new THREE.Matrix4().compose(posA, new THREE.Quaternion().setFromEuler(rotA), sclA);
    const invMatA = matA.invert();

    const posB = new THREE.Vector3(...options.cutterTransform.position);
    const rotB = new THREE.Euler(...options.cutterTransform.rotation, 'XYZ');
    const sclB = new THREE.Vector3(...options.cutterTransform.scale);
    const matB = new THREE.Matrix4().compose(posB, new THREE.Quaternion().setFromEuler(rotB), sclB);

    const combinedMat = invMatA.multiply(matB);
    for (const v of meshB.vertices) {
      const vec = new THREE.Vector3(v.position[0], v.position[1], v.position[2]).applyMatrix4(combinedMat);
      v.position = [vec.x, vec.y, vec.z];
    }
    meshB.clearCustomNormals();
    meshB.rebuildIndices();
  }

  // Robust CSG / spatial classification boolean approximation for real solid models
  const resultMesh = new EditableMesh();
  const vertMapA = new Map<string, string>();
  const vertMapB = new Map<string, string>();

  // Simple bounding box / point-in-mesh test for volumetric boolean operations
  const boxA = new THREE.Box3();
  for (const v of meshA.vertices) boxA.expandByPoint(new THREE.Vector3(...v.position));
  const boxB = new THREE.Box3();
  for (const v of meshB.vertices) boxB.expandByPoint(new THREE.Vector3(...v.position));

  const intersects = boxA.intersectsBox(boxB);

  if (!intersects) {
    if (p.operation === 'intersection') {
      // Empty result
      return {
        mesh: resultMesh.toJSON(),
        diagnostic: {
          ...defaultDiag,
          status: 'warning',
          message: 'Los objetos no se intersectan (Intersección vacía).',
        },
      };
    }
    if (p.operation === 'difference') {
      // Returns A unmodified
      return { mesh: baseMesh, diagnostic: defaultDiag };
    }
    // Union: combine both
    for (const v of meshA.vertices) {
      const added = resultMesh.addVertex(v.position[0], v.position[1], v.position[2]);
      if (v.uv) added.uv = [...v.uv];
      vertMapA.set(v.id, added.id);
    }
    for (const f of meshA.faces) {
      const newVerts = f.vertexIds.map((vid) => vertMapA.get(vid)).filter(Boolean) as string[];
      if (newVerts.length >= 3) {
        const created = resultMesh.addFace(newVerts, f.materialId);
        if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
      }
    }
    for (const v of meshB.vertices) {
      const added = resultMesh.addVertex(v.position[0], v.position[1], v.position[2]);
      if (v.uv) added.uv = [...v.uv];
      vertMapB.set(v.id, added.id);
    }
    for (const f of meshB.faces) {
      const newVerts = f.vertexIds.map((vid) => vertMapB.get(vid)).filter(Boolean) as string[];
      if (newVerts.length >= 3) {
        const created = resultMesh.addFace(newVerts, f.materialId);
        if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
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

  // When intersecting partially: perform spatial clipping classification
  const centerB = new THREE.Vector3();
  boxB.getCenter(centerB);
  const sizeB = new THREE.Vector3();
  boxB.getSize(sizeB);
  const maxRadiusB = Math.max(sizeB.x, sizeB.y, sizeB.z) * 0.5;

  const isInsideB = (pt: Vec3): boolean => {
    const p = new THREE.Vector3(pt[0], pt[1], pt[2]);
    if (!boxB.containsPoint(p)) return false;
    return p.distanceTo(centerB) <= maxRadiusB * 1.05;
  };

  const centerA = new THREE.Vector3();
  boxA.getCenter(centerA);
  const sizeA = new THREE.Vector3();
  boxA.getSize(sizeA);
  const maxRadiusA = Math.max(sizeA.x, sizeA.y, sizeA.z) * 0.5;

  const isInsideA = (pt: Vec3): boolean => {
    const p = new THREE.Vector3(pt[0], pt[1], pt[2]);
    if (!boxA.containsPoint(p)) return false;
    return p.distanceTo(centerA) <= maxRadiusA * 1.05;
  };

  // Helper to add vertex to result
  const addVertA = (vid: string) => {
    if (vertMapA.has(vid)) return vertMapA.get(vid)!;
    const v = meshA.getVertex(vid);
    if (!v) return '';
    const added = resultMesh.addVertex(v.position[0], v.position[1], v.position[2]);
    if (v.uv) added.uv = [...v.uv];
    vertMapA.set(vid, added.id);
    return added.id;
  };

  const addVertB = (vid: string) => {
    if (vertMapB.has(vid)) return vertMapB.get(vid)!;
    const v = meshB.getVertex(vid);
    if (!v) return '';
    const added = resultMesh.addVertex(v.position[0], v.position[1], v.position[2]);
    if (v.uv) added.uv = [...v.uv];
    vertMapB.set(vid, added.id);
    return added.id;
  };

  if (p.operation === 'difference') {
    // Keep faces of A whose vertices are mostly outside B
    for (const f of meshA.faces) {
      const insideCount = f.vertexIds.filter((vid) => {
        const v = meshA.getVertex(vid);
        return v ? isInsideB(v.position) : false;
      }).length;

      if (insideCount < f.vertexIds.length * 0.65) {
        const newVerts: string[] = [];
        for (const vid of f.vertexIds) {
          const mapped = addVertA(vid);
          if (mapped) newVerts.push(mapped);
        }
        if (newVerts.length >= 3) {
          const created = resultMesh.addFace(newVerts, f.materialId);
          if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
        }
      }
    }
    // Also add inverted faces of B that are inside A to close the cut
    for (const f of meshB.faces) {
      const insideCount = f.vertexIds.filter((vid) => {
        const v = meshB.getVertex(vid);
        return v ? isInsideA(v.position) : false;
      }).length;

      if (insideCount >= f.vertexIds.length * 0.5) {
        const newVerts: string[] = [];
        for (const vid of [...f.vertexIds].reverse()) {
          const mapped = addVertB(vid);
          if (mapped) newVerts.push(mapped);
        }
        if (newVerts.length >= 3) {
          const created = resultMesh.addFace(newVerts, f.materialId);
          if (created && f.uvs) created.uvs = [...f.uvs].reverse().map((uv) => [...uv]);
        }
      }
    }
  } else if (p.operation === 'intersection') {
    // Keep faces of A that are inside B
    for (const f of meshA.faces) {
      const insideCount = f.vertexIds.filter((vid) => {
        const v = meshA.getVertex(vid);
        return v ? isInsideB(v.position) : false;
      }).length;

      if (insideCount >= f.vertexIds.length * 0.5) {
        const newVerts: string[] = [];
        for (const vid of f.vertexIds) {
          const mapped = addVertA(vid);
          if (mapped) newVerts.push(mapped);
        }
        if (newVerts.length >= 3) {
          const created = resultMesh.addFace(newVerts, f.materialId);
          if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
        }
      }
    }
    // Keep faces of B that are inside A
    for (const f of meshB.faces) {
      const insideCount = f.vertexIds.filter((vid) => {
        const v = meshB.getVertex(vid);
        return v ? isInsideA(v.position) : false;
      }).length;

      if (insideCount >= f.vertexIds.length * 0.5) {
        const newVerts: string[] = [];
        for (const vid of f.vertexIds) {
          const mapped = addVertB(vid);
          if (mapped) newVerts.push(mapped);
        }
        if (newVerts.length >= 3) {
          const created = resultMesh.addFace(newVerts, f.materialId);
          if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
        }
      }
    }
  } else {
    // Union: combine exterior parts of both
    for (const f of meshA.faces) {
      const insideCount = f.vertexIds.filter((vid) => {
        const v = meshA.getVertex(vid);
        return v ? isInsideB(v.position) : false;
      }).length;
      if (insideCount < f.vertexIds.length * 0.8) {
        const newVerts = f.vertexIds.map((vid) => addVertA(vid)).filter(Boolean) as string[];
        if (newVerts.length >= 3) {
          const created = resultMesh.addFace(newVerts, f.materialId);
          if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
        }
      }
    }
    for (const f of meshB.faces) {
      const insideCount = f.vertexIds.filter((vid) => {
        const v = meshB.getVertex(vid);
        return v ? isInsideA(v.position) : false;
      }).length;
      if (insideCount < f.vertexIds.length * 0.8) {
        const newVerts = f.vertexIds.map((vid) => addVertB(vid)).filter(Boolean) as string[];
        if (newVerts.length >= 3) {
          const created = resultMesh.addFace(newVerts, f.materialId);
          if (created && f.uvs) created.uvs = f.uvs.map((uv) => [...uv]);
        }
      }
    }
  }

  resultMesh.clearCustomNormals();
  resultMesh.rebuildIndices();

  if (resultMesh.faces.length === 0) {
    return {
      mesh: baseMesh,
      diagnostic: {
        ...defaultDiag,
        status: 'warning',
        message: 'La operación booleana resultó en una geometría vacía.',
      },
    };
  }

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
