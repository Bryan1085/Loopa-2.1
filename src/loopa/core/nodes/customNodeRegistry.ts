/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  type CustomNodePackage,
  customNodePackageToDefinition,
  extractCustomNodeId,
  slugifyCustomNodeId,
  toCustomNodeType,
  validateCustomNodePackage,
} from './customNodeTypes';
import {
  type ProceduralNodeDefinition,
  registerCustomNodeDefinitionLookup,
} from './nodeGraphTypes';

const STORAGE_KEY = 'loopa_custom_nodes_v1';

type RegistryListener = () => void;

const registryMap = new Map<string, CustomNodePackage>();
const listeners = new Set<RegistryListener>();
let loadedFromStorage = false;

function hasLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function ensureLoaded(): void {
  if (loadedFromStorage) return;
  loadedFromStorage = true;
  if (!hasLocalStorage()) return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const entry of parsed) {
      const check = validateCustomNodePackage(entry);
      if (check.valid && check.normalized) {
        registryMap.set(check.normalized.id, check.normalized);
      }
    }
  } catch {
    // Ignore corrupted localStorage cache
  }
}

function persistRegistry(): void {
  if (!hasLocalStorage()) return;
  try {
    const all = Array.from(registryMap.values());
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

function emitChange(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeCustomNodeRegistry(listener: RegistryListener): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function listCustomNodes(): CustomNodePackage[] {
  ensureLoaded();
  return Array.from(registryMap.values()).sort((a, b) => {
    if (Boolean(a.favorite) !== Boolean(b.favorite)) {
      return a.favorite ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'es');
  });
}

export function listCustomNodeDefinitions(): ProceduralNodeDefinition[] {
  return listCustomNodes().map((pkg) => customNodePackageToDefinition(pkg));
}

export function getCustomNodeById(id: string): CustomNodePackage | null {
  ensureLoaded();
  const cleanId = id.trim().replace(/^custom:/, '');
  return registryMap.get(cleanId) ?? null;
}

export function getCustomNodeByType(nodeType: string): CustomNodePackage | null {
  const id = extractCustomNodeId(nodeType);
  if (!id) return null;
  return getCustomNodeById(id);
}

export function getCustomNodeProceduralDefinition(
  nodeType: string,
): ProceduralNodeDefinition | null {
  const pkg = getCustomNodeByType(nodeType);
  return pkg ? customNodePackageToDefinition(pkg) : null;
}

export function installCustomNode(
  pkgInput: CustomNodePackage,
): { ok: true; pkg: CustomNodePackage; replaced: boolean } | { ok: false; errors: string[] } {
  ensureLoaded();
  const check = validateCustomNodePackage(pkgInput);
  if (!check.valid || !check.normalized) {
    return { ok: false, errors: check.errors };
  }
  const existing = registryMap.get(check.normalized.id);
  const now = Date.now();
  const saved: CustomNodePackage = {
    ...check.normalized,
    createdAt: existing?.createdAt ?? check.normalized.createdAt ?? now,
    updatedAt: now,
    favorite: check.normalized.favorite ?? existing?.favorite,
  };
  registryMap.set(saved.id, saved);
  persistRegistry();
  emitChange();
  return { ok: true, pkg: saved, replaced: Boolean(existing) };
}

export function uninstallCustomNode(id: string): boolean {
  ensureLoaded();
  const cleanId = id.trim().replace(/^custom:/, '');
  const removed = registryMap.delete(cleanId);
  if (removed) {
    persistRegistry();
    emitChange();
  }
  return removed;
}

export function duplicateCustomNode(id: string): CustomNodePackage | null {
  ensureLoaded();
  const source = getCustomNodeById(id);
  if (!source) return null;
  const baseCopyName = `${source.name} Copia`;
  let candidateId = slugifyCustomNodeId(`${source.id}_copy`);
  let counter = 2;
  while (registryMap.has(candidateId)) {
    candidateId = slugifyCustomNodeId(`${source.id}_copy_${counter}`);
    counter += 1;
  }
  const now = Date.now();
  const copy: CustomNodePackage = {
    ...JSON.parse(JSON.stringify(source)),
    id: candidateId,
    name: baseCopyName,
    favorite: false,
    createdAt: now,
    updatedAt: now,
  };
  registryMap.set(copy.id, copy);
  persistRegistry();
  emitChange();
  return copy;
}

export function toggleCustomNodeFavorite(id: string): CustomNodePackage | null {
  ensureLoaded();
  const existing = getCustomNodeById(id);
  if (!existing) return null;
  const updated: CustomNodePackage = {
    ...existing,
    favorite: !existing.favorite,
    updatedAt: Date.now(),
  };
  registryMap.set(updated.id, updated);
  persistRegistry();
  emitChange();
  return updated;
}

export function clearCustomNodeRegistry(): void {
  loadedFromStorage = true;
  registryMap.clear();
  if (hasLocalStorage()) {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  emitChange();
}

export { toCustomNodeType };

registerCustomNodeDefinitionLookup(
  getCustomNodeProceduralDefinition,
  listCustomNodeDefinitions,
);
