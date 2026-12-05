/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ProceduralNodeCategory,
  ProceduralNodeDefinition,
  ProceduralSocketDefinition,
  ProceduralSocketType,
} from './nodeGraphTypes';

export const LOOPA_CUSTOM_NODE_FORMAT = 'loopa-node' as const;
export const LOOPA_CUSTOM_NODE_FORMAT_VERSION = '1.0' as const;
export const LOOPA_ENGINE_VERSION = '2.1.0';
export const CUSTOM_NODE_TYPE_PREFIX = 'custom:';

export const ALLOWED_CUSTOM_NODE_DEPENDENCIES = [
  'loopa.mesh',
  'loopa.vec3',
  'loopa.math',
  'loopa.noise',
] as const;

export type AllowedCustomNodeDependency =
  (typeof ALLOWED_CUSTOM_NODE_DEPENDENCIES)[number];

export type CustomNodeIconId =
  | 'box'
  | 'layers'
  | 'sparkles'
  | 'sliders'
  | 'cpu'
  | 'git-branch'
  | 'grid'
  | 'waves';

export type CustomNodeParamType =
  | 'float'
  | 'integer'
  | 'boolean'
  | 'vector'
  | 'color'
  | 'select'
  | 'string';

export interface CustomNodeSocketSpec {
  id: string;
  name: string;
  type: ProceduralSocketType;
  defaultValue?: unknown;
  multiInput?: boolean;
  description?: string;
}

export interface CustomNodeParamSpec {
  id: string;
  name: string;
  type: CustomNodeParamType;
  defaultValue: unknown;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  options?: Array<{ value: string; label: string }>;
  description?: string;
}

export interface CustomNodePackage {
  format: typeof LOOPA_CUSTOM_NODE_FORMAT;
  formatVersion: typeof LOOPA_CUSTOM_NODE_FORMAT_VERSION;
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  minEngineVersion: string;
  category: string;
  icon: CustomNodeIconId;
  favorite?: boolean;
  inputs: CustomNodeSocketSpec[];
  outputs: CustomNodeSocketSpec[];
  params: CustomNodeParamSpec[];
  code: string;
  allowedDependencies: string[];
  createdAt: number;
  updatedAt: number;
}

export interface CustomNodeDefinitionSnapshot {
  id: string;
  name: string;
  version: string;
  category?: string;
  description?: string;
  author?: string;
  icon?: CustomNodeIconId;
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
  paramSpecs: CustomNodeParamSpec[];
  defaultParams: Record<string, unknown>;
}

export interface CustomNodeValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  normalized?: CustomNodePackage;
}

export const VALID_SOCKET_TYPES: readonly ProceduralSocketType[] = [
  'geometry',
  'vector',
  'float',
  'integer',
  'boolean',
  'material',
  'color',
];

export const VALID_PARAM_TYPES: readonly CustomNodeParamType[] = [
  'float',
  'integer',
  'boolean',
  'vector',
  'color',
  'select',
  'string',
];

export const VALID_CUSTOM_NODE_ICONS: readonly CustomNodeIconId[] = [
  'box',
  'layers',
  'sparkles',
  'sliders',
  'cpu',
  'git-branch',
  'grid',
  'waves',
];

const ID_REGEX = /^[a-z][a-z0-9_-]{1,48}$/;
const SOCKET_ID_REGEX = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+$/;

const FORBIDDEN_CODE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(window|document|globalThis|top|parent|frames)\b/,
    reason: 'El código no puede acceder a objetos del navegador (window/document/globalThis).',
  },
  {
    pattern: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|navigator|localStorage|sessionStorage|indexedDB|caches)\b/,
    reason: 'El código no puede realizar peticiones de red ni acceder a almacenamiento.',
  },
  {
    pattern: /\b(eval|Function|postMessage|onmessage)\b/,
    reason: 'El código no puede usar eval, Function ni manipulación de mensajería del worker.',
  },
  {
    pattern: /\b(require|process|child_process)\b|\bimport\s*\(/,
    reason: 'No se permiten imports dinámicos ni acceso a módulos de sistema.',
  },
];

export function isCustomNodeType(type: string): boolean {
  return type.startsWith(CUSTOM_NODE_TYPE_PREFIX);
}

export function toCustomNodeType(customId: string): string {
  const clean = customId.trim().replace(/^custom:/, '');
  return `${CUSTOM_NODE_TYPE_PREFIX}${clean}`;
}

export function extractCustomNodeId(nodeType: string): string | null {
  if (!isCustomNodeType(nodeType)) return null;
  const id = nodeType.slice(CUSTOM_NODE_TYPE_PREFIX.length).trim();
  return id || null;
}

export function slugifyCustomNodeId(nameOrId: string): string {
  const cleaned = nameOrId
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 44);
  return cleaned.length >= 2 ? cleaned : `custom_node_${Math.random().toString(36).slice(2, 6)}`;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function checkCustomNodeCodeSecurity(code: string): string[] {
  const errors: string[] = [];
  if (!code || !code.trim()) {
    errors.push('El código de evaluación del nodo no puede estar vacío.');
    return errors;
  }
  for (const rule of FORBIDDEN_CODE_PATTERNS) {
    if (rule.pattern.test(code)) {
      errors.push(rule.reason);
    }
  }
  if (!/\bfunction\s+evaluate\b|\bevaluate\s*=/.test(code)) {
    errors.push('El código debe definir la función principal `function evaluate(ctx) { ... }`.');
  }
  return errors;
}

export function customNodePackageToDefinition(
  pkg: CustomNodePackage,
): ProceduralNodeDefinition & {
  paramSpecs: CustomNodeParamSpec[];
  customPackage: CustomNodePackage;
} {
  const defaultParams: Record<string, unknown> = {};
  for (const p of pkg.params) {
    defaultParams[p.id] = Array.isArray(p.defaultValue)
      ? [...p.defaultValue]
      : p.defaultValue;
  }
  for (const inp of pkg.inputs) {
    if (inp.defaultValue !== undefined && defaultParams[inp.id] === undefined) {
      defaultParams[inp.id] = Array.isArray(inp.defaultValue)
        ? [...inp.defaultValue]
        : inp.defaultValue;
    }
  }
  return {
    type: toCustomNodeType(pkg.id),
    title: pkg.name,
    category: 'custom',
    description: pkg.description || `Nodo personalizado v${pkg.version}`,
    inputs: pkg.inputs.map((inp) => ({
      id: inp.id,
      name: inp.name,
      type: inp.type,
      ...(inp.defaultValue !== undefined ? { defaultValue: inp.defaultValue } : {}),
      ...(inp.multiInput ? { multiInput: true } : {}),
    })),
    outputs: pkg.outputs.map((outp) => ({
      id: outp.id,
      name: outp.name,
      type: outp.type,
    })),
    defaultParams,
    paramSpecs: pkg.params,
    customPackage: pkg,
  };
}

export function createCustomNodeSnapshot(pkg: CustomNodePackage): CustomNodeDefinitionSnapshot {
  const def = customNodePackageToDefinition(pkg);
  return {
    id: pkg.id,
    name: pkg.name,
    version: pkg.version,
    category: pkg.category,
    description: pkg.description,
    author: pkg.author,
    icon: pkg.icon,
    inputs: def.inputs,
    outputs: def.outputs,
    paramSpecs: pkg.params,
    defaultParams: def.defaultParams,
  };
}

export function validateCustomNodePackage(raw: unknown): CustomNodeValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      valid: false,
      errors: ['El archivo .loopanode debe ser un objeto JSON válido.'],
      warnings: [],
    };
  }

  const obj = raw as Record<string, unknown>;

  if (obj.format !== undefined && obj.format !== LOOPA_CUSTOM_NODE_FORMAT) {
    errors.push(`Formato incompatible "${String(obj.format)}". Se esperaba "${LOOPA_CUSTOM_NODE_FORMAT}".`);
  }
  if (obj.formatVersion !== undefined && obj.formatVersion !== LOOPA_CUSTOM_NODE_FORMAT_VERSION) {
    warnings.push(`Versión de paquete "${String(obj.formatVersion)}" distinta de ${LOOPA_CUSTOM_NODE_FORMAT_VERSION}.`);
  }

  const id = typeof obj.id === 'string' ? obj.id.trim().replace(/^custom:/, '') : '';
  if (!ID_REGEX.test(id)) {
    errors.push(
      'El identificador único (id) debe tener entre 2 y 49 caracteres en minúscula (a-z, 0-9, _ o -).',
    );
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) {
    errors.push('El nodo debe tener un nombre válido.');
  }

  const version = typeof obj.version === 'string' ? obj.version.trim() : '1.0.0';
  if (!SEMVER_REGEX.test(version)) {
    errors.push('La versión debe seguir el formato semántico X.Y.Z (ej. 1.0.0).');
  }

  const minEngineVersion =
    typeof obj.minEngineVersion === 'string' && obj.minEngineVersion.trim()
      ? obj.minEngineVersion.trim()
      : '2.0.0';
  if (!SEMVER_REGEX.test(minEngineVersion)) {
    errors.push('minEngineVersion debe tener formato X.Y.Z.');
  } else if (compareSemver(minEngineVersion, LOOPA_ENGINE_VERSION) > 0) {
    errors.push(
      `El paquete requiere LOOPA Engine v${minEngineVersion}, pero el motor actual es v${LOOPA_ENGINE_VERSION}.`,
    );
  }

  const category =
    typeof obj.category === 'string' && obj.category.trim()
      ? obj.category.trim()
      : 'Generadores';
  const author =
    typeof obj.author === 'string' && obj.author.trim() ? obj.author.trim() : 'Autor LOOPA';
  const description = typeof obj.description === 'string' ? obj.description.trim() : '';
  const icon: CustomNodeIconId =
    typeof obj.icon === 'string' &&
    VALID_CUSTOM_NODE_ICONS.includes(obj.icon as CustomNodeIconId)
      ? (obj.icon as CustomNodeIconId)
      : 'cpu';

  const rawDeps = Array.isArray(obj.allowedDependencies)
    ? obj.allowedDependencies
    : ['loopa.mesh', 'loopa.vec3', 'loopa.math'];
  const allowedDependencies: string[] = [];
  for (const dep of rawDeps) {
    if (typeof dep !== 'string') {
      errors.push('Cada dependencia permitida debe ser una cadena de texto.');
      continue;
    }
    if (!ALLOWED_CUSTOM_NODE_DEPENDENCIES.includes(dep as AllowedCustomNodeDependency)) {
      errors.push(
        `Dependencia no permitida: "${dep}". Solo se permiten: ${ALLOWED_CUSTOM_NODE_DEPENDENCIES.join(', ')}.`,
      );
      continue;
    }
    if (!allowedDependencies.includes(dep)) {
      allowedDependencies.push(dep);
    }
  }

  const rawInputs = Array.isArray(obj.inputs) ? obj.inputs : [];
  const inputs: CustomNodeSocketSpec[] = [];
  const inputIds = new Set<string>();
  rawInputs.forEach((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Entrada #${idx + 1} inválida.`);
      return;
    }
    const r = item as Record<string, unknown>;
    const sid = typeof r.id === 'string' ? r.id.trim() : '';
    const sname = typeof r.name === 'string' ? r.name.trim() : sid;
    const stype = r.type as ProceduralSocketType;
    if (!SOCKET_ID_REGEX.test(sid)) {
      errors.push(`El id de entrada "${sid}" es inválido.`);
      return;
    }
    if (inputIds.has(sid)) {
      errors.push(`Id de entrada duplicado: "${sid}".`);
      return;
    }
    if (!VALID_SOCKET_TYPES.includes(stype)) {
      errors.push(`Tipo de socket no soportado en entrada "${sid}": "${String(r.type)}".`);
      return;
    }
    inputIds.add(sid);
    inputs.push({
      id: sid,
      name: sname || sid,
      type: stype,
      ...(r.defaultValue !== undefined ? { defaultValue: r.defaultValue } : {}),
      ...(r.multiInput ? { multiInput: true } : {}),
      ...(typeof r.description === 'string' ? { description: r.description } : {}),
    });
  });

  const rawOutputs = Array.isArray(obj.outputs) ? obj.outputs : [];
  const outputs: CustomNodeSocketSpec[] = [];
  const outputIds = new Set<string>();
  if (rawOutputs.length === 0) {
    errors.push('El nodo debe declarar al menos un socket de salida.');
  }
  rawOutputs.forEach((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Salida #${idx + 1} inválida.`);
      return;
    }
    const r = item as Record<string, unknown>;
    const sid = typeof r.id === 'string' ? r.id.trim() : '';
    const sname = typeof r.name === 'string' ? r.name.trim() : sid;
    const stype = r.type as ProceduralSocketType;
    if (!SOCKET_ID_REGEX.test(sid)) {
      errors.push(`El id de salida "${sid}" es inválido.`);
      return;
    }
    if (outputIds.has(sid)) {
      errors.push(`Id de salida duplicado: "${sid}".`);
      return;
    }
    if (!VALID_SOCKET_TYPES.includes(stype)) {
      errors.push(`Tipo de socket no soportado en salida "${sid}": "${String(r.type)}".`);
      return;
    }
    outputIds.add(sid);
    outputs.push({
      id: sid,
      name: sname || sid,
      type: stype,
      ...(typeof r.description === 'string' ? { description: r.description } : {}),
    });
  });

  const rawParams = Array.isArray(obj.params) ? obj.params : [];
  const params: CustomNodeParamSpec[] = [];
  const paramIds = new Set<string>();
  rawParams.forEach((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Parámetro #${idx + 1} inválido.`);
      return;
    }
    const r = item as Record<string, unknown>;
    const pid = typeof r.id === 'string' ? r.id.trim() : '';
    const pname = typeof r.name === 'string' ? r.name.trim() : pid;
    const ptype = r.type as CustomNodeParamType;
    if (!SOCKET_ID_REGEX.test(pid)) {
      errors.push(`Id de parámetro "${pid}" inválido.`);
      return;
    }
    if (paramIds.has(pid)) {
      errors.push(`Id de parámetro duplicado: "${pid}".`);
      return;
    }
    if (!VALID_PARAM_TYPES.includes(ptype)) {
      errors.push(`Tipo de parámetro no soportado en "${pid}": "${String(r.type)}".`);
      return;
    }
    const min = typeof r.min === 'number' && Number.isFinite(r.min) ? r.min : undefined;
    const max = typeof r.max === 'number' && Number.isFinite(r.max) ? r.max : undefined;
    const step = typeof r.step === 'number' && Number.isFinite(r.step) ? r.step : undefined;
    if (min !== undefined && max !== undefined && min >= max) {
      errors.push(`El parámetro "${pid}" tiene min (${min}) >= max (${max}).`);
    }
    if (step !== undefined && step <= 0) {
      errors.push(`El parámetro "${pid}" debe tener step > 0.`);
    }
    paramIds.add(pid);
    params.push({
      id: pid,
      name: pname || pid,
      type: ptype,
      defaultValue: r.defaultValue ?? (ptype === 'boolean' ? false : ptype === 'vector' ? [0, 0, 0] : ptype === 'color' ? '#38bdf8' : ptype === 'string' || ptype === 'select' ? '' : 1),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      ...(step !== undefined ? { step } : {}),
      ...(typeof r.decimals === 'number' ? { decimals: r.decimals } : {}),
      ...(Array.isArray(r.options)
        ? {
            options: r.options
              .filter((opt) => opt && typeof opt === 'object')
              .map((opt) => ({
                value: String((opt as Record<string, unknown>).value ?? ''),
                label: String((opt as Record<string, unknown>).label ?? (opt as Record<string, unknown>).value ?? ''),
              })),
          }
        : {}),
      ...(typeof r.description === 'string' ? { description: r.description } : {}),
    });
  });

  const code = typeof obj.code === 'string' ? obj.code : '';
  errors.push(...checkCustomNodeCodeSecurity(code));

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const now = Date.now();
  const normalized: CustomNodePackage = {
    format: LOOPA_CUSTOM_NODE_FORMAT,
    formatVersion: LOOPA_CUSTOM_NODE_FORMAT_VERSION,
    id,
    name,
    description,
    author,
    version,
    minEngineVersion,
    category,
    icon,
    ...(obj.favorite ? { favorite: true } : {}),
    inputs,
    outputs,
    params,
    code,
    allowedDependencies,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now,
  };

  return { valid: true, errors: [], warnings, normalized };
}

export function serializeLoopaNodePackage(pkg: CustomNodePackage): string {
  return JSON.stringify(
    {
      format: LOOPA_CUSTOM_NODE_FORMAT,
      formatVersion: LOOPA_CUSTOM_NODE_FORMAT_VERSION,
      id: pkg.id,
      name: pkg.name,
      description: pkg.description,
      author: pkg.author,
      version: pkg.version,
      minEngineVersion: pkg.minEngineVersion || LOOPA_ENGINE_VERSION,
      category: pkg.category,
      icon: pkg.icon,
      inputs: pkg.inputs,
      outputs: pkg.outputs,
      params: pkg.params,
      code: pkg.code,
      allowedDependencies: pkg.allowedDependencies,
      createdAt: pkg.createdAt,
      updatedAt: pkg.updatedAt,
    },
    null,
    2,
  );
}

export function parseLoopaNodePackage(
  rawText: string,
): { ok: true; pkg: CustomNodePackage; warnings: string[] } | { ok: false; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      errors: [
        `JSON inválido en archivo .loopanode: ${
          err instanceof Error ? err.message : 'Error de sintaxis'
        }`,
      ],
    };
  }
  const check = validateCustomNodePackage(parsed);
  if (!check.valid || !check.normalized) {
    return { ok: false, errors: check.errors };
  }
  return { ok: true, pkg: check.normalized, warnings: check.warnings };
}

export function createBlankCustomNodeTemplate(name = 'Mi Nodo Procedural'): CustomNodePackage {
  const now = Date.now();
  return {
    format: LOOPA_CUSTOM_NODE_FORMAT,
    formatVersion: LOOPA_CUSTOM_NODE_FORMAT_VERSION,
    id: slugifyCustomNodeId(name),
    name,
    description: 'Genera o transforma geometría procedural usando la API segura de LOOPA.',
    author: 'Creador LOOPA',
    version: '1.0.0',
    minEngineVersion: '2.0.0',
    category: 'Generadores',
    icon: 'cpu',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'amplitude', name: 'Amplitud', type: 'float', defaultValue: 0.35 },
      { id: 'frequency', name: 'Frecuencia', type: 'float', defaultValue: 2.0 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    params: [
      {
        id: 'amplitude',
        name: 'Amplitud',
        type: 'float',
        defaultValue: 0.35,
        min: -2,
        max: 2,
        step: 0.05,
        decimals: 2,
      },
      {
        id: 'frequency',
        name: 'Frecuencia',
        type: 'float',
        defaultValue: 2.0,
        min: 0.1,
        max: 10,
        step: 0.1,
        decimals: 2,
      },
    ],
    code: `function evaluate(ctx) {
  const { inputs, params, loopa } = ctx;
  const amp = loopa.math.toNumber(inputs.amplitude ?? params.amplitude, 0.35);
  const freq = loopa.math.toNumber(inputs.frequency ?? params.frequency, 2.0);

  // Si no entra geometría, crea un plano subdividido base
  const mesh = inputs.geometry
    ? loopa.mesh.clone(inputs.geometry)
    : loopa.mesh.createGrid(4, 4, 16, 16);

  for (const v of mesh.vertices) {
    v.z += Math.sin(v.x * freq) * Math.cos(v.y * freq) * amp;
  }

  return { geometry: mesh };
}`,
    allowedDependencies: ['loopa.mesh', 'loopa.vec3', 'loopa.math'],
    createdAt: now,
    updatedAt: now,
  };
}

export const BUILTIN_CUSTOM_NODE_EXAMPLES: CustomNodePackage[] = [
  {
    format: LOOPA_CUSTOM_NODE_FORMAT,
    formatVersion: LOOPA_CUSTOM_NODE_FORMAT_VERSION,
    id: 'parametric_staircase',
    name: 'Escalera Paramétrica',
    description: 'Genera una escalera completa con número de escalones, ancho, huella y contrahuella configurables.',
    author: 'LOOPA Suite',
    version: '1.0.0',
    minEngineVersion: '2.0.0',
    category: 'Arquitectura',
    icon: 'layers',
    inputs: [
      { id: 'steps', name: 'Escalones', type: 'integer', defaultValue: 10 },
      { id: 'width', name: 'Ancho', type: 'float', defaultValue: 2.0 },
      { id: 'step_depth', name: 'Huella', type: 'float', defaultValue: 0.35 },
      { id: 'step_height', name: 'Altura', type: 'float', defaultValue: 0.22 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    params: [
      { id: 'steps', name: 'Escalones', type: 'integer', defaultValue: 10, min: 1, max: 64, step: 1, decimals: 0 },
      { id: 'width', name: 'Ancho', type: 'float', defaultValue: 2.0, min: 0.2, max: 10, step: 0.05, decimals: 2 },
      { id: 'step_depth', name: 'Huella', type: 'float', defaultValue: 0.35, min: 0.1, max: 2, step: 0.02, decimals: 2 },
      { id: 'step_height', name: 'Altura', type: 'float', defaultValue: 0.22, min: 0.05, max: 1.5, step: 0.02, decimals: 2 },
    ],
    code: `function evaluate(ctx) {
  const { inputs, params, loopa } = ctx;
  const steps = Math.max(1, Math.min(80, Math.round(loopa.math.toNumber(inputs.steps ?? params.steps, 10))));
  const width = Math.max(0.1, loopa.math.toNumber(inputs.width ?? params.width, 2.0));
  const depth = Math.max(0.05, loopa.math.toNumber(inputs.step_depth ?? params.step_depth, 0.35));
  const height = Math.max(0.05, loopa.math.toNumber(inputs.step_height ?? params.step_height, 0.22));

  const parts = [];
  for (let i = 0; i < steps; i++) {
    const box = loopa.mesh.createBox(width, depth, height);
    loopa.mesh.translate(box, 0, depth * i, height * (i + 0.5));
    parts.push(box);
  }

  return { geometry: loopa.mesh.merge(parts) };
}`,
    allowedDependencies: ['loopa.mesh', 'loopa.vec3', 'loopa.math'],
    createdAt: 1733000000000,
    updatedAt: 1733000000000,
  },
  {
    format: LOOPA_CUSTOM_NODE_FORMAT,
    formatVersion: LOOPA_CUSTOM_NODE_FORMAT_VERSION,
    id: 'sine_ripple_deform',
    name: 'Onda Radial',
    description: 'Aplica una deformación sinusoidal radial a cualquier geometría de entrada o crea una malla base.',
    author: 'LOOPA Suite',
    version: '1.0.0',
    minEngineVersion: '2.0.0',
    category: 'Deformación',
    icon: 'waves',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'amplitude', name: 'Amplitud', type: 'float', defaultValue: 0.4 },
      { id: 'frequency', name: 'Frecuencia', type: 'float', defaultValue: 3.0 },
      { id: 'phase', name: 'Fase', type: 'float', defaultValue: 0.0 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    params: [
      { id: 'amplitude', name: 'Amplitud', type: 'float', defaultValue: 0.4, min: -2, max: 2, step: 0.05, decimals: 2 },
      { id: 'frequency', name: 'Frecuencia', type: 'float', defaultValue: 3.0, min: 0.2, max: 12, step: 0.1, decimals: 2 },
      { id: 'phase', name: 'Fase', type: 'float', defaultValue: 0.0, min: -6.28, max: 6.28, step: 0.1, decimals: 2 },
    ],
    code: `function evaluate(ctx) {
  const { inputs, params, loopa } = ctx;
  const amp = loopa.math.toNumber(inputs.amplitude ?? params.amplitude, 0.4);
  const freq = loopa.math.toNumber(inputs.frequency ?? params.frequency, 3.0);
  const phase = loopa.math.toNumber(inputs.phase ?? params.phase, 0.0);

  const mesh = inputs.geometry
    ? loopa.mesh.clone(inputs.geometry)
    : loopa.mesh.createGrid(5, 5, 22, 22);

  for (const v of mesh.vertices) {
    const r = Math.hypot(v.x, v.y);
    v.z += Math.sin(r * freq + phase) * amp * Math.exp(-r * 0.18);
  }

  return { geometry: mesh };
}`,
    allowedDependencies: ['loopa.mesh', 'loopa.vec3', 'loopa.math'],
    createdAt: 1733000000000,
    updatedAt: 1733000000000,
  },
];
