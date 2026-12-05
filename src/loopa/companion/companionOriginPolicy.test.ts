import { describe, expect, it } from 'vitest';
import { getConfiguredCompanionOrigins } from './companionOriginPolicy';

describe('Companion origin policy', () => {
  it('parses the comma-separated allowed origins', () => {
    expect(
      getConfiguredCompanionOrigins(
        'https://loopa-2-3.vercel.app, https://preview.example.com',
      ),
    ).toEqual(
      new Set([
        'https://loopa-2-3.vercel.app',
        'https://preview.example.com',
      ]),
    );
  });

  it('rejects origin values that include a path or use an unsupported protocol', () => {
    expect(() =>
      getConfiguredCompanionOrigins('https://loopa-2-3.vercel.app/companion'),
    ).toThrow('Origen Companion inválido');
    expect(() =>
      getConfiguredCompanionOrigins('ftp://loopa-2-3.vercel.app'),
    ).toThrow('Origen Companion inválido');
  });
});
