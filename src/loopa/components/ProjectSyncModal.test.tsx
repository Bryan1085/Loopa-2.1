import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProjectFromTemplate } from '../core/project/hierarchy';
import {
  createProjectSyncSession,
  joinProjectCompanion,
  loadProjectSyncCredentials,
  saveProjectSyncCredentials,
} from '../cloud-sync/client';
import { buildCompanionConnectUrl, ProjectSyncModal } from './ProjectSyncModal';

vi.mock('../cloud-sync/client', () => ({
  createProjectSyncSession: vi.fn(),
  joinProjectCompanion: vi.fn(),
  linkProjectSyncCompanion: vi.fn(),
  loadProjectSyncCredentials: vi.fn(),
  rotateProjectSyncJoinCode: vi.fn(),
  saveProjectSyncCredentials: vi.fn(),
}));

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,qr') },
}));

describe('ProjectSyncModal', () => {
  const project = createProjectFromTemplate({ name: 'Proyecto de prueba', templateId: 'empty' });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadProjectSyncCredentials).mockReturnValue(null);
  });

  it('creates a six-character QR and code on the primary device', async () => {
    vi.mocked(createProjectSyncSession).mockResolvedValue({
      sessionId: 'session-1',
      deviceId: 'device-1',
      deviceToken: 'device-token',
      ownerToken: 'owner-token',
      localProjectId: project.id,
      joinCode: 'ABCD23',
      joinCodeExpiresAt: Date.now() + 60_000,
      revision: 1,
    });
    const onSessionReady = vi.fn();
    const onEnsureCompanionPairing = vi.fn().mockResolvedValue({
      sessionId: 'companion-session',
      hostSecret: 'host-secret',
      hostName: 'LOOPA Principal',
      token: 'companion-token',
      shortCode: 'XY9ABC',
      expiresAt: Date.now() + 60_000,
      pairingUrl: 'https://loopa.test/companion',
      qrDataUrl: null,
    });

    render(
      <ProjectSyncModal
        mode="host"
        project={project}
        onClose={vi.fn()}
        onSessionReady={onSessionReady}
        onEnsureCompanionPairing={onEnsureCompanionPairing}
      />,
    );

    expect(await screen.findByText('ABCD23')).toBeInTheDocument();
    expect(onEnsureCompanionPairing).toHaveBeenCalled();
    expect(createProjectSyncSession).toHaveBeenCalledWith(
      project,
      expect.any(String),
      expect.objectContaining({ sessionId: 'companion-session' }),
    );
    expect(
      await screen.findByRole('img', { name: 'Código QR para sincronizar este proyecto' }),
    ).toHaveAttribute('src', 'data:image/png;base64,qr');
    expect(onSessionReady).toHaveBeenCalledWith(
      expect.objectContaining({ joinCode: 'ABCD23' }),
    );
  });

  it('joins Companion from the gallery with a typed six-character code', async () => {
    vi.mocked(joinProjectCompanion).mockResolvedValue({
      sessionId: 'companion-session',
      token: 'one-time-token',
      hostName: 'LOOPA Principal',
    });
    const onClose = vi.fn();

    render(
      <ProjectSyncModal
        mode="join"
        project={project}
        onClose={onClose}
        onSessionReady={vi.fn()}
        onEnsureCompanionPairing={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Código de sincronización de 6 caracteres'), {
      target: { value: 'abcd23' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sincronizar' }));

    await waitFor(() => {
      expect(joinProjectCompanion).toHaveBeenCalledWith('ABCD23');
    });
    expect(saveProjectSyncCredentials).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('builds a direct Companion URL from the server-issued one-time token', () => {
    expect(
      buildCompanionConnectUrl({
        sessionId: 'companion-session',
        token: 'one-time-token',
        hostName: 'LOOPA Principal',
      }),
    ).toBe(
      '/companion?session=companion-session&token=one-time-token&host=LOOPA+Principal',
    );
  });
});
