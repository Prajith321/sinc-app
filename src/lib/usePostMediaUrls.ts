import { useQueries } from '@tanstack/react-query';
import { extractPostMediaPath, POST_MEDIA_URL_SECONDS, postMediaSigner } from '@sinc/shared';
import { supabase } from './supabase';

const sign = postMediaSigner(supabase);
/** A little less than the address lives, so none is handed out that is about to stop working. */
const FRESH_MS = (POST_MEDIA_URL_SECONDS - 300) * 1000;

/**
 * Addresses to show the given media under: undefined while one is being fetched, '' when it cannot be shown.
 * They are kept with the other loaded data, which is cleared when another member signs in.
 */
export function usePostMediaUrls(media: (string | null | undefined)[]) {
  const paths = [...new Set(media.map(extractPostMediaPath).filter((p): p is string => !!p))];
  const results = useQueries({
    queries: paths.map((path) => ({ queryKey: ['post-media', path], queryFn: () => sign(path), staleTime: FRESH_MS, gcTime: FRESH_MS }))
  });

  const resolve = (url?: string | null): string | undefined => {
    const path = extractPostMediaPath(url);
    if (!path) return url && /^(https?:|data:|blob:)/.test(url.trim()) ? url.trim() : '';
    const found = results[paths.indexOf(path)];
    return found.isPending ? undefined : found.data ?? '';
  };

  /** For a file that failed to load: true when its address had run out and a new one is on its way. */
  const renew = (url?: string | null): boolean => {
    const found = results[paths.indexOf(extractPostMediaPath(url) ?? '')];
    // Its age, not isStale: nothing draws the page again when an address gets old, so that flag is out of date here.
    if (!found || Date.now() - found.dataUpdatedAt < FRESH_MS) return false;
    void found.refetch();
    return true;
  };

  return { resolve, renew };
}
