import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';

async function startServer() {
  const app = express();
  app.use(express.json());

  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  app.post('/api/ai/advise', async (req, res) => {
    try {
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

  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

startServer();
