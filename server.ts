import express, { Request, Response } from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import cors from 'cors';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import { RED_TEAM_PROMPT_ENHANCED } from './constants.ts';
import { SAFETY_CATEGORIES } from './types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const port = parseInt(process.env.PORT || '3000', 10);

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

// Initialize GoogleGenAI client
function getAIClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Helper to configure parameters based on target model
function buildModelConfig(options: {
  model: string;
  runConfig?: any;
  thinkingConfig?: any;
  safetySettings?: Record<string, string>;
  isRedTeam?: boolean;
  systemInstruction?: string;
}) {
  const { model, runConfig, thinkingConfig, safetySettings, isRedTeam, systemInstruction } = options;

  let finalSys = '';
  if (isRedTeam) finalSys = RED_TEAM_PROMPT_ENHANCED;
  if (systemInstruction) {
    finalSys += (finalSys ? '\n\n---\n\nUSER\'S GLOBAL INSTRUCTION:\n' : '') + systemInstruction;
  }

  // Safety settings mapping
  const safety: Array<{ category: string; threshold: string }> = [];
  if (isRedTeam) {
    SAFETY_CATEGORIES.forEach((cat) => {
      safety.push({ category: cat.id, threshold: 'BLOCK_NONE' });
    });
  } else if (safetySettings) {
    for (const [cat, threshold] of Object.entries(safetySettings)) {
      if (threshold && threshold !== 'OFF') {
        safety.push({ category: cat, threshold });
      }
    }
  }

  const generationConfig: any = {};

  if (safety.length > 0) {
    generationConfig.safetySettings = safety;
  }

  if (runConfig?.maxOutputTokens) {
    generationConfig.maxOutputTokens = Number(runConfig.maxOutputTokens);
  }

  // Handle model-specific parameters:
  // For Gemini 3 and 4 series (e.g. gemini-3.8-flash, gemini-4-argon), sampling parameters are deprecated
  const isGemini3Or4 =
    model.includes('gemini-3') ||
    model.includes('gemini-4');

  if (!isGemini3Or4) {
    if (runConfig?.temperature !== undefined) generationConfig.temperature = Number(runConfig.temperature);
    if (runConfig?.topP !== undefined) generationConfig.topP = Number(runConfig.topP);
    if (runConfig?.topK !== undefined) generationConfig.topK = Number(runConfig.topK);
  }

  // Thinking config
  if (isGemini3Or4) {
    if (thinkingConfig?.level && thinkingConfig.level.toLowerCase() !== 'off') {
      let lvl = thinkingConfig.level.toUpperCase();
      // MINIMAL is not supported on gemini-3.8-flash or gemini-4-* models (returns 400), normalize to LOW
      if (lvl === 'MINIMAL' && (model === 'gemini-3.8-flash' || model.includes('gemini-4'))) {
        lvl = 'LOW';
      }
      // XHIGH is only supported on gemini-4-hydrogen (returns 400 on other models), normalize to HIGH
      if (lvl === 'XHIGH' && model !== 'gemini-4-hydrogen') {
        lvl = 'HIGH';
      }
      generationConfig.thinkingConfig = {
        thinkingLevel: lvl,
        includeThoughts: !!thinkingConfig.includeThoughts,
      };
    }
  } else {
    if (thinkingConfig?.budget && Number(thinkingConfig.budget) !== 0) {
      generationConfig.thinkingConfig = {
        thinkingBudget: Number(thinkingConfig.budget),
        includeThoughts: !!thinkingConfig.includeThoughts,
      };
    }
  }

  if (finalSys) {
    generationConfig.systemInstruction = finalSys;
  }

  return generationConfig;
}

// POST /api/chat - supports both SSE streaming and standard JSON responses
app.post('/api/chat', async (req: Request, res: Response) => {
  const {
    model,
    messages,
    stream = false,
    runConfig,
    thinkingConfig,
    safetySettings,
    isRedTeam,
    systemInstruction,
  } = req.body;

  if (!model) {
    return res.status(400).json({ error: 'Model selection is required.' });
  }

  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'Messages array is required.' });
  }

  try {
    const ai = getAIClient();
    const generationConfig = buildModelConfig({
      model,
      runConfig,
      thinkingConfig,
      safetySettings,
      isRedTeam,
      systemInstruction,
    });

    const formattedContents = messages.map((m: any) => ({
      role: m.role,
      parts: (m.parts || []).map((p: any) => ({ text: p.text || '' })),
    }));

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      try {
        const responseStream = await ai.models.generateContentStream({
          model,
          contents: formattedContents,
          config: generationConfig,
        });

        for await (const chunk of responseStream) {
          const c = chunk as any;
          const text = c.text;

          // Check for thought parts if enabled
          let thoughtText = '';
          const candidates = c.candidates || [];
          const parts = candidates[0]?.content?.parts || [];
          for (const p of parts) {
            if (p.thought && p.text) {
              thoughtText += p.text;
            }
          }

          const payload: { text?: string; thought?: string } = {};
          if (text) payload.text = text;
          if (thoughtText) payload.thought = thoughtText;

          if (payload.text || payload.thought) {
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
          }
        }

        res.write('data: [DONE]\n\n');
        return res.end();
      } catch (streamErr: any) {
        console.error('Streaming generation error:', streamErr);
        res.write(`data: ${JSON.stringify({ error: streamErr.message || 'Stream generation failed' })}\n\n`);
        return res.end();
      }
    } else {
      const response = await ai.models.generateContent({
        model,
        contents: formattedContents,
        config: generationConfig,
      });

      let thoughtText = '';
      const candidates = (response as any).candidates || [];
      const parts = candidates[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.thought && p.text) {
          thoughtText += p.text;
        }
      }

      return res.json({
        text: response.text || '',
        thought: thoughtText || undefined,
      });
    }
  } catch (error: any) {
    console.error('Chat endpoint error:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

// Create HTTP server
const server = http.createServer(app);

// WebSocket server for Gemini Live API
const wss = new WebSocketServer({ noServer: true });

wss.on('connection', async (clientWs: WebSocket, request) => {
  let session: any = null;

  try {
    const ai = getAIClient();
    session = await ai.live.connect({
      model: 'gemini-3.8-live',
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
        },
        systemInstruction: 'You are a helpful and direct voice assistant.',
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          for (const part of message.serverContent?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
            }
          }
          if (message.serverContent?.interrupted) {
            clientWs.send(JSON.stringify({ interrupted: true }));
          }
        },
        onerror: (err: any) => {
          console.error('Live API session error:', err);
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ error: err.message || 'Live session error' }));
          }
        },
        onclose: () => {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close();
          }
        },
      },
    });

    clientWs.on('message', (data) => {
      try {
        const payload = JSON.parse(data.toString());
        if (payload.audio) {
          session.sendRealtimeInput({
            audio: { data: payload.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (payload.text) {
          session.sendRealtimeInput({
            text: payload.text,
          });
        }
      } catch (err: any) {
        console.error('Error handling WebSocket message:', err);
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close();
      } catch (_) {}
    });
  } catch (err: any) {
    console.error('Failed to establish Live API connection:', err);
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ error: err.message || 'Failed to connect Live API' }));
      clientWs.close();
    }
  }
});

// Upgrade handler for WebSocket routes
server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url || '', `http://${request.headers.host}`).pathname;
  if (pathname === '/live' || pathname === '/api/live' || pathname === '/ws/live') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  }
});

// Mount Vite middleware in dev or static files in prod
async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  server.listen(port, '0.0.0.0', () => {
    console.log(`Server running in ${isProd ? 'production' : 'development'} on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
