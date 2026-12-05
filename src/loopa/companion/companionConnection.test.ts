import { describe, expect, it } from 'vitest';
import {
  getCompanionApiUrl,
  getCompanionServerOrigin,
  getCompanionWebSocketUrl,
} from './companionConnection';

describe('Companion server connection settings', () => {
  it('uses the configured remote server for API and WebSocket traffic', () => {
    const serverUrl = 'https://loopa-companion.onrender.com/';

    expect(getCompanionServerOrigin(serverUrl, 'https://loopa-2-3.vercel.app'))
      .toBe('https://loopa-companion.onrender.com');
    expect(
      getCompanionApiUrl(
        '/pairing',
        serverUrl,
        'https://loopa-2-3.vercel.app',
      ),
    ).toBe('https://loopa-companion.onrender.com/api/companion/pairing');
    expect(
      getCompanionWebSocketUrl(
        serverUrl,
        'https://loopa-2-3.vercel.app',
      ),
    ).toBe('wss://loopa-companion.onrender.com/ws/companion');
  });

  it('keeps same-origin development behavior when no server is configured', () => {
    expect(getCompanionServerOrigin(undefined, 'http://localhost:3000')).toBe(
      'http://localhost:3000',
    );
    expect(
      getCompanionWebSocketUrl(undefined, 'http://localhost:3000'),
    ).toBe('ws://localhost:3000/ws/companion');
  });

  it('rejects unsupported server protocols', () => {
    expect(() => getCompanionServerOrigin('ftp://example.com')).toThrow(
      'VITE_COMPANION_SERVER_URL debe usar HTTP o HTTPS.',
    );
  });
});
