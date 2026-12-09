import { useEffect, useState } from 'react';
import { Check, Copy, Link2, LoaderCircle, RefreshCw, X } from 'lucide-react';
import type { ProjectData } from '../core/project/types';
import {
  createProjectSyncSession,
  joinProjectSyncSession,
  loadProjectSyncCredentials,
  ProjectSyncCredentials,
  rotateProjectSyncJoinCode,
  saveProjectSyncCredentials,
} from '../cloud-sync/client';

interface ProjectSyncModalProps {
  project: ProjectData;
  onClose: () => void;
  onSessionReady: (credentials: ProjectSyncCredentials) => void;
  onJoinProject: (project: ProjectData) => Promise<ProjectData | null>;
}

function getDeviceName(): string {
  const platform =
    typeof navigator !== 'undefined' && navigator.userAgent
      ? navigator.userAgent.includes('iPad')
        ? 'iPad'
        : navigator.userAgent.includes('Android')
          ? 'Android'
          : navigator.userAgent.includes('iPhone')
            ? 'iPhone'
            : 'Equipo'
      : 'Dispositivo';
  return `LOOPA · ${platform}`;
}

export function ProjectSyncModal({
  project,
  onClose,
  onSessionReady,
  onJoinProject,
}: ProjectSyncModalProps) {
  const [credentials, setCredentials] = useState<ProjectSyncCredentials | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setCredentials(loadProjectSyncCredentials(project.id));
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'No se pudieron leer los datos de sincronización.',
      );
    }
  }, [project.id]);

  const persistSession = (next: ProjectSyncCredentials) => {
    saveProjectSyncCredentials(next);
    setCredentials(next);
    onSessionReady(next);
  };

  const createSession = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await createProjectSyncSession(project, getDeviceName());
      persistSession(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo crear la sesión.');
    } finally {
      setBusy(false);
    }
  };

  const joinSession = async () => {
    setBusy(true);
    setError(null);
    try {
      const joined = await joinProjectSyncSession(joinCodeInput, getDeviceName());
      const imported = await onJoinProject(joined.snapshot.project);
      if (!imported) {
        throw new Error('No se pudo guardar el proyecto compartido en este dispositivo.');
      }
      const next: ProjectSyncCredentials = {
        ...joined.credentials,
        localProjectId: imported.id,
        joinCode: joinCodeInput.trim().toUpperCase(),
        revision: joined.snapshot.revision,
      };
      persistSession(next);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo unir al proyecto.');
    } finally {
      setBusy(false);
    }
  };

  const rotateCode = async () => {
    if (!credentials) return;
    setBusy(true);
    setError(null);
    try {
      const result = await rotateProjectSyncJoinCode(credentials);
      const next = {
        ...credentials,
        joinCode: result.joinCode,
        joinCodeExpiresAt: result.joinCodeExpiresAt,
      };
      persistSession(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo renovar el código.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!credentials?.joinCode) return;
    try {
      await navigator.clipboard.writeText(credentials.joinCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? `No se pudo copiar el código: ${reason.message}`
          : 'No se pudo copiar el código; selecciónalo y cópialo manualmente.',
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-sync-title"
      onClick={onClose}
    >
      <section
        className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">
              <Link2 className="h-3.5 w-3.5" /> Sincronización de proyecto
            </div>
            <h2 id="project-sync-title" className="text-base font-bold">
              {project.name}
            </h2>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={onClose}
            aria-label="Cerrar sincronización"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Vincula otro dispositivo con un código temporal. Solo un dispositivo podrá editar a la vez;
          los demás recibirán los cambios.
        </p>

        {credentials?.joinCode ? (
          <div className="mt-5 rounded-xl border border-border bg-background p-4">
            <p className="text-[11px] font-medium text-muted-foreground">Código para vincular otro dispositivo</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 select-all rounded-lg bg-surface-raised px-3 py-2 text-center text-lg font-bold tracking-[0.2em] text-foreground">
                {credentials.joinCode}
              </code>
              <button
                type="button"
                onClick={() => void copyCode()}
                className="rounded-lg border border-border p-2.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label="Copiar código"
              >
                {copied ? <Check className="h-4 w-4 text-primary" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            {credentials.joinCodeExpiresAt && (
              <p className="mt-2 text-[10px] text-muted-foreground">
                Vence: {new Date(credentials.joinCodeExpiresAt).toLocaleString()}
              </p>
            )}
            {credentials.ownerToken && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void rotateCode()}
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                Generar código nuevo
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void createSession()}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            Crear código de sincronización
          </button>
        )}

        <div className="my-5 flex items-center gap-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          Unirse desde otro dispositivo
          <span className="h-px flex-1 bg-border" />
        </div>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void joinSession();
          }}
        >
          <input
            value={joinCodeInput}
            onChange={(event) => setJoinCodeInput(event.target.value.toUpperCase())}
            placeholder="Código de 8 caracteres"
            aria-label="Código de sincronización"
            maxLength={9}
            className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold tracking-widest outline-none focus:border-primary"
          />
          <button
            type="submit"
            disabled={busy || joinCodeInput.replace('-', '').length !== 8}
            className="rounded-xl border border-border bg-surface-raised px-3.5 py-2 text-xs font-bold text-foreground hover:bg-accent disabled:opacity-50"
          >
            {busy ? 'Conectando…' : 'Unirse'}
          </button>
        </form>

        <p className="mt-4 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[10px] leading-relaxed text-warning">
          La última revisión sincronizada se conserva en el servidor. Mantén también una copia local
          de seguridad; sin conexión, la edición compartida se pausa hasta reconectar.
        </p>

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
