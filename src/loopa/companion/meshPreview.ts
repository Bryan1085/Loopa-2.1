import type { ObjectTransform, SceneObjectData } from '../core/project/types';
import { EditableMesh } from '../core/mesh/EditableMesh';

export const COMPANION_PREVIEW_CHUNK_BYTES = 48 * 1024;
const MAX_PREVIEW_FRAME_BYTES = 512 * 1024;
const MAX_PREVIEW_HEADER_BYTES = 4096;

export interface CompanionMeshPreviewHeader {
  type: 'MESH_PREVIEW';
  transferId: string;
  objectId: string;
  objectName: string;
  vertexCount: number;
  triangleCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  transform: ObjectTransform;
  chunkIndex: number;
  chunkCount: number;
}

export interface CompanionMeshPreview {
  objectId: string;
  objectName: string;
  triangleCount: number;
  positions: Uint16Array;
  normals: Int8Array;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  transform: ObjectTransform;
}

export interface CompanionMeshPreviewFrame {
  header: CompanionMeshPreviewHeader;
  bytes: Uint8Array;
}

export function buildCompanionMeshPreview(
  object: SceneObjectData,
  transferId: string,
): { header: Omit<CompanionMeshPreviewHeader, 'chunkIndex' | 'chunkCount'>; bytes: Uint8Array } {
  const mesh = EditableMesh.fromJSON(object.mesh);
  const triangulated = mesh.buildTriangulatedData('flat', object.materialId ?? '__default__');
  const vertexCount = triangulated.positions.length / 3;
  const boundsMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const boundsMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  for (let i = 0; i < triangulated.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = triangulated.positions[i + axis];
      boundsMin[axis] = Math.min(boundsMin[axis], value);
      boundsMax[axis] = Math.max(boundsMax[axis], value);
    }
  }

  if (vertexCount === 0) {
    return {
      header: {
        type: 'MESH_PREVIEW',
        transferId,
        objectId: object.id,
        objectName: object.name,
        vertexCount: 0,
        triangleCount: 0,
        boundsMin: [0, 0, 0],
        boundsMax: [0, 0, 0],
        transform: object.transform,
      },
      bytes: new Uint8Array(),
    };
  }

  const positionsBytes = vertexCount * 6;
  const bytes = new Uint8Array(positionsBytes + vertexCount * 3);
  const view = new DataView(bytes.buffer);

  for (let i = 0; i < vertexCount; i++) {
    const sourceOffset = i * 3;
    const targetOffset = i * 6;
    for (let axis = 0; axis < 3; axis++) {
      const min = boundsMin[axis];
      const range = boundsMax[axis] - min;
      const normalized = range > 1e-12
        ? (triangulated.positions[sourceOffset + axis] - min) / range
        : 0.5;
      view.setUint16(
        targetOffset + axis * 2,
        Math.max(0, Math.min(65535, Math.round(normalized * 65535))),
        true,
      );
      const normal = Math.max(
        -1,
        Math.min(1, triangulated.normals[sourceOffset + axis]),
      );
      view.setInt8(positionsBytes + sourceOffset + axis, Math.round(normal * 127));
    }
  }

  return {
    header: {
      type: 'MESH_PREVIEW',
      transferId,
      objectId: object.id,
      objectName: object.name,
      vertexCount,
      triangleCount: vertexCount / 3,
      boundsMin,
      boundsMax,
      transform: object.transform,
    },
    bytes,
  };
}

export function encodeCompanionMeshPreviewFrame(
  header: CompanionMeshPreviewHeader,
  bytes: Uint8Array,
): ArrayBuffer {
  if (bytes.byteLength + MAX_PREVIEW_HEADER_BYTES > MAX_PREVIEW_FRAME_BYTES) {
    throw new Error('El bloque de geometría Companion supera el tamaño permitido.');
  }
  const encodedHeader = new TextEncoder().encode(JSON.stringify(header));
  if (encodedHeader.byteLength > MAX_PREVIEW_HEADER_BYTES) {
    throw new Error('La cabecera de geometría Companion es demasiado grande.');
  }
  const buffer = new ArrayBuffer(4 + encodedHeader.byteLength + bytes.byteLength);
  const frame = new Uint8Array(buffer);
  new DataView(buffer).setUint32(0, encodedHeader.byteLength, true);
  frame.set(encodedHeader, 4);
  frame.set(bytes, 4 + encodedHeader.byteLength);
  return buffer;
}

export function decodeCompanionMeshPreviewFrame(
  frame: ArrayBuffer | Uint8Array,
): CompanionMeshPreviewFrame | null {
  const bytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  if (
    bytes.byteLength < 5 ||
    bytes.byteLength > MAX_PREVIEW_FRAME_BYTES
  ) {
    return null;
  }

  const headerLength = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(0, true);
  if (
    headerLength === 0 ||
    headerLength > MAX_PREVIEW_HEADER_BYTES ||
    headerLength + 4 > bytes.byteLength
  ) {
    return null;
  }

  let rawHeader: unknown;
  try {
    rawHeader = JSON.parse(
      new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)),
    );
  } catch {
    return null;
  }
  if (!isValidPreviewHeader(rawHeader)) return null;

  return {
    header: rawHeader,
    bytes: bytes.slice(4 + headerLength),
  };
}

function isValidPreviewHeader(value: unknown): value is CompanionMeshPreviewHeader {
  if (!value || typeof value !== 'object') return false;
  const header = value as Partial<CompanionMeshPreviewHeader>;
  return (
    header.type === 'MESH_PREVIEW' &&
    typeof header.transferId === 'string' &&
    header.transferId.length <= 128 &&
    typeof header.objectId === 'string' &&
    header.objectId.length <= 128 &&
    typeof header.objectName === 'string' &&
    header.objectName.length <= 80 &&
    Number.isSafeInteger(header.vertexCount) &&
    Number.isSafeInteger(header.triangleCount) &&
    Number.isSafeInteger(header.chunkIndex) &&
    Number.isSafeInteger(header.chunkCount) &&
    (header.vertexCount ?? -1) >= 0 &&
    (header.triangleCount ?? -1) >= 0 &&
    (header.chunkIndex ?? -1) >= 0 &&
    (header.chunkCount ?? 0) > 0 &&
    (header.chunkCount ?? 0) <= 4096 &&
    (header.chunkIndex ?? 0) < (header.chunkCount ?? 0) &&
    isFiniteVec3(header.boundsMin) &&
    isFiniteVec3(header.boundsMax) &&
    isValidTransform(header.transform)
  );
}

function isFiniteVec3(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((component) => typeof component === 'number' && Number.isFinite(component))
  );
}

function isValidTransform(value: unknown): value is ObjectTransform {
  if (!value || typeof value !== 'object') return false;
  const transform = value as Partial<ObjectTransform>;
  return (
    isFiniteVec3(transform.position) &&
    isFiniteVec3(transform.rotation) &&
    isFiniteVec3(transform.scale)
  );
}

export function assembleCompanionMeshPreview(
  header: CompanionMeshPreviewHeader,
  chunks: readonly Uint8Array[],
): CompanionMeshPreview | null {
  if (chunks.length !== header.chunkCount) return null;
  const byteCount = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const expectedBytes = header.vertexCount * 9;
  if (byteCount !== expectedBytes || expectedBytes % 3 !== 0) return null;

  const packed = new Uint8Array(byteCount);
  let offset = 0;
  for (const chunk of chunks) {
    packed.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const positionByteCount = header.vertexCount * 6;
  const positions = new Uint16Array(
    packed.buffer.slice(packed.byteOffset, packed.byteOffset + positionByteCount),
  );
  const normals = new Int8Array(
    packed.buffer.slice(
      packed.byteOffset + positionByteCount,
      packed.byteOffset + byteCount,
    ),
  );
  return {
    objectId: header.objectId,
    objectName: header.objectName,
    triangleCount: header.triangleCount,
    positions,
    normals,
    boundsMin: header.boundsMin,
    boundsMax: header.boundsMax,
    transform: header.transform,
  };
}
