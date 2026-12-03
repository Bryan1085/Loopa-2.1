import React, { useState } from 'react';
import { Sparkles, X, Send, Bot, Lightbulb, CheckCircle2 } from 'lucide-react';
import { SceneObjectData, WorkMode } from '../core/project/types';

interface LoopaAiAdvisorModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedObject: SceneObjectData | null;
  workMode: WorkMode;
  activeAppId: string | null;
  sceneObjects: SceneObjectData[];
}

export const LoopaAiAdvisorModal: React.FC<LoopaAiAdvisorModalProps> = ({
  isOpen,
  onClose,
  selectedObject,
  workMode,
  activeAppId,
  sceneObjects,
}) => {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [advice, setAdvice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const quickPrompts = [
    '¿Cuál es la mejor forma de modelar un personaje orgánico?',
    '¿Cómo uso el modificador Boolean para recortar geometría?',
    '¿Cómo creo un material PBR con relieve y rugosidad?',
    '¿Qué diferencia hay entre Subdivision y Multiresolución para esculpir?',
  ];

  const handleAsk = async (questionText?: string) => {
    const query = questionText || prompt;
    if (!query.trim()) return;

    setLoading(true);
    setError(null);
    setAdvice(null);

    try {
      const projectContext = {
        activeApp: activeAppId ?? 'modeler',
        workMode,
        selectedObject: selectedObject
          ? {
              name: selectedObject.name,
              type: selectedObject.objectType,
              vertices: selectedObject.mesh.vertices.length,
              faces: selectedObject.mesh.faces.length,
              modifiers: selectedObject.modifiers?.map((m) => m.type) ?? [],
              hasMultires: Boolean(selectedObject.multires),
            }
          : null,
        totalObjectsInScene: sceneObjects.length,
      };

      const res = await fetch('/api/ai/advise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: query, projectContext }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error al conectar con la IA de LOOPA.');
      }

      setAdvice(data.advice);
    } catch (err: any) {
      setError(err.message || 'Ocurrió un error inesperado.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl bg-[#161920] border border-[#2e3442] shadow-2xl flex flex-col overflow-hidden max-h-[85vh]">
        {/* Header */}
        <div className="px-4 py-3 bg-[#1a1e27] border-b border-[#2e3442] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#5ecd6e]/15 border border-[#5ecd6e]/30 flex items-center justify-center">
              <Bot className="w-4 h-4 text-[#5ecd6e]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <span>LOOPA AI Advisor</span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#242b38] text-[#5ecd6e]">
                  Gemini Powered
                </span>
              </h2>
              <p className="text-[11px] text-[#9ca3af]">
                Asesor inteligente para elegir las mejores herramientas del ecosistema LOOPA
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-[#9ca3af] hover:text-white hover:bg-[#252b38] flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 cad-scroll">
          {/* Context summary chip */}
          <div className="rounded-lg bg-[#111318] border border-[#252b36] p-2.5 text-[11px] text-[#9ca3af] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 truncate">
              <Sparkles className="w-3.5 h-3.5 text-[#fbbf24] shrink-0" />
              <span className="truncate">
                Objeto: <strong className="text-white">{selectedObject?.name ?? 'Ninguno'}</strong> ({workMode})
              </span>
            </div>
            <span className="font-mono-tabular text-[10px] text-[#6b7280] shrink-0">
              {sceneObjects.length} objeto(s) en escena
            </span>
          </div>

          {/* Quick Prompts */}
          {!advice && !loading && (
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-[#9ca3af] flex items-center gap-1">
                <Lightbulb className="w-3.5 h-3.5 text-[#fbbf24]" />
                <span>Preguntas sugeridas:</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {quickPrompts.map((qp, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setPrompt(qp);
                      void handleAsk(qp);
                    }}
                    className="text-left p-2.5 rounded-lg bg-[#1b202a] hover:bg-[#232a38] border border-[#2b3342] text-xs text-[#e4e6eb] transition-colors leading-snug"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Loading */}
          {loading && (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-3">
              <div className="w-8 h-8 rounded-full border-2 border-[#5ecd6e] border-t-transparent animate-spin" />
              <p className="text-xs text-[#9ca3af]">Analizando tus herramientas y proyecto actual con IA...</p>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="rounded-lg bg-[#2a1417] border border-[#ef4444]/50 p-3 text-xs text-[#fca5a5]">
              {error}
            </div>
          )}

          {/* Advice Result */}
          {advice && (
            <div className="rounded-lg bg-[#13161d] border border-[#343e52] p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#5ecd6e]">
                <CheckCircle2 className="w-4 h-4" />
                <span>Recomendación experta:</span>
              </div>
              <div className="text-xs text-[#e4e6eb] whitespace-pre-wrap leading-relaxed font-sans">
                {advice}
              </div>
            </div>
          )}
        </div>

        {/* Footer Input */}
        <div className="p-3 bg-[#1a1e27] border-t border-[#2e3442] flex items-center gap-2">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleAsk();
            }}
            placeholder="¿Qué te gustaría lograr o qué herramienta necesitas?"
            className="flex-1 h-9 px-3 rounded-lg bg-[#111318] border border-[#2e3442] text-xs text-white placeholder-[#6b7280] outline-none focus:border-[#5ecd6e]"
          />
          <button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => void handleAsk()}
            className="h-9 px-4 rounded-lg bg-[#5ecd6e] hover:bg-[#4bc05b] disabled:opacity-50 text-[#111317] font-bold text-xs flex items-center gap-1.5 transition-colors"
          >
            <span>Preguntar</span>
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
