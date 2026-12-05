import { describe, expect, it } from 'vitest';
import {
  assembleCompanionMeshPreview,
  CompanionMeshPreviewHeader,
  decodeCompanionMeshPreviewFrame,
  encodeCompanionMeshPreviewFrame,
} from './meshPreview';

describe('Companion mesh preview frames', () => {
  it('reassembles quantized mesh chunks into typed geometry buffers', () => {
    const header: CompanionMeshPreviewHeader = {
      type: 'MESH_PREVIEW',
      transferId: 'mesh-1',
      objectId: 'object-1',
      objectName: 'Cube',
      vertexCount: 3,
      triangleCount: 1,
      boundsMin: [-1, -1, -1],
      boundsMax: [1, 1, 1],
      transform: {
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      chunkIndex: 0,
      chunkCount: 2,
    };
    const packed = new Uint8Array(27);
    const dataView = new DataView(packed.buffer);
    const values = [0, 32768, 65535, 32768, 0, 16384, 65535, 32768, 0];
    values.forEach((value, index) =>
      dataView.setUint16(index * 2, value, true),
    );
    packed.set(new Int8Array([-127, 0, 127, 0, 127, 0, 127, 0, -127]), 18);

    const firstHeader = { ...header, chunkIndex: 0 };
    const secondHeader = { ...header, chunkIndex: 1 };
    const first = decodeCompanionMeshPreviewFrame(
      encodeCompanionMeshPreviewFrame(firstHeader, packed.subarray(0, 11)),
    );
    const second = decodeCompanionMeshPreviewFrame(
      encodeCompanionMeshPreviewFrame(secondHeader, packed.subarray(11)),
    );

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    const assembled = assembleCompanionMeshPreview(header, [
      first!.bytes,
      second!.bytes,
    ]);

    expect(assembled).not.toBeNull();
    expect(Array.from(assembled!.positions)).toEqual(values);
    expect(Array.from(assembled!.normals)).toEqual([
      -127, 0, 127, 0, 127, 0, 127, 0, -127,
    ]);
    expect(assembled!.objectName).toBe('Cube');
  });

  it('rejects malformed or oversized preview frames', () => {
    expect(decodeCompanionMeshPreviewFrame(new Uint8Array([0, 0, 0, 0, 1]))).toBeNull();
    expect(
      decodeCompanionMeshPreviewFrame(new Uint8Array(512 * 1024 + 1)),
    ).toBeNull();
  });
});
