/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { CustomNodeDefinitionSnapshot } from './customNodeTypes';

export type ProceduralSocketType =
  | 'geometry'
  | 'vector'
  | 'float'
  | 'integer'
  | 'boolean'
  | 'material'
  | 'color';

export type ProceduralNodeCategory =
  | 'geometry'
  | 'transform'
  | 'operations'
  | 'distribution'
  | 'deformation'
  | 'utilities'
  | 'custom'
  | 'output';

export interface ProceduralNodeSocket {
  id: string;
  name: string;
  type: ProceduralSocketType;
  isInput: boolean;
  value?: unknown;
  multiInput?: boolean;
}

export type NativeProceduralNodeType =
  | 'cube'
  | 'uv_sphere'
  | 'cylinder'
  | 'grid'
  | 'primitive_generator'
  | 'transform_geometry'
  | 'set_position'
  | 'join_geometry'
  | 'subdivide_mesh'
  | 'extrude_mesh'
  | 'geometry_selection'
  | 'delete_geometry'
  | 'array'
  | 'realize_instances'
  | 'instance_on_points'
  | 'distribute_points_on_faces'
  | 'set_material'
  | 'random_value'
  | 'noise_texture'
  | 'object_info'
  | 'separate_xyz'
  | 'math'
  | 'mesh_edit'
  | 'group_output';

export type ProceduralNodeType = NativeProceduralNodeType | (string & {});

export interface ProceduralNodeItem {
  id: string;
  type: ProceduralNodeType;
  title: string;
  label?: string;
  category: ProceduralNodeCategory;
  position: { x: number; y: number };
  inputs: ProceduralNodeSocket[];
  outputs: ProceduralNodeSocket[];
  params: Record<string, unknown>;
  expanded?: boolean;
  collapsed?: boolean;
  customVersion?: string;
  customDefinition?: CustomNodeDefinitionSnapshot;
}

export interface ProceduralNodeLink {
  id: string;
  fromNodeId: string;
  fromSocketId: string;
  toNodeId: string;
  toSocketId: string;
}

export interface ProceduralNodeGraph {
  version?: number;
  nodes: ProceduralNodeItem[];
  links: ProceduralNodeLink[];
}

export interface ProceduralSocketDefinition {
  id: string;
  name: string;
  type: ProceduralSocketType;
  defaultValue?: unknown;
  multiInput?: boolean;
}

export interface ProceduralNodeDefinition {
  type: ProceduralNodeType;
  title: string;
  category: ProceduralNodeCategory;
  description: string;
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
  defaultParams: Record<string, unknown>;
}

export interface ProceduralNumericParamSpec {
  min: number;
  max: number;
  step: number;
  decimals?: number;
  clampMin?: number;
  clampMax?: number;
}

export const PROCEDURAL_CATEGORY_LABELS: Record<ProceduralNodeCategory, string> = {
  geometry: 'Geometría',
  transform: 'Transformaciones',
  operations: 'Operaciones',
  distribution: 'Distribución',
  deformation: 'Deformación y Datos',
  utilities: 'Utilidades',
  custom: 'Custom Nodes',
  output: 'Salida',
};

export type MathOperationId =
  | 'add'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'power'
  | 'modulo'
  | 'minimum'
  | 'maximum'
  | 'sqrt'
  | 'abs'
  | 'negate'
  | 'round'
  | 'floor'
  | 'ceil'
  | 'fraction'
  | 'exp'
  | 'log'
  | 'log10'
  | 'sin'
  | 'cos'
  | 'tan'
  | 'asin'
  | 'acos'
  | 'atan'
  | 'clamp'
  | 'snap'
  | 'ping_pong'
  | 'wrap'
  | 'compare'
  | 'smooth_min'
  | 'smooth_max';

export interface MathOperationGroup {
  label: string;
  options: Array<{ id: MathOperationId; label: string }>;
}

export const MATH_OPERATION_GROUPS: MathOperationGroup[] = [
  {
    label: 'Básicas',
    options: [
      { id: 'add', label: 'Add (Sumar)' },
      { id: 'subtract', label: 'Subtract (Restar)' },
      { id: 'multiply', label: 'Multiply (Multiplicar)' },
      { id: 'divide', label: 'Divide (Dividir)' },
      { id: 'power', label: 'Power (Potencia)' },
      { id: 'modulo', label: 'Modulo (Módulo)' },
      { id: 'minimum', label: 'Minimum (Mínimo)' },
      { id: 'maximum', label: 'Maximum (Máximo)' },
    ],
  },
  {
    label: 'Matemáticas',
    options: [
      { id: 'sqrt', label: 'Square Root (Raíz cuadrada)' },
      { id: 'abs', label: 'Absolute (Valor absoluto)' },
      { id: 'negate', label: 'Negate (Negativo)' },
      { id: 'round', label: 'Round (Redondear)' },
      { id: 'floor', label: 'Floor (Piso)' },
      { id: 'ceil', label: 'Ceil (Techo)' },
      { id: 'fraction', label: 'Fraction (Fracción)' },
      { id: 'exp', label: 'Exponential (Exp)' },
      { id: 'log', label: 'Logarithm (Ln)' },
      { id: 'log10', label: 'Logarithm Base 10 (Log10)' },
    ],
  },
  {
    label: 'Trigonométricas (Radianes)',
    options: [
      { id: 'sin', label: 'Sine (Seno)' },
      { id: 'cos', label: 'Cosine (Coseno)' },
      { id: 'tan', label: 'Tangent (Tangente)' },
      { id: 'asin', label: 'Arcsine (Arcoseno)' },
      { id: 'acos', label: 'Arccosine (Arcocoseno)' },
      { id: 'atan', label: 'Arctangent (Arcotangente)' },
    ],
  },
  {
    label: 'Avanzadas',
    options: [
      { id: 'clamp', label: 'Clamp (Limitar)' },
      { id: 'snap', label: 'Snap (Ajustar a paso)' },
      { id: 'ping_pong', label: 'Ping-Pong' },
      { id: 'wrap', label: 'Wrap (Envolver)' },
      { id: 'compare', label: 'Compare (Comparar)' },
      { id: 'smooth_min', label: 'Smooth Minimum' },
      { id: 'smooth_max', label: 'Smooth Maximum' },
    ],
  },
];

const ALL_MATH_OP_MAP = new Map<MathOperationId, { id: MathOperationId; label: string; isTrig: boolean }>(
  MATH_OPERATION_GROUPS.flatMap((group) =>
    group.options.map((opt) => [
      opt.id,
      {
        id: opt.id,
        label: opt.label,
        isTrig: group.label.startsWith('Trigonom'),
      },
    ]),
  ),
);

const UNARY_MATH_OPS = new Set<MathOperationId>([
  'sqrt',
  'abs',
  'negate',
  'round',
  'floor',
  'ceil',
  'fraction',
  'exp',
  'log',
  'log10',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
]);

const DEFAULT_B_ONE_OPS = new Set<MathOperationId>([
  'multiply',
  'divide',
  'power',
  'modulo',
  'snap',
  'ping_pong',
]);

export function normalizeMathOperationId(op: unknown): MathOperationId {
  if (typeof op === 'string' && ALL_MATH_OP_MAP.has(op as MathOperationId)) {
    return op as MathOperationId;
  }
  return 'add';
}

export function getMathOperationMeta(op: unknown): {
  id: MathOperationId;
  label: string;
  isTrig: boolean;
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
} {
  const id = normalizeMathOperationId(op);
  const info = ALL_MATH_OP_MAP.get(id)!;

  if (UNARY_MATH_OPS.has(id)) {
    return {
      id,
      label: info.label,
      isTrig: info.isTrig,
      inputs: [{ id: 'a', name: 'A', type: 'float', defaultValue: id === 'sqrt' || id === 'log' || id === 'log10' ? 1 : 0 }],
      outputs: [{ id: 'value', name: 'Value', type: 'float' }],
    };
  }

  if (id === 'clamp' || id === 'wrap') {
    return {
      id,
      label: info.label,
      isTrig: false,
      inputs: [
        { id: 'a', name: 'Value', type: 'float', defaultValue: 0 },
        { id: 'min', name: 'Min', type: 'float', defaultValue: 0 },
        { id: 'max', name: 'Max', type: 'float', defaultValue: 1 },
      ],
      outputs: [{ id: 'value', name: 'Value', type: 'float' }],
    };
  }

  if (id === 'compare') {
    return {
      id,
      label: info.label,
      isTrig: false,
      inputs: [
        { id: 'a', name: 'A', type: 'float', defaultValue: 0 },
        { id: 'b', name: 'B', type: 'float', defaultValue: 0 },
        { id: 'epsilon', name: 'Epsilon', type: 'float', defaultValue: 0.001 },
      ],
      outputs: [{ id: 'value', name: 'Boolean', type: 'boolean' }],
    };
  }

  if (id === 'smooth_min' || id === 'smooth_max') {
    return {
      id,
      label: info.label,
      isTrig: false,
      inputs: [
        { id: 'a', name: 'A', type: 'float', defaultValue: 0 },
        { id: 'b', name: 'B', type: 'float', defaultValue: 0 },
        { id: 'distance', name: 'Distance', type: 'float', defaultValue: 0.5 },
      ],
      outputs: [{ id: 'value', name: 'Value', type: 'float' }],
    };
  }

  const secondLabel = id === 'snap' ? 'Increment' : id === 'ping_pong' ? 'Scale' : 'B';
  return {
    id,
    label: info.label,
    isTrig: false,
    inputs: [
      { id: 'a', name: 'A', type: 'float', defaultValue: 0 },
      {
        id: 'b',
        name: secondLabel,
        type: 'float',
        defaultValue: DEFAULT_B_ONE_OPS.has(id) ? 1 : 0,
      },
    ],
    outputs: [{ id: 'value', name: 'Value', type: 'float' }],
  };
}

export type PrimitiveGeneratorKind =
  | 'cube'
  | 'uv_sphere'
  | 'icosphere'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'grid'
  | 'circle'
  | 'line';

export const PRIMITIVE_GENERATOR_OPTIONS: Array<{
  id: PrimitiveGeneratorKind;
  label: string;
}> = [
  { id: 'cube', label: 'Cube' },
  { id: 'uv_sphere', label: 'UV Sphere' },
  { id: 'icosphere', label: 'Icosphere' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'cone', label: 'Cone' },
  { id: 'torus', label: 'Torus' },
  { id: 'grid', label: 'Grid' },
  { id: 'circle', label: 'Circle' },
  { id: 'line', label: 'Line' },
];

export function normalizePrimitiveGeneratorKind(kind: unknown): PrimitiveGeneratorKind {
  if (
    typeof kind === 'string' &&
    PRIMITIVE_GENERATOR_OPTIONS.some((opt) => opt.id === kind)
  ) {
    return kind as PrimitiveGeneratorKind;
  }
  return 'cube';
}

export function getPrimitiveGeneratorMeta(kind: unknown): {
  id: PrimitiveGeneratorKind;
  label: string;
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
  defaultParams: Record<string, unknown>;
} {
  const id = normalizePrimitiveGeneratorKind(kind);
  const outputs: ProceduralSocketDefinition[] = [
    { id: 'geometry', name: 'Geometry', type: 'geometry' },
  ];

  switch (id) {
    case 'cube':
      return {
        id,
        label: 'Cube',
        inputs: [
          { id: 'size_x', name: 'Size X', type: 'float', defaultValue: 2.0 },
          { id: 'size_y', name: 'Size Y', type: 'float', defaultValue: 2.0 },
          { id: 'size_z', name: 'Size Z', type: 'float', defaultValue: 2.0 },
          { id: 'vertices_x', name: 'Vertices X', type: 'integer', defaultValue: 2 },
          { id: 'vertices_y', name: 'Vertices Y', type: 'integer', defaultValue: 2 },
          { id: 'vertices_z', name: 'Vertices Z', type: 'integer', defaultValue: 2 },
        ],
        outputs,
        defaultParams: {
          primitive: 'cube',
          size_x: 2.0,
          size_y: 2.0,
          size_z: 2.0,
          vertices_x: 2,
          vertices_y: 2,
          vertices_z: 2,
        },
      };
    case 'uv_sphere':
      return {
        id,
        label: 'UV Sphere',
        inputs: [
          { id: 'radius', name: 'Radius', type: 'float', defaultValue: 1.0 },
          { id: 'segments', name: 'Segments', type: 'integer', defaultValue: 16 },
          { id: 'rings', name: 'Rings', type: 'integer', defaultValue: 12 },
        ],
        outputs,
        defaultParams: { primitive: 'uv_sphere', radius: 1.0, segments: 16, rings: 12 },
      };
    case 'icosphere':
      return {
        id,
        label: 'Icosphere',
        inputs: [
          { id: 'radius', name: 'Radius', type: 'float', defaultValue: 1.0 },
          { id: 'subdivisions', name: 'Subdivision Level', type: 'integer', defaultValue: 2 },
        ],
        outputs,
        defaultParams: { primitive: 'icosphere', radius: 1.0, subdivisions: 2 },
      };
    case 'cylinder':
      return {
        id,
        label: 'Cylinder',
        inputs: [
          { id: 'radius', name: 'Radius', type: 'float', defaultValue: 1.0 },
          { id: 'depth', name: 'Depth', type: 'float', defaultValue: 2.0 },
          { id: 'verts', name: 'Vertices', type: 'integer', defaultValue: 16 },
          { id: 'fill_caps', name: 'Fill Caps', type: 'boolean', defaultValue: true },
        ],
        outputs,
        defaultParams: {
          primitive: 'cylinder',
          radius: 1.0,
          depth: 2.0,
          verts: 16,
          fill_caps: true,
        },
      };
    case 'cone':
      return {
        id,
        label: 'Cone',
        inputs: [
          { id: 'radius_top', name: 'Radius Top', type: 'float', defaultValue: 0.0 },
          { id: 'radius_bottom', name: 'Radius Bottom', type: 'float', defaultValue: 1.0 },
          { id: 'depth', name: 'Depth', type: 'float', defaultValue: 2.0 },
          { id: 'verts', name: 'Vertices', type: 'integer', defaultValue: 16 },
          { id: 'fill_caps', name: 'Fill Caps', type: 'boolean', defaultValue: true },
        ],
        outputs,
        defaultParams: {
          primitive: 'cone',
          radius_top: 0.0,
          radius_bottom: 1.0,
          depth: 2.0,
          verts: 16,
          fill_caps: true,
        },
      };
    case 'torus':
      return {
        id,
        label: 'Torus',
        inputs: [
          { id: 'major_radius', name: 'Major Radius', type: 'float', defaultValue: 1.0 },
          { id: 'minor_radius', name: 'Minor Radius', type: 'float', defaultValue: 0.35 },
          { id: 'major_segments', name: 'Major Segments', type: 'integer', defaultValue: 24 },
          { id: 'minor_segments', name: 'Minor Segments', type: 'integer', defaultValue: 12 },
        ],
        outputs,
        defaultParams: {
          primitive: 'torus',
          major_radius: 1.0,
          minor_radius: 0.35,
          major_segments: 24,
          minor_segments: 12,
        },
      };
    case 'grid':
      return {
        id,
        label: 'Grid',
        inputs: [
          { id: 'size_x', name: 'Size X', type: 'float', defaultValue: 4.0 },
          { id: 'size_y', name: 'Size Y', type: 'float', defaultValue: 4.0 },
          { id: 'verts_x', name: 'Vertices X', type: 'integer', defaultValue: 6 },
          { id: 'verts_y', name: 'Vertices Y', type: 'integer', defaultValue: 6 },
        ],
        outputs,
        defaultParams: {
          primitive: 'grid',
          size_x: 4.0,
          size_y: 4.0,
          verts_x: 6,
          verts_y: 6,
        },
      };
    case 'circle':
      return {
        id,
        label: 'Circle',
        inputs: [
          { id: 'radius', name: 'Radius', type: 'float', defaultValue: 1.0 },
          { id: 'verts', name: 'Vertices', type: 'integer', defaultValue: 24 },
        ],
        outputs,
        defaultParams: {
          primitive: 'circle',
          radius: 1.0,
          verts: 24,
          fill_type: 'ngon',
        },
      };
    case 'line':
      return {
        id,
        label: 'Line',
        inputs: [
          { id: 'start_position', name: 'Start', type: 'vector', defaultValue: [0, 0, 0] },
          { id: 'end_position', name: 'End', type: 'vector', defaultValue: [0, 0, 2] },
          { id: 'count', name: 'Count', type: 'integer', defaultValue: 4 },
        ],
        outputs,
        defaultParams: {
          primitive: 'line',
          start_position: [0, 0, 0],
          end_position: [0, 0, 2],
          count: 4,
        },
      };
  }
}

export function getGeometrySelectionMeta(mode: unknown): {
  mode: 'index' | 'range' | 'mask';
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
} {
  const normalizedMode: 'index' | 'range' | 'mask' =
    mode === 'range' || mode === 'mask' ? mode : 'index';

  const modeInputs: ProceduralSocketDefinition[] =
    normalizedMode === 'index'
      ? [{ id: 'index', name: 'Index', type: 'integer', defaultValue: 0 }]
      : normalizedMode === 'range'
        ? [
            { id: 'range_start', name: 'Range Start', type: 'integer', defaultValue: 0 },
            { id: 'range_end', name: 'Range End', type: 'integer', defaultValue: 2 },
          ]
        : [];

  return {
    mode: normalizedMode,
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'mask', name: 'Boolean', type: 'boolean', defaultValue: true },
      ...modeInputs,
      { id: 'invert', name: 'Invert', type: 'boolean', defaultValue: false },
    ],
    outputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'selection', name: 'Selection', type: 'boolean' },
    ],
  };
}

export function getArrayNodeMeta(mode: unknown): {
  mode: 'linear' | 'radial';
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
} {
  const normalizedMode: 'linear' | 'radial' =
    mode === 'radial' ? 'radial' : 'linear';

  const radialInputs: ProceduralSocketDefinition[] =
    normalizedMode === 'radial'
      ? [
          { id: 'radius', name: 'Radius', type: 'float', defaultValue: 3.0 },
          { id: 'angle', name: 'Angle', type: 'float', defaultValue: 360 },
        ]
      : [];

  return {
    mode: normalizedMode,
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'count', name: 'Count', type: 'integer', defaultValue: 4 },
      {
        id: 'offset',
        name: 'Offset',
        type: 'vector',
        defaultValue: normalizedMode === 'radial' ? [0, 0, 0] : [2.2, 0, 0],
      },
      { id: 'spacing', name: 'Spacing', type: 'float', defaultValue: 0 },
      ...radialInputs,
      { id: 'rotation', name: 'Rotation', type: 'vector', defaultValue: [0, 0, 0] },
      { id: 'scale', name: 'Scale', type: 'vector', defaultValue: [1, 1, 1] },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
  };
}

export type MeshEditOperation =
  | 'move'
  | 'rotate'
  | 'scale'
  | 'extrude'
  | 'inset'
  | 'bevel'
  | 'subdivide'
  | 'merge'
  | 'dissolve'
  | 'delete'
  | 'loop_cut'
  | 'bridge';

export function normalizeMeshEditOperation(val: unknown): MeshEditOperation {
  const ops: MeshEditOperation[] = [
    'move',
    'rotate',
    'scale',
    'extrude',
    'inset',
    'bevel',
    'subdivide',
    'merge',
    'dissolve',
    'delete',
    'loop_cut',
    'bridge',
  ];
  if (typeof val === 'string' && (ops as string[]).includes(val)) {
    return val as MeshEditOperation;
  }
  return 'extrude';
}

export function getMeshEditMeta(operation: unknown): {
  operation: MeshEditOperation;
  inputs: ProceduralSocketDefinition[];
  outputs: ProceduralSocketDefinition[];
} {
  const op = normalizeMeshEditOperation(operation);
  let opInputs: ProceduralSocketDefinition[] = [];

  if (op === 'move') {
    opInputs = [{ id: 'translation', name: 'Translation', type: 'vector', defaultValue: [0, 0, 0] }];
  } else if (op === 'rotate') {
    opInputs = [{ id: 'rotation', name: 'Rotation (°)', type: 'vector', defaultValue: [0, 0, 0] }];
  } else if (op === 'scale') {
    opInputs = [{ id: 'scale', name: 'Scale', type: 'vector', defaultValue: [1, 1, 1] }];
  } else if (op === 'extrude') {
    opInputs = [{ id: 'distance', name: 'Distance', type: 'float', defaultValue: 0.35 }];
  } else if (op === 'inset') {
    opInputs = [
      { id: 'thickness', name: 'Thickness', type: 'float', defaultValue: 0.25 },
      { id: 'depth', name: 'Depth', type: 'float', defaultValue: 0 },
    ];
  } else if (op === 'bevel') {
    opInputs = [
      { id: 'width', name: 'Width', type: 'float', defaultValue: 0.2 },
      { id: 'segments', name: 'Segments', type: 'integer', defaultValue: 1 },
    ];
  } else if (op === 'subdivide') {
    opInputs = [
      { id: 'cuts', name: 'Cuts', type: 'integer', defaultValue: 1 },
      { id: 'smoothness', name: 'Smoothness', type: 'float', defaultValue: 0 },
    ];
  } else if (op === 'dissolve') {
    opInputs = [{ id: 'max_angle', name: 'Max Angle (°)', type: 'float', defaultValue: 5 }];
  } else if (op === 'loop_cut') {
    opInputs = [
      { id: 'cuts', name: 'Cuts', type: 'integer', defaultValue: 1 },
      { id: 'slide', name: 'Slide', type: 'float', defaultValue: 0 },
    ];
  } else if (op === 'bridge') {
    opInputs = [
      { id: 'segments', name: 'Segments', type: 'integer', defaultValue: 1 },
      { id: 'smoothness', name: 'Smoothness', type: 'float', defaultValue: 0 },
    ];
  }

  return {
    operation: op,
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'selection', name: 'Selection', type: 'boolean', defaultValue: true },
      ...opInputs,
    ],
    outputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'selection', name: 'Selection', type: 'boolean' },
    ],
  };
}

export const PROCEDURAL_NODE_DEFINITIONS: ProceduralNodeDefinition[] = [
  {
    type: 'cube',
    title: 'Cube',
    category: 'geometry',
    description: 'Genera un cubo o prisma rectangular con subdivisiones por eje.',
    inputs: [
      { id: 'size_x', name: 'Size X', type: 'float', defaultValue: 2.0 },
      { id: 'size_y', name: 'Size Y', type: 'float', defaultValue: 2.0 },
      { id: 'size_z', name: 'Size Z', type: 'float', defaultValue: 2.0 },
      { id: 'vertices_x', name: 'Verts X', type: 'integer', defaultValue: 2 },
      { id: 'vertices_y', name: 'Verts Y', type: 'integer', defaultValue: 2 },
      { id: 'vertices_z', name: 'Verts Z', type: 'integer', defaultValue: 2 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: {
      size_x: 2.0,
      size_y: 2.0,
      size_z: 2.0,
      vertices_x: 2,
      vertices_y: 2,
      vertices_z: 2,
    },
  },
  {
    type: 'uv_sphere',
    title: 'UV Sphere',
    category: 'geometry',
    description: 'Genera una esfera UV paramétrica con radio, segmentos y anillos.',
    inputs: [
      { id: 'radius', name: 'Radius', type: 'float', defaultValue: 1.0 },
      { id: 'segments', name: 'Segments', type: 'integer', defaultValue: 16 },
      { id: 'rings', name: 'Rings', type: 'integer', defaultValue: 12 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { radius: 1.0, segments: 16, rings: 12 },
  },
  {
    type: 'cylinder',
    title: 'Cylinder',
    category: 'geometry',
    description: 'Genera un cilindro paramétrico con radio, altura, lados y tapas.',
    inputs: [
      { id: 'radius', name: 'Radius', type: 'float', defaultValue: 1.0 },
      { id: 'depth', name: 'Depth', type: 'float', defaultValue: 2.0 },
      { id: 'verts', name: 'Vertices', type: 'integer', defaultValue: 16 },
      { id: 'fill_caps', name: 'Fill Caps', type: 'boolean', defaultValue: true },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { radius: 1.0, depth: 2.0, verts: 16, fill_caps: true },
  },
  {
    type: 'grid',
    title: 'Grid',
    category: 'geometry',
    description: 'Genera una malla plana subdividida en X e Y.',
    inputs: [
      { id: 'size_x', name: 'Size X', type: 'float', defaultValue: 4.0 },
      { id: 'size_y', name: 'Size Y', type: 'float', defaultValue: 4.0 },
      { id: 'verts_x', name: 'Verts X', type: 'integer', defaultValue: 6 },
      { id: 'verts_y', name: 'Verts Y', type: 'integer', defaultValue: 6 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { size_x: 4.0, size_y: 4.0, verts_x: 6, verts_y: 6 },
  },
  {
    type: 'primitive_generator',
    title: 'Primitive Generator',
    category: 'geometry',
    description:
      'Generador universal de primitivas geométricas con controles dinámicos (Cube, UV Sphere, Icosphere, Cylinder, Cone, Torus, Grid, Circle, Line).',
    inputs: getPrimitiveGeneratorMeta('cube').inputs,
    outputs: getPrimitiveGeneratorMeta('cube').outputs,
    defaultParams: {
      primitive: 'cube',
      size_x: 2.0,
      size_y: 2.0,
      size_z: 2.0,
      vertices_x: 2,
      vertices_y: 2,
      vertices_z: 2,
      radius: 1.0,
      segments: 16,
      rings: 12,
      subdivisions: 2,
      depth: 2.0,
      verts: 16,
      fill_caps: true,
      radius_top: 0.0,
      radius_bottom: 1.0,
      major_radius: 1.0,
      minor_radius: 0.35,
      major_segments: 24,
      minor_segments: 12,
      verts_x: 6,
      verts_y: 6,
      fill_type: 'ngon',
      start_position: [0, 0, 0],
      end_position: [0, 0, 2],
      count: 4,
    },
  },
  {
    type: 'transform_geometry',
    title: 'Transform Geometry',
    category: 'transform',
    description: 'Aplica traslación, rotación (grados) y escala a la geometría.',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'translation', name: 'Translation', type: 'vector', defaultValue: [0, 0, 0] },
      { id: 'rotation', name: 'Rotation', type: 'vector', defaultValue: [0, 0, 0] },
      { id: 'scale', name: 'Scale', type: 'vector', defaultValue: [1, 1, 1] },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: {
      translation: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
  },
  {
    type: 'set_position',
    title: 'Set Position',
    category: 'transform',
    description: 'Establece o desplaza posiciones de vértices mediante vectores, campos o selección.',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'selection', name: 'Selection', type: 'boolean', defaultValue: true },
      { id: 'position', name: 'Position', type: 'vector' },
      { id: 'offset', name: 'Offset', type: 'vector', defaultValue: [0, 0, 0] },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { offset: [0, 0, 0], strength: 1.0 },
  },
  {
    type: 'join_geometry',
    title: 'Join Geometry',
    category: 'operations',
    description: 'Combina múltiples geometrías en una sola malla (acepta múltiples cables).',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry', multiInput: true },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: {},
  },
  {
    type: 'subdivide_mesh',
    title: 'Subdivide Mesh',
    category: 'operations',
    description: 'Subdivide caras y aristas con suavizado opcional.',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'level', name: 'Level', type: 'integer', defaultValue: 1 },
      { id: 'smoothness', name: 'Smoothness', type: 'float', defaultValue: 0 },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { level: 1, smoothness: 0 },
  },
  {
    type: 'extrude_mesh',
    title: 'Extrude Mesh',
    category: 'operations',
    description: 'Extruye vértices, aristas o caras seleccionadas generando nueva topología.',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'selection', name: 'Selection', type: 'boolean', defaultValue: true },
      { id: 'distance', name: 'Offset Scale', type: 'float', defaultValue: 0.35 },
      { id: 'individual', name: 'Individual', type: 'boolean', defaultValue: true },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { distance: 0.35, individual: true, axis: 'normal' },
  },
  {
    type: 'geometry_selection',
    title: 'Seleccionar Elementos',
    category: 'operations',
    description: 'Selecciona vértices, aristas o caras por índice, rango o máscara booleana e invierte la selección.',
    inputs: getGeometrySelectionMeta('index').inputs,
    outputs: getGeometrySelectionMeta('index').outputs,
    defaultParams: {
      domain: 'face',
      mode: 'index',
      index: 0,
      range_start: 0,
      range_end: 2,
      invert: false,
      mask: true,
    },
  },
  {
    type: 'delete_geometry',
    title: 'Delete Geometry',
    category: 'operations',
    description: 'Elimina vértices, aristas o caras de la malla según la máscara de selección.',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'selection', name: 'Selection', type: 'boolean', defaultValue: true },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { domain: 'auto', delete_mode: 'all' },
  },
  {
    type: 'array',
    title: 'Array',
    category: 'distribution',
    description: 'Repite geometría con distribución lineal o radial mediante instancias ligeras.',
    inputs: getArrayNodeMeta('linear').inputs,
    outputs: getArrayNodeMeta('linear').outputs,
    defaultParams: {
      mode: 'linear',
      count: 4,
      offset: [2.2, 0, 0],
      spacing: 0,
      radius: 3.0,
      angle: 360,
      axis: 'z',
      align_to_center: true,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      use_instances: true,
    },
  },
  {
    type: 'realize_instances',
    title: 'Realize Instances',
    category: 'distribution',
    description: 'Convierte instancias ligeras (por ejemplo de Array) en una malla real unificada.',
    inputs: [{ id: 'geometry', name: 'Instances', type: 'geometry' }],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: {},
  },
  {
    type: 'mesh_edit',
    title: 'Mesh Edit',
    category: 'operations',
    description: 'Edita geometría de malla mediante operaciones avanzadas sobre vértices, aristas y caras.',
    inputs: getMeshEditMeta('extrude').inputs,
    outputs: getMeshEditMeta('extrude').outputs,
    defaultParams: {
      operation: 'extrude',
      domain: 'face',
      translation: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      distance: 0.35,
      axis: 'normal',
      individual: true,
      thickness: 0.25,
      depth: 0,
      width: 0.2,
      segments: 1,
      cuts: 1,
      smoothness: 0,
      max_angle: 5,
      slide: 0,
      delete_mode: 'all',
    },
  },
  {
    type: 'distribute_points_on_faces',
    title: 'Distribute Points on Faces',
    category: 'distribution',
    description: 'Genera puntos distribuidos sobre la superficie de las caras con semilla.',
    inputs: [
      { id: 'mesh', name: 'Mesh', type: 'geometry' },
      { id: 'density', name: 'Density', type: 'float', defaultValue: 16 },
      { id: 'seed', name: 'Seed', type: 'integer', defaultValue: 1 },
    ],
    outputs: [{ id: 'points', name: 'Points', type: 'geometry' }],
    defaultParams: { density: 16, seed: 1, alignToNormal: true },
  },
  {
    type: 'instance_on_points',
    title: 'Instance on Points',
    category: 'distribution',
    description: 'Coloca copias de una geometría en cada punto generado.',
    inputs: [
      { id: 'points', name: 'Points', type: 'geometry' },
      { id: 'geometry', name: 'Instance', type: 'geometry' },
      { id: 'rotation', name: 'Rotation', type: 'vector', defaultValue: [0, 0, 0] },
      { id: 'scale', name: 'Scale', type: 'vector', defaultValue: [1, 1, 1] },
    ],
    outputs: [{ id: 'geometry', name: 'Instances', type: 'geometry' }],
    defaultParams: { rotation: [0, 0, 0], scale: [1, 1, 1] },
  },
  {
    type: 'set_material',
    title: 'Set Material',
    category: 'deformation',
    description: 'Asigna un material del proyecto a todas las caras de la geometría.',
    inputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'material', name: 'Material', type: 'material', defaultValue: '' },
    ],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: { material: '' },
  },
  {
    type: 'random_value',
    title: 'Random Value',
    category: 'deformation',
    description: 'Genera valores pseudoaleatorios deterministas por vértice o constante.',
    inputs: [
      { id: 'min', name: 'Min', type: 'float', defaultValue: 0 },
      { id: 'max', name: 'Max', type: 'float', defaultValue: 1 },
      { id: 'seed', name: 'Seed', type: 'integer', defaultValue: 0 },
    ],
    outputs: [
      { id: 'value', name: 'Value', type: 'float' },
      { id: 'vector', name: 'Vector', type: 'vector' },
    ],
    defaultParams: { min: 0, max: 1, seed: 0, dataType: 'float' },
  },
  {
    type: 'noise_texture',
    title: 'Noise Texture',
    category: 'deformation',
    description: 'Ruido fractal 3D/4D procedural para desplazar o modular campos.',
    inputs: [
      { id: 'vector', name: 'Vector', type: 'vector' },
      { id: 'w', name: 'W', type: 'float', defaultValue: 0 },
      { id: 'scale', name: 'Scale', type: 'float', defaultValue: 2.2 },
      { id: 'detail', name: 'Detail', type: 'float', defaultValue: 2 },
      { id: 'roughness', name: 'Roughness', type: 'float', defaultValue: 0.5 },
      { id: 'distortion', name: 'Distortion', type: 'float', defaultValue: 0 },
    ],
    outputs: [
      { id: 'factor', name: 'Fac', type: 'float' },
      { id: 'color', name: 'Color', type: 'color' },
      { id: 'vector', name: 'Offset', type: 'vector' },
    ],
    defaultParams: {
      dimensions: '3D',
      w: 0,
      scale: 2.2,
      detail: 2,
      roughness: 0.5,
      distortion: 0,
      amplitude: 0.6,
    },
  },
  {
    type: 'object_info',
    title: 'Object Info',
    category: 'geometry',
    description: 'Obtiene la geometría, posición, rotación y escala de un objeto de la escena.',
    inputs: [
      { id: 'object', name: 'Object', type: 'geometry' },
      { id: 'as_instance', name: 'As Instance', type: 'boolean', defaultValue: false },
    ],
    outputs: [
      { id: 'geometry', name: 'Geometry', type: 'geometry' },
      { id: 'location', name: 'Location', type: 'vector' },
      { id: 'rotation', name: 'Rotation', type: 'vector' },
      { id: 'scale', name: 'Scale', type: 'vector' },
      { id: 'original', name: 'Original', type: 'geometry' },
    ],
    defaultParams: { targetObjectId: '', as_instance: false },
  },
  {
    type: 'separate_xyz',
    title: 'Separate XYZ',
    category: 'utilities',
    description: 'Separa un vector de tres componentes (X, Y, Z) en tres valores numéricos independientes.',
    inputs: [{ id: 'vector', name: 'Vector', type: 'vector', defaultValue: [0, 0, 0] }],
    outputs: [
      { id: 'x', name: 'X', type: 'float' },
      { id: 'y', name: 'Y', type: 'float' },
      { id: 'z', name: 'Z', type: 'float' },
    ],
    defaultParams: { vector: [0, 0, 0] },
  },
  {
    type: 'math',
    title: 'Math',
    category: 'utilities',
    description:
      'Ejecuta operaciones matemáticas básicas, trigonométricas (en radianes) y avanzadas con entradas dinámicas.',
    inputs: getMathOperationMeta('add').inputs,
    outputs: getMathOperationMeta('add').outputs,
    defaultParams: {
      operation: 'add',
      a: 0,
      b: 0,
      min: 0,
      max: 1,
      epsilon: 0.001,
      distance: 0.5,
    },
  },
  {
    type: 'group_output',
    title: 'Group Output',
    category: 'output',
    description: 'Salida final que envía la geometría evaluada al Visor 3D.',
    inputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    outputs: [],
    defaultParams: {},
  },
];

export const PROCEDURAL_NODE_TYPES: ProceduralNodeType[] = PROCEDURAL_NODE_DEFINITIONS.map(
  (def) => def.type,
);

const DEFINITION_MAP = new Map<ProceduralNodeType, ProceduralNodeDefinition>(
  PROCEDURAL_NODE_DEFINITIONS.map((def) => [def.type, def]),
);

let customDefinitionLookup: ((type: string) => ProceduralNodeDefinition | null) | null = null;
let customDefinitionListLookup: (() => ProceduralNodeDefinition[]) | null = null;

export function registerCustomNodeDefinitionLookup(
  lookup: (type: string) => ProceduralNodeDefinition | null,
  listLookup?: () => ProceduralNodeDefinition[],
): void {
  customDefinitionLookup = lookup;
  if (listLookup) customDefinitionListLookup = listLookup;
}

export function getAllProceduralNodeDefinitions(): ProceduralNodeDefinition[] {
  const customDefs = customDefinitionListLookup ? customDefinitionListLookup() : [];
  return [...PROCEDURAL_NODE_DEFINITIONS, ...customDefs];
}

function buildDefinitionFromSnapshot(
  type: string,
  snapshot?: CustomNodeDefinitionSnapshot,
  fallbackTitle?: string,
): ProceduralNodeDefinition {
  if (snapshot) {
    return {
      type,
      title: snapshot.name || fallbackTitle || type,
      category: 'custom',
      description: snapshot.description || 'Nodo personalizado',
      inputs: snapshot.inputs ?? [],
      outputs: snapshot.outputs ?? [],
      defaultParams: snapshot.defaultParams ?? {},
    };
  }
  return {
    type,
    title: fallbackTitle || type.replace(/^custom:/, ''),
    category: 'custom',
    description: 'Nodo personalizado no instalado en la biblioteca local.',
    inputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    outputs: [{ id: 'geometry', name: 'Geometry', type: 'geometry' }],
    defaultParams: {},
  };
}

export function getProceduralNodeDefinition(
  type: ProceduralNodeType,
  fallbackSnapshot?: CustomNodeDefinitionSnapshot,
): ProceduralNodeDefinition {
  const nativeDef = DEFINITION_MAP.get(type);
  if (nativeDef) return nativeDef;
  if (customDefinitionLookup) {
    const customDef = customDefinitionLookup(type);
    if (customDef) return customDef;
  }
  if (type.startsWith('custom:') || fallbackSnapshot) {
    return buildDefinitionFromSnapshot(type, fallbackSnapshot);
  }
  return DEFINITION_MAP.get('cube')!;
}

export function resolveDynamicProceduralNodeDefinition(
  baseDef: ProceduralNodeDefinition,
  params?: Record<string, unknown>,
): ProceduralNodeDefinition {
  if (baseDef.type === 'math') {
    const meta = getMathOperationMeta(params?.operation);
    return {
      ...baseDef,
      inputs: meta.inputs,
      outputs: meta.outputs,
    };
  }
  if (baseDef.type === 'primitive_generator') {
    const meta = getPrimitiveGeneratorMeta(params?.primitive);
    return {
      ...baseDef,
      inputs: meta.inputs,
      outputs: meta.outputs,
    };
  }
  if (baseDef.type === 'geometry_selection') {
    const meta = getGeometrySelectionMeta(params?.mode);
    return {
      ...baseDef,
      inputs: meta.inputs,
      outputs: meta.outputs,
    };
  }
  if (baseDef.type === 'array') {
    const meta = getArrayNodeMeta(params?.mode);
    return {
      ...baseDef,
      inputs: meta.inputs,
      outputs: meta.outputs,
    };
  }
  if (baseDef.type === 'mesh_edit') {
    const meta = getMeshEditMeta(params?.operation);
    return {
      ...baseDef,
      inputs: meta.inputs,
      outputs: meta.outputs,
    };
  }
  return baseDef;
}

export function getProceduralNodeDefinitionForNode(
  node: ProceduralNodeItem,
): ProceduralNodeDefinition {
  const nativeDef = DEFINITION_MAP.get(node.type);
  if (nativeDef) return resolveDynamicProceduralNodeDefinition(nativeDef, node.params);
  if (customDefinitionLookup) {
    const customDef = customDefinitionLookup(node.type);
    if (customDef) return customDef;
  }
  if (node.customDefinition) {
    return buildDefinitionFromSnapshot(node.type, node.customDefinition, node.title);
  }
  if (node.type.startsWith('custom:')) {
    return {
      type: node.type,
      title: node.title || node.type.replace(/^custom:/, ''),
      category: 'custom',
      description: 'Nodo personalizado no instalado en la biblioteca local.',
      inputs: (node.inputs ?? []).map((i) => ({
        id: i.id,
        name: i.name,
        type: i.type,
        ...(i.value !== undefined ? { defaultValue: i.value } : {}),
        ...(i.multiInput ? { multiInput: true } : {}),
      })),
      outputs: (node.outputs ?? []).map((o) => ({
        id: o.id,
        name: o.name,
        type: o.type,
      })),
      defaultParams: node.params ?? {},
    };
  }
  return DEFINITION_MAP.get('cube')!;
}

export function getProceduralNodeCategoryColor(category: ProceduralNodeCategory): string {
  switch (category) {
    case 'geometry':
      return '#5ecd6e';
    case 'transform':
      return '#38bdf8';
    case 'operations':
      return '#f59e0b';
    case 'distribution':
      return '#a855f7';
    case 'deformation':
      return '#ec4899';
    case 'utilities':
      return '#60a5fa';
    case 'custom':
      return '#14b8a6';
    case 'output':
      return '#ef4444';
  }
}

export function getProceduralSocketColor(type: ProceduralSocketType): string {
  switch (type) {
    case 'geometry':
      return '#5ecd6e';
    case 'vector':
      return '#7dd3fc';
    case 'float':
      return '#72a7ff';
    case 'integer':
      return '#34d399';
    case 'boolean':
      return '#e8c35a';
    case 'material':
      return '#ff9b59';
    case 'color':
      return '#dc8bff';
  }
}

export const PROCEDURAL_NUMERIC_PARAM_SPECS: Record<string, ProceduralNumericParamSpec> = {
  'cube.size_x': { min: 0.05, max: 12, step: 0.05, decimals: 2, clampMin: 0.01 },
  'cube.size_y': { min: 0.05, max: 12, step: 0.05, decimals: 2, clampMin: 0.01 },
  'cube.size_z': { min: 0.05, max: 12, step: 0.05, decimals: 2, clampMin: 0.01 },
  'cube.vertices_x': { min: 2, max: 16, step: 1, decimals: 0, clampMin: 2, clampMax: 24 },
  'cube.vertices_y': { min: 2, max: 16, step: 1, decimals: 0, clampMin: 2, clampMax: 24 },
  'cube.vertices_z': { min: 2, max: 16, step: 1, decimals: 0, clampMin: 2, clampMax: 24 },
  'uv_sphere.radius': { min: 0.05, max: 10, step: 0.05, decimals: 2, clampMin: 0.01 },
  'uv_sphere.segments': { min: 4, max: 48, step: 1, decimals: 0, clampMin: 3, clampMax: 64 },
  'uv_sphere.rings': { min: 3, max: 32, step: 1, decimals: 0, clampMin: 3, clampMax: 48 },
  'cylinder.radius': { min: 0.05, max: 10, step: 0.05, decimals: 2, clampMin: 0.01 },
  'cylinder.depth': { min: 0.05, max: 15, step: 0.05, decimals: 2, clampMin: 0.01 },
  'cylinder.verts': { min: 3, max: 48, step: 1, decimals: 0, clampMin: 3, clampMax: 64 },
  'grid.size_x': { min: 0.2, max: 20, step: 0.1, decimals: 2, clampMin: 0.05 },
  'grid.size_y': { min: 0.2, max: 20, step: 0.1, decimals: 2, clampMin: 0.05 },
  'grid.verts_x': { min: 2, max: 32, step: 1, decimals: 0, clampMin: 2, clampMax: 48 },
  'grid.verts_y': { min: 2, max: 32, step: 1, decimals: 0, clampMin: 2, clampMax: 48 },
  'transform_geometry.translation': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'transform_geometry.rotation': { min: -180, max: 180, step: 1, decimals: 1 },
  'transform_geometry.scale': { min: 0.05, max: 5, step: 0.05, decimals: 2 },
  'set_position.offset': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'set_position.position': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'set_position.strength': { min: -5, max: 5, step: 0.05, decimals: 2 },
  'subdivide_mesh.level': { min: 0, max: 3, step: 1, decimals: 0, clampMin: 0, clampMax: 3 },
  'subdivide_mesh.smoothness': { min: 0, max: 1, step: 0.05, decimals: 2, clampMin: 0, clampMax: 1 },
  'extrude_mesh.distance': { min: -2, max: 3, step: 0.05, decimals: 2 },
  'distribute_points_on_faces.density': { min: 1, max: 120, step: 1, decimals: 0, clampMin: 0, clampMax: 250 },
  'distribute_points_on_faces.seed': { min: 0, max: 999, step: 1, decimals: 0, clampMin: 0 },
  'instance_on_points.rotation': { min: -180, max: 180, step: 1, decimals: 1 },
  'instance_on_points.scale': { min: 0.05, max: 5, step: 0.05, decimals: 2 },
  'random_value.min': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'random_value.max': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'random_value.seed': { min: 0, max: 999, step: 1, decimals: 0, clampMin: 0 },
  'noise_texture.w': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'noise_texture.scale': { min: 0.1, max: 15, step: 0.1, decimals: 2, clampMin: 0.01 },
  'noise_texture.detail': { min: 0, max: 8, step: 0.25, decimals: 2, clampMin: 0, clampMax: 12 },
  'noise_texture.roughness': { min: 0, max: 1, step: 0.05, decimals: 2, clampMin: 0, clampMax: 1 },
  'noise_texture.distortion': { min: 0, max: 5, step: 0.05, decimals: 2, clampMin: 0 },
  'noise_texture.amplitude': { min: 0, max: 3, step: 0.05, decimals: 2, clampMin: 0 },
  'separate_xyz.vector': { min: -20, max: 20, step: 0.05, decimals: 2 },
  'math.a': { min: -20, max: 20, step: 0.05, decimals: 3 },
  'math.b': { min: -20, max: 20, step: 0.05, decimals: 3 },
  'math.min': { min: -20, max: 20, step: 0.05, decimals: 3 },
  'math.max': { min: -20, max: 20, step: 0.05, decimals: 3 },
  'math.epsilon': { min: 0, max: 5, step: 0.01, decimals: 3, clampMin: 0 },
  'math.distance': { min: 0, max: 5, step: 0.05, decimals: 3, clampMin: 0 },
  'primitive_generator.size_x': { min: 0.05, max: 12, step: 0.05, decimals: 2, clampMin: 0.01 },
  'primitive_generator.size_y': { min: 0.05, max: 12, step: 0.05, decimals: 2, clampMin: 0.01 },
  'primitive_generator.size_z': { min: 0.05, max: 12, step: 0.05, decimals: 2, clampMin: 0.01 },
  'primitive_generator.vertices_x': { min: 2, max: 16, step: 1, decimals: 0, clampMin: 2, clampMax: 24 },
  'primitive_generator.vertices_y': { min: 2, max: 16, step: 1, decimals: 0, clampMin: 2, clampMax: 24 },
  'primitive_generator.vertices_z': { min: 2, max: 16, step: 1, decimals: 0, clampMin: 2, clampMax: 24 },
  'primitive_generator.radius': { min: 0.05, max: 10, step: 0.05, decimals: 2, clampMin: 0.01 },
  'primitive_generator.segments': { min: 3, max: 48, step: 1, decimals: 0, clampMin: 3, clampMax: 64 },
  'primitive_generator.rings': { min: 3, max: 32, step: 1, decimals: 0, clampMin: 3, clampMax: 48 },
  'primitive_generator.subdivisions': { min: 0, max: 4, step: 1, decimals: 0, clampMin: 0, clampMax: 4 },
  'primitive_generator.depth': { min: 0.05, max: 15, step: 0.05, decimals: 2, clampMin: 0.01 },
  'primitive_generator.verts': { min: 3, max: 64, step: 1, decimals: 0, clampMin: 3, clampMax: 96 },
  'primitive_generator.radius_top': { min: 0, max: 10, step: 0.05, decimals: 2, clampMin: 0 },
  'primitive_generator.radius_bottom': { min: 0, max: 10, step: 0.05, decimals: 2, clampMin: 0 },
  'primitive_generator.major_radius': { min: 0.1, max: 10, step: 0.05, decimals: 2, clampMin: 0.05 },
  'primitive_generator.minor_radius': { min: 0.02, max: 5, step: 0.02, decimals: 2, clampMin: 0.01 },
  'primitive_generator.major_segments': { min: 3, max: 64, step: 1, decimals: 0, clampMin: 3, clampMax: 96 },
  'primitive_generator.minor_segments': { min: 3, max: 32, step: 1, decimals: 0, clampMin: 3, clampMax: 48 },
  'primitive_generator.verts_x': { min: 2, max: 32, step: 1, decimals: 0, clampMin: 2, clampMax: 48 },
  'primitive_generator.verts_y': { min: 2, max: 32, step: 1, decimals: 0, clampMin: 2, clampMax: 48 },
  'primitive_generator.start_position': { min: -20, max: 20, step: 0.05, decimals: 2 },
  'primitive_generator.end_position': { min: -20, max: 20, step: 0.05, decimals: 2 },
  'primitive_generator.count': { min: 2, max: 128, step: 1, decimals: 0, clampMin: 2, clampMax: 256 },
  'geometry_selection.index': { min: 0, max: 200, step: 1, decimals: 0, clampMin: 0 },
  'geometry_selection.range_start': { min: 0, max: 200, step: 1, decimals: 0, clampMin: 0 },
  'geometry_selection.range_end': { min: 0, max: 200, step: 1, decimals: 0, clampMin: 0 },
  'array.count': { min: 1, max: 64, step: 1, decimals: 0, clampMin: 0, clampMax: 500 },
  'array.offset': { min: -20, max: 20, step: 0.05, decimals: 2 },
  'array.spacing': { min: -10, max: 20, step: 0.05, decimals: 2 },
  'array.radius': { min: 0, max: 25, step: 0.05, decimals: 2, clampMin: 0 },
  'array.angle': { min: -360, max: 360, step: 1, decimals: 1 },
  'array.rotation': { min: -180, max: 180, step: 1, decimals: 1 },
  'array.scale': { min: 0.1, max: 3, step: 0.05, decimals: 2 },
  'mesh_edit.distance': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'mesh_edit.thickness': { min: 0.01, max: 0.95, step: 0.01, decimals: 2, clampMin: 0.01, clampMax: 0.99 },
  'mesh_edit.depth': { min: -10, max: 10, step: 0.05, decimals: 2 },
  'mesh_edit.width': { min: 0.01, max: 5, step: 0.05, decimals: 2, clampMin: 0.001 },
  'mesh_edit.segments': { min: 1, max: 8, step: 1, decimals: 0, clampMin: 1, clampMax: 16 },
  'mesh_edit.cuts': { min: 1, max: 16, step: 1, decimals: 0, clampMin: 1, clampMax: 32 },
  'mesh_edit.smoothness': { min: 0, max: 1, step: 0.05, decimals: 2, clampMin: 0, clampMax: 1 },
  'mesh_edit.max_angle': { min: 0, max: 90, step: 0.5, decimals: 1, clampMin: 0, clampMax: 180 },
  'mesh_edit.slide': { min: -1, max: 1, step: 0.05, decimals: 2, clampMin: -1, clampMax: 1 },
};

export function getProceduralNumericParamSpec(
  nodeType: ProceduralNodeType,
  paramKey: string,
  fallback: ProceduralNumericParamSpec = { min: -10, max: 10, step: 0.05, decimals: 2 },
): ProceduralNumericParamSpec {
  return PROCEDURAL_NUMERIC_PARAM_SPECS[`${nodeType}.${paramKey}`] ?? fallback;
}

export function areProceduralSocketTypesCompatible(
  source: ProceduralSocketType,
  target: ProceduralSocketType,
): boolean {
  if (source === target) return true;
  if (
    (source === 'float' || source === 'integer' || source === 'boolean') &&
    (target === 'float' || target === 'integer' || target === 'vector' || target === 'color')
  ) {
    return true;
  }
  if (
    (source === 'color' || source === 'vector') &&
    (target === 'vector' || target === 'color' || target === 'float')
  ) {
    return true;
  }
  return false;
}

export function isProceduralSocketMultiInput(
  nodeType: ProceduralNodeType,
  socketId: string,
): boolean {
  const def = getProceduralNodeDefinition(nodeType);
  return Boolean(def.inputs.find((inp) => inp.id === socketId)?.multiInput);
}

export function createProceduralNode(
  type: ProceduralNodeType,
  position: { x: number; y: number } = { x: 160, y: 140 },
  id?: string,
  fallbackSnapshot?: CustomNodeDefinitionSnapshot,
): ProceduralNodeItem {
  const def = getProceduralNodeDefinition(type, fallbackSnapshot) as ProceduralNodeDefinition & {
    customPackage?: {
      id: string;
      name: string;
      version: string;
      category: string;
      description: string;
      author: string;
      icon: CustomNodeDefinitionSnapshot['icon'];
      params: CustomNodeDefinitionSnapshot['paramSpecs'];
    };
  };
  const safeSlug = String(type).replace(/[^a-zA-Z0-9_-]/g, '_');
  const nodeId = id ?? `node_${safeSlug}_${Math.random().toString(36).slice(2, 8)}`;

  const snapshot: CustomNodeDefinitionSnapshot | undefined = def.customPackage
    ? {
        id: def.customPackage.id,
        name: def.customPackage.name,
        version: def.customPackage.version,
        category: def.customPackage.category,
        description: def.customPackage.description,
        author: def.customPackage.author,
        icon: def.customPackage.icon,
        inputs: def.inputs,
        outputs: def.outputs,
        paramSpecs: def.customPackage.params,
        defaultParams: def.defaultParams,
      }
    : fallbackSnapshot;

  return {
    id: nodeId,
    type: def.type,
    title: def.title,
    category: def.category,
    position: { x: position.x, y: position.y },
    inputs: def.inputs.map((inp) => ({
      id: inp.id,
      name: inp.name,
      type: inp.type,
      isInput: true,
      ...(inp.defaultValue !== undefined
        ? {
            value: Array.isArray(inp.defaultValue)
              ? [...inp.defaultValue]
              : inp.defaultValue,
          }
        : {}),
      ...(inp.multiInput ? { multiInput: true } : {}),
    })),
    outputs: def.outputs.map((outp) => ({
      id: outp.id,
      name: outp.name,
      type: outp.type,
      isInput: false,
    })),
    params: JSON.parse(JSON.stringify(def.defaultParams)) as Record<string, unknown>,
    ...(snapshot
      ? {
          customVersion: snapshot.version,
          customDefinition: JSON.parse(JSON.stringify(snapshot)) as CustomNodeDefinitionSnapshot,
        }
      : {}),
  };
}

export function connectProceduralNodeSockets(
  graph: ProceduralNodeGraph,
  fromNodeId: string,
  fromSocketId: string,
  toNodeId: string,
  toSocketId: string,
): ProceduralNodeGraph | null {
  if (fromNodeId === toNodeId) return null;
  const sourceNode = graph.nodes.find((n) => n.id === fromNodeId);
  const targetNode = graph.nodes.find((n) => n.id === toNodeId);
  if (!sourceNode || !targetNode) return null;

  const sourceDef = getProceduralNodeDefinitionForNode(sourceNode);
  const targetDef = getProceduralNodeDefinitionForNode(targetNode);
  const sourceSocket = sourceDef.outputs.find((o) => o.id === fromSocketId);
  const targetSocket = targetDef.inputs.find((i) => i.id === toSocketId);

  if (
    !sourceSocket ||
    !targetSocket ||
    !areProceduralSocketTypesCompatible(sourceSocket.type, targetSocket.type)
  ) {
    return null;
  }

  const allowMulti = Boolean(targetSocket.multiInput);
  const filteredLinks = allowMulti
    ? graph.links.filter(
        (l) =>
          !(
            l.fromNodeId === fromNodeId &&
            l.fromSocketId === fromSocketId &&
            l.toNodeId === toNodeId &&
            l.toSocketId === toSocketId
          ),
      )
    : graph.links.filter(
        (l) => l.toNodeId !== toNodeId || l.toSocketId !== toSocketId,
      );

  const newLink: ProceduralNodeLink = {
    id: `${fromNodeId}:${fromSocketId}->${toNodeId}:${toSocketId}`,
    fromNodeId,
    fromSocketId,
    toNodeId,
    toSocketId,
  };

  // Cycle check: starting from toNodeId, verify we never reach fromNodeId
  const pending = [toNodeId];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const cur = pending.pop()!;
    if (cur === fromNodeId) return null;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const link of filteredLinks) {
      if (link.fromNodeId === cur) pending.push(link.toNodeId);
    }
  }

  return {
    ...graph,
    links: [...filteredLinks, newLink],
  };
}

export function validateProceduralNodeGraph(graph: ProceduralNodeGraph): string[] {
  const errors: string[] = [];
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const singleInputs = new Set<string>();
  const adjacency = new Map<string, string[]>();

  for (const link of graph.links) {
    const from = nodeMap.get(link.fromNodeId);
    const to = nodeMap.get(link.toNodeId);
    if (!from || !to) {
      errors.push(`La conexión "${link.id}" apunta a un nodo inexistente.`);
      continue;
    }
    const fromSock = getProceduralNodeDefinitionForNode(from).outputs.find(
      (o) => o.id === link.fromSocketId,
    );
    const toSock = getProceduralNodeDefinitionForNode(to).inputs.find(
      (i) => i.id === link.toSocketId,
    );
    if (
      !fromSock ||
      !toSock ||
      !areProceduralSocketTypesCompatible(fromSock.type, toSock.type)
    ) {
      errors.push(`La conexión "${link.id}" conecta sockets incompatibles.`);
      continue;
    }
    if (!toSock.multiInput) {
      const key = `${to.id}:${toSock.id}`;
      if (singleInputs.has(key)) {
        errors.push(`La entrada "${toSock.name}" de ${to.title} tiene múltiples conexiones.`);
      }
      singleInputs.add(key);
    }
    const list = adjacency.get(from.id) ?? [];
    list.push(to.id);
    adjacency.set(from.id, list);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) {
      errors.push('El grafo contiene un ciclo y no se puede evaluar.');
      return;
    }
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) visit(next);
    visiting.delete(id);
    visited.add(id);
  };
  for (const node of graph.nodes) visit(node.id);

  if (!graph.nodes.some((n) => n.type === 'group_output')) {
    errors.push('Falta el nodo Group Output para enviar geometría al visor.');
  }

  return [...new Set(errors)];
}

export function normalizeProceduralNodeGraph(raw: unknown): ProceduralNodeGraph | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<ProceduralNodeGraph>;
  if (!Array.isArray(candidate.nodes) || candidate.nodes.length === 0) return null;

  const nodes: ProceduralNodeItem[] = [];
  const seenIds = new Set<string>();
  for (const item of candidate.nodes) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !item.id ||
      seenIds.has(item.id) ||
      typeof item.type !== 'string'
    ) {
      continue;
    }
    const isNative = DEFINITION_MAP.has(item.type as ProceduralNodeType);
    const isCustom = item.type.startsWith('custom:');
    if (!isNative && !isCustom) {
      continue;
    }

    const type = item.type as ProceduralNodeType;
    const rawSnapshot: CustomNodeDefinitionSnapshot | undefined =
      isCustom && item.customDefinition && typeof item.customDefinition === 'object'
        ? (item.customDefinition as CustomNodeDefinitionSnapshot)
        : isCustom
          ? {
              id: type.slice('custom:'.length),
              name: typeof item.title === 'string' ? item.title : type.slice('custom:'.length),
              version: typeof item.customVersion === 'string' ? item.customVersion : '1.0.0',
              inputs: Array.isArray(item.inputs)
                ? item.inputs.map((i) => ({
                    id: String(i.id),
                    name: String(i.name ?? i.id),
                    type: i.type ?? 'float',
                    ...(i.value !== undefined ? { defaultValue: i.value } : {}),
                    ...(i.multiInput ? { multiInput: true } : {}),
                  }))
                : [],
              outputs: Array.isArray(item.outputs)
                ? item.outputs.map((o) => ({
                    id: String(o.id),
                    name: String(o.name ?? o.id),
                    type: o.type ?? 'geometry',
                  }))
                : [],
              paramSpecs: [],
              defaultParams:
                item.params && typeof item.params === 'object'
                  ? (item.params as Record<string, unknown>)
                  : {},
            }
          : undefined;

    const def = getProceduralNodeDefinition(type, rawSnapshot);
    const posX = Number(item.position?.x);
    const posY = Number(item.position?.y);
    const fresh = createProceduralNode(
      type,
      {
        x: Number.isFinite(posX) ? posX : 120,
        y: Number.isFinite(posY) ? posY : 120,
      },
      item.id,
      rawSnapshot,
    );

    const rawParams =
      item.params && typeof item.params === 'object' && !Array.isArray(item.params)
        ? (item.params as Record<string, unknown>)
        : {};
    // Backwards compatibility for legacy camelCase cube/grid params
    const mergedParams: Record<string, unknown> = { ...fresh.params, ...rawParams };
    if (typeof rawParams.sizeX === 'number' && rawParams.size_x === undefined) mergedParams.size_x = rawParams.sizeX;
    if (typeof rawParams.sizeY === 'number' && rawParams.size_y === undefined) mergedParams.size_y = rawParams.sizeY;
    if (typeof rawParams.sizeZ === 'number' && rawParams.size_z === undefined) mergedParams.size_z = rawParams.sizeZ;
    if (typeof rawParams.vertsX === 'number' && rawParams.verts_x === undefined) mergedParams.verts_x = rawParams.vertsX;
    if (typeof rawParams.vertsY === 'number' && rawParams.verts_y === undefined) mergedParams.verts_y = rawParams.vertsY;
    if (
      type === 'transform_geometry' &&
      rawParams.translation === undefined &&
      (rawParams.tx !== undefined || rawParams.ty !== undefined || rawParams.tz !== undefined)
    ) {
      mergedParams.translation = [
        Number(rawParams.tx ?? 0),
        Number(rawParams.ty ?? 0),
        Number(rawParams.tz ?? 0),
      ];
    }

    const dynamicDef = resolveDynamicProceduralNodeDefinition(def, mergedParams);

    const rawInputMap = new Map<string, unknown>();
    if (Array.isArray(item.inputs)) {
      for (const inp of item.inputs) {
        if (inp && typeof inp.id === 'string' && inp.value !== undefined) {
          rawInputMap.set(inp.id, inp.value);
        }
      }
    }

    const inputs = dynamicDef.inputs.map((inp) => {
      const paramVal = mergedParams[inp.id];
      const sockVal = rawInputMap.get(inp.id);
      const val =
        paramVal !== undefined
          ? paramVal
          : sockVal !== undefined
            ? sockVal
            : inp.defaultValue;
      if (val !== undefined) mergedParams[inp.id] = val;
      return {
        id: inp.id,
        name: inp.name,
        type: inp.type,
        isInput: true,
        ...(val !== undefined
          ? { value: Array.isArray(val) ? [...val] : val }
          : {}),
        ...(inp.multiInput ? { multiInput: true } : {}),
      };
    });

    const outputs = dynamicDef.outputs.map((outp) => ({
      id: outp.id,
      name: outp.name,
      type: outp.type,
      isInput: false,
    }));

    nodes.push({
      ...fresh,
      title: typeof item.title === 'string' && item.title.trim() ? item.title : def.title,
      ...(typeof item.label === 'string' && item.label.trim() ? { label: item.label.trim() } : {}),
      ...(item.collapsed ? { collapsed: true } : {}),
      inputs,
      outputs,
      params: mergedParams,
    });
    seenIds.add(item.id);
  }

  if (nodes.length === 0) return null;
  const nodeIds = new Set(nodes.map((n) => n.id));
  const links: ProceduralNodeLink[] = Array.isArray(candidate.links)
    ? candidate.links.flatMap((link) => {
        if (
          !link ||
          typeof link.id !== 'string' ||
          typeof link.fromNodeId !== 'string' ||
          typeof link.fromSocketId !== 'string' ||
          typeof link.toNodeId !== 'string' ||
          typeof link.toSocketId !== 'string' ||
          !nodeIds.has(link.fromNodeId) ||
          !nodeIds.has(link.toNodeId)
        ) {
          return [];
        }
        return [
          {
            id: link.id,
            fromNodeId: link.fromNodeId,
            fromSocketId: link.fromSocketId,
            toNodeId: link.toNodeId,
            toSocketId: link.toSocketId,
          },
        ];
      })
    : [];

  return { version: 1, nodes, links };
}

export function createDefaultProceduralGraph(): ProceduralNodeGraph {
  const cube = createProceduralNode('cube', { x: 60, y: 120 }, 'node_cube_1');
  const transform = createProceduralNode('transform_geometry', { x: 380, y: 120 }, 'node_transform_1');
  const subdivide = createProceduralNode('subdivide_mesh', { x: 700, y: 120 }, 'node_subdiv_1');
  const output = createProceduralNode('group_output', { x: 1020, y: 160 }, 'node_output_1');

  return {
    version: 1,
    nodes: [cube, transform, subdivide, output],
    links: [
      {
        id: 'link_1',
        fromNodeId: cube.id,
        fromSocketId: 'geometry',
        toNodeId: transform.id,
        toSocketId: 'geometry',
      },
      {
        id: 'link_2',
        fromNodeId: transform.id,
        fromSocketId: 'geometry',
        toNodeId: subdivide.id,
        toSocketId: 'geometry',
      },
      {
        id: 'link_3',
        fromNodeId: subdivide.id,
        fromSocketId: 'geometry',
        toNodeId: output.id,
        toSocketId: 'geometry',
      },
    ],
  };
}

export function createSecondDemoProceduralGraph(): ProceduralNodeGraph {
  const grid = createProceduralNode('grid', { x: 50, y: 80 }, 'node_grid_1');
  grid.params = { ...grid.params, size_x: 5, size_y: 5, verts_x: 8, verts_y: 8 };
  const distrib = createProceduralNode(
    'distribute_points_on_faces',
    { x: 370, y: 80 },
    'node_distrib_1',
  );
  distrib.params = { ...distrib.params, density: 20, seed: 3 };
  const sphere = createProceduralNode('uv_sphere', { x: 370, y: 340 }, 'node_sphere_1');
  sphere.params = { ...sphere.params, radius: 0.22, segments: 12, rings: 8 };
  const instance = createProceduralNode('instance_on_points', { x: 700, y: 160 }, 'node_instance_1');
  const output = createProceduralNode('group_output', { x: 1030, y: 180 }, 'node_output_1');

  return {
    version: 1,
    nodes: [grid, distrib, sphere, instance, output],
    links: [
      {
        id: 'l_grid',
        fromNodeId: grid.id,
        fromSocketId: 'geometry',
        toNodeId: distrib.id,
        toSocketId: 'mesh',
      },
      {
        id: 'l_distrib',
        fromNodeId: distrib.id,
        fromSocketId: 'points',
        toNodeId: instance.id,
        toSocketId: 'points',
      },
      {
        id: 'l_sphere',
        fromNodeId: sphere.id,
        fromSocketId: 'geometry',
        toNodeId: instance.id,
        toSocketId: 'geometry',
      },
      {
        id: 'l_out',
        fromNodeId: instance.id,
        fromSocketId: 'geometry',
        toNodeId: output.id,
        toSocketId: 'geometry',
      },
    ],
  };
}

export function createNoiseDeformDemoProceduralGraph(): ProceduralNodeGraph {
  const sphere = createProceduralNode('uv_sphere', { x: 60, y: 100 }, 'node_sphere_deform_1');
  sphere.params = { ...sphere.params, radius: 1.25, segments: 24, rings: 16 };
  const noise = createProceduralNode('noise_texture', { x: 60, y: 360 }, 'node_noise_1');
  noise.params = { ...noise.params, scale: 1.8, detail: 2.5, amplitude: 0.45 };
  const setPos = createProceduralNode('set_position', { x: 400, y: 150 }, 'node_set_pos_1');
  const output = createProceduralNode('group_output', { x: 730, y: 170 }, 'node_output_1');

  return {
    version: 1,
    nodes: [sphere, noise, setPos, output],
    links: [
      {
        id: 'l_sphere_pos',
        fromNodeId: sphere.id,
        fromSocketId: 'geometry',
        toNodeId: setPos.id,
        toSocketId: 'geometry',
      },
      {
        id: 'l_noise_offset',
        fromNodeId: noise.id,
        fromSocketId: 'vector',
        toNodeId: setPos.id,
        toSocketId: 'offset',
      },
      {
        id: 'l_setpos_out',
        fromNodeId: setPos.id,
        fromSocketId: 'geometry',
        toNodeId: output.id,
        toSocketId: 'geometry',
      },
    ],
  };
}
