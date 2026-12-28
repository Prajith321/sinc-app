import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const now = new Date();
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: 'daily', priority: 1 },
    { url: `${base}/login`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${base}/signup`, lastModified: now, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${base}/domains`, lastModified: now, changeFrequency: 'weekly', priority: 0.5 },
    { url: `${base}/privacy-policy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/terms-of-service`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/community-guidelines`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/content-moderation-policy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/child-safety`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/data-deletion-policy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/cookies-and-device-storage`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/grievance-policy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
