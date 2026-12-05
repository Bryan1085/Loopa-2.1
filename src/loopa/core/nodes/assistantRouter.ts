/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import {
  LOOPA_CUSTOM_NODE_FORMAT,
  LOOPA_CUSTOM_NODE_FORMAT_VERSION,
  LOOPA_ENGINE_VERSION,
  type CustomNodePackage,
  slugifyCustomNodeId,
  VALID_CUSTOM_NODE_ICONS,
  VALID_PARAM_TYPES,
  VALID_SOCKET_TYPES,
  validateCustomNodePackage,
} from './customNodeTypes.ts';

const SYSTEM_INSTRUCTION = `Eres LOOPA Node Assistant, un arquitecto experto en geometría procedural 3D para LOOPA Nodes (sistema Z-up equivalente a Geometry Nodes de Blender).
Debes diseñar o modificar nodos procedurales personalizados seguros en JavaScript puro usando ÚNICAMENTE la API controlada de LOOPA.

REGLAS CRÍTICAS DE GEOMETRÍA Y COORDENADAS:
1. Sistema de coordenadas LOOPA es Z-up (X = ancho lateral, Y = profundidad, Z = altura vertical).
2. Cada paquete debe definir \`function evaluate(ctx)\` y devolver un objeto cuyas claves coincidan exactamente con los \`id\` de \`outputs\` (normalmente \`{ geometry: mesh }\`).
3. NO uses window, document, fetch, eval, Function, import, require, DOM ni librerías externas.
4. API disponible dentro de \`ctx\`:
   - \`ctx.inputs\`: entradas conectadas o valores por defecto.
   - \`ctx.params\`: parámetros editables del nodo.
   - \`ctx.loopa.mesh\`:
     * \`createEmpty()\`
     * \`clone(mesh)\`
     * \`createBox(width, depth, height, segX, segY, segZ)\` (centrado en 0,0,0)
     * \`createGrid(sizeX, sizeY, vertsX, vertsY)\` (plano XY con z=0)
     * \`createCylinder(radius, height, segments, fillCaps)\`
     * \`createUVSphere(radius, segments, rings)\`
     * \`addVertex(mesh, x, y, z)\` -> devuelve vértice con \`.id\`, \`.x\`, \`.y\`, \`.z\`, \`.position\`
     * \`addFace(mesh, vertexIds)\`
     * \`translate(mesh, dx, dy, dz)\`, \`rotate(mesh, rxDeg, ryDeg, rzDeg)\`, \`scale(mesh, sx, sy, sz)\`
     * \`merge(meshesArray)\`
     * \`getBounds(mesh)\` -> \`{ min, max, size, center }\`
   - \`ctx.loopa.vec3\`: \`create\`, \`add\`, \`sub\`, \`scale\`, \`dot\`, \`cross\`, \`length\`, \`normalize\`, \`lerp\`, \`distance\`
   - \`ctx.loopa.math\`: \`clamp\`, \`lerp\`, \`degToRad\`, \`radToDeg\`, \`toNumber(val, fallback)\`, \`toInt(val, fallback)\`, \`toBoolean(val, fallback)\`, \`toVec3(val, fallback)\`, \`fract\`, \`smoothstep\`, \`seededRandom(seed)\`
   - \`ctx.loopa.noise\`: \`value3D(x, y, z)\` en rango [-1, 1]
5. Si el usuario pide MODIFICAR un nodo existente, conserva sus entradas, parámetros y características previas salvo que indique cambiarlas, incrementando la versión menor (ej. 1.0.0 -> 1.1.0).
6. Siempre controla los límites máximos (ej. pasos <= 80, segmentos <= 48) para evitar superar 40,000 vértices.
7. Explica el resultado de forma concisa en español en el campo \`summary\`.`;

function parseTypedDefault(type: string, raw: unknown): unknown {
  if (raw === undefined || raw === null) {
    if (type === 'boolean') return false;
    if (type === 'vector') return [0, 0, 0];
    if (type === 'color') return '#38bdf8';
    if (type === 'integer' || type === 'float') return 1;
    return '';
  }
  if (type === 'boolean') {
    return raw === true || raw === 'true' || raw === 1 || raw === '1';
  }
  if (type === 'integer') {
    const n = Number(raw);
    return Number.isFinite(n) ? Math.round(n) : 1;
  }
  if (type === 'float') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 1;
  }
  if (type === 'vector') {
    if (Array.isArray(raw)) return raw.slice(0, 3).map((x) => Number(x) || 0);
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(0, 3).map((x) => Number(x) || 0);
      } catch {
        const parts = raw.split(',').map((s) => Number(s.trim()));
        if (parts.length >= 3 && parts.every(Number.isFinite)) return parts.slice(0, 3);
      }
    }
    return [0, 0, 0];
  }
  return String(raw);
}

function coerceGeminiResponseToPackage(
  rawJson: Record<string, unknown>,
  previousNode?: CustomNodePackage,
): CustomNodePackage {
  const now = Date.now();
  const name =
    typeof rawJson.name === 'string' && rawJson.name.trim()
      ? rawJson.name.trim()
      : previousNode?.name || 'Nodo Generado';
  const id =
    previousNode?.id ||
    (typeof rawJson.id === 'string' && rawJson.id.trim()
      ? slugifyCustomNodeId(rawJson.id)
      : slugifyCustomNodeId(name));

  let version = '1.0.0';
  if (previousNode?.version) {
    const parts = previousNode.version.split('.').map((n) => Number(n) || 0);
    version = `${parts[0] ?? 1}.${(parts[1] ?? 0) + 1}.0`;
  }

  const inputs = Array.isArray(rawJson.inputs)
    ? rawJson.inputs
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((inp) => {
          const stype = VALID_SOCKET_TYPES.includes(inp.type as (typeof VALID_SOCKET_TYPES)[number])
            ? (inp.type as (typeof VALID_SOCKET_TYPES)[number])
            : 'float';
          return {
            id: String(inp.id || 'input').replace(/[^a-zA-Z0-9_]/g, '_'),
            name: String(inp.name || inp.id || 'Input'),
            type: stype,
            ...(inp.defaultValue !== undefined && stype !== 'geometry'
              ? { defaultValue: parseTypedDefault(stype, inp.defaultValue) }
              : {}),
          };
        })
    : [];

  const outputs = Array.isArray(rawJson.outputs) && rawJson.outputs.length > 0
    ? rawJson.outputs
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((outp) => {
          const stype = VALID_SOCKET_TYPES.includes(outp.type as (typeof VALID_SOCKET_TYPES)[number])
            ? (outp.type as (typeof VALID_SOCKET_TYPES)[number])
            : 'geometry';
          return {
            id: String(outp.id || 'geometry').replace(/[^a-zA-Z0-9_]/g, '_'),
            name: String(outp.name || outp.id || 'Geometry'),
            type: stype,
          };
        })
    : [{ id: 'geometry', name: 'Geometry', type: 'geometry' as const }];

  const params = Array.isArray(rawJson.params)
    ? rawJson.params
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((p) => {
          const ptype = VALID_PARAM_TYPES.includes(p.type as (typeof VALID_PARAM_TYPES)[number])
            ? (p.type as (typeof VALID_PARAM_TYPES)[number])
            : 'float';
          const min = typeof p.min === 'number' && Number.isFinite(p.min) ? p.min : undefined;
          const max = typeof p.max === 'number' && Number.isFinite(p.max) ? p.max : undefined;
          const step = typeof p.step === 'number' && Number.isFinite(p.step) && p.step > 0 ? p.step : undefined;
          return {
            id: String(p.id || 'param').replace(/[^a-zA-Z0-9_]/g, '_'),
            name: String(p.name || p.id || 'Parámetro'),
            type: ptype,
            defaultValue: parseTypedDefault(ptype, p.defaultValue),
            ...(min !== undefined ? { min } : {}),
            ...(max !== undefined && (min === undefined || max > min) ? { max } : {}),
            ...(step !== undefined ? { step } : {}),
            ...(typeof p.decimals === 'number' ? { decimals: p.decimals } : {}),
          };
        })
    : [];

  const icon = VALID_CUSTOM_NODE_ICONS.includes(
    rawJson.icon as (typeof VALID_CUSTOM_NODE_ICONS)[number],
  )
    ? (rawJson.icon as (typeof VALID_CUSTOM_NODE_ICONS)[number])
    : previousNode?.icon || 'sparkles';

  return {
    format: LOOPA_CUSTOM_NODE_FORMAT,
    formatVersion: LOOPA_CUSTOM_NODE_FORMAT_VERSION,
    id,
    name,
    description:
      typeof rawJson.description === 'string'
        ? rawJson.description.trim()
        : previousNode?.description || '',
    author: previousNode?.author || 'LOOPA Node Assistant',
    version,
    minEngineVersion: LOOPA_ENGINE_VERSION,
    category:
      typeof rawJson.category === 'string' && rawJson.category.trim()
        ? rawJson.category.trim()
        : previousNode?.category || 'Generadores',
    icon,
    inputs,
    outputs,
    params,
    code: typeof rawJson.code === 'string' ? rawJson.code : '',
    allowedDependencies: ['loopa.mesh', 'loopa.vec3', 'loopa.math', 'loopa.noise'],
    createdAt: previousNode?.createdAt ?? now,
    updatedAt: now,
  };
}

export function createNodeAssistantRouter(aiClient?: GoogleGenAI) {
  const router = express.Router();

  router.get('/status', (_req, res) => {
    const configured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
    res.json({
      configured,
      model: 'gemini-4-hydrogen',
    });
  });

  router.post('/', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'El asistente de IA no está disponible porque falta GEMINI_API_KEY en el servidor. Puedes seguir usando el Editor de Código e importar archivos .loopanode sin conexión.',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      currentNode?: unknown;
      history?: Array<{ role: string; text: string }>;
    };

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 4000) {
      res.status(400).json({
        error: 'Escribe una descripción válida (entre 1 y 4000 caracteres).',
      });
      return;
    }

    let previousNode: CustomNodePackage | undefined;
    if (body.currentNode) {
      const checkPrev = validateCustomNodePackage(body.currentNode);
      if (checkPrev.valid && checkPrev.normalized) {
        previousNode = checkPrev.normalized;
      }
    }

    const ai =
      aiClient ??
      new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

    const historyText = Array.isArray(body.history)
      ? body.history
          .slice(-6)
          .map((h) => `${h.role === 'assistant' ? 'Asistente' : 'Usuario'}: ${String(h.text).slice(0, 500)}`)
          .join('\n')
      : '';

    const userMessage = [
      previousNode
        ? `NODO ACTUAL A MODIFICAR (conserva entradas/características previas salvo que se indique lo contrario):\n${JSON.stringify(
            {
              id: previousNode.id,
              name: previousNode.name,
              description: previousNode.description,
              category: previousNode.category,
              inputs: previousNode.inputs,
              outputs: previousNode.outputs,
              params: previousNode.params,
              code: previousNode.code,
            },
            null,
            2,
          )}`
        : 'MODO: Crear un nuevo nodo personalizado desde cero.',
      historyText ? `HISTORIAL RECIENTE:\n${historyText}` : '',
      `SOLICITUD DEL USUARIO:\n${prompt}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userMessage,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              description: { type: Type.STRING },
              category: { type: Type.STRING },
              icon: { type: Type.STRING },
              inputs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    type: { type: Type.STRING },
                    defaultValue: { type: Type.STRING },
                  },
                  required: ['id', 'name', 'type'],
                },
              },
              outputs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    type: { type: Type.STRING },
                  },
                  required: ['id', 'name', 'type'],
                },
              },
              params: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    type: { type: Type.STRING },
                    defaultValue: { type: Type.STRING },
                    min: { type: Type.NUMBER },
                    max: { type: Type.NUMBER },
                    step: { type: Type.NUMBER },
                    decimals: { type: Type.NUMBER },
                  },
                  required: ['id', 'name', 'type', 'defaultValue'],
                },
              },
              code: { type: Type.STRING },
            },
            required: ['summary', 'name', 'description', 'inputs', 'outputs', 'params', 'code'],
          },
        },
      });

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({
          error: 'El asistente no devolvió contenido utilizable. Intenta reformular la descripción.',
        });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const candidatePkg = coerceGeminiResponseToPackage(parsed, previousNode);
      const validation = validateCustomNodePackage(candidatePkg);

      if (!validation.valid || !validation.normalized) {
        res.status(422).json({
          error: `El nodo generado no superó la validación de seguridad/esquema: ${validation.errors.join(' ')}`,
          validationErrors: validation.errors,
        });
        return;
      }

      res.json({
        ok: true,
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : `Nodo "${validation.normalized.name}" generado correctamente.`,
        pkg: validation.normalized,
        warnings: validation.warnings,
      });
    } catch (error) {
      console.error('LOOPA Node Assistant error:', error);
      res.status(502).json({
        error:
          error instanceof Error
            ? `Error al consultar el servicio de IA: ${error.message}`
            : 'No se pudo generar el nodo con el asistente de IA.',
      });
    }
  });

  return router;
}
