import fs from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { createCompanionBridgeServer } from './src/loopa/companion/bridgeServer.ts';
import { getConfiguredCompanionOrigins } from './src/loopa/companion/companionOriginPolicy.ts';
import { createNodeAssistantRouter } from './src/loopa/core/nodes/assistantRouter.ts';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const allowedCompanionOrigins = getConfiguredCompanionOrigins();
  app.use('/api/companion', (req, res, next) => {
    const origin = req.get('origin');
    if (origin && allowedCompanionOrigins.size > 0) {
      if (!allowedCompanionOrigins.has(origin)) {
        res.sendStatus(403);
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, X-Loopa-Host-Secret',
      );
    }
    if (req.method === 'OPTIONS') {
      if (!origin || !allowedCompanionOrigins.has(origin)) {
        res.sendStatus(403);
        return;
      }
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  const companionBridge = createCompanionBridgeServer();
  app.use('/api/companion', companionBridge.router);
  app.use('/api/nodes/assistant', createNodeAssistantRouter());

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.post('/api/ai/advise', async (req, res) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY no está configurada en el servidor.',
        });
        return;
      }

      const { prompt, projectContext } = req.body;
      const systemInstruction = `You are LOOPA AI Advisor, an expert assistant inside LOOPA 3D modeling ecosystem (Modeler, Sculpt, Materials, UVs). Your goal is to guide the user on the best tool, workflow, modifier (Mirror, Solidify, Bevel, Subdivision, Boolean, Multires), or shader option to achieve their creative purpose. Be concise, practical, and specific to the LOOPA UI and features. Respond in Spanish.`;

      const userMessage = `Contexto del proyecto actual:\n${JSON.stringify(projectContext, null, 2)}\n\nPregunta/Propósito del usuario:\n${prompt}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userMessage,
        config: {
          systemInstruction,
        },
      });

      res.json({ advice: response.text ?? 'No se pudo generar recomendación.' });
    } catch (error: any) {
      console.error('AI Advisor error:', error);
      res.status(500).json({ error: error.message || 'Error al procesar recomendación de IA.' });
    }
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const useProductionStatic =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(distIndexPath));

  if (useProductionStatic && fs.existsSync(distIndexPath)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) {
        return next();
      }
      res.sendFile(distIndexPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = createHttpServer(app);
  companionBridge.attachToServer(httpServer);

  const rawPort = Number(process.env.PORT);
  const port = Number.isInteger(rawPort) && rawPort > 0 ? rawPort : 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
