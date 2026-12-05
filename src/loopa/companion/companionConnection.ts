const LOCAL_COMPANION_ORIGIN = 'http://localhost:3000';

export function getCompanionServerOrigin(
  configuredBaseUrl = import.meta.env.VITE_COMPANION_SERVER_URL,
  currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : undefined,
): string {
  const candidate =
    configuredBaseUrl?.trim() || currentOrigin || LOCAL_COMPANION_ORIGIN;
  const url = new URL(candidate);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('VITE_COMPANION_SERVER_URL debe usar HTTP o HTTPS.');
  }
  return url.origin;
}

export function getCompanionApiUrl(
  path: string,
  configuredBaseUrl = import.meta.env.VITE_COMPANION_SERVER_URL,
  currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : undefined,
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getCompanionServerOrigin(configuredBaseUrl, currentOrigin)}/api/companion${normalizedPath}`;
}

export function getCompanionWebSocketUrl(
  configuredBaseUrl = import.meta.env.VITE_COMPANION_SERVER_URL,
  currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : undefined,
): string {
  const url = new URL(
    getCompanionServerOrigin(configuredBaseUrl, currentOrigin),
  );
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws/companion';
  return url.toString();
}
