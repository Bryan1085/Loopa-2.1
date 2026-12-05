/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ProjectData, SceneData, SceneObjectData, MaterialAsset } from './project/types';
import { SerializedEditableMesh } from './mesh/EditableMesh';
import { CoreEventMap, CoreEventListener, ILoopaCoreService } from './loopaCoreTypes';

/**
 * LoopaCoreSession manages the centralized project state, scenes, objects,
 * geometry, materials, and cross-application communication events for the LOOPA ecosystem.
 */
class LoopaCoreSessionService implements ILoopaCoreService {
  private activeProject: ProjectData | null = null;
  private listeners: Map<keyof CoreEventMap, Set<Function>> = new Map();

  constructor() {
    const events: (keyof CoreEventMap)[] = [
      'project:loaded',
      'project:saved',
      'scene:changed',
      'object:selected',
      'mesh:updated',
      'material:updated',
      'transform:changed',
      'object:mutated',
      'object:deleted',
      'procedural:synced',
    ];
    events.forEach((ev) => this.listeners.set(ev, new Set()));
  }

  public getActiveProject(): ProjectData | null {
    return this.activeProject;
  }

  public setActiveProject(project: ProjectData): void {
    this.activeProject = project;
    this.emit('project:loaded', {
      projectId: project.id,
      name: project.name,
    });
  }

  /**
   * Silently updates the active project reference held by LOOPA Core without
   * emitting a `project:loaded` event (used for incremental edits/syncs).
   */
  public syncActiveProject(project: ProjectData): void {
    this.activeProject = project;
  }

  public subscribe<K extends keyof CoreEventMap>(
    event: K,
    listener: CoreEventListener<K>
  ): () => void {
    const set = this.listeners.get(event);
    if (set) {
      set.add(listener);
    }
    return () => {
      const s = this.listeners.get(event);
      if (s) {
        s.delete(listener);
      }
    };
  }

  public emit<K extends keyof CoreEventMap>(event: K, payload: CoreEventMap[K]): void {
    const set = this.listeners.get(event);
    if (set) {
      set.forEach((listener) => {
        try {
          listener(payload);
        } catch (err) {
          console.error(`Error in LOOPA CORE event listener for ${event}:`, err);
        }
      });
    }
  }

  public getObjectById(objectId: string): SceneObjectData | undefined {
    if (!this.activeProject) return undefined;
    for (const scene of this.activeProject.scenes) {
      const found = scene.objects.find((o) => o.id === objectId);
      if (found) return found;
    }
    return undefined;
  }

  public getMaterialById(materialId: string): MaterialAsset | undefined {
    if (!this.activeProject) return undefined;
    return this.activeProject.materials?.find((m) => m.id === materialId);
  }

  public updateObjectMesh(objectId: string, mesh: SerializedEditableMesh): boolean {
    const obj = this.getObjectById(objectId);
    if (!obj || obj.objectType !== 'mesh') return false;
    obj.mesh = mesh;
    obj.geometryVersion = (obj.geometryVersion ?? 1) + 1;
    obj.objectVersion = (obj.objectVersion ?? 1) + 1;
    this.emit('mesh:updated', { objectId, mesh });
    this.emit('object:mutated', {
      objectId,
      changeType: 'geometry',
      geometryVersion: obj.geometryVersion,
      transformVersion: obj.transformVersion ?? 1,
      objectVersion: obj.objectVersion,
    });
    return true;
  }
}

export const loopaCore = new LoopaCoreSessionService();
