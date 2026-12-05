import { describe, expect, it } from 'vitest';
import { collectCompleteMeshPreviewChunks } from './bridgeClient';

describe('Companion mesh preview transfer assembly', () => {
  it('waits for every chunk, including sparse-array entries', () => {
    const chunks = new Array<Uint8Array | undefined>(3);
    chunks[0] = new Uint8Array([1]);
    chunks[2] = new Uint8Array([3]);

    expect(collectCompleteMeshPreviewChunks(chunks)).toBeNull();

    chunks[1] = new Uint8Array([2]);
    expect(collectCompleteMeshPreviewChunks(chunks)).toEqual([
      new Uint8Array([1]),
      new Uint8Array([2]),
      new Uint8Array([3]),
    ]);
  });
});
