import fs from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { createCompanionBridgeServer } from './src/loopa/companion/bridgeServer.ts';
import { createProjectSyncServer } from './src/loopa/cloud-sync/projectSyncServer.ts';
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

function normalizeVercelRoute(rawUrl: string): string {
  const parsedUrl = new URL(rawUrl, 'http://localhost');
  const routedPath = parsedUrl.searchParams.get('__route');
  if (!routedPath) return rawUrl;

  parsedUrl.searchParams.delete('__route');
  const query = parsedUrl.searchParams.toString();
  return `/${routedPath.replace(/^\/+/, '')}${query ? `?${query}` : ''}`;
}

export async function createLoopaServer(): Promise<ReturnType<typeof createHttpServer>> {
  const app = express();
  app.use((req, _res, next) => {
    req.url = normalizeVercelRoute(req.url ?? '/');
    next();
  });

  const companionBridge = createCompanionBridgeServer();
  const projectSync = createProjectSyncServer({
    createCompanionPairing: companionBridge.createPairingForSession,
  });
  await Promise.all([companionBridge.ready, projectSync.ready]);
  app.use('/api/companion', companionBridge.router);
  app.use('/api/project-sync', projectSync.router);
  app.use(express.json({ limit: '1mb' }));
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
  const isVercelFunction = process.env.VERCEL === '1';
  const useProductionStatic =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(distIndexPath));

  if (isVercelFunction) {
    // Vercel serves the built frontend separately; this function handles API and WebSocket traffic.
  } else if (useProductionStatic && fs.existsSync(distIndexPath)) {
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
  httpServer.on('upgrade', (request) => {
    request.url = normalizeVercelRoute(request.url ?? '/');
  });
  companionBridge.attachToServer(httpServer);
  projectSync.attachToServer(httpServer);

  return httpServer;
}

async function startServer() {
  const httpServer = await createLoopaServer();
  const rawPort = Number(process.env.PORT);
  const port = Number.isInteger(rawPort) && rawPort > 0 ? rawPort : 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

if (process.env.VERCEL !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
