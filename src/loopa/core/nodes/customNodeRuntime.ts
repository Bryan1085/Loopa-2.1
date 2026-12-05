/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CustomNodePackage } from './customNodeTypes';
import {
  type CustomNodeSandboxResult,
  resolveEffectiveInputsAndParams,
  runCustomNodeInSandbox,
} from './customNodeSandbox';

export interface CustomNodeRuntimeRequest {
  cacheKey: string;
  pkg: CustomNodePackage;
  inputs: Record<string, unknown>;
  params: Record<string, unknown>;
}

const evalCache = new Map<string, CustomNodeSandboxResult>();
const inFlightMap = new Map<string, Promise<CustomNodeSandboxResult>>();
const runtimeListeners = new Set<() => void>();

const MAX_CACHE_ENTRIES = 120;

function stableHash(value: unknown): string {
  const json = JSON.stringify(value) ?? '';
  let h = 2166136261;
  for (let i = 0; i < json.length; i++) {
    h ^= json.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function computeCustomNodeEvalKey(
  pkg: CustomNodePackage,
  inputOverrides: Record<string, unknown>,
  paramOverrides: Record<string, unknown>,
): string {
  const { inputs, params } = resolveEffectiveInputsAndParams(
    pkg,
    inputOverrides,
    paramOverrides,
  );
  return `${pkg.id}@${pkg.version}:${pkg.updatedAt}:${stableHash(pkg.code)}:${stableHash({
    inputs,
    params,
  })}`;
}

export function getCachedCustomNodeResult(
  cacheKey: string,
): CustomNodeSandboxResult | null {
  return evalCache.get(cacheKey) ?? null;
}

export function setCachedCustomNodeResult(
  cacheKey: string,
  result: CustomNodeSandboxResult,
): void {
  if (evalCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = evalCache.keys().next().value;
    if (oldestKey) evalCache.delete(oldestKey);
  }
  evalCache.set(cacheKey, result);
}

export function clearCustomNodeRuntimeCache(): void {
  evalCache.clear();
  inFlightMap.clear();
}

export function subscribeCustomNodeRuntime(listener: () => void): () => void {
  runtimeListeners.add(listener);
  return () => {
    runtimeListeners.delete(listener);
  };
}

function notifyRuntimeUpdated(): void {
  for (const listener of Array.from(runtimeListeners)) {
    try {
      listener();
    } catch {
      // Ignore
    }
  }
}

export async function ensureCustomNodeEvaluated(
  request: CustomNodeRuntimeRequest,
): Promise<CustomNodeSandboxResult> {
  const cached = evalCache.get(request.cacheKey);
  if (cached) return cached;

  const existingPromise = inFlightMap.get(request.cacheKey);
  if (existingPromise) return existingPromise;

  const promise = runCustomNodeInSandbox(
    request.pkg,
    request.inputs,
    request.params,
  )
    .then((result) => {
      setCachedCustomNodeResult(request.cacheKey, result);
      return result;
    })
    .finally(() => {
      inFlightMap.delete(request.cacheKey);
      notifyRuntimeUpdated();
    });

  inFlightMap.set(request.cacheKey, promise);
  return promise;
}

export function scheduleCustomNodeEvaluations(
  requests: CustomNodeRuntimeRequest[],
): void {
  for (const req of requests) {
    if (evalCache.has(req.cacheKey) || inFlightMap.has(req.cacheKey)) continue;
    void ensureCustomNodeEvaluated(req);
  }
}
