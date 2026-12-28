import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The shared code leaves out ".ts" in its imports, which Node does not add by itself.
registerHooks({ resolve: (name, context, next) => next(/^\.\.?\/.*[^s]$/.test(name) && !/\.[a-z]+$/.test(name) ? `${name}.ts` : name, context) });
const { extractPostMediaPath, postMediaSigner } = await import('../../packages/shared/src/postMedia.ts');

test('extractPostMediaPath extracts storage path from plain path and legacy public URLs', () => {
  assert.equal(
    extractPostMediaPath('posts/user-1/post-1/photo.jpg'),
    'posts/user-1/post-1/photo.jpg'
  );
  assert.equal(
    extractPostMediaPath('post-media/posts/user-1/post-1/photo.jpg'),
    'posts/user-1/post-1/photo.jpg'
  );
  assert.equal(
    extractPostMediaPath(
      'https://example.supabase.co/storage/v1/object/public/post-media/posts/user-1/post-1/photo.jpg?t=123'
    ),
    'posts/user-1/post-1/photo.jpg'
  );
  assert.equal(extractPostMediaPath('https://cdn.example.com/image.jpg'), null);
  assert.equal(extractPostMediaPath('data:image/png;base64,abc'), null);
  assert.equal(extractPostMediaPath('blob:http://localhost:3000/123'), null);
  assert.equal(extractPostMediaPath(''), null);
  assert.equal(extractPostMediaPath(null), null);
});

test('a signed address leads back to the same path, and anything outside the bucket is left alone', () => {
  assert.equal(extractPostMediaPath('https://x.supabase.co/storage/v1/object/sign/post-media/posts/u/p/a%20b.jpg?token=t'), 'posts/u/p/a b.jpg');
  assert.equal(extractPostMediaPath('https://evil.example/post-media/posts/u/p/a.jpg'), null);
  assert.equal(extractPostMediaPath('javascript:alert(1)'), null);
});

test('files on one screen are signed together, for an hour, and one the member may not see gives null', async () => {
  const calls = [];
  const sign = postMediaSigner({ storage: { from: (bucket) => ({ createSignedUrls: async (paths, seconds) => {
    calls.push({ bucket, paths, seconds });
    return { data: paths.map((path) => (path.includes('hidden') ? { path: null, signedUrl: '', error: 'Either the object does not exist or you do not have access to it' } : { path, signedUrl: `https://signed/${path}` })), error: null };
  } }) } });
  const [a, b, hidden] = await Promise.all([sign('posts/u/p/a.jpg'), sign('posts/u/p/b.jpg'), sign('posts/u/p/hidden.jpg')]);
  assert.deepEqual([a, b, hidden], ['https://signed/posts/u/p/a.jpg', 'https://signed/posts/u/p/b.jpg', null]);
  assert.deepEqual(calls, [{ bucket: 'post-media', paths: ['posts/u/p/a.jpg', 'posts/u/p/b.jpg', 'posts/u/p/hidden.jpg'], seconds: 3600 }]);
});

test('post-media migration enforces private bucket and can_view_post RLS', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261229000000_post_media_private.sql'),
    'utf8'
  );
  assert.match(sql, /SET\s+public\s*=\s*false/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.can_view_post_media/i);
  assert.match(sql, /SECURITY DEFINER/i);
  assert.match(sql, /public\.can_view_post\(/i);
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.can_view_post_media\(text\) FROM PUBLIC, anon/i);
  assert.match(sql, /CREATE POLICY post_media_select_visibility ON storage\.objects/i);
});
