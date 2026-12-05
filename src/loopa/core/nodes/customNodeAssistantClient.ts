/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CustomNodePackage } from './customNodeTypes';

export interface NodeAssistantStatus {
  configured: boolean;
  model?: string;
}

export interface NodeAssistantChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface NodeAssistantGenerateResponse {
  ok: true;
  summary: string;
  pkg: CustomNodePackage;
  warnings?: string[];
}

export async function fetchNodeAssistantStatus(): Promise<NodeAssistantStatus> {
  try {
    const res = await fetch('/api/nodes/assistant/status');
    if (!res.ok) return { configured: false };
    return (await res.json()) as NodeAssistantStatus;
  } catch {
    return { configured: false };
  }
}

export async function generateCustomNodeWithAssistant(payload: {
  prompt: string;
  currentNode?: CustomNodePackage;
  history?: NodeAssistantChatMessage[];
}): Promise<NodeAssistantGenerateResponse> {
  const res = await fetch('/api/nodes/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    summary?: string;
    pkg?: CustomNodePackage;
    warnings?: string[];
    error?: string;
  };
  if (!res.ok || !data.ok || !data.pkg) {
    throw new Error(
      data.error || `No se pudo generar el nodo (HTTP ${res.status}).`,
    );
  }
  return {
    ok: true,
    summary: data.summary || 'Nodo generado.',
    pkg: data.pkg,
    warnings: data.warnings,
  };
}
