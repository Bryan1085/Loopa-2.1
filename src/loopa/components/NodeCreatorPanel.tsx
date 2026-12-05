import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileUp,
  FolderPlus,
  Layers,
  Play,
  Plus,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  BUILTIN_CUSTOM_NODE_EXAMPLES,
  createBlankCustomNodeTemplate,
  type CustomNodePackage,
  type CustomNodeParamSpec,
  type CustomNodeParamType,
  type CustomNodeSocketSpec,
  parseLoopaNodePackage,
  serializeLoopaNodePackage,
  slugifyCustomNodeId,
  toCustomNodeType,
  VALID_PARAM_TYPES,
  VALID_SOCKET_TYPES,
  validateCustomNodePackage,
} from '../core/nodes/customNodeTypes';
import {
  duplicateCustomNode,
  installCustomNode,
  listCustomNodes,
  subscribeCustomNodeRegistry,
  toggleCustomNodeFavorite,
  uninstallCustomNode,
} from '../core/nodes/customNodeRegistry';
import {
  type CustomNodeSandboxResult,
  runCustomNodeInSandbox,
} from '../core/nodes/customNodeSandbox';
import {
  fetchNodeAssistantStatus,
  generateCustomNodeWithAssistant,
  type NodeAssistantChatMessage,
} from '../core/nodes/customNodeAssistantClient';
import type { ProceduralSocketType } from '../core/nodes/nodeGraphTypes';
import { CustomNodeCodeEditor } from './CustomNodeCodeEditor';
import { CustomNodePreview3D } from './CustomNodePreview3D';

export type NodeCreatorTab = 'library' | 'editor' | 'import' | 'assistant';

interface NodeCreatorPanelProps {
  onClose: () => void;
  onInsertNodeToGraph: (nodeType: string) => void;
  initialTab?: NodeCreatorTab;
  initialEditNodeId?: string | null;
}

interface ImportPipelineState {
  fileName: string;
  step1ReadOk: boolean;
  step2SchemaOk: boolean;
  step3SandboxOk: boolean;
  pkg: CustomNodePackage | null;
  testResult: CustomNodeSandboxResult | null;
  errors: string[];
  warnings: string[];
}

function downloadLoopaNodeFile(pkg: CustomNodePackage): void {
  const json = serializeLoopaNodePackage(pkg);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${pkg.id || 'custom_node'}.loopanode`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ASSISTANT_QUICK_PROMPTS = [
  'Quiero un nodo que genere una escalera con número de escalones, ancho, huella y altura configurables.',
  'Crea un nodo que deforme una malla como terreno montañoso usando ruido 3D, escala y altura.',
  'Genera un nodo que construya una columna cilíndrica con base cuadrada y capitel superior.',
];

export const NodeCreatorPanel: React.FC<NodeCreatorPanelProps> = ({
  onClose,
  onInsertNodeToGraph,
  initialTab = 'library',
  initialEditNodeId = null,
}) => {
  const [activeTab, setActiveTab] = useState<NodeCreatorTab>(initialTab);
  const [customNodes, setCustomNodes] = useState<CustomNodePackage[]>(() => listCustomNodes());

  // Library filters
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Editor state
  const [draft, setDraft] = useState<CustomNodePackage>(() => {
    if (initialEditNodeId) {
      const found = listCustomNodes().find((n) => n.id === initialEditNodeId);
      if (found) return JSON.parse(JSON.stringify(found)) as CustomNodePackage;
    }
    return createBlankCustomNodeTemplate();
  });
  const [testParamValues, setTestParamValues] = useState<Record<string, unknown>>({});
  const [testResult, setTestResult] = useState<CustomNodeSandboxResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [validationState, setValidationState] = useState<{
    errors: string[];
    warnings: string[];
  }>({ errors: [], warnings: [] });

  // Import state
  const [importJsonText, setImportJsonText] = useState('');
  const [importPipeline, setImportPipeline] = useState<ImportPipelineState | null>(null);
  const [isImportingTest, setIsImportingTest] = useState(false);

  // Assistant state
  const [assistantConfigured, setAssistantConfigured] = useState<boolean | null>(null);
  const [assistantPrompt, setAssistantPrompt] = useState('');
  const [modifyCurrentDraft, setModifyCurrentDraft] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<NodeAssistantChatMessage[]>([]);
  const [assistantGenerating, setAssistantGenerating] = useState(false);
  const [assistantError, setAssistantError] = useState('');
  const [assistantResult, setAssistantResult] = useState<{
    summary: string;
    pkg: CustomNodePackage;
    testResult: CustomNodeSandboxResult;
  } | null>(null);

  useEffect(() => {
    setCustomNodes(listCustomNodes());
    return subscribeCustomNodeRegistry(() => {
      setCustomNodes(listCustomNodes());
    });
  }, []);

  useEffect(() => {
    if (!initialEditNodeId) return;
    const found = listCustomNodes().find((n) => n.id === initialEditNodeId);
    if (found) {
      setDraft(JSON.parse(JSON.stringify(found)) as CustomNodePackage);
      setActiveTab('editor');
      setTestParamValues({});
      setTestResult(null);
    }
  }, [initialEditNodeId]);

  useEffect(() => {
    let mounted = true;
    void fetchNodeAssistantStatus().then((st) => {
      if (mounted) setAssistantConfigured(st.configured);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const node of customNodes) {
      if (node.category) set.add(node.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [customNodes]);

  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customNodes.filter((n) => {
      if (favoritesOnly && !n.favorite) return false;
      if (categoryFilter !== 'all' && n.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        n.id.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q) ||
        n.category.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, customNodes, favoritesOnly, searchQuery]);

  const openInEditor = (pkg: CustomNodePackage) => {
    setDraft(JSON.parse(JSON.stringify(pkg)) as CustomNodePackage);
    const defaults: Record<string, unknown> = {};
    for (const p of pkg.params) defaults[p.id] = p.defaultValue;
    setTestParamValues(defaults);
    setValidationState({ errors: [], warnings: [] });
    setTestResult(null);
    setActiveTab('editor');
  };

  const handleValidateDraft = (): CustomNodePackage | null => {
    const res = validateCustomNodePackage(draft);
    setValidationState({ errors: res.errors, warnings: res.warnings });
    if (res.valid && res.normalized) {
      setStatusBanner({
        kind: 'success',
        text: `Validación correcta para "${res.normalized.name}" v${res.normalized.version}.`,
      });
      return res.normalized;
    }
    setStatusBanner({
      kind: 'error',
      text: res.errors[0] || 'El nodo tiene errores de validación.',
    });
    return null;
  };

  const handleRunDraftTest = async () => {
    const validPkg = handleValidateDraft();
    if (!validPkg) return;
    setIsTesting(true);
    try {
      const result = await runCustomNodeInSandbox(validPkg, {}, testParamValues);
      setTestResult(result);
      if (result.ok) {
        setStatusBanner({
          kind: 'success',
          text: `Prueba completada en ${result.durationMs} ms (${result.stats.vertexCount} vértices · ${result.stats.faceCount} caras).`,
        });
      } else {
        setValidationState((prev) => ({ ...prev, errors: result.errors }));
        setStatusBanner({
          kind: 'error',
          text: result.errors[0] || 'Error al ejecutar prueba.',
        });
      }
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveDraft = () => {
    const validPkg = handleValidateDraft();
    if (!validPkg) return;
    const saved = installCustomNode(validPkg);
    if (!saved.ok) {
      setValidationState({ errors: saved.errors, warnings: [] });
      setStatusBanner({ kind: 'error', text: saved.errors[0] });
      return;
    }
    setDraft(saved.pkg);
    setStatusBanner({
      kind: 'success',
      text: saved.replaced
        ? `Nodo "${saved.pkg.name}" actualizado en Custom Nodes.`
        : `Nodo "${saved.pkg.name}" guardado en Custom Nodes.`,
    });
  };

  const handleInstallExamples = () => {
    let count = 0;
    for (const ex of BUILTIN_CUSTOM_NODE_EXAMPLES) {
      const res = installCustomNode(ex);
      if (res.ok) count += 1;
    }
    setStatusBanner({
      kind: 'success',
      text: `Se instalaron ${count} nodos de ejemplo en la categoría Custom Nodes.`,
    });
  };

  const runImportVerification = async (rawText: string, fileName = 'paquete.loopanode') => {
    setImportJsonText(rawText);
    setIsImportingTest(true);
    const parsed = parseLoopaNodePackage(rawText);
    if (!parsed.ok) {
      setImportPipeline({
        fileName,
        step1ReadOk: true,
        step2SchemaOk: false,
        step3SandboxOk: false,
        pkg: null,
        testResult: null,
        errors: parsed.errors,
        warnings: [],
      });
      setIsImportingTest(false);
      return;
    }

    const sandboxRes = await runCustomNodeInSandbox(parsed.pkg);
    setImportPipeline({
      fileName,
      step1ReadOk: true,
      step2SchemaOk: true,
      step3SandboxOk: sandboxRes.ok,
      pkg: parsed.pkg,
      testResult: sandboxRes,
      errors: sandboxRes.ok ? [] : sandboxRes.errors,
      warnings: [...parsed.warnings, ...sandboxRes.warnings],
    });
    setIsImportingTest(false);
  };

  const handleImportFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    event.currentTarget.value = '';
    await runImportVerification(text, file.name);
  };

  const handleConfirmImportInstall = (alsoInsert: boolean) => {
    if (!importPipeline?.pkg || !importPipeline.step2SchemaOk) return;
    const installed = installCustomNode(importPipeline.pkg);
    if (!installed.ok) {
      setStatusBanner({ kind: 'error', text: installed.errors[0] });
      return;
    }
    setStatusBanner({
      kind: 'success',
      text: `Nodo "${installed.pkg.name}" importado en Custom Nodes.`,
    });
    setImportPipeline(null);
    setImportJsonText('');
    if (alsoInsert) {
      onInsertNodeToGraph(toCustomNodeType(installed.pkg.id));
      onClose();
    } else {
      setActiveTab('library');
    }
  };

  const handleAssistantSubmit = async (customPrompt?: string) => {
    const text = (customPrompt ?? assistantPrompt).trim();
    if (!text || assistantGenerating) return;
    setAssistantError('');
    setAssistantGenerating(true);
    setAssistantMessages((prev) => [...prev, { role: 'user', text }]);
    if (!customPrompt) setAssistantPrompt('');

    try {
      const res = await generateCustomNodeWithAssistant({
        prompt: text,
        ...(modifyCurrentDraft ? { currentNode: draft } : {}),
        history: assistantMessages.slice(-4),
      });
      const sandboxRes = await runCustomNodeInSandbox(res.pkg);
      setAssistantResult({
        summary: res.summary,
        pkg: res.pkg,
        testResult: sandboxRes,
      });
      setAssistantMessages((prev) => [
        ...prev,
        { role: 'assistant', text: res.summary },
      ]);
      if (!sandboxRes.ok) {
        setAssistantError(
          `El nodo fue generado, pero falló la prueba aislada: ${sandboxRes.errors.join(' ')}`,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error al generar el nodo con IA.';
      setAssistantError(msg);
      setAssistantMessages((prev) => [
        ...prev,
        { role: 'assistant', text: msg },
      ]);
    } finally {
      setAssistantGenerating(false);
    }
  };

  const addInputSocket = () => {
    const idx = draft.inputs.length + 1;
    const next: CustomNodeSocketSpec = {
      id: `input_${idx}`,
      name: `Entrada ${idx}`,
      type: 'float',
      defaultValue: 1,
    };
    setDraft((prev) => ({ ...prev, inputs: [...prev.inputs, next] }));
  };

  const addOutputSocket = () => {
    const idx = draft.outputs.length + 1;
    const next: CustomNodeSocketSpec = {
      id: idx === 1 ? 'geometry' : `output_${idx}`,
      name: idx === 1 ? 'Geometry' : `Salida ${idx}`,
      type: idx === 1 ? 'geometry' : 'float',
    };
    setDraft((prev) => ({ ...prev, outputs: [...prev.outputs, next] }));
  };

  const addParamSpec = () => {
    const idx = draft.params.length + 1;
    const next: CustomNodeParamSpec = {
      id: `param_${idx}`,
      name: `Parámetro ${idx}`,
      type: 'float',
      defaultValue: 1,
      min: 0,
      max: 10,
      step: 0.1,
      decimals: 2,
    };
    setDraft((prev) => ({ ...prev, params: [...prev.params, next] }));
  };

  return (
    <section
      data-testid="loopa-node-creator-panel"
      aria-label="LOOPA Node Creator"
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-[#121418]/98 text-[#e2e8f0] backdrop-blur-md"
    >
      {/* Header & Tabs */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252a35] bg-[#161920] px-3 py-2">
        <div className="flex items-center gap-2.5">
          <Wrench aria-hidden="true" className="h-4 w-4 text-[#14b8a6]" />
          <div className="flex items-baseline gap-2">
            <h2 className="text-xs font-bold tracking-tight text-white">
              LOOPA Node Creator
            </h2>
            <span className="hidden text-[10px] text-[#8e95a2] sm:inline">
              Nodos personalizados · API LOOPA · Sandbox aislado
            </span>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-1" aria-label="Secciones de Node Creator">
          {(
            [
              ['library', 'Biblioteca', Layers],
              ['editor', 'Editor y Pruebas', Code2],
              ['import', 'Importar .loopanode', FileUp],
              ['assistant', 'Asistente IA', Bot],
            ] as const
          ).map(([tabId, label, Icon]) => {
            const active = activeTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                data-testid={`node-creator-tab-${tabId}`}
                onClick={() => setActiveTab(tabId)}
                className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-[#38bdf8] bg-[#152334] text-white'
                    : 'border-[#2b303c] bg-[#181b22] text-[#aeb4c0] hover:border-[#3b4252] hover:text-white'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#38bdf8]' : 'text-[#8e95a2]'}`} />
                <span>{label}</span>
                {tabId === 'library' && customNodes.length > 0 && (
                  <span className="text-[10px] text-[#5eead4]">({customNodes.length})</span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            data-testid="node-creator-close-btn"
            aria-label="Cerrar Node Creator"
            onClick={onClose}
            className="ml-1 flex h-8 w-8 items-center justify-center rounded-md border border-[#2b303c] bg-[#181b22] text-[#94a3b8] hover:border-[#f87171]/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </nav>
      </header>

      {/* Status Notice */}
      {statusBanner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] ${
            statusBanner.kind === 'error'
              ? 'border-[#f87171]/35 bg-[#331a1f] text-[#fecaca]'
              : statusBanner.kind === 'success'
                ? 'border-[#5ecd6e]/35 bg-[#15291c] text-[#bbf7d0]'
                : 'border-[#38bdf8]/35 bg-[#152230] text-[#bae6fd]'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-[10px] opacity-80 hover:opacity-100"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {/* TAB 1: LIBRARY */}
        {activeTab === 'library' && (
          <div className="mx-auto max-w-6xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262b36] bg-[#161920] p-2.5">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <label className="relative flex min-w-[180px] flex-1 items-center">
                  <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#64748b]" />
                  <input
                    type="text"
                    placeholder="Buscar nodo personalizado…"
                    aria-label="Buscar en biblioteca de Custom Nodes"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-8 w-full rounded border border-[#2f3440] bg-[#121418] pl-8 pr-2 text-[11px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
                  />
                </label>

                <select
                  aria-label="Filtrar Custom Nodes por categoría"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="h-8 rounded border border-[#2f3440] bg-[#121418] px-2 text-[11px] text-[#cbd5e1] outline-none focus:border-[#38bdf8]"
                >
                  <option value="all">Todas las categorías</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setFavoritesOnly((v) => !v)}
                  className={`flex h-8 items-center gap-1 rounded border px-2.5 text-[11px] ${
                    favoritesOnly
                      ? 'border-[#f59e0b] bg-[#2a2112] text-[#fde68a]'
                      : 'border-[#2f3440] bg-[#121418] text-[#94a3b8] hover:text-white'
                  }`}
                >
                  <Star className="h-3.5 w-3.5" />
                  Favoritos
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="node-creator-load-examples-btn"
                  onClick={handleInstallExamples}
                  className="flex h-8 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2.5 text-[11px] text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#14b8a6]" />
                  Cargar ejemplos
                </button>
                <button
                  type="button"
                  data-testid="node-creator-new-btn"
                  onClick={() => openInEditor(createBlankCustomNodeTemplate())}
                  className="flex h-8 items-center gap-1 rounded border border-[#38bdf8]/70 bg-[#15202b] px-2.5 text-[11px] font-semibold text-[#e0f2fe] hover:border-[#38bdf8] hover:bg-[#1e2f40]"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#38bdf8]" />
                  Nuevo nodo
                </button>
              </div>
            </div>

            {filteredNodes.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[#2b303c] bg-[#15181f] p-8 text-center">
                <Layers className="h-7 w-7 text-[#14b8a6]" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#e2e8f0]">
                    {customNodes.length === 0
                      ? 'Todavía no hay nodos personalizados instalados'
                      : 'Ningún nodo coincide con el filtro actual'}
                  </p>
                  <p className="max-w-md text-[11px] text-[#8e95a2]">
                    Crea un nodo nuevo desde el editor, importa un paquete .loopanode o genera uno describiéndolo al Asistente IA.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleInstallExamples}
                    className="h-8 rounded border border-[#14b8a6]/70 bg-[#132927] px-3 text-[11px] font-semibold text-[#99f6e4] hover:border-[#14b8a6]"
                  >
                    Instalar ejemplos incluidos
                  </button>
                  <button
                    type="button"
                    onClick={() => openInEditor(createBlankCustomNodeTemplate())}
                    className="h-8 rounded border border-[#38bdf8]/70 bg-[#15202b] px-3 text-[11px] font-semibold text-[#e0f2fe]"
                  >
                    Crear nodo desde cero
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('assistant')}
                    className="h-8 rounded border border-[#2f3440] bg-[#181b22] px-3 text-[11px] text-[#cbd5e1]"
                  >
                    Abrir Asistente IA
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                {filteredNodes.map((pkg) => (
                  <article
                    key={pkg.id}
                    data-testid={`custom-node-card-${pkg.id}`}
                    className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#2a2f3b] bg-[#161920] p-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="truncate text-xs font-bold text-white">
                            {pkg.name}
                          </h3>
                          <p className="text-[10px] text-[#8e95a2]">
                            v{pkg.version} · {pkg.category} · {pkg.inputs.length} entradas ·{' '}
                            {pkg.outputs.length} salidas
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={
                            pkg.favorite ? 'Quitar de favoritos' : 'Marcar como favorito'
                          }
                          onClick={() => toggleCustomNodeFavorite(pkg.id)}
                          className={`rounded p-1 ${
                            pkg.favorite
                              ? 'text-[#fbbf24]'
                              : 'text-[#64748b] hover:text-[#cbd5e1]'
                          }`}
                        >
                          <Star
                            className="h-3.5 w-3.5"
                            fill={pkg.favorite ? 'currentColor' : 'none'}
                          />
                        </button>
                      </div>
                      <p className="line-clamp-2 text-[11px] text-[#aeb4c0]">
                        {pkg.description || 'Sin descripción.'}
                      </p>
                      <p className="font-mono text-[9px] text-[#64748b]">
                        id: {pkg.id} · {pkg.author}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[#242934] pt-2">
                      <button
                        type="button"
                        data-testid={`insert-custom-node-${pkg.id}`}
                        onClick={() => {
                          onInsertNodeToGraph(toCustomNodeType(pkg.id));
                          onClose();
                        }}
                        className="flex h-7 items-center gap-1 rounded border border-[#14b8a6]/70 bg-[#132927] px-2.5 text-[10px] font-semibold text-[#99f6e4] hover:border-[#14b8a6]"
                      >
                        <Plus className="h-3 w-3" />
                        Insertar en grafo
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="Editar en Node Creator"
                          onClick={() => openInEditor(pkg)}
                          className="h-7 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] text-[#cbd5e1] hover:border-[#38bdf8]"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          title="Duplicar nodo"
                          aria-label={`Duplicar ${pkg.name}`}
                          onClick={() => {
                            const copy = duplicateCustomNode(pkg.id);
                            if (copy) {
                              setStatusBanner({
                                kind: 'success',
                                text: `Nodo duplicado como "${copy.name}".`,
                              });
                            }
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded border border-[#2f3440] bg-[#181b22] text-[#94a3b8] hover:border-[#38bdf8] hover:text-white"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Exportar .loopanode"
                          aria-label={`Exportar ${pkg.name}`}
                          onClick={() => downloadLoopaNodeFile(pkg)}
                          className="flex h-7 w-7 items-center justify-center rounded border border-[#2f3440] bg-[#181b22] text-[#94a3b8] hover:border-[#38bdf8] hover:text-white"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        {confirmDeleteId === pkg.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              uninstallCustomNode(pkg.id);
                              setConfirmDeleteId(null);
                            }}
                            className="h-7 rounded border border-[#f87171] bg-[#3a1f24] px-2 text-[10px] font-semibold text-[#fecaca]"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            title="Eliminar nodo"
                            aria-label={`Eliminar ${pkg.name}`}
                            onClick={() => setConfirmDeleteId(pkg.id)}
                            className="flex h-7 w-7 items-center justify-center rounded border border-[#2f3440] bg-[#181b22] text-[#94a3b8] hover:border-[#f87171] hover:text-[#fca5a5]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: EDITOR & TEST */}
        {activeTab === 'editor' && (
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Left column: Metadata + Sockets + Code */}
            <div className="space-y-3 lg:col-span-8">
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#262b36] bg-[#161920] p-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <label className="space-y-0.5 text-[10px]">
                  <span className="text-[#94a3b8]">Nombre</span>
                  <input
                    type="text"
                    aria-label="Nombre del nodo"
                    value={draft.name}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                    className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-2 text-[11px] text-white outline-none focus:border-[#38bdf8]"
                  />
                </label>
                <label className="space-y-0.5 text-[10px]">
                  <span className="text-[#94a3b8]">ID único</span>
                  <input
                    type="text"
                    aria-label="Identificador único del nodo"
                    value={draft.id}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
                      }))
                    }
                    onBlur={() =>
                      setDraft((prev) => ({ ...prev, id: slugifyCustomNodeId(prev.id || prev.name) }))
                    }
                    className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-2 font-mono text-[11px] text-[#7dd3fc] outline-none focus:border-[#38bdf8]"
                  />
                </label>
                <label className="space-y-0.5 text-[10px]">
                  <span className="text-[#94a3b8]">Categoría</span>
                  <input
                    type="text"
                    aria-label="Categoría del nodo"
                    value={draft.category}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, category: e.target.value }))
                    }
                    className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-2 text-[11px] text-white outline-none focus:border-[#38bdf8]"
                  />
                </label>
                <label className="space-y-0.5 text-[10px]">
                  <span className="text-[#94a3b8]">Versión (SemVer)</span>
                  <input
                    type="text"
                    aria-label="Versión del nodo"
                    value={draft.version}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, version: e.target.value }))
                    }
                    className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-2 font-mono text-[11px] text-white outline-none focus:border-[#38bdf8]"
                  />
                </label>
                <label className="space-y-0.5 text-[10px] sm:col-span-2 lg:col-span-4">
                  <span className="text-[#94a3b8]">Descripción</span>
                  <input
                    type="text"
                    aria-label="Descripción del nodo"
                    value={draft.description}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, description: e.target.value }))
                    }
                    className="h-7 w-full rounded border border-[#2f3440] bg-[#121418] px-2 text-[11px] text-[#cbd5e1] outline-none focus:border-[#38bdf8]"
                  />
                </label>
              </div>

              {/* Sockets & Parameters Definition */}
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                {/* Inputs */}
                <div className="space-y-1.5 rounded-lg border border-[#262b36] bg-[#161920] p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-white">Entradas</span>
                    <button
                      type="button"
                      onClick={addInputSocket}
                      className="flex items-center gap-0.5 rounded border border-[#2f3440] bg-[#181b22] px-1.5 py-0.5 text-[10px] text-[#38bdf8]"
                    >
                      <Plus className="h-3 w-3" /> Añadir
                    </button>
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {draft.inputs.map((inp, idx) => (
                      <div key={idx} className="flex items-center gap-1 text-[10px]">
                        <input
                          type="text"
                          value={inp.id}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              inputs: prev.inputs.map((item, i) =>
                                i === idx ? { ...item, id: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="id"
                          className="h-6 w-20 rounded border border-[#2f3440] bg-[#121418] px-1 font-mono text-[10px] text-[#7dd3fc]"
                        />
                        <input
                          type="text"
                          value={inp.name}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              inputs: prev.inputs.map((item, i) =>
                                i === idx ? { ...item, name: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="Nombre"
                          className="h-6 min-w-0 flex-1 rounded border border-[#2f3440] bg-[#121418] px-1 text-[10px] text-white"
                        />
                        <select
                          value={inp.type}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              inputs: prev.inputs.map((item, i) =>
                                i === idx
                                  ? { ...item, type: e.target.value as ProceduralSocketType }
                                  : item,
                              ),
                            }))
                          }
                          className="h-6 rounded border border-[#2f3440] bg-[#121418] px-1 text-[10px] text-[#cbd5e1]"
                        >
                          {VALID_SOCKET_TYPES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          aria-label="Quitar entrada"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              inputs: prev.inputs.filter((_, i) => i !== idx),
                            }))
                          }
                          className="text-[#64748b] hover:text-[#fca5a5]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Outputs */}
                <div className="space-y-1.5 rounded-lg border border-[#262b36] bg-[#161920] p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-white">Salidas</span>
                    <button
                      type="button"
                      onClick={addOutputSocket}
                      className="flex items-center gap-0.5 rounded border border-[#2f3440] bg-[#181b22] px-1.5 py-0.5 text-[10px] text-[#38bdf8]"
                    >
                      <Plus className="h-3 w-3" /> Añadir
                    </button>
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {draft.outputs.map((outp, idx) => (
                      <div key={idx} className="flex items-center gap-1 text-[10px]">
                        <input
                          type="text"
                          value={outp.id}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              outputs: prev.outputs.map((item, i) =>
                                i === idx ? { ...item, id: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="id"
                          className="h-6 w-20 rounded border border-[#2f3440] bg-[#121418] px-1 font-mono text-[10px] text-[#5ecd6e]"
                        />
                        <input
                          type="text"
                          value={outp.name}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              outputs: prev.outputs.map((item, i) =>
                                i === idx ? { ...item, name: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="Nombre"
                          className="h-6 min-w-0 flex-1 rounded border border-[#2f3440] bg-[#121418] px-1 text-[10px] text-white"
                        />
                        <select
                          value={outp.type}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              outputs: prev.outputs.map((item, i) =>
                                i === idx
                                  ? { ...item, type: e.target.value as ProceduralSocketType }
                                  : item,
                              ),
                            }))
                          }
                          className="h-6 rounded border border-[#2f3440] bg-[#121418] px-1 text-[10px] text-[#cbd5e1]"
                        >
                          {VALID_SOCKET_TYPES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        {draft.outputs.length > 1 && (
                          <button
                            type="button"
                            aria-label="Quitar salida"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                outputs: prev.outputs.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-[#64748b] hover:text-[#fca5a5]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Parameters */}
                <div className="space-y-1.5 rounded-lg border border-[#262b36] bg-[#161920] p-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-white">Parámetros</span>
                    <button
                      type="button"
                      onClick={addParamSpec}
                      className="flex items-center gap-0.5 rounded border border-[#2f3440] bg-[#181b22] px-1.5 py-0.5 text-[10px] text-[#38bdf8]"
                    >
                      <Plus className="h-3 w-3" /> Añadir
                    </button>
                  </div>
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {draft.params.map((p, idx) => (
                      <div key={idx} className="flex items-center gap-1 text-[10px]">
                        <input
                          type="text"
                          value={p.id}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              params: prev.params.map((item, i) =>
                                i === idx ? { ...item, id: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="id"
                          className="h-6 w-20 rounded border border-[#2f3440] bg-[#121418] px-1 font-mono text-[10px] text-[#cbd5e1]"
                        />
                        <input
                          type="text"
                          value={p.name}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              params: prev.params.map((item, i) =>
                                i === idx ? { ...item, name: e.target.value } : item,
                              ),
                            }))
                          }
                          placeholder="Etiqueta"
                          className="h-6 min-w-0 flex-1 rounded border border-[#2f3440] bg-[#121418] px-1 text-[10px] text-white"
                        />
                        <select
                          value={p.type}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              params: prev.params.map((item, i) =>
                                i === idx
                                  ? { ...item, type: e.target.value as CustomNodeParamType }
                                  : item,
                              ),
                            }))
                          }
                          className="h-6 rounded border border-[#2f3440] bg-[#121418] px-1 text-[10px] text-[#cbd5e1]"
                        >
                          {VALID_PARAM_TYPES.map((pt) => (
                            <option key={pt} value={pt}>
                              {pt}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          aria-label="Quitar parámetro"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              params: prev.params.filter((_, i) => i !== idx),
                            }))
                          }
                          className="text-[#64748b] hover:text-[#fca5a5]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <CustomNodeCodeEditor
                code={draft.code}
                onChange={(nextCode) => setDraft((prev) => ({ ...prev, code: nextCode }))}
                validationErrors={validationState.errors}
                validationWarnings={validationState.warnings}
                isRunningTest={isTesting}
                onValidate={handleValidateDraft}
                onRunTest={() => void handleRunDraftTest()}
                onSave={handleSaveDraft}
                onExportPackage={() => downloadLoopaNodeFile(draft)}
              />
            </div>

            {/* Right column: Test Controls & 3D Preview */}
            <div className="space-y-3 lg:col-span-4">
              <div className="space-y-2 rounded-lg border border-[#262b36] bg-[#161920] p-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-white">Vista previa y prueba</h3>
                  <button
                    type="button"
                    onClick={() => {
                      handleSaveDraft();
                      onInsertNodeToGraph(toCustomNodeType(draft.id));
                      onClose();
                    }}
                    className="flex h-7 items-center gap-1 rounded border border-[#14b8a6]/70 bg-[#132927] px-2 text-[10px] font-semibold text-[#99f6e4] hover:border-[#14b8a6]"
                  >
                    <Plus className="h-3 w-3" />
                    Guardar e insertar
                  </button>
                </div>

                <CustomNodePreview3D mesh={testResult?.primaryGeometry ?? null} />

                {testResult && (
                  <div className="rounded border border-[#262b36] bg-[#121418] p-2 text-[10px] text-[#cbd5e1]">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className={testResult.ok ? 'text-[#5ecd6e]' : 'text-[#f87171]'}>
                        {testResult.ok ? 'Ejecución correcta' : 'Con errores'}
                      </span>
                      <span className="text-[#94a3b8]">
                        {testResult.stats.vertexCount} vértices · {testResult.stats.edgeCount} aristas ·{' '}
                        {testResult.stats.faceCount} caras · {testResult.durationMs} ms
                      </span>
                    </div>
                    {Object.keys(testResult.outputs).some(
                      (k) => k !== 'geometry',
                    ) && (
                      <pre className="mt-1.5 max-h-24 overflow-auto font-mono text-[9px] text-[#7dd3fc]">
                        {JSON.stringify(
                          Object.fromEntries(
                            Object.entries(testResult.outputs).filter(
                              ([k]) => k !== 'geometry',
                            ),
                          ),
                          null,
                          2,
                        )}
                      </pre>
                    )}
                  </div>
                )}

                {draft.params.length > 0 && (
                  <div className="space-y-1.5 border-t border-[#242934] pt-2">
                    <span className="block text-[10px] font-semibold text-[#94a3b8]">
                      Parámetros de prueba
                    </span>
                    {draft.params.map((p) => {
                      const val =
                        testParamValues[p.id] !== undefined
                          ? testParamValues[p.id]
                          : p.defaultValue;
                      if (p.type === 'boolean') {
                        return (
                          <label
                            key={p.id}
                            className="flex items-center justify-between text-[11px] text-[#cbd5e1]"
                          >
                            <span>{p.name}</span>
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) =>
                                setTestParamValues((cur) => ({
                                  ...cur,
                                  [p.id]: e.target.checked,
                                }))
                              }
                            />
                          </label>
                        );
                      }
                      if (p.type === 'float' || p.type === 'integer') {
                        const numVal = Number(val ?? 0);
                        return (
                          <label key={p.id} className="block space-y-0.5 text-[10px]">
                            <div className="flex justify-between text-[#cbd5e1]">
                              <span>{p.name}</span>
                              <span className="font-mono text-[#7dd3fc]">{numVal}</span>
                            </div>
                            <input
                              type="range"
                              min={p.min ?? 0}
                              max={p.max ?? 20}
                              step={p.step ?? (p.type === 'integer' ? 1 : 0.1)}
                              value={numVal}
                              onChange={(e) =>
                                setTestParamValues((cur) => ({
                                  ...cur,
                                  [p.id]: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-[#38bdf8]"
                            />
                          </label>
                        );
                      }
                      return (
                        <label key={p.id} className="block space-y-0.5 text-[10px]">
                          <span className="text-[#cbd5e1]">{p.name}</span>
                          <input
                            type="text"
                            value={Array.isArray(val) ? val.join(', ') : String(val ?? '')}
                            onChange={(e) =>
                              setTestParamValues((cur) => ({
                                ...cur,
                                [p.id]:
                                  p.type === 'vector'
                                    ? e.target.value.split(',').map((s) => Number(s.trim()) || 0)
                                    : e.target.value,
                              }))
                            }
                            className="h-6 w-full rounded border border-[#2f3440] bg-[#121418] px-1.5 text-[10px] text-white"
                          />
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: IMPORT .loopanode */}
        {activeTab === 'import' && (
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="space-y-3 rounded-lg border border-[#262b36] bg-[#161920] p-3 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-white">
                    Importar paquete .loopanode
                  </h3>
                  <p className="text-[11px] text-[#8e95a2]">
                    Sube un archivo .loopanode o pega el JSON para verificar su estructura y probarlo en el sandbox aislado.
                  </p>
                </div>
                <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded border border-[#38bdf8]/70 bg-[#15202b] px-3 text-[11px] font-semibold text-[#e0f2fe] hover:border-[#38bdf8]">
                  <Upload className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span>Seleccionar archivo</span>
                  <input
                    type="file"
                    data-testid="custom-node-import-file-input"
                    accept=".loopanode,.json,application/json"
                    onChange={(e) => void handleImportFileSelected(e)}
                    className="sr-only"
                  />
                </label>
              </div>

              <textarea
                aria-label="Contenido JSON del paquete .loopanode"
                placeholder='Pega aquí el contenido de un paquete {"format": "loopa-node", ...}'
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                rows={11}
                className="w-full rounded border border-[#2f3440] bg-[#0f1217] p-2.5 font-mono text-[10px] text-[#e2e8f0] outline-none focus:border-[#38bdf8]"
              />

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  data-testid="custom-node-verify-import-btn"
                  disabled={!importJsonText.trim() || isImportingTest}
                  onClick={() => void runImportVerification(importJsonText, 'paquete-manual.loopanode')}
                  className="flex h-8 items-center gap-1.5 rounded border border-[#38bdf8]/70 bg-[#15202b] px-3 text-[11px] font-semibold text-[#e0f2fe] disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 text-[#38bdf8]" />
                  {isImportingTest ? 'Verificando…' : 'Validar y probar paquete'}
                </button>
              </div>
            </div>

            {/* Verification Pipeline & Preview */}
            <div className="space-y-3 rounded-lg border border-[#262b36] bg-[#161920] p-3 lg:col-span-5">
              <h3 className="text-xs font-bold text-white">
                Verificación y vista previa antes de instalar
              </h3>

              {!importPipeline ? (
                <p className="text-[11px] text-[#8e95a2]">
                  Selecciona un archivo .loopanode o presiona “Validar y probar paquete” para inspeccionar su estructura y geometría.
                </p>
              ) : (
                <div data-testid="custom-node-import-pipeline" className="space-y-2.5">
                  <div className="space-y-1 rounded border border-[#252a35] bg-[#121418] p-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${
                          importPipeline.step1ReadOk ? 'text-[#5ecd6e]' : 'text-[#64748b]'
                        }`}
                      />
                      <span>1. Lectura ({importPipeline.fileName})</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${
                          importPipeline.step2SchemaOk ? 'text-[#5ecd6e]' : 'text-[#f87171]'
                        }`}
                      />
                      <span>2. Validación de esquema, sockets y seguridad</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${
                          importPipeline.step3SandboxOk ? 'text-[#5ecd6e]' : 'text-[#f87171]'
                        }`}
                      />
                      <span>3. Prueba aislada en sandbox</span>
                    </div>
                  </div>

                  {importPipeline.errors.length > 0 && (
                    <div className="rounded border border-[#f87171]/40 bg-[#2d181c] p-2 text-[10px] text-[#fecaca]">
                      {importPipeline.errors.map((err, i) => (
                        <p key={i}>• {err}</p>
                      ))}
                    </div>
                  )}

                  {importPipeline.pkg && (
                    <>
                      <div className="rounded border border-[#252a35] bg-[#121418] p-2 text-[11px]">
                        <p className="font-bold text-white">{importPipeline.pkg.name}</p>
                        <p className="text-[10px] text-[#8e95a2]">
                          v{importPipeline.pkg.version} · {importPipeline.pkg.category} ·{' '}
                          {importPipeline.pkg.author}
                        </p>
                        <p className="mt-1 text-[10px] text-[#aeb4c0]">
                          {importPipeline.pkg.description}
                        </p>
                      </div>

                      <CustomNodePreview3D
                        mesh={importPipeline.testResult?.primaryGeometry ?? null}
                      />

                      <div className="flex flex-wrap justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setImportPipeline(null)}
                          className="h-8 rounded border border-[#2f3440] bg-[#181b22] px-3 text-[11px] text-[#cbd5e1]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          data-testid="custom-node-import-install-btn"
                          disabled={!importPipeline.step2SchemaOk}
                          onClick={() => handleConfirmImportInstall(false)}
                          className="h-8 rounded border border-[#38bdf8]/70 bg-[#15202b] px-3 text-[11px] font-semibold text-[#e0f2fe] disabled:opacity-50"
                        >
                          Instalar nodo
                        </button>
                        <button
                          type="button"
                          disabled={!importPipeline.step2SchemaOk}
                          onClick={() => handleConfirmImportInstall(true)}
                          className="h-8 rounded border border-[#14b8a6]/70 bg-[#132927] px-3 text-[11px] font-semibold text-[#99f6e4] disabled:opacity-50"
                        >
                          Instalar e insertar
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: AI NODE ASSISTANT */}
        {activeTab === 'assistant' && (
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Chat & Prompt Composer */}
            <div className="flex flex-col justify-between gap-3 rounded-lg border border-[#262b36] bg-[#161920] p-3 lg:col-span-6">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-white">
                      LOOPA Node Assistant
                    </h3>
                    <p className="text-[11px] text-[#8e95a2]">
                      Describe la geometría, entradas y parámetros en lenguaje natural.
                    </p>
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-[#cbd5e1]">
                    <input
                      type="checkbox"
                      checked={modifyCurrentDraft}
                      onChange={(e) => setModifyCurrentDraft(e.target.checked)}
                    />
                    <span>Modificar nodo abierto ({draft.name})</span>
                  </label>
                </div>

                {assistantConfigured === false && (
                  <div
                    role="alert"
                    className="rounded border border-[#f59e0b]/40 bg-[#2b2212] p-2.5 text-[11px] text-[#fde68a]"
                  >
                    El servicio de IA no tiene configurada `GEMINI_API_KEY` en el servidor. El Editor de Código y la importación de archivos `.loopanode` siguen funcionando con normalidad.
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {ASSISTANT_QUICK_PROMPTS.map((q, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setAssistantPrompt(q)}
                      className="rounded border border-[#2b3444] bg-[#12161f] px-2 py-1 text-left text-[10px] text-[#93c5fd] hover:border-[#38bdf8]"
                    >
                      {q}
                    </button>
                  ))}
                </div>

                <div className="max-h-56 space-y-2 overflow-y-auto rounded border border-[#252a35] bg-[#121418] p-2.5">
                  {assistantMessages.length === 0 ? (
                    <p className="text-[11px] text-[#64748b]">
                      Ejemplo: “Quiero un nodo que genere una escalera con número de escalones, ancho, huella y altura configurables”. Luego puedes pedir: “Agrega un control para girar cada escalón”.
                    </p>
                  ) : (
                    assistantMessages.map((msg, idx) => (
                      <div
                        key={idx}
                        className={`rounded p-2 text-[11px] ${
                          msg.role === 'user'
                            ? 'bg-[#1a2433] text-[#e0f2fe]'
                            : 'bg-[#191d26] text-[#cbd5e1]'
                        }`}
                      >
                        <span className="mb-0.5 block text-[9px] font-semibold uppercase text-[#64748b]">
                          {msg.role === 'user' ? 'Tú' : 'LOOPA Node Assistant'}
                        </span>
                        <span>{msg.text}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {assistantError && (
                  <p className="rounded border border-[#f87171]/40 bg-[#2d181c] p-2 text-[10px] text-[#fecaca]">
                    {assistantError}
                  </p>
                )}
                <div className="flex gap-2">
                  <textarea
                    aria-label="Descripción para LOOPA Node Assistant"
                    value={assistantPrompt}
                    onChange={(e) => setAssistantPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        void handleAssistantSubmit();
                      }
                    }}
                    rows={3}
                    placeholder={
                      modifyCurrentDraft
                        ? `Indica qué mejorar o añadir en "${draft.name}"…`
                        : 'Describe el nodo procedural que quieres crear…'
                    }
                    className="min-w-0 flex-1 rounded border border-[#2f3440] bg-[#121418] p-2 text-[11px] text-white outline-none focus:border-[#38bdf8]"
                  />
                  <button
                    type="button"
                    data-testid="node-assistant-submit-btn"
                    disabled={!assistantPrompt.trim() || assistantGenerating}
                    onClick={() => void handleAssistantSubmit()}
                    className="flex w-28 shrink-0 flex-col items-center justify-center gap-1 rounded border border-[#38bdf8]/70 bg-[#15202b] px-2 text-[11px] font-semibold text-[#e0f2fe] hover:border-[#38bdf8] disabled:opacity-50"
                  >
                    <Send className="h-4 w-4 text-[#38bdf8]" />
                    <span>{assistantGenerating ? 'Generando…' : 'Generar'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Generated Node Preview */}
            <div className="space-y-3 rounded-lg border border-[#262b36] bg-[#161920] p-3 lg:col-span-6">
              <h3 className="text-xs font-bold text-white">
                Resultado generado y vista previa
              </h3>
              {!assistantResult ? (
                <div className="flex h-64 items-center justify-center rounded border border-dashed border-[#2b303c] bg-[#121418] p-6 text-center text-[11px] text-[#64748b]">
                  El nodo generado aparecerá aquí con su geometría 3D validada en el sandbox antes de instalarlo.
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="rounded border border-[#252a35] bg-[#121418] p-2.5 text-[11px]">
                    <p className="font-bold text-white">
                      {assistantResult.pkg.name} · v{assistantResult.pkg.version}
                    </p>
                    <p className="text-[10px] text-[#aeb4c0]">
                      {assistantResult.pkg.description}
                    </p>
                    <p className="mt-1 text-[10px] text-[#7dd3fc]">
                      {assistantResult.pkg.inputs.length} entradas ·{' '}
                      {assistantResult.pkg.params.length} parámetros ·{' '}
                      {assistantResult.testResult.stats.vertexCount} vértices ·{' '}
                      {assistantResult.testResult.stats.faceCount} caras
                    </p>
                  </div>

                  <CustomNodePreview3D
                    mesh={assistantResult.testResult.primaryGeometry ?? null}
                  />

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openInEditor(assistantResult.pkg)}
                      className="h-8 rounded border border-[#2f3440] bg-[#181b22] px-3 text-[11px] text-[#cbd5e1] hover:border-[#38bdf8]"
                    >
                      Editar código
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const saved = installCustomNode(assistantResult.pkg);
                        if (saved.ok) {
                          setDraft(saved.pkg);
                          setStatusBanner({
                            kind: 'success',
                            text: `Nodo "${saved.pkg.name}" instalado en Custom Nodes.`,
                          });
                        }
                      }}
                      className="h-8 rounded border border-[#38bdf8]/70 bg-[#15202b] px-3 text-[11px] font-semibold text-[#e0f2fe]"
                    >
                      Guardar en biblioteca
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const saved = installCustomNode(assistantResult.pkg);
                        if (saved.ok) {
                          onInsertNodeToGraph(toCustomNodeType(saved.pkg.id));
                          onClose();
                        }
                      }}
                      className="h-8 rounded border border-[#14b8a6]/70 bg-[#132927] px-3 text-[11px] font-semibold text-[#99f6e4]"
                    >
                      Instalar e insertar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
