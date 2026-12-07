const DEFAULT_HOSTED_BACKEND =
  'https://ais-pre-i5e6gmiqx7so76nflqnths-422081608495.asia-southeast1.run.app';

function normalizeOrigin(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getBackendHttpOrigin(): string {
  const configured = import.meta.env.VITE_BACKEND_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return normalizeOrigin(configured);
  }

  const host = window.location.hostname.toLowerCase();
  if (host.endsWith('.github.io') || host.endsWith('.thedev.id')) {
    return DEFAULT_HOSTED_BACKEND;
  }

  return '';
}

export function getApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const origin = getBackendHttpOrigin();
  return origin ? `${origin}${cleanPath}` : cleanPath;
}

export function getWebSocketUrl(): string {
  const origin = getBackendHttpOrigin();
  if (origin) {
    const parsed = new URL(origin);
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${parsed.host}/ws`;
  }
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${window.location.host}/ws`;
}
