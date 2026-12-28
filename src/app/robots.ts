import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/login',
          '/signup',
          '/privacy-policy',
          '/terms-of-service',
          '/community-guidelines',
          '/content-moderation-policy',
          '/child-safety',
          '/data-deletion-policy',
          '/cookies-and-device-storage',
          '/grievance-policy',
        ],
        // Signed-in areas render per-user data and have no value in search results.
        disallow: ['/admin', '/api/', '/messages', '/notifications', '/settings', '/saved', '/profile/'],
      },
    ],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
