/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { EditableMesh, MeshVertex } from './EditableMesh';

const TRI_LEAF_CAPACITY = 8;
const VERT_LEAF_CAPACITY = 16;
const BVH_STACK_CAPACITY = 128;

export interface BvhRayHit {
  hit: boolean;
  t: number;
  triIndex: number;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Iterative flat-array AABB BVH over non-indexed triangle positions (`Float32Array`, 9 floats per triangle).
 * Supports O(log T) raycasting and O(k log T) selective leaf-up refit when local vertices deform.
 */
export class TriangleBvh {
  public readonly triCount: number;
  private readonly triOrder: Int32Array;
  private readonly triToNode: Int32Array;
  private readonly triBounds: Float32Array;
  private readonly triCentroids: Float32Array;

  private readonly nodeBounds: Float32Array;
  private readonly nodeLeft: Int32Array;
  private readonly nodeRight: Int32Array;
  private readonly nodeTriCount: Int32Array;
  private readonly nodeParent: Int32Array;
  private readonly nodeStamp: Int32Array;
  private readonly dirtyNodesScratch: Int32Array;
  private readonly stackNodes = new Int32Array(BVH_STACK_CAPACITY);
  private totalNodes = 0;
  private stampCounter = 1;

  private constructor(triCount: number) {
    this.triCount = triCount;
    const maxNodes = Math.max(1, triCount * 2 + 4);
    this.triOrder = new Int32Array(triCount);
    this.triToNode = new Int32Array(triCount);
    this.triBounds = new Float32Array(triCount * 6);
    this.triCentroids = new Float32Array(triCount * 3);

    this.nodeBounds = new Float32Array(maxNodes * 6);
    this.nodeLeft = new Int32Array(maxNodes);
    this.nodeRight = new Int32Array(maxNodes);
    this.nodeTriCount = new Int32Array(maxNodes);
    this.nodeParent = new Int32Array(maxNodes);
    this.nodeStamp = new Int32Array(maxNodes);
    this.dirtyNodesScratch = new Int32Array(maxNodes);
  }

  public static buildFromPositions(positions: Float32Array): TriangleBvh | null {
    const triCount = Math.floor(positions.length / 9);
    if (triCount <= 0) return null;
    const bvh = new TriangleBvh(triCount);
    bvh.build(positions);
    return bvh;
  }

  private computeTriBounds(triIdx: number, positions: Float32Array): void {
    const p = triIdx * 9;
    const x0 = positions[p];
    const y0 = positions[p + 1];
    const z0 = positions[p + 2];
    const x1 = positions[p + 3];
    const y1 = positions[p + 4];
    const z1 = positions[p + 5];
    const x2 = positions[p + 6];
    const y2 = positions[p + 7];
    const z2 = positions[p + 8];

    const b = triIdx * 6;
    this.triBounds[b] = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
    this.triBounds[b + 1] = y0 < y1 ? (y0 < y2 ? y0 : y2) : y1 < y2 ? y1 : y2;
    this.triBounds[b + 2] = z0 < z1 ? (z0 < z2 ? z0 : z2) : z1 < z2 ? z1 : z2;
    this.triBounds[b + 3] = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
    this.triBounds[b + 4] = y0 > y1 ? (y0 > y2 ? y0 : y2) : y1 > y2 ? y1 : y2;
    this.triBounds[b + 5] = z0 > z1 ? (z0 > z2 ? z0 : z2) : z1 > z2 ? z1 : z2;

    const c = triIdx * 3;
    this.triCentroids[c] = (x0 + x1 + x2) / 3;
    this.triCentroids[c + 1] = (y0 + y1 + y2) / 3;
    this.triCentroids[c + 2] = (z0 + z1 + z2) / 3;
  }

  private build(positions: Float32Array): void {
    const n = this.triCount;
    for (let i = 0; i < n; i++) {
      this.triOrder[i] = i;
      this.computeTriBounds(i, positions);
    }

    const buildStackNode = new Int32Array(Math.max(128, Math.ceil(Math.log2(n + 2)) * 4 + 32));
    const buildStackStart = new Int32Array(buildStackNode.length);
    const buildStackEnd = new Int32Array(buildStackNode.length);
    const buildStackParent = new Int32Array(buildStackNode.length);

    let sp = 0;
    this.totalNodes = 1;
    buildStackNode[sp] = 0;
    buildStackStart[sp] = 0;
    buildStackEnd[sp] = n;
    buildStackParent[sp] = -1;
    sp++;

    const { triOrder, triCentroids, nodeLeft, nodeRight, nodeTriCount, nodeParent, triToNode } = this;

    while (sp > 0) {
      sp--;
      const nodeIdx = buildStackNode[sp];
      const start = buildStackStart[sp];
      const end = buildStackEnd[sp];
      nodeParent[nodeIdx] = buildStackParent[sp];
      const count = end - start;

      if (count <= TRI_LEAF_CAPACITY) {
        nodeLeft[nodeIdx] = -1;
        nodeRight[nodeIdx] = start;
        nodeTriCount[nodeIdx] = count;
        for (let i = start; i < end; i++) {
          triToNode[triOrder[i]] = nodeIdx;
        }
        continue;
      }

      // Compute centroid bounds for split axis
      let cMinX = Infinity;
      let cMinY = Infinity;
      let cMinZ = Infinity;
      let cMaxX = -Infinity;
      let cMaxY = -Infinity;
      let cMaxZ = -Infinity;
      for (let i = start; i < end; i++) {
        const c = triOrder[i] * 3;
        const cx = triCentroids[c];
        const cy = triCentroids[c + 1];
        const cz = triCentroids[c + 2];
        if (cx < cMinX) cMinX = cx;
        if (cy < cMinY) cMinY = cy;
        if (cz < cMinZ) cMinZ = cz;
        if (cx > cMaxX) cMaxX = cx;
        if (cy > cMaxY) cMaxY = cy;
        if (cz > cMaxZ) cMaxZ = cz;
      }

      const extX = cMaxX - cMinX;
      const extY = cMaxY - cMinY;
      const extZ = cMaxZ - cMinZ;
      const axis = extX >= extY && extX >= extZ ? 0 : extY >= extZ ? 1 : 2;
      const splitVal =
        axis === 0
          ? (cMinX + cMaxX) * 0.5
          : axis === 1
            ? (cMinY + cMaxY) * 0.5
            : (cMinZ + cMaxZ) * 0.5;

      let left = start;
      let right = end - 1;
      while (left <= right) {
        const ci = triOrder[left] * 3 + axis;
        if (triCentroids[ci] < splitVal) {
          left++;
        } else {
          const tmp = triOrder[left];
          triOrder[left] = triOrder[right];
          triOrder[right] = tmp;
          right--;
        }
      }

      if (left <= start || left >= end) {
        left = (start + end) >> 1;
      }

      const leftIdx = this.totalNodes++;
      const rightIdx = this.totalNodes++;
      nodeLeft[nodeIdx] = leftIdx;
      nodeRight[nodeIdx] = rightIdx;
      nodeTriCount[nodeIdx] = 0;

      buildStackNode[sp] = rightIdx;
      buildStackStart[sp] = left;
      buildStackEnd[sp] = end;
      buildStackParent[sp] = nodeIdx;
      sp++;

      buildStackNode[sp] = leftIdx;
      buildStackStart[sp] = start;
      buildStackEnd[sp] = left;
      buildStackParent[sp] = nodeIdx;
      sp++;
    }

    // Bottom-up bounds pass (safe because children are always allocated with index > parent)
    this.refitFullBoundsOnly();
  }

  private recomputeLeafBounds(nodeIdx: number): void {
    const start = this.nodeRight[nodeIdx];
    const end = start + this.nodeTriCount[nodeIdx];
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const b = this.triOrder[i] * 6;
      const bx0 = this.triBounds[b];
      const by0 = this.triBounds[b + 1];
      const bz0 = this.triBounds[b + 2];
      const bx1 = this.triBounds[b + 3];
      const by1 = this.triBounds[b + 4];
      const bz1 = this.triBounds[b + 5];
      if (bx0 < minX) minX = bx0;
      if (by0 < minY) minY = by0;
      if (bz0 < minZ) minZ = bz0;
      if (bx1 > maxX) maxX = bx1;
      if (by1 > maxY) maxY = by1;
      if (bz1 > maxZ) maxZ = bz1;
    }
    const nb = nodeIdx * 6;
    this.nodeBounds[nb] = minX;
    this.nodeBounds[nb + 1] = minY;
    this.nodeBounds[nb + 2] = minZ;
    this.nodeBounds[nb + 3] = maxX;
    this.nodeBounds[nb + 4] = maxY;
    this.nodeBounds[nb + 5] = maxZ;
  }

  private refitInternalBounds(nodeIdx: number): void {
    const lb = this.nodeLeft[nodeIdx] * 6;
    const rb = this.nodeRight[nodeIdx] * 6;
    const nb = nodeIdx * 6;
    const lx0 = this.nodeBounds[lb];
    const ly0 = this.nodeBounds[lb + 1];
    const lz0 = this.nodeBounds[lb + 2];
    const lx1 = this.nodeBounds[lb + 3];
    const ly1 = this.nodeBounds[lb + 4];
    const lz1 = this.nodeBounds[lb + 5];
    const rx0 = this.nodeBounds[rb];
    const ry0 = this.nodeBounds[rb + 1];
    const rz0 = this.nodeBounds[rb + 2];
    const rx1 = this.nodeBounds[rb + 3];
    const ry1 = this.nodeBounds[rb + 4];
    const rz1 = this.nodeBounds[rb + 5];

    this.nodeBounds[nb] = lx0 < rx0 ? lx0 : rx0;
    this.nodeBounds[nb + 1] = ly0 < ry0 ? ly0 : ry0;
    this.nodeBounds[nb + 2] = lz0 < rz0 ? lz0 : rz0;
    this.nodeBounds[nb + 3] = lx1 > rx1 ? lx1 : rx1;
    this.nodeBounds[nb + 4] = ly1 > ry1 ? ly1 : ry1;
    this.nodeBounds[nb + 5] = lz1 > rz1 ? lz1 : rz1;
  }

  private refitFullBoundsOnly(): void {
    for (let nodeIdx = this.totalNodes - 1; nodeIdx >= 0; nodeIdx--) {
      if (this.nodeLeft[nodeIdx] < 0) {
        this.recomputeLeafBounds(nodeIdx);
      } else {
        this.refitInternalBounds(nodeIdx);
      }
    }
  }

  public refitTriangles(
    dirtyTris: Int32Array | number[],
    dirtyTriCount: number,
    positions: Float32Array,
  ): void {
    if (dirtyTriCount <= 0) return;
    if (dirtyTriCount * 2 >= this.triCount) {
      for (let i = 0; i < dirtyTriCount; i++) {
        this.computeTriBounds(dirtyTris[i], positions);
      }
      this.refitFullBoundsOnly();
      return;
    }

    const stamp = ++this.stampCounter;
    let leafCount = 0;
    for (let i = 0; i < dirtyTriCount; i++) {
      const tri = dirtyTris[i];
      if (tri < 0 || tri >= this.triCount) continue;
      this.computeTriBounds(tri, positions);
      const leaf = this.triToNode[tri];
      if (this.nodeStamp[leaf] !== stamp) {
        this.nodeStamp[leaf] = stamp;
        this.dirtyNodesScratch[leafCount++] = leaf;
      }
    }

    let queueCount = 0;
    for (let i = 0; i < leafCount; i++) {
      const leaf = this.dirtyNodesScratch[i];
      this.recomputeLeafBounds(leaf);
      let parent = this.nodeParent[leaf];
      while (parent >= 0 && this.nodeStamp[parent] !== stamp) {
        this.nodeStamp[parent] = stamp;
        this.dirtyNodesScratch[leafCount + queueCount++] = parent;
        parent = this.nodeParent[parent];
      }
    }

    // Internal nodes have parent index < child index, so descending nodeIdx order guarantees children finish before parents
    if (queueCount > 0) {
      const internals = this.dirtyNodesScratch.subarray(leafCount, leafCount + queueCount);
      internals.sort((a, b) => b - a);
      for (let i = 0; i < internals.length; i++) {
        this.refitInternalBounds(internals[i]);
      }
    }
  }

  private intersectRayAabb(
    nodeIdx: number,
    ox: number,
    oy: number,
    oz: number,
    invX: number,
    invY: number,
    invZ: number,
    maxT: number,
  ): number {
    const b = nodeIdx * 6;
    const t1 = (this.nodeBounds[b] - ox) * invX;
    const t2 = (this.nodeBounds[b + 3] - ox) * invX;
    const t3 = (this.nodeBounds[b + 1] - oy) * invY;
    const t4 = (this.nodeBounds[b + 4] - oy) * invY;
    const t5 = (this.nodeBounds[b + 2] - oz) * invZ;
    const t6 = (this.nodeBounds[b + 5] - oz) * invZ;

    const tMinX = t1 < t2 ? t1 : t2;
    const tMaxX = t1 > t2 ? t1 : t2;
    const tMinY = t3 < t4 ? t3 : t4;
    const tMaxY = t3 > t4 ? t3 : t4;
    const tMinZ = t5 < t6 ? t5 : t6;
    const tMaxZ = t5 > t6 ? t5 : t6;

    const tEnter = Math.max(0, tMinX, tMinY, tMinZ);
    const tExit = Math.min(maxT, tMaxX, tMaxY, tMaxZ);
    return tEnter <= tExit ? tEnter : Infinity;
  }

  public raycastLocal(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    positions: Float32Array,
    maxDistance: number,
    outHit: BvhRayHit,
  ): boolean {
    outHit.hit = false;
    outHit.t = maxDistance;
    outHit.triIndex = -1;
    if (this.totalNodes <= 0) return false;

    const invX = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12 * (dx < 0 ? -1 : 1);
    const invY = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12 * (dy < 0 ? -1 : 1);
    const invZ = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12 * (dz < 0 ? -1 : 1);

    let bestT = maxDistance;
    if (this.intersectRayAabb(0, ox, oy, oz, invX, invY, invZ, bestT) === Infinity) {
      return false;
    }

    const stack = this.stackNodes;
    let sp = 0;
    stack[sp++] = 0;

    while (sp > 0) {
      const nodeIdx = stack[--sp];
      const left = this.nodeLeft[nodeIdx];
      if (left < 0) {
        const start = this.nodeRight[nodeIdx];
        const end = start + this.nodeTriCount[nodeIdx];
        for (let i = start; i < end; i++) {
          const tri = this.triOrder[i];
          const p = tri * 9;
          const ax = positions[p];
          const ay = positions[p + 1];
          const az = positions[p + 2];
          const bx = positions[p + 3];
          const by = positions[p + 4];
          const bz = positions[p + 5];
          const cx = positions[p + 6];
          const cy = positions[p + 7];
          const cz = positions[p + 8];

          // Möller–Trumbore double-sided intersection
          const e1x = bx - ax;
          const e1y = by - ay;
          const e1z = bz - az;
          const e2x = cx - ax;
          const e2y = cy - ay;
          const e2z = cz - az;

          const hx = dy * e2z - dz * e2y;
          const hy = dz * e2x - dx * e2z;
          const hz = dx * e2y - dy * e2x;

          const det = e1x * hx + e1y * hy + e1z * hz;
          if (det > -1e-9 && det < 1e-9) continue;
          const invDet = 1 / det;

          const sx = ox - ax;
          const sy = oy - ay;
          const sz = oz - az;
          const u = (sx * hx + sy * hy + sz * hz) * invDet;
          if (u < -1e-6 || u > 1 + 1e-6) continue;

          const qx = sy * e1z - sz * e1y;
          const qy = sz * e1x - sx * e1z;
          const qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * invDet;
          if (v < -1e-6 || u + v > 1 + 1e-6) continue;

          const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
          if (t >= 1e-6 && t < bestT) {
            bestT = t;
            outHit.hit = true;
            outHit.t = t;
            outHit.triIndex = tri;
            outHit.px = ox + dx * t;
            outHit.py = oy + dy * t;
            outHit.pz = oz + dz * t;
            let nx = e1y * e2z - e1z * e2y;
            let ny = e1z * e2x - e1x * e2z;
            let nz = e1x * e2y - e1y * e2x;
            const nLen = Math.hypot(nx, ny, nz);
            if (nLen > 1e-10) {
              nx /= nLen;
              ny /= nLen;
              nz /= nLen;
            } else {
              nx = 0;
              ny = 0;
              nz = 1;
            }
            outHit.nx = nx;
            outHit.ny = ny;
            outHit.nz = nz;
          }
        }
      } else {
        const right = this.nodeRight[nodeIdx];
        const tLeft = this.intersectRayAabb(left, ox, oy, oz, invX, invY, invZ, bestT);
        const tRight = this.intersectRayAabb(right, ox, oy, oz, invX, invY, invZ, bestT);
        if (tLeft < Infinity && tRight < Infinity) {
          // Push farther child first so closer child pops first
          if (tLeft <= tRight) {
            if (sp + 2 <= stack.length) {
              stack[sp++] = right;
              stack[sp++] = left;
            }
          } else if (sp + 2 <= stack.length) {
            stack[sp++] = left;
            stack[sp++] = right;
          }
        } else if (tLeft < Infinity) {
          if (sp + 1 <= stack.length) stack[sp++] = left;
        } else if (tRight < Infinity) {
          if (sp + 1 <= stack.length) stack[sp++] = right;
        }
      }
    }

    return outHit.hit;
  }
}

/**
 * Iterative flat-array AABB BVH over mesh vertices (`Float64Array`, 3 floats per vertex).
 * Supports fast box/ellipsoid range queries and O(k log V) leaf-up refit when sculpted vertices move.
 */
export class VertexBvh {
  public readonly vertexCount: number;
  private readonly vertOrder: Int32Array;
  private readonly vertToNode: Int32Array;

  private readonly nodeBounds: Float32Array;
  private readonly nodeLeft: Int32Array;
  private readonly nodeRight: Int32Array;
  private readonly nodeVertCount: Int32Array;
  private readonly nodeParent: Int32Array;
  private readonly nodeStamp: Int32Array;
  private readonly dirtyNodesScratch: Int32Array;
  private readonly stackNodes = new Int32Array(BVH_STACK_CAPACITY);
  private totalNodes = 0;
  private stampCounter = 1;

  constructor(positions: Float64Array, vertexCount: number) {
    this.vertexCount = vertexCount;
    const maxNodes = Math.max(1, vertexCount * 2 + 4);
    this.vertOrder = new Int32Array(vertexCount);
    this.vertToNode = new Int32Array(vertexCount);
    this.nodeBounds = new Float32Array(maxNodes * 6);
    this.nodeLeft = new Int32Array(maxNodes);
    this.nodeRight = new Int32Array(maxNodes);
    this.nodeVertCount = new Int32Array(maxNodes);
    this.nodeParent = new Int32Array(maxNodes);
    this.nodeStamp = new Int32Array(maxNodes);
    this.dirtyNodesScratch = new Int32Array(maxNodes);
    if (vertexCount > 0) {
      this.build(positions);
    }
  }

  private build(positions: Float64Array): void {
    const n = this.vertexCount;
    for (let i = 0; i < n; i++) {
      this.vertOrder[i] = i;
    }

    const buildStackNode = new Int32Array(Math.max(128, Math.ceil(Math.log2(n + 2)) * 4 + 32));
    const buildStackStart = new Int32Array(buildStackNode.length);
    const buildStackEnd = new Int32Array(buildStackNode.length);
    const buildStackParent = new Int32Array(buildStackNode.length);

    let sp = 0;
    this.totalNodes = 1;
    buildStackNode[sp] = 0;
    buildStackStart[sp] = 0;
    buildStackEnd[sp] = n;
    buildStackParent[sp] = -1;
    sp++;

    const { vertOrder, nodeLeft, nodeRight, nodeVertCount, nodeParent, vertToNode } = this;

    while (sp > 0) {
      sp--;
      const nodeIdx = buildStackNode[sp];
      const start = buildStackStart[sp];
      const end = buildStackEnd[sp];
      nodeParent[nodeIdx] = buildStackParent[sp];
      const count = end - start;

      if (count <= VERT_LEAF_CAPACITY) {
        nodeLeft[nodeIdx] = -1;
        nodeRight[nodeIdx] = start;
        nodeVertCount[nodeIdx] = count;
        for (let i = start; i < end; i++) {
          vertToNode[vertOrder[i]] = nodeIdx;
        }
        continue;
      }

      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (let i = start; i < end; i++) {
        const p = vertOrder[i] * 3;
        const x = positions[p];
        const y = positions[p + 1];
        const z = positions[p + 2];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }

      const extX = maxX - minX;
      const extY = maxY - minY;
      const extZ = maxZ - minZ;
      const axis = extX >= extY && extX >= extZ ? 0 : extY >= extZ ? 1 : 2;
      const splitVal =
        axis === 0
          ? (minX + maxX) * 0.5
          : axis === 1
            ? (minY + maxY) * 0.5
            : (minZ + maxZ) * 0.5;

      let left = start;
      let right = end - 1;
      while (left <= right) {
        const p = vertOrder[left] * 3 + axis;
        if (positions[p] < splitVal) {
          left++;
        } else {
          const tmp = vertOrder[left];
          vertOrder[left] = vertOrder[right];
          vertOrder[right] = tmp;
          right--;
        }
      }

      if (left <= start || left >= end) {
        left = (start + end) >> 1;
      }

      const leftIdx = this.totalNodes++;
      const rightIdx = this.totalNodes++;
      nodeLeft[nodeIdx] = leftIdx;
      nodeRight[nodeIdx] = rightIdx;
      nodeVertCount[nodeIdx] = 0;

      buildStackNode[sp] = rightIdx;
      buildStackStart[sp] = left;
      buildStackEnd[sp] = end;
      buildStackParent[sp] = nodeIdx;
      sp++;

      buildStackNode[sp] = leftIdx;
      buildStackStart[sp] = start;
      buildStackEnd[sp] = left;
      buildStackParent[sp] = nodeIdx;
      sp++;
    }

    for (let nodeIdx = this.totalNodes - 1; nodeIdx >= 0; nodeIdx--) {
      if (nodeLeft[nodeIdx] < 0) {
        this.recomputeLeafBounds(nodeIdx, positions);
      } else {
        this.refitInternalBounds(nodeIdx);
      }
    }
  }

  private recomputeLeafBounds(nodeIdx: number, positions: Float64Array): void {
    const start = this.nodeRight[nodeIdx];
    const end = start + this.nodeVertCount[nodeIdx];
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const p = this.vertOrder[i] * 3;
      const x = positions[p];
      const y = positions[p + 1];
      const z = positions[p + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const nb = nodeIdx * 6;
    // Slight epsilon pad handles float32 bounds over float64 vertex coordinates safely
    this.nodeBounds[nb] = minX - 1e-5;
    this.nodeBounds[nb + 1] = minY - 1e-5;
    this.nodeBounds[nb + 2] = minZ - 1e-5;
    this.nodeBounds[nb + 3] = maxX + 1e-5;
    this.nodeBounds[nb + 4] = maxY + 1e-5;
    this.nodeBounds[nb + 5] = maxZ + 1e-5;
  }

  private refitInternalBounds(nodeIdx: number): void {
    const lb = this.nodeLeft[nodeIdx] * 6;
    const rb = this.nodeRight[nodeIdx] * 6;
    const nb = nodeIdx * 6;
    this.nodeBounds[nb] =
      this.nodeBounds[lb] < this.nodeBounds[rb] ? this.nodeBounds[lb] : this.nodeBounds[rb];
    this.nodeBounds[nb + 1] =
      this.nodeBounds[lb + 1] < this.nodeBounds[rb + 1]
        ? this.nodeBounds[lb + 1]
        : this.nodeBounds[rb + 1];
    this.nodeBounds[nb + 2] =
      this.nodeBounds[lb + 2] < this.nodeBounds[rb + 2]
        ? this.nodeBounds[lb + 2]
        : this.nodeBounds[rb + 2];
    this.nodeBounds[nb + 3] =
      this.nodeBounds[lb + 3] > this.nodeBounds[rb + 3]
        ? this.nodeBounds[lb + 3]
        : this.nodeBounds[rb + 3];
    this.nodeBounds[nb + 4] =
      this.nodeBounds[lb + 4] > this.nodeBounds[rb + 4]
        ? this.nodeBounds[lb + 4]
        : this.nodeBounds[rb + 4];
    this.nodeBounds[nb + 5] =
      this.nodeBounds[lb + 5] > this.nodeBounds[rb + 5]
        ? this.nodeBounds[lb + 5]
        : this.nodeBounds[rb + 5];
  }

  public refitVertices(
    dirtyVertices: Int32Array | number[],
    dirtyCount: number,
    positions: Float64Array,
  ): void {
    if (dirtyCount <= 0 || this.totalNodes <= 0) return;
    if (dirtyCount * 2 >= this.vertexCount) {
      for (let nodeIdx = this.totalNodes - 1; nodeIdx >= 0; nodeIdx--) {
        if (this.nodeLeft[nodeIdx] < 0) {
          this.recomputeLeafBounds(nodeIdx, positions);
        } else {
          this.refitInternalBounds(nodeIdx);
        }
      }
      return;
    }

    const stamp = ++this.stampCounter;
    let leafCount = 0;
    for (let i = 0; i < dirtyCount; i++) {
      const vi = dirtyVertices[i];
      if (vi < 0 || vi >= this.vertexCount) continue;
      const leaf = this.vertToNode[vi];
      if (this.nodeStamp[leaf] !== stamp) {
        this.nodeStamp[leaf] = stamp;
        this.dirtyNodesScratch[leafCount++] = leaf;
      }
    }

    let queueCount = 0;
    for (let i = 0; i < leafCount; i++) {
      const leaf = this.dirtyNodesScratch[i];
      this.recomputeLeafBounds(leaf, positions);
      let parent = this.nodeParent[leaf];
      while (parent >= 0 && this.nodeStamp[parent] !== stamp) {
        this.nodeStamp[parent] = stamp;
        this.dirtyNodesScratch[leafCount + queueCount++] = parent;
        parent = this.nodeParent[parent];
      }
    }

    if (queueCount > 0) {
      const internals = this.dirtyNodesScratch.subarray(leafCount, leafCount + queueCount);
      internals.sort((a, b) => b - a);
      for (let i = 0; i < internals.length; i++) {
        this.refitInternalBounds(internals[i]);
      }
    }
  }

  /**
   * Collects all vertex indices whose local coordinates fall within the world-space sphere
   * defined by `centerWorld` and `radiusWorld`, transforming local positions via `mw` (`matrixWorld.elements`)
   * after fast local AABB pruning using `mInv` (`matrixWorldInv.elements`).
   */
  public queryWorldSphere(
    minLocalX: number,
    minLocalY: number,
    minLocalZ: number,
    maxLocalX: number,
    maxLocalY: number,
    maxLocalZ: number,
    wx: number,
    wy: number,
    wz: number,
    radiusSq: number,
    mw: ArrayLike<number>,
    positions: Float64Array,
    outIndices: number[],
    outDist: number[],
  ): number {
    outIndices.length = 0;
    outDist.length = 0;
    if (this.totalNodes <= 0) return 0;

    const m0 = mw[0], m1 = mw[1], m2 = mw[2];
    const m4 = mw[4], m5 = mw[5], m6 = mw[6];
    const m8 = mw[8], m9 = mw[9], m10 = mw[10];
    const m12 = mw[12], m13 = mw[13], m14 = mw[14];

    const stack = this.stackNodes;
    let sp = 0;
    stack[sp++] = 0;

    let count = 0;
    while (sp > 0) {
      const nodeIdx = stack[--sp];
      const nb = nodeIdx * 6;
      if (
        this.nodeBounds[nb + 3] < minLocalX ||
        this.nodeBounds[nb] > maxLocalX ||
        this.nodeBounds[nb + 4] < minLocalY ||
        this.nodeBounds[nb + 1] > maxLocalY ||
        this.nodeBounds[nb + 5] < minLocalZ ||
        this.nodeBounds[nb + 2] > maxLocalZ
      ) {
        continue;
      }

      const left = this.nodeLeft[nodeIdx];
      if (left < 0) {
        const start = this.nodeRight[nodeIdx];
        const end = start + this.nodeVertCount[nodeIdx];
        for (let i = start; i < end; i++) {
          const vi = this.vertOrder[i];
          const p = vi * 3;
          const lx = positions[p];
          const ly = positions[p + 1];
          const lz = positions[p + 2];
          if (
            lx < minLocalX ||
            lx > maxLocalX ||
            ly < minLocalY ||
            ly > maxLocalY ||
            lz < minLocalZ ||
            lz > maxLocalZ
          ) {
            continue;
          }
          const vx = m0 * lx + m4 * ly + m8 * lz + m12 - wx;
          const vy = m1 * lx + m5 * ly + m9 * lz + m13 - wy;
          const vz = m2 * lx + m6 * ly + m10 * lz + m14 - wz;
          const dSq = vx * vx + vy * vy + vz * vz;
          if (dSq < radiusSq) {
            outIndices[count] = vi;
            outDist[count] = Math.sqrt(dSq);
            count++;
          }
        }
      } else if (sp + 2 <= stack.length) {
        stack[sp++] = left;
        stack[sp++] = this.nodeRight[nodeIdx];
      }
    }

    return count;
  }

  /**
   * Collects all vertex indices inside a local bounding box. Used for local Dyntopo edge/face selection.
   */
  public queryLocalBox(
    minLocalX: number,
    minLocalY: number,
    minLocalZ: number,
    maxLocalX: number,
    maxLocalY: number,
    maxLocalZ: number,
    positions: Float64Array,
    outIndices: number[],
  ): number {
    outIndices.length = 0;
    if (this.totalNodes <= 0) return 0;

    const stack = this.stackNodes;
    let sp = 0;
    stack[sp++] = 0;
    let count = 0;

    while (sp > 0) {
      const nodeIdx = stack[--sp];
      const nb = nodeIdx * 6;
      if (
        this.nodeBounds[nb + 3] < minLocalX ||
        this.nodeBounds[nb] > maxLocalX ||
        this.nodeBounds[nb + 4] < minLocalY ||
        this.nodeBounds[nb + 1] > maxLocalY ||
        this.nodeBounds[nb + 5] < minLocalZ ||
        this.nodeBounds[nb + 2] > maxLocalZ
      ) {
        continue;
      }

      const left = this.nodeLeft[nodeIdx];
      if (left < 0) {
        const start = this.nodeRight[nodeIdx];
        const end = start + this.nodeVertCount[nodeIdx];
        for (let i = start; i < end; i++) {
          const vi = this.vertOrder[i];
          const p = vi * 3;
          const lx = positions[p];
          const ly = positions[p + 1];
          const lz = positions[p + 2];
          if (
            lx >= minLocalX &&
            lx <= maxLocalX &&
            ly >= minLocalY &&
            ly <= maxLocalY &&
            lz >= minLocalZ &&
            lz <= maxLocalZ
          ) {
            outIndices[count++] = vi;
          }
        }
      } else if (sp + 2 <= stack.length) {
        stack[sp++] = left;
        stack[sp++] = this.nodeRight[nodeIdx];
      }
    }
    return count;
  }
}

/**
 * Computes conservative local-space AABB around a world-space sphere of radius `radiusWorld`
 * centered at `(lx, ly, lz)` using the rows of `matrixWorldInv`.
 */
export function computeWorldSphereLocalBox(
  lx: number,
  ly: number,
  lz: number,
  radiusWorld: number,
  mInv: ArrayLike<number>,
): [number, number, number, number, number, number] {
  const hx = radiusWorld * Math.hypot(mInv[0], mInv[4], mInv[8]);
  const hy = radiusWorld * Math.hypot(mInv[1], mInv[5], mInv[9]);
  const hz = radiusWorld * Math.hypot(mInv[2], mInv[6], mInv[10]);
  return [lx - hx, ly - hy, lz - hz, lx + hx, ly + hy, lz + hz];
}

/**
 * Dense typed-array & CSR adjacency accelerator built over an `EditableMesh` for interactive sculpting.
 * Eliminates full-mesh vertex scans, per-dab heap Maps, and full-mesh normal recomputations.
 */
export class SculptMeshAccelerator {
  public readonly mesh: EditableMesh;
  public readonly vertexCount: number;
  public readonly faceCount: number;
  public readonly vertices: MeshVertex[];
  public readonly vertexIdToIndex: Map<string, number>;
  public readonly positions: Float64Array;
  public readonly vertexNormals: Float32Array;
  public readonly faceNormals: Float32Array;

  public readonly neighborOffsets: Int32Array;
  public readonly neighborIndices: Int32Array;

  public readonly vFaceOffsets: Int32Array;
  public readonly vFaceIndices: Int32Array;
  public readonly faceVertOffsets: Int32Array;
  public readonly faceVertIndices: Int32Array;

  public readonly vertexBvh: VertexBvh;

  // Reusable per-dab accumulators (reset only for touched vertices: O(k))
  public readonly deltaX: Float64Array;
  public readonly deltaY: Float64Array;
  public readonly deltaZ: Float64Array;
  public readonly weightSum: Float64Array;
  public readonly maxWeight: Float64Array;
  public readonly touchedStamp: Int32Array;
  public readonly touchedList: Int32Array;
  public touchedCount = 0;
  private dabStamp = 1;

  // Scratch pools for dirty normal updates & spatial queries
  private readonly dirtyNormalVertStamp: Int32Array;
  private readonly dirtyNormalFaceStamp: Int32Array;
  private normalStamp = 1;
  private readonly dirtyVertsPool: number[] = [];
  private readonly dirtyFacesPool: number[] = [];
  public readonly queryIndicesScratch: number[] = [];
  public readonly queryDistScratch: number[] = [];

  constructor(mesh: EditableMesh) {
    this.mesh = mesh;
    this.vertices = mesh.vertices;
    const V = mesh.vertices.length;
    const F = mesh.faces.length;
    this.vertexCount = V;
    this.faceCount = F;

    this.vertexIdToIndex = new Map<string, number>();
    this.positions = new Float64Array(V * 3);
    for (let i = 0; i < V; i++) {
      const v = mesh.vertices[i];
      this.vertexIdToIndex.set(v.id, i);
      const p = i * 3;
      this.positions[p] = v.position[0];
      this.positions[p + 1] = v.position[1];
      this.positions[p + 2] = v.position[2];
    }

    // Build CSR vertex->vertex adjacency from edges
    const degCounts = new Int32Array(V);
    const validEdgeA: number[] = [];
    const validEdgeB: number[] = [];
    for (let i = 0; i < mesh.edges.length; i++) {
      const e = mesh.edges[i];
      const ia = this.vertexIdToIndex.get(e.v0);
      const ib = this.vertexIdToIndex.get(e.v1);
      if (ia === undefined || ib === undefined || ia === ib) continue;
      validEdgeA.push(ia);
      validEdgeB.push(ib);
      degCounts[ia]++;
      degCounts[ib]++;
    }

    this.neighborOffsets = new Int32Array(V + 1);
    let totalNbrs = 0;
    for (let i = 0; i < V; i++) {
      this.neighborOffsets[i] = totalNbrs;
      totalNbrs += degCounts[i];
    }
    this.neighborOffsets[V] = totalNbrs;
    this.neighborIndices = new Int32Array(totalNbrs);
    const nbrCursor = new Int32Array(this.neighborOffsets.subarray(0, V));
    for (let i = 0; i < validEdgeA.length; i++) {
      const a = validEdgeA[i];
      const b = validEdgeB[i];
      this.neighborIndices[nbrCursor[a]++] = b;
      this.neighborIndices[nbrCursor[b]++] = a;
    }

    // Build CSR face<->vertex adjacency
    this.faceVertOffsets = new Int32Array(F + 1);
    const vFaceCounts = new Int32Array(V);
    let totalFaceCorners = 0;
    for (let fi = 0; fi < F; fi++) {
      this.faceVertOffsets[fi] = totalFaceCorners;
      const vids = mesh.faces[fi].vertexIds;
      for (let k = 0; k < vids.length; k++) {
        const vi = this.vertexIdToIndex.get(vids[k]);
        if (vi !== undefined) {
          totalFaceCorners++;
          vFaceCounts[vi]++;
        }
      }
    }
    this.faceVertOffsets[F] = totalFaceCorners;
    this.faceVertIndices = new Int32Array(totalFaceCorners);
    let fCursor = 0;
    for (let fi = 0; fi < F; fi++) {
      const vids = mesh.faces[fi].vertexIds;
      for (let k = 0; k < vids.length; k++) {
        const vi = this.vertexIdToIndex.get(vids[k]);
        if (vi !== undefined) {
          this.faceVertIndices[fCursor++] = vi;
        }
      }
    }

    this.vFaceOffsets = new Int32Array(V + 1);
    let totalVFaces = 0;
    for (let i = 0; i < V; i++) {
      this.vFaceOffsets[i] = totalVFaces;
      totalVFaces += vFaceCounts[i];
    }
    this.vFaceOffsets[V] = totalVFaces;
    this.vFaceIndices = new Int32Array(totalVFaces);
    const vfCursor = new Int32Array(this.vFaceOffsets.subarray(0, V));
    for (let fi = 0; fi < F; fi++) {
      const fStart = this.faceVertOffsets[fi];
      const fEnd = this.faceVertOffsets[fi + 1];
      for (let k = fStart; k < fEnd; k++) {
        const vi = this.faceVertIndices[k];
        this.vFaceIndices[vfCursor[vi]++] = fi;
      }
    }

    this.faceNormals = new Float32Array(F * 3);
    this.vertexNormals = new Float32Array(V * 3);
    this.computeAllNormals();

    this.vertexBvh = new VertexBvh(this.positions, V);

    this.deltaX = new Float64Array(V);
    this.deltaY = new Float64Array(V);
    this.deltaZ = new Float64Array(V);
    this.weightSum = new Float64Array(V);
    this.maxWeight = new Float64Array(V);
    this.touchedStamp = new Int32Array(V);
    this.touchedList = new Int32Array(V);
    this.dirtyNormalVertStamp = new Int32Array(V);
    this.dirtyNormalFaceStamp = new Int32Array(F);
  }

  private computeFaceAreaNormal(fi: number): void {
    const start = this.faceVertOffsets[fi];
    const end = this.faceVertOffsets[fi + 1];
    const n = end - start;
    const outIdx = fi * 3;
    if (n < 3) {
      this.faceNormals[outIdx] = 0;
      this.faceNormals[outIdx + 1] = 0;
      this.faceNormals[outIdx + 2] = 0;
      return;
    }

    if (n === 3) {
      const p0 = this.faceVertIndices[start] * 3;
      const p1 = this.faceVertIndices[start + 1] * 3;
      const p2 = this.faceVertIndices[start + 2] * 3;
      const ax = this.positions[p1] - this.positions[p0];
      const ay = this.positions[p1 + 1] - this.positions[p0 + 1];
      const az = this.positions[p1 + 2] - this.positions[p0 + 2];
      const bx = this.positions[p2] - this.positions[p0];
      const by = this.positions[p2 + 1] - this.positions[p0 + 1];
      const bz = this.positions[p2 + 2] - this.positions[p0 + 2];
      this.faceNormals[outIdx] = ay * bz - az * by;
      this.faceNormals[outIdx + 1] = az * bx - ax * bz;
      this.faceNormals[outIdx + 2] = ax * by - ay * bx;
      return;
    }

    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < n; i++) {
      const c = this.faceVertIndices[start + i] * 3;
      const nxIdx = this.faceVertIndices[start + ((i + 1) % n)] * 3;
      const cx = this.positions[c];
      const cy = this.positions[c + 1];
      const cz = this.positions[c + 2];
      const qx = this.positions[nxIdx];
      const qy = this.positions[nxIdx + 1];
      const qz = this.positions[nxIdx + 2];
      nx += (cy - qy) * (cz + qz);
      ny += (cz - qz) * (cx + qx);
      nz += (cx - qx) * (cy + qy);
    }
    this.faceNormals[outIdx] = nx;
    this.faceNormals[outIdx + 1] = ny;
    this.faceNormals[outIdx + 2] = nz;
  }

  private computeAllNormals(): void {
    for (let fi = 0; fi < this.faceCount; fi++) {
      this.computeFaceAreaNormal(fi);
    }
    for (let vi = 0; vi < this.vertexCount; vi++) {
      this.recomputeVertexNormal(vi);
    }
  }

  private recomputeVertexNormal(vi: number): void {
    const start = this.vFaceOffsets[vi];
    const end = this.vFaceOffsets[vi + 1];
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let k = start; k < end; k++) {
      const fn = this.vFaceIndices[k] * 3;
      sx += this.faceNormals[fn];
      sy += this.faceNormals[fn + 1];
      sz += this.faceNormals[fn + 2];
    }
    const len = Math.hypot(sx, sy, sz);
    const out = vi * 3;
    if (len < 1e-10) {
      this.vertexNormals[out] = 0;
      this.vertexNormals[out + 1] = 0;
      this.vertexNormals[out + 2] = 1;
    } else {
      const inv = 1 / len;
      this.vertexNormals[out] = sx * inv;
      this.vertexNormals[out + 1] = sy * inv;
      this.vertexNormals[out + 2] = sz * inv;
    }
  }

  public beginAccumulate(): void {
    const prevCount = this.touchedCount;
    for (let i = 0; i < prevCount; i++) {
      const vi = this.touchedList[i];
      this.deltaX[vi] = 0;
      this.deltaY[vi] = 0;
      this.deltaZ[vi] = 0;
      this.weightSum[vi] = 0;
      this.maxWeight[vi] = 0;
    }
    this.touchedCount = 0;
    this.dabStamp++;
  }

  public addDelta(vi: number, dx: number, dy: number, dz: number, w: number): void {
    if (this.touchedStamp[vi] !== this.dabStamp) {
      this.touchedStamp[vi] = this.dabStamp;
      this.touchedList[this.touchedCount++] = vi;
      this.deltaX[vi] = dx;
      this.deltaY[vi] = dy;
      this.deltaZ[vi] = dz;
      this.weightSum[vi] = w;
      this.maxWeight[vi] = w;
    } else {
      this.deltaX[vi] += dx;
      this.deltaY[vi] += dy;
      this.deltaZ[vi] += dz;
      this.weightSum[vi] += w;
      if (w > this.maxWeight[vi]) this.maxWeight[vi] = w;
    }
  }

  /**
   * Commits moved vertex indices from `delta*` or direct `mesh.vertices[vi].position` edits,
   * then refits the VertexBVH and recomputes ONLY affected face & vertex normals.
   */
  public commitDirtyVerticesAndRefit(
    dirtyIndices: Int32Array | number[],
    dirtyCount: number,
    recomputeNormals = true,
  ): void {
    if (dirtyCount <= 0) return;
    this.vertexBvh.refitVertices(dirtyIndices, dirtyCount, this.positions);
    if (!recomputeNormals) return;

    const stamp = ++this.normalStamp;
    this.dirtyFacesPool.length = 0;
    this.dirtyVertsPool.length = 0;

    for (let i = 0; i < dirtyCount; i++) {
      const vi = dirtyIndices[i];
      if (vi < 0 || vi >= this.vertexCount) continue;
      if (this.dirtyNormalVertStamp[vi] !== stamp) {
        this.dirtyNormalVertStamp[vi] = stamp;
        this.dirtyVertsPool.push(vi);
      }
      const vfStart = this.vFaceOffsets[vi];
      const vfEnd = this.vFaceOffsets[vi + 1];
      for (let k = vfStart; k < vfEnd; k++) {
        const fi = this.vFaceIndices[k];
        if (this.dirtyNormalFaceStamp[fi] !== stamp) {
          this.dirtyNormalFaceStamp[fi] = stamp;
          this.dirtyFacesPool.push(fi);
        }
      }
    }

    for (let i = 0; i < this.dirtyFacesPool.length; i++) {
      const fi = this.dirtyFacesPool[i];
      this.computeFaceAreaNormal(fi);
      const fvStart = this.faceVertOffsets[fi];
      const fvEnd = this.faceVertOffsets[fi + 1];
      for (let k = fvStart; k < fvEnd; k++) {
        const nvi = this.faceVertIndices[k];
        if (this.dirtyNormalVertStamp[nvi] !== stamp) {
          this.dirtyNormalVertStamp[nvi] = stamp;
          this.dirtyVertsPool.push(nvi);
        }
      }
    }

    for (let i = 0; i < this.dirtyVertsPool.length; i++) {
      this.recomputeVertexNormal(this.dirtyVertsPool[i]);
    }
  }
}

/**
 * Persistent GPU-buffer binding for an `ObjectVisual`, enabling O(k) partial vertex/normal/wireframe
 * updates during live sculpt strokes without recreating `BufferGeometry` or `selectionOutline`.
 */
export interface SculptRenderBinding {
  vertexCount: number;
  faceCount: number;
  triCount: number;
  shading: 'flat' | 'smooth';
  hasUvs: boolean;
  positions: Float32Array;
  normals: Float32Array;
  // Per-corner vertex index `0..V-1` (length = triCount * 3)
  cornerVertexIndices: Int32Array;
  // CSR vertex -> corner slot indices (`0..triCount*3 - 1`)
  vCornerOffsets: Int32Array;
  vCornerSlots: Int32Array;
  // Triangle topology & CSR vertex -> triangle index (length = triCount)
  triVertexA: Int32Array;
  triVertexB: Int32Array;
  triVertexC: Int32Array;
  triFaceNormals: Float32Array;
  vTriOffsets: Int32Array;
  vTriIndices: Int32Array;
  // Topological edge endpoints -> vertex index (length = edgeCount * 2)
  edgeEndpointVertexIndices: Int32Array;
  vEdgeSlotOffsets: Int32Array;
  vEdgeSlots: Int32Array;
  // Reusable scratch buffers for partial updates
  dirtyVertStamp: Int32Array;
  dirtyTriStamp: Int32Array;
  dirtyVertQueue: number[];
  dirtyTriQueue: number[];
  updateStamp: number;
  // Cached smooth vertex normals in sync with mesh
  smoothVertexNormals: Float32Array;
  // BVH for fast O(log T) sculpting raycast
  triangleBvh: TriangleBvh | null;
}

export function buildSculptRenderBinding(
  mesh: EditableMesh,
  shading: 'flat' | 'smooth',
  defaultMaterialId = '__default__',
  buildBvh = false,
): {
  binding: SculptRenderBinding;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array | null;
  triangleToFaceId: string[];
  faceToTriangleRange: Map<string, { start: number; count: number }>;
  materialGroups: { start: number; count: number; materialIndex: number; materialId: string }[];
  materialIds: string[];
  edgePositions: Float32Array;
} {
  const V = mesh.vertices.length;
  const vertexIdToIndex = new Map<string, number>();
  for (let i = 0; i < V; i++) {
    vertexIdToIndex.set(mesh.vertices[i].id, i);
  }

  const bucketOrder: string[] = [];
  const facesByMaterial = new Map<string, typeof mesh.faces>();
  const defaultFaces: typeof mesh.faces = [];
  const hasCustomDefault = defaultMaterialId !== '__default__';

  for (let i = 0; i < mesh.faces.length; i++) {
    const face = mesh.faces[i];
    if (mesh.isFaceHidden(face.id)) continue;
    const matId =
      typeof face.materialId === 'string' && face.materialId
        ? face.materialId
        : defaultMaterialId;
    if (matId === defaultMaterialId || (!hasCustomDefault && matId === '__default__')) {
      defaultFaces.push(face);
    } else {
      let arr = facesByMaterial.get(matId);
      if (!arr) {
        arr = [];
        facesByMaterial.set(matId, arr);
        bucketOrder.push(matId);
      }
      arr.push(face);
    }
  }

  const materialIds: string[] = [];
  const orderedBuckets: { materialId: string; faces: typeof mesh.faces }[] = [];
  if (defaultFaces.length > 0) {
    materialIds.push(defaultMaterialId);
    orderedBuckets.push({ materialId: defaultMaterialId, faces: defaultFaces });
  }
  for (let i = 0; i < bucketOrder.length; i++) {
    const matId = bucketOrder[i];
    const faces = facesByMaterial.get(matId);
    if (faces && faces.length > 0) {
      materialIds.push(matId);
      orderedBuckets.push({ materialId: matId, faces });
    }
  }

  // Pass 1: Precompute triangles & face triangle count so all Float32Arrays allocate at exact size once!
  const faceTriLists: [number, number, number][][] = [];
  let totalTris = 0;
  for (let b = 0; b < orderedBuckets.length; b++) {
    const bucket = orderedBuckets[b];
    for (let f = 0; f < bucket.faces.length; f++) {
      const face = bucket.faces[f];
      const tris = mesh.triangulateFaceLocalIndices(face);
      faceTriLists.push(tris);
      totalTris += tris.length;
    }
  }

  const includeUvs = mesh.hasUVs();
  const positions = new Float32Array(totalTris * 9);
  const normals = new Float32Array(totalTris * 9);
  const uvs = includeUvs ? new Float32Array(totalTris * 6) : null;
  const cornerVertexIndices = new Int32Array(totalTris * 3);
  const triVertexA = new Int32Array(totalTris);
  const triVertexB = new Int32Array(totalTris);
  const triVertexC = new Int32Array(totalTris);
  const triFaceNormals = new Float32Array(totalTris * 3);
  const vCornerCounts = new Int32Array(V);
  const vTriCounts = new Int32Array(V);
  const smoothVertexNormals = new Float32Array(V * 3);
  const triangleToFaceId = new Array<string>(totalTris);
  const faceToTriangleRange = new Map<string, { start: number; count: number }>();
  const materialGroups: { start: number; count: number; materialIndex: number; materialId: string }[] =
    [];

  // Pass 2: Compute triangle positions, triangle cross-product normals, and smooth vertex normals directly in typed arrays
  let triIdx = 0;
  let faceCursor = 0;
  let posWrite = 0;
  let uvWrite = 0;

  for (let b = 0; b < orderedBuckets.length; b++) {
    const bucket = orderedBuckets[b];
    const bucketStartVertex = triIdx * 3;

    for (let f = 0; f < bucket.faces.length; f++) {
      const face = bucket.faces[f];
      const tris = faceTriLists[faceCursor++];
      if (tris.length === 0) continue;

      const startTri = triIdx;
      const hasFaceUvs =
        includeUvs && Array.isArray(face.uvs) && face.uvs.length === face.vertexIds.length;

      // Compute face area normal from triangles
      let fnx = 0;
      let fny = 0;
      let fnz = 0;

      for (let t = 0; t < tris.length; t++) {
        const [i0, i1, i2] = tris[t];
        const vi0 = vertexIdToIndex.get(face.vertexIds[i0]);
        const vi1 = vertexIdToIndex.get(face.vertexIds[i1]);
        const vi2 = vertexIdToIndex.get(face.vertexIds[i2]);
        if (vi0 === undefined || vi1 === undefined || vi2 === undefined) continue;

        const v0 = mesh.vertices[vi0];
        const v1 = mesh.vertices[vi1];
        const v2 = mesh.vertices[vi2];

        const x0 = v0.position[0], y0 = v0.position[1], z0 = v0.position[2];
        const x1 = v1.position[0], y1 = v1.position[1], z1 = v1.position[2];
        const x2 = v2.position[0], y2 = v2.position[1], z2 = v2.position[2];

        positions[posWrite] = x0;
        positions[posWrite + 1] = y0;
        positions[posWrite + 2] = z0;
        positions[posWrite + 3] = x1;
        positions[posWrite + 4] = y1;
        positions[posWrite + 5] = z1;
        positions[posWrite + 6] = x2;
        positions[posWrite + 7] = y2;
        positions[posWrite + 8] = z2;

        const ex1 = x1 - x0, ey1 = y1 - y0, ez1 = z1 - z0;
        const ex2 = x2 - x0, ey2 = y2 - y0, ez2 = z2 - z0;
        const cnx = ey1 * ez2 - ez1 * ey2;
        const cny = ez1 * ex2 - ex1 * ez2;
        const cnz = ex1 * ey2 - ey1 * ex2;
        fnx += cnx;
        fny += cny;
        fnz += cnz;

        const triNormOff = triIdx * 3;
        triFaceNormals[triNormOff] = cnx;
        triFaceNormals[triNormOff + 1] = cny;
        triFaceNormals[triNormOff + 2] = cnz;

        // Accumulate smooth vertex normal weighted by triangle area
        const sn0 = vi0 * 3, sn1 = vi1 * 3, sn2 = vi2 * 3;
        smoothVertexNormals[sn0] += cnx;
        smoothVertexNormals[sn0 + 1] += cny;
        smoothVertexNormals[sn0 + 2] += cnz;
        smoothVertexNormals[sn1] += cnx;
        smoothVertexNormals[sn1 + 1] += cny;
        smoothVertexNormals[sn1 + 2] += cnz;
        smoothVertexNormals[sn2] += cnx;
        smoothVertexNormals[sn2 + 1] += cny;
        smoothVertexNormals[sn2 + 2] += cnz;

        const cOff = triIdx * 3;
        cornerVertexIndices[cOff] = vi0;
        cornerVertexIndices[cOff + 1] = vi1;
        cornerVertexIndices[cOff + 2] = vi2;
        triVertexA[triIdx] = vi0;
        triVertexB[triIdx] = vi1;
        triVertexC[triIdx] = vi2;

        vCornerCounts[vi0]++;
        vCornerCounts[vi1]++;
        vCornerCounts[vi2]++;
        vTriCounts[vi0]++;
        vTriCounts[vi1]++;
        vTriCounts[vi2]++;

        if (uvs) {
          const uv0 = hasFaceUvs ? face.uvs![i0] : v0.uv ?? [0, 0];
          const uv1 = hasFaceUvs ? face.uvs![i1] : v1.uv ?? [0, 0];
          const uv2 = hasFaceUvs ? face.uvs![i2] : v2.uv ?? [0, 0];
          uvs[uvWrite] = uv0[0];
          uvs[uvWrite + 1] = uv0[1];
          uvs[uvWrite + 2] = uv1[0];
          uvs[uvWrite + 3] = uv1[1];
          uvs[uvWrite + 4] = uv2[0];
          uvs[uvWrite + 5] = uv2[1];
          uvWrite += 6;
        }

        triangleToFaceId[triIdx] = face.id;
        triIdx++;
        posWrite += 9;
      }

      if (shading === 'flat') {
        const len = Math.hypot(fnx, fny, fnz);
        const nx = len > 1e-8 ? fnx / len : 0;
        const ny = len > 1e-8 ? fny / len : 0;
        const nz = len > 1e-8 ? fnz / len : 1;
        for (let t = startTri; t < triIdx; t++) {
          const nOff = t * 9;
          normals[nOff] = nx;
          normals[nOff + 1] = ny;
          normals[nOff + 2] = nz;
          normals[nOff + 3] = nx;
          normals[nOff + 4] = ny;
          normals[nOff + 5] = nz;
          normals[nOff + 6] = nx;
          normals[nOff + 7] = ny;
          normals[nOff + 8] = nz;
        }
      }

      faceToTriangleRange.set(face.id, {
        start: startTri,
        count: triIdx - startTri,
      });
    }

    const bucketEndVertex = triIdx * 3;
    const vertexCountInGroup = bucketEndVertex - bucketStartVertex;
    if (vertexCountInGroup > 0) {
      materialGroups.push({
        start: bucketStartVertex,
        count: vertexCountInGroup,
        materialIndex: b,
        materialId: bucket.materialId,
      });
    }
  }

  // Normalize smooth vertex normals & fill normals buffer if smooth
  for (let vi = 0; vi < V; vi++) {
    const off = vi * 3;
    const len = Math.hypot(
      smoothVertexNormals[off],
      smoothVertexNormals[off + 1],
      smoothVertexNormals[off + 2],
    );
    if (len < 1e-8) {
      smoothVertexNormals[off] = 0;
      smoothVertexNormals[off + 1] = 0;
      smoothVertexNormals[off + 2] = 1;
    } else {
      const inv = 1 / len;
      smoothVertexNormals[off] *= inv;
      smoothVertexNormals[off + 1] *= inv;
      smoothVertexNormals[off + 2] *= inv;
    }
  }

  if (shading === 'smooth') {
    for (let c = 0; c < triIdx * 3; c++) {
      const vi = cornerVertexIndices[c];
      const vn = vi * 3;
      const nn = c * 3;
      normals[nn] = smoothVertexNormals[vn];
      normals[nn + 1] = smoothVertexNormals[vn + 1];
      normals[nn + 2] = smoothVertexNormals[vn + 2];
    }
  }

  // Build CSR vertex -> corner slots and vertex -> tris
  const vCornerOffsets = new Int32Array(V + 1);
  const vTriOffsets = new Int32Array(V + 1);
  let totalCorners = 0;
  let totalVTris = 0;
  for (let i = 0; i < V; i++) {
    vCornerOffsets[i] = totalCorners;
    vTriOffsets[i] = totalVTris;
    totalCorners += vCornerCounts[i];
    totalVTris += vTriCounts[i];
  }
  vCornerOffsets[V] = totalCorners;
  vTriOffsets[V] = totalVTris;

  const vCornerSlots = new Int32Array(totalCorners);
  const vTriIndices = new Int32Array(totalVTris);
  const cornerCursor = new Int32Array(vCornerOffsets.subarray(0, V));
  const triCursor = new Int32Array(vTriOffsets.subarray(0, V));

  for (let t = 0; t < triIdx; t++) {
    const c0 = t * 3;
    const vi0 = cornerVertexIndices[c0];
    const vi1 = cornerVertexIndices[c0 + 1];
    const vi2 = cornerVertexIndices[c0 + 2];
    vCornerSlots[cornerCursor[vi0]++] = c0;
    vCornerSlots[cornerCursor[vi1]++] = c0 + 1;
    vCornerSlots[cornerCursor[vi2]++] = c0 + 2;
    vTriIndices[triCursor[vi0]++] = t;
    vTriIndices[triCursor[vi1]++] = t;
    vTriIndices[triCursor[vi2]++] = t;
  }

  // Build topological edges & vertex -> edge slot CSR map
  const maxEdges = mesh.edges.length;
  const rawEdgePositions = new Float32Array(maxEdges * 6);
  const rawEdgeEndpoints = new Int32Array(maxEdges * 2);
  const vEdgeCounts = new Int32Array(V);
  let edgePtr = 0;
  let validEdges = 0;
  for (let i = 0; i < maxEdges; i++) {
    const e = mesh.edges[i];
    const vi0 = vertexIdToIndex.get(e.v0);
    const vi1 = vertexIdToIndex.get(e.v1);
    if (vi0 === undefined || vi1 === undefined) continue;
    const p0 = mesh.vertices[vi0].position;
    const p1 = mesh.vertices[vi1].position;
    rawEdgePositions[edgePtr++] = p0[0];
    rawEdgePositions[edgePtr++] = p0[1];
    rawEdgePositions[edgePtr++] = p0[2];
    rawEdgePositions[edgePtr++] = p1[0];
    rawEdgePositions[edgePtr++] = p1[1];
    rawEdgePositions[edgePtr++] = p1[2];
    rawEdgeEndpoints[validEdges * 2] = vi0;
    rawEdgeEndpoints[validEdges * 2 + 1] = vi1;
    vEdgeCounts[vi0]++;
    vEdgeCounts[vi1]++;
    validEdges++;
  }
  const edgePositions =
    validEdges === maxEdges ? rawEdgePositions : rawEdgePositions.subarray(0, validEdges * 6);
  const edgeEndpointVertexIndices =
    validEdges === maxEdges ? rawEdgeEndpoints : rawEdgeEndpoints.subarray(0, validEdges * 2);

  const vEdgeSlotOffsets = new Int32Array(V + 1);
  let totalEdgeSlots = 0;
  for (let i = 0; i < V; i++) {
    vEdgeSlotOffsets[i] = totalEdgeSlots;
    totalEdgeSlots += vEdgeCounts[i];
  }
  vEdgeSlotOffsets[V] = totalEdgeSlots;
  const vEdgeSlots = new Int32Array(totalEdgeSlots);
  const edgeSlotCursor = new Int32Array(vEdgeSlotOffsets.subarray(0, V));
  for (let s = 0; s < validEdges * 2; s++) {
    const vi = edgeEndpointVertexIndices[s];
    vEdgeSlots[edgeSlotCursor[vi]++] = s;
  }

  const finalPositions =
    triIdx === totalTris ? positions : positions.subarray(0, triIdx * 9);
  const finalNormals =
    triIdx === totalTris ? normals : normals.subarray(0, triIdx * 9);
  const finalUvs = uvs
    ? triIdx === totalTris
      ? uvs
      : uvs.subarray(0, triIdx * 6)
    : null;

  const binding: SculptRenderBinding = {
    vertexCount: V,
    faceCount: mesh.faces.length,
    triCount: triIdx,
    shading,
    hasUvs: includeUvs,
    positions: finalPositions,
    normals: finalNormals,
    cornerVertexIndices: cornerVertexIndices.subarray(0, triIdx * 3),
    vCornerOffsets,
    vCornerSlots,
    triVertexA: triVertexA.subarray(0, triIdx),
    triVertexB: triVertexB.subarray(0, triIdx),
    triVertexC: triVertexC.subarray(0, triIdx),
    triFaceNormals: triFaceNormals.subarray(0, triIdx * 3),
    vTriOffsets,
    vTriIndices,
    edgeEndpointVertexIndices,
    vEdgeSlotOffsets,
    vEdgeSlots,
    dirtyVertStamp: new Int32Array(V),
    dirtyTriStamp: new Int32Array(triIdx),
    dirtyVertQueue: [],
    dirtyTriQueue: [],
    updateStamp: 1,
    smoothVertexNormals,
    triangleBvh: buildBvh ? TriangleBvh.buildFromPositions(finalPositions) : null,
  };

  return {
    binding,
    positions: finalPositions,
    normals: finalNormals,
    uvs: finalUvs,
    triangleToFaceId: triangleToFaceId.slice(0, triIdx),
    faceToTriangleRange,
    materialGroups,
    materialIds,
    edgePositions,
  };
}

/**
 * Incrementally updates ONLY GPU positions, localized normals, optional wireframe overlay edges,
 * and TriangleBvh nodes for the dirty vertex indices modified by a sculpt dab.
 */
export function applyDirtyVerticesToSculptBinding(params: {
  binding: SculptRenderBinding;
  mesh: EditableMesh;
  dirtyVertexIndices: Int32Array | number[];
  dirtyVertexCount: number;
  positionAttr: THREE.BufferAttribute;
  normalAttr: THREE.BufferAttribute;
  wireEdgeAttr?: THREE.BufferAttribute | null;
  updateWireEdges?: boolean;
}): { updatedTris: number } {
  const {
    binding,
    mesh,
    dirtyVertexIndices,
    dirtyVertexCount,
    positionAttr,
    normalAttr,
    wireEdgeAttr,
    updateWireEdges = false,
  } = params;
  if (dirtyVertexCount <= 0 || mesh.vertices.length !== binding.vertexCount) {
    return { updatedTris: 0 };
  }

  const posArr = positionAttr.array as Float32Array;
  const normArr = normalAttr.array as Float32Array;
  const wireArr = wireEdgeAttr ? (wireEdgeAttr.array as Float32Array) : null;
  const stamp = ++binding.updateStamp;

  const dirtyTris = binding.dirtyTriQueue;
  const dirtyVerts = binding.dirtyVertQueue;
  dirtyTris.length = 0;
  dirtyVerts.length = 0;

  let minPosCorner = Infinity;
  let maxPosCorner = -1;
  let minEdgeSlot = Infinity;
  let maxEdgeSlot = -1;

  // 1. Write dirty vertex coordinates into corner & wireframe buffers and collect affected triangles
  for (let i = 0; i < dirtyVertexCount; i++) {
    const vi = dirtyVertexIndices[i];
    if (vi < 0 || vi >= binding.vertexCount) continue;
    const p = mesh.vertices[vi].position;
    const px = p[0];
    const py = p[1];
    const pz = p[2];

    const cStart = binding.vCornerOffsets[vi];
    const cEnd = binding.vCornerOffsets[vi + 1];
    for (let k = cStart; k < cEnd; k++) {
      const slot = binding.vCornerSlots[k];
      const off = slot * 3;
      posArr[off] = px;
      posArr[off + 1] = py;
      posArr[off + 2] = pz;
      if (slot < minPosCorner) minPosCorner = slot;
      if (slot > maxPosCorner) maxPosCorner = slot;
    }

    if (updateWireEdges && wireArr) {
      const eStart = binding.vEdgeSlotOffsets[vi];
      const eEnd = binding.vEdgeSlotOffsets[vi + 1];
      for (let k = eStart; k < eEnd; k++) {
        const eSlot = binding.vEdgeSlots[k];
        const off = eSlot * 3;
        wireArr[off] = px;
        wireArr[off + 1] = py;
        wireArr[off + 2] = pz;
        if (eSlot < minEdgeSlot) minEdgeSlot = eSlot;
        if (eSlot > maxEdgeSlot) maxEdgeSlot = eSlot;
      }
    }

    const tStart = binding.vTriOffsets[vi];
    const tEnd = binding.vTriOffsets[vi + 1];
    for (let k = tStart; k < tEnd; k++) {
      const ti = binding.vTriIndices[k];
      if (binding.dirtyTriStamp[ti] !== stamp) {
        binding.dirtyTriStamp[ti] = stamp;
        dirtyTris.push(ti);
      }
    }
  }

  // 2. Recompute normals ONLY for dirty triangles & 1-ring vertices
  let minNormCorner = Infinity;
  let maxNormCorner = -1;
  if (binding.shading === 'smooth') {
    for (let i = 0; i < dirtyTris.length; i++) {
      const ti = dirtyTris[i];
      const va = binding.triVertexA[ti];
      const vb = binding.triVertexB[ti];
      const vc = binding.triVertexC[ti];
      if (binding.dirtyVertStamp[va] !== stamp) {
        binding.dirtyVertStamp[va] = stamp;
        dirtyVerts.push(va);
      }
      if (binding.dirtyVertStamp[vb] !== stamp) {
        binding.dirtyVertStamp[vb] = stamp;
        dirtyVerts.push(vb);
      }
      if (binding.dirtyVertStamp[vc] !== stamp) {
        binding.dirtyVertStamp[vc] = stamp;
        dirtyVerts.push(vc);
      }

      const pOff = ti * 9;
      const x0 = posArr[pOff], y0 = posArr[pOff + 1], z0 = posArr[pOff + 2];
      const ex1 = posArr[pOff + 3] - x0;
      const ey1 = posArr[pOff + 4] - y0;
      const ez1 = posArr[pOff + 5] - z0;
      const ex2 = posArr[pOff + 6] - x0;
      const ey2 = posArr[pOff + 7] - y0;
      const ez2 = posArr[pOff + 8] - z0;
      const tOff = ti * 3;
      binding.triFaceNormals[tOff] = ey1 * ez2 - ez1 * ey2;
      binding.triFaceNormals[tOff + 1] = ez1 * ex2 - ex1 * ez2;
      binding.triFaceNormals[tOff + 2] = ex1 * ey2 - ey1 * ex2;
    }

    for (let i = 0; i < dirtyVerts.length; i++) {
      const vi = dirtyVerts[i];
      const tStart = binding.vTriOffsets[vi];
      const tEnd = binding.vTriOffsets[vi + 1];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let k = tStart; k < tEnd; k++) {
        const tOff = binding.vTriIndices[k] * 3;
        sx += binding.triFaceNormals[tOff];
        sy += binding.triFaceNormals[tOff + 1];
        sz += binding.triFaceNormals[tOff + 2];
      }
      const len = Math.hypot(sx, sy, sz);
      let nx = 0, ny = 0, nz = 1;
      if (len >= 1e-8) {
        const inv = 1 / len;
        nx = sx * inv;
        ny = sy * inv;
        nz = sz * inv;
      }
      const vn = vi * 3;
      binding.smoothVertexNormals[vn] = nx;
      binding.smoothVertexNormals[vn + 1] = ny;
      binding.smoothVertexNormals[vn + 2] = nz;

      const cStart = binding.vCornerOffsets[vi];
      const cEnd = binding.vCornerOffsets[vi + 1];
      for (let k = cStart; k < cEnd; k++) {
        const slot = binding.vCornerSlots[k];
        const off = slot * 3;
        normArr[off] = nx;
        normArr[off + 1] = ny;
        normArr[off + 2] = nz;
        if (slot < minNormCorner) minNormCorner = slot;
        if (slot > maxNormCorner) maxNormCorner = slot;
      }
    }
  } else {
    for (let i = 0; i < dirtyTris.length; i++) {
      const ti = dirtyTris[i];
      const pOff = ti * 9;
      const x0 = posArr[pOff], y0 = posArr[pOff + 1], z0 = posArr[pOff + 2];
      const ex1 = posArr[pOff + 3] - x0;
      const ey1 = posArr[pOff + 4] - y0;
      const ez1 = posArr[pOff + 5] - z0;
      const ex2 = posArr[pOff + 6] - x0;
      const ey2 = posArr[pOff + 7] - y0;
      const ez2 = posArr[pOff + 8] - z0;
      const cnx = ey1 * ez2 - ez1 * ey2;
      const cny = ez1 * ex2 - ex1 * ez2;
      const cnz = ex1 * ey2 - ey1 * ex2;
      const len = Math.hypot(cnx, cny, cnz);
      const nx = len > 1e-8 ? cnx / len : 0;
      const ny = len > 1e-8 ? cny / len : 0;
      const nz = len > 1e-8 ? cnz / len : 1;
      normArr[pOff] = nx;
      normArr[pOff + 1] = ny;
      normArr[pOff + 2] = nz;
      normArr[pOff + 3] = nx;
      normArr[pOff + 4] = ny;
      normArr[pOff + 5] = nz;
      normArr[pOff + 6] = nx;
      normArr[pOff + 7] = ny;
      normArr[pOff + 8] = nz;
      const c0 = ti * 3;
      const c2 = c0 + 2;
      if (c0 < minNormCorner) minNormCorner = c0;
      if (c2 > maxNormCorner) maxNormCorner = c2;
    }
  }

  if (maxPosCorner >= minPosCorner) {
    positionAttr.clearUpdateRanges();
    positionAttr.addUpdateRange(minPosCorner * 3, (maxPosCorner - minPosCorner + 1) * 3);
    positionAttr.needsUpdate = true;
  }

  if (maxNormCorner >= minNormCorner) {
    normalAttr.clearUpdateRanges();
    normalAttr.addUpdateRange(minNormCorner * 3, (maxNormCorner - minNormCorner + 1) * 3);
    normalAttr.needsUpdate = true;
  }

  if (updateWireEdges && wireEdgeAttr && maxEdgeSlot >= minEdgeSlot) {
    wireEdgeAttr.clearUpdateRanges();
    wireEdgeAttr.addUpdateRange(minEdgeSlot * 3, (maxEdgeSlot - minEdgeSlot + 1) * 3);
    wireEdgeAttr.needsUpdate = true;
  }

  if (binding.triangleBvh && dirtyTris.length > 0) {
    binding.triangleBvh.refitTriangles(dirtyTris, dirtyTris.length, posArr);
  }

  return { updatedTris: dirtyTris.length };
}
