import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractPostMediaPath,
  getCachedSignedPostMediaUrl,
  setCachedSignedPostMediaUrl,
  clearSignedPostMediaCache,
} from '../../src/lib/postMediaUrl.ts';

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

test('signed URL cache returns valid entries and expires before TTL', () => {
  clearSignedPostMediaCache();
  const now = 1_000_000;
  setCachedSignedPostMediaUrl('posts/u1/p1/a.jpg', 'https://signed.example/a.jpg', 3600, now);

  assert.equal(getCachedSignedPostMediaUrl('posts/u1/p1/a.jpg', now + 60_000), 'https://signed.example/a.jpg');
  // Within 5-minute refresh buffer before 3600s expiry
  assert.equal(getCachedSignedPostMediaUrl('posts/u1/p1/a.jpg', now + 3400 * 1000), null);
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
