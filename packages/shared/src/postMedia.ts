import type { SupabaseClient } from '@supabase/supabase-js';
import { batchLoader } from './batch';

/**
 * Pictures and videos of posts live in a private bucket as posts/<author>/<post>/<file>. The database keeps
 * that path; whoever may see the post now gets an address that works for an hour.
 */
export const POST_MEDIA_BUCKET = 'post-media';
export const POST_MEDIA_URL_SECONDS = 60 * 60;

/** The path of an uploaded file, also from the permanent addresses that older posts hold. Null for anything else. */
export function extractPostMediaPath(url?: string | null): string | null {
  const v = typeof url === 'string' ? url.trim() : '';
  const stored = v.match(/^(?:https?:\/\/[^/]+\/storage\/v1\/object\/(?:public|sign|authenticated)\/|\/?)post-media\/(posts\/[^?#]+)/);
  if (stored) {
    try {
      return decodeURIComponent(stored[1]);
    } catch {
      return stored[1];
    }
  }
  return v.startsWith('posts/') ? v : null;
}

/** Signs paths; those asked for within a moment go in one request. Null when the member may not see the file. */
export function postMediaSigner(supabase: SupabaseClient<any, any, any>): (path: string) => Promise<string | null> {
  return batchLoader<string>(async (paths) => {
    const { data, error } = await supabase.storage.from(POST_MEDIA_BUCKET).createSignedUrls(paths, POST_MEDIA_URL_SECONDS);
    if (error) throw error;
    return new Map(data.flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl] as [string, string]] : [])));
  }, { accepts: () => true });
}
