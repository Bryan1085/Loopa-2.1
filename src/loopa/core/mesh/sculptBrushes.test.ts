import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EditableMesh } from './EditableMesh';
import {
  createSculptStrokeSession,
  DEFAULT_SCULPT_SETTINGS,
  rollbackSculptStroke,
  stepSculptStroke,
} from './sculptBrushes';
import type { SculptBrushType } from '../project/types';

function createGridMesh(subdivisions: number): EditableMesh {
  const vertices = [];
  const edges = [];
  const faces = [];

  for (let y = 0; y <= subdivisions; y += 1) {
    for (let x = 0; x <= subdivisions; x += 1) {
      const index = y * (subdivisions + 1) + x;
      vertices.push({
        id: `v${index}`,
        position: [
          (x / subdivisions - 0.5) * 4,
          (y / subdivisions - 0.5) * 4,
          0,
        ] as [number, number, number],
      });
      if (x < subdivisions) {
        edges.push({
          id: `e${edges.length}`,
          v0: `v${index}`,
          v1: `v${index + 1}`,
        });
      }
      if (y < subdivisions) {
        edges.push({
          id: `e${edges.length}`,
          v0: `v${index}`,
          v1: `v${index + subdivisions + 1}`,
        });
      }
      if (x < subdivisions && y < subdivisions) {
        faces.push({
          id: `f${faces.length}`,
          vertexIds: [
            `v${index}`,
            `v${index + 1}`,
            `v${index + subdivisions + 2}`,
            `v${index + subdivisions + 1}`,
          ],
        });
      }
    }
  }

  return new EditableMesh({
    vertices,
    edges,
    faces,
    nextVertexNum: vertices.length + 1,
    nextEdgeNum: edges.length + 1,
    nextFaceNum: faces.length + 1,
  });
}

function createSession(
  mesh: EditableMesh,
  symmetry = false,
  brush: SculptBrushType = 'draw',
) {
  return createSculptStrokeSession({
    objectId: 'sculpt-benchmark',
    mesh,
    matrixWorld: new THREE.Matrix4(),
    settings: {
      ...DEFAULT_SCULPT_SETTINGS,
      brush,
      radius: 0.22,
      symmetry: { x: symmetry, y: false, z: false },
      dyntopo: { ...DEFAULT_SCULPT_SETTINGS.dyntopo!, enabled: false },
    },
    worldHit: new THREE.Vector3(0, 0, 0),
    worldNormal: new THREE.Vector3(0, 0, 1),
  });
}

describe('Sculpt brush spatial locality', () => {
  it('keeps dab candidate work local as mesh density increases', () => {
    const measurements: Array<{
      faces: number;
      vertices: number;
      candidates: number;
      fullScanCandidates: number;
      candidateReductionPct: number;
      setupMs: number;
      dabMedianMs: number;
    }> = [];

    for (const subdivisions of [32, 64, 128, 256]) {
      const mesh = createGridMesh(subdivisions);
      const setupStart = performance.now();
      const session = createSession(mesh);
      const setupMs = performance.now() - setupStart;

      expect(
        stepSculptStroke(
          session,
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, 0, 1),
          true,
        ),
      ).toBe(true);
      const dabTimes: number[] = [];
      for (let sample = 0; sample < 5; sample += 1) {
        const dabStart = performance.now();
        stepSculptStroke(
          session,
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, 0, 1),
          true,
        );
        dabTimes.push(performance.now() - dabStart);
      }
      const dabMedianMs = dabTimes.sort((a, b) => a - b)[2];

      expect(session.lastDabCandidateCount).toBeGreaterThan(0);
      expect(session.lastDabCandidateCount).toBeLessThan(mesh.vertices.length * 0.4);
      expect(session.lastDabAffectedVertexCount).toBeGreaterThan(0);
      measurements.push({
        faces: mesh.faces.length,
        vertices: mesh.vertices.length,
        candidates: session.lastDabCandidateCount,
        fullScanCandidates: mesh.vertices.length,
        candidateReductionPct: Number(
          (100 * (1 - session.lastDabCandidateCount / mesh.vertices.length)).toFixed(2),
        ),
        setupMs: Number(setupMs.toFixed(2)),
        dabMedianMs: Number(dabMedianMs.toFixed(2)),
      });
    }

    console.info('SCULPT_BENCHMARK', JSON.stringify(measurements));
  });

  it('preserves mirrored brush displacement with spatial queries', () => {
    const subdivisions = 40;
    const mesh = createGridMesh(subdivisions);
    const session = createSession(mesh, true);

    expect(
      stepSculptStroke(
        session,
        new THREE.Vector3(0.5, 0, 0),
        new THREE.Vector3(0, 0, 1),
        true,
      ),
    ).toBe(true);

    const row = subdivisions / 2;
    const leftIndex = row * (subdivisions + 1) + subdivisions / 2 - 5;
    const rightIndex = row * (subdivisions + 1) + subdivisions / 2 + 5;
    const leftZ = session.workingMesh.vertices[leftIndex].position[2];
    const rightZ = session.workingMesh.vertices[rightIndex].position[2];
    expect(leftZ).toBeGreaterThan(0);
    expect(rightZ).toBeCloseTo(leftZ, 8);
  });

  it('limits Grab capture and movement to the brush region', () => {
    const mesh = createGridMesh(64);
    const originalPositions = mesh.vertices.map((vertex) => [...vertex.position]);
    const session = createSession(mesh, false, 'grab');

    expect(session.grabCaptured.length).toBeGreaterThan(0);
    expect(session.grabCaptured.length).toBeLessThan(mesh.vertices.length * 0.1);
    expect(
      stepSculptStroke(
        session,
        new THREE.Vector3(0.2, 0, 0),
        new THREE.Vector3(0, 0, 1),
      ),
    ).toBe(true);

    const movedVertices = session.workingMesh.vertices.filter(
      (vertex, index) =>
        vertex.position[0] !== originalPositions[index][0] ||
        vertex.position[1] !== originalPositions[index][1] ||
        vertex.position[2] !== originalPositions[index][2],
    );
    expect(movedVertices.length).toBe(session.grabCaptured.length);
  });

  it('rolls back a non-topology stroke using only captured vertex positions', () => {
    const mesh = createGridMesh(48);
    const originalPositions = mesh.vertices.map((vertex) => [...vertex.position]);
    const session = createSession(mesh);

    stepSculptStroke(
      session,
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 1),
      true,
    );
    expect(session.originalPositions.size).toBeGreaterThan(0);
    expect(rollbackSculptStroke(session)).toBe(mesh);
    expect(mesh.vertices.map((vertex) => vertex.position)).toEqual(originalPositions);
  });

  it('keeps a full rollback snapshot when dyntopo may change topology', () => {
    const mesh = createGridMesh(12);
    const original = mesh.toJSON();
    const session = createSculptStrokeSession({
      objectId: 'sculpt-dyntopo-rollback',
      mesh,
      matrixWorld: new THREE.Matrix4(),
      settings: {
        ...DEFAULT_SCULPT_SETTINGS,
        radius: 0.3,
        dyntopo: {
          enabled: true,
          detailSize: 0.15,
          subdivide: true,
          collapse: true,
        },
      },
      worldHit: new THREE.Vector3(0, 0, 0),
      worldNormal: new THREE.Vector3(0, 0, 1),
    });

    stepSculptStroke(
      session,
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 1),
      true,
    );
    expect(session.beforeMesh).not.toBeNull();
    expect(rollbackSculptStroke(session).toJSON()).toEqual(original);
  });
});
