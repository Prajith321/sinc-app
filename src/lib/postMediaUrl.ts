/**
 * Helpers for resolving `post-media` storage paths and caching signed URLs.
 * Supports both plain storage paths (`posts/<userId>/<postId>/<file>`) and
 * legacy Supabase public URLs (`/storage/v1/object/public/post-media/...`).
 */

const PUBLIC_BUCKET_MARKER = '/storage/v1/object/public/post-media/';
const SIGNED_URL_TTL_SECONDS = 3600;
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before expiry

interface CachedSignedUrl {
  signedUrl: string;
  expiresAt: number;
}

const signedUrlCache = new Map<string, CachedSignedUrl>();

export function extractPostMediaPath(url?: string | null): string | null {
  if (!url || typeof url !== 'string' || url === '[object Object]') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }

  const markerIdx = trimmed.indexOf(PUBLIC_BUCKET_MARKER);
  if (markerIdx !== -1) {
    const afterMarker = trimmed.slice(markerIdx + PUBLIC_BUCKET_MARKER.length).split('?')[0];
    return afterMarker ? afterMarker.replace(/^\/+/, '') : null;
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return null;
  }

  return trimmed.replace(/^\/?(post-media\/)?/, '') || null;
}

export function getCachedSignedPostMediaUrl(path: string, now = Date.now()): string | null {
  const entry = signedUrlCache.get(path);
  if (!entry) return null;
  if (now >= entry.expiresAt - REFRESH_BUFFER_MS) {
    signedUrlCache.delete(path);
    return null;
  }
  return entry.signedUrl;
}

export function setCachedSignedPostMediaUrl(
  path: string,
  signedUrl: string,
  ttlSeconds = SIGNED_URL_TTL_SECONDS,
  now = Date.now()
): void {
  signedUrlCache.set(path, {
    signedUrl,
    expiresAt: now + ttlSeconds * 1000,
  });
}

export function clearSignedPostMediaCache(): void {
  signedUrlCache.clear();
}

export { SIGNED_URL_TTL_SECONDS };
