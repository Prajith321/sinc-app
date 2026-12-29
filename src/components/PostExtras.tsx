import React from 'react';
import { Link as LinkIcon } from 'lucide-react';

/** The link and the code a post carries besides its text and pictures. */
export default function PostExtras({ post }: { post: { link_url?: string | null; code_snippet?: string | null; code_language?: string | null } }) {
  return (
    <>
      {post.link_url && (
        <div className="post-attached-link-box">
          <LinkIcon size={14} aria-hidden="true" />
          <a href={post.link_url} target="_blank" rel="noopener noreferrer nofollow">{post.link_url}</a>
        </div>
      )}
      {post.code_snippet && (
        <div className="post-code-block">
          <div className="code-block-header"><span>{post.code_language || 'code'}</span></div>
          <pre tabIndex={0}><code>{post.code_snippet}</code></pre>
        </div>
      )}
    </>
  );
}
