import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock('./bridgeClient', () => ({
  CompanionBridgeClient: class {
    connect(...args: unknown[]) {
      mocks.connect(...args);
    }

    disconnect() {}

    sendCommand() {}
  },
  loadSavedCompanionCredentials: () => null,
  resolvePairingInput: vi.fn(),
}));

import CompanionApp from './CompanionApp';

describe('CompanionApp automatic connection', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/companion');
    mocks.connect.mockClear();
  });

  it('shows a connecting state instead of asking the joined device to pair again', async () => {
    window.history.replaceState(
      {},
      '',
      '/companion?session=host-session&token=one-time-token&host=LOOPA+Principal',
    );

    render(<CompanionApp />);

    expect(await screen.findByTestId('companion-connecting-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('companion-pairing-screen')).not.toBeInTheDocument();
    expect(screen.getByText('Conectando con LOOPA Principal…')).toBeInTheDocument();
    expect(mocks.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'host-session',
        token: 'one-time-token',
      }),
    );
  });
});
