import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Code2, Download, Play, Save, ShieldAlert } from 'lucide-react';

interface ApiCompletionItem {
  insertText: string;
  label: string;
  hint: string;
}

const LOOPA_API_COMPLETIONS: ApiCompletionItem[] = [
  { insertText: 'loopa.mesh.createBox(2, 2, 2)', label: 'loopa.mesh.createBox(w, d, h)', hint: 'Crea caja Z-up' },
  { insertText: 'loopa.mesh.createGrid(4, 4, 16, 16)', label: 'loopa.mesh.createGrid(sx, sy, vx, vy)', hint: 'Plano subdividido' },
  { insertText: 'loopa.mesh.createCylinder(1, 2, 16, true)', label: 'loopa.mesh.createCylinder(r, h, seg)', hint: 'Cilindro Z-up' },
  { insertText: 'loopa.mesh.createUVSphere(1, 16, 12)', label: 'loopa.mesh.createUVSphere(r, seg, rings)', hint: 'Esfera paramétrica' },
  { insertText: 'loopa.mesh.clone(inputs.geometry)', label: 'loopa.mesh.clone(mesh)', hint: 'Clona malla entrada' },
  { insertText: 'loopa.mesh.translate(mesh, 0, 0, 1)', label: 'loopa.mesh.translate(mesh, dx, dy, dz)', hint: 'Desplaza malla' },
  { insertText: 'loopa.mesh.rotate(mesh, 0, 0, 45)', label: 'loopa.mesh.rotate(mesh, rx, ry, rz)', hint: 'Rota en grados' },
  { insertText: 'loopa.mesh.scale(mesh, 1, 1, 1)', label: 'loopa.mesh.scale(mesh, sx, sy, sz)', hint: 'Escala malla' },
  { insertText: 'loopa.mesh.merge(parts)', label: 'loopa.mesh.merge(meshes)', hint: 'Une varias mallas' },
  { insertText: 'loopa.math.toNumber(inputs.val ?? params.val, 1)', label: 'loopa.math.toNumber(v, fb)', hint: 'Número seguro' },
  { insertText: 'loopa.noise.value3D(v.x, v.y, v.z)', label: 'loopa.noise.value3D(x, y, z)', hint: 'Ruido [-1, 1]' },
  { insertText: 'loopa.vec3.normalize([0, 0, 1])', label: 'loopa.vec3.normalize(v)', hint: 'Normaliza vector' },
];

type TokenKind = 'comment' | 'string' | 'keyword' | 'api' | 'number' | 'plain';

interface CodeToken {
  text: string;
  kind: TokenKind;
}

const TOKEN_REGEX =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b(?:function|const|let|var|return|if|else|for|while|of|in|true|false|null|undefined|new|break|continue)\b|\b(?:ctx|inputs|params|loopa|evaluate|Math)\b|\b\d+(?:\.\d+)?\b)/g;

const KEYWORD_SET = new Set([
  'function',
  'const',
  'let',
  'var',
  'return',
  'if',
  'else',
  'for',
  'while',
  'of',
  'in',
  'true',
  'false',
  'null',
  'undefined',
  'new',
  'break',
  'continue',
]);

const API_SET = new Set(['ctx', 'inputs', 'params', 'loopa', 'evaluate', 'Math']);

function tokenizeLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  TOKEN_REGEX.lastIndex = 0;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, match.index), kind: 'plain' });
    }
    const word = match[0];
    let kind: TokenKind = 'plain';
    if (word.startsWith('//') || word.startsWith('/*')) {
      kind = 'comment';
    } else if (word.startsWith("'") || word.startsWith('"') || word.startsWith('`')) {
      kind = 'string';
    } else if (KEYWORD_SET.has(word)) {
      kind = 'keyword';
    } else if (API_SET.has(word)) {
      kind = 'api';
    } else if (/^\d/.test(word)) {
      kind = 'number';
    }
    tokens.push({ text: word, kind });
    lastIdx = match.index + word.length;
  }
  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx), kind: 'plain' });
  }
  if (tokens.length === 0) {
    tokens.push({ text: ' ', kind: 'plain' });
  }
  return tokens;
}

function tokenClassName(kind: TokenKind): string {
  switch (kind) {
    case 'comment':
      return 'text-[#64748b] italic';
    case 'string':
      return 'text-[#fde68a]';
    case 'keyword':
      return 'text-[#c084fc] font-medium';
    case 'api':
      return 'text-[#38bdf8] font-medium';
    case 'number':
      return 'text-[#5ecd6e]';
    default:
      return 'text-[#e2e8f0]';
  }
}

interface CustomNodeCodeEditorProps {
  code: string;
  onChange: (nextCode: string) => void;
  validationErrors?: string[];
  validationWarnings?: string[];
  isRunningTest?: boolean;
  onValidate: () => void;
  onRunTest: () => void;
  onSave: () => void;
  onExportPackage: () => void;
}

export const CustomNodeCodeEditor: React.FC<CustomNodeCodeEditorProps> = ({
  code,
  onChange,
  validationErrors = [],
  validationWarnings = [],
  isRunningTest = false,
  onValidate,
  onRunTest,
  onSave,
  onExportPackage,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightPreRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const [autocompleteQuery, setAutocompleteQuery] = useState<string>('');
  const [showApiDrawer, setShowApiDrawer] = useState(false);

  const lines = useMemo(() => code.split('\n'), [code]);
  const tokenizedLines = useMemo(() => lines.map(tokenizeLine), [lines]);

  const matchingCompletions = useMemo(() => {
    const q = autocompleteQuery.trim().toLowerCase();
    if (!q) return LOOPA_API_COMPLETIONS;
    return LOOPA_API_COMPLETIONS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q),
    );
  }, [autocompleteQuery]);

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (highlightPreRef.current) {
      highlightPreRef.current.scrollTop = ta.scrollTop;
      highlightPreRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const handleCursorCheck = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const before = code.slice(0, ta.selectionStart ?? 0);
    const match = before.match(/(loopa\.[a-zA-Z0-9_.]*)$/);
    if (match) {
      setAutocompleteQuery(match[1]);
      setShowApiDrawer(true);
    } else {
      setAutocompleteQuery('');
    }
  };

  const insertAtCursor = (snippet: string) => {
    const ta = textareaRef.current;
    if (!ta) {
      onChange(`${code}\n${snippet}`);
      return;
    }
    const start = ta.selectionStart ?? code.length;
    const end = ta.selectionEnd ?? start;
    // Replace partial `loopa.xxx` token if present before cursor
    const before = code.slice(0, start);
    const partialMatch = before.match(/(loopa\.[a-zA-Z0-9_.]*)$/);
    const replaceStart = partialMatch ? start - partialMatch[1].length : start;
    const nextCode = code.slice(0, replaceStart) + snippet + code.slice(end);
    onChange(nextCode);
    setAutocompleteQuery('');
    requestAnimationFrame(() => {
      ta.focus();
      const nextPos = replaceStart + snippet.length;
      ta.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const ta = event.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = code.slice(0, start) + '  ' + code.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        ta.setSelectionRange(start + 2, start + 2);
      });
    }
  };

  const hasErrors = validationErrors.length > 0;

  return (
    <div
      data-testid="custom-node-code-editor"
      className="flex h-full min-h-[260px] flex-col overflow-hidden rounded-lg border border-[#2b303c] bg-[#0f1217]"
    >
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252a35] bg-[#161920] px-2.5 py-1.5">
        <div className="flex items-center gap-2">
          <Code2 aria-hidden="true" className="h-3.5 w-3.5 text-[#38bdf8]" />
          <span className="text-[11px] font-semibold text-[#e2e8f0]">
            Editor de Evaluación JS
          </span>
          <span className="text-[10px] text-[#64748b]">
            {lines.length} líneas · Sandbox aislado
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowApiDrawer((v) => !v)}
            className={`h-7 rounded border px-2 text-[10px] font-medium transition-colors ${
              showApiDrawer
                ? 'border-[#38bdf8] bg-[#172536] text-[#e0f2fe]'
                : 'border-[#2f3440] bg-[#181b22] text-[#cbd5e1] hover:border-[#38bdf8]'
            }`}
          >
            API LOOPA
          </button>
          <button
            type="button"
            data-testid="custom-node-validate-btn"
            onClick={onValidate}
            className="flex h-7 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] font-medium text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
          >
            <CheckCircle2 className="h-3 w-3 text-[#38bdf8]" />
            Validar
          </button>
          <button
            type="button"
            data-testid="custom-node-run-test-btn"
            disabled={isRunningTest}
            onClick={onRunTest}
            className="flex h-7 items-center gap-1 rounded border border-[#5ecd6e]/60 bg-[#14281b] px-2.5 text-[10px] font-semibold text-[#bbf7d0] hover:border-[#5ecd6e] hover:bg-[#1a3624] disabled:opacity-50"
          >
            <Play className="h-3 w-3 text-[#5ecd6e]" />
            {isRunningTest ? 'Probando…' : 'Ejecutar prueba'}
          </button>
          <button
            type="button"
            data-testid="custom-node-save-btn"
            onClick={onSave}
            className="flex h-7 items-center gap-1 rounded border border-[#38bdf8]/70 bg-[#15202b] px-2.5 text-[10px] font-semibold text-[#e0f2fe] hover:border-[#38bdf8] hover:bg-[#1e2f40]"
          >
            <Save className="h-3 w-3 text-[#38bdf8]" />
            Guardar
          </button>
          <button
            type="button"
            data-testid="custom-node-export-btn"
            onClick={onExportPackage}
            className="flex h-7 items-center gap-1 rounded border border-[#2f3440] bg-[#181b22] px-2 text-[10px] font-medium text-[#cbd5e1] hover:border-[#38bdf8] hover:text-white"
          >
            <Download className="h-3 w-3 text-[#94a3b8]" />
            Exportar
          </button>
        </div>
      </div>

      {/* Autocomplete / API Snippet Strip */}
      {showApiDrawer && (
        <div
          data-testid="custom-node-api-autocomplete"
          className="flex max-h-28 flex-wrap items-center gap-1 overflow-y-auto border-b border-[#252a35] bg-[#131720] px-2.5 py-1.5"
        >
          {matchingCompletions.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => insertAtCursor(item.insertText)}
              title={item.hint}
              className="rounded border border-[#2b3444] bg-[#191e28] px-1.5 py-0.5 font-mono text-[10px] text-[#7dd3fc] hover:border-[#38bdf8] hover:bg-[#1f2937]"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Editor Surface */}
      <div className="relative flex min-h-[210px] flex-1 overflow-hidden font-mono text-[11px] leading-[19px]">
        {/* Line Numbers Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-10 shrink-0 select-none overflow-hidden border-r border-[#212631] bg-[#12151c] py-2 pr-2 text-right text-[10px] leading-[19px] text-[#64748b]"
        >
          {lines.map((_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>

        {/* Synchronized Highlight Layer + Editable Textarea */}
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <pre
            ref={highlightPreRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-2 font-mono text-[11px] leading-[19px]"
          >
            {tokenizedLines.map((lineTokens, lineIdx) => (
              <div key={lineIdx}>
                {lineTokens.map((tok, tokIdx) => (
                  <span key={tokIdx} className={tokenClassName(tok.kind)}>
                    {tok.text}
                  </span>
                ))}
              </div>
            ))}
          </pre>

          <textarea
            ref={textareaRef}
            aria-label="Código JavaScript del nodo personalizado"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={code}
            onChange={(e) => {
              onChange(e.target.value);
              handleCursorCheck();
            }}
            onScroll={syncScroll}
            onKeyDown={handleKeyDown}
            onKeyUp={handleCursorCheck}
            onClick={handleCursorCheck}
            className="relative z-10 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-2 font-mono text-[11px] leading-[19px] text-transparent caret-[#38bdf8] outline-none selection:bg-[#38bdf8]/25"
          />
        </div>
      </div>

      {/* Validation Footer */}
      {(hasErrors || validationWarnings.length > 0) && (
        <div
          data-testid="custom-node-validation-panel"
          className={`max-h-24 space-y-1 overflow-y-auto border-t px-2.5 py-1.5 text-[10px] ${
            hasErrors
              ? 'border-[#f87171]/35 bg-[#2d181c] text-[#fecaca]'
              : 'border-[#f59e0b]/35 bg-[#292114] text-[#fde68a]'
          }`}
        >
          {validationErrors.map((err, idx) => (
            <div key={`err-${idx}`} className="flex items-start gap-1.5">
              <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-[#f87171]" />
              <span>{err}</span>
            </div>
          ))}
          {validationWarnings.map((warn, idx) => (
            <div key={`warn-${idx}`} className="flex items-start gap-1.5 text-[#fde68a]">
              <span>• {warn}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
