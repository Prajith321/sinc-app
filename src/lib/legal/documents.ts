export interface LegalDocumentMeta {
  slug: string;
  title: string;
  shortTitle: string;
  category: 'Core Policies' | 'Safety & Community' | 'Data & Technical' | 'Contact & Redressal';
  description: string;
  updated: string;
  href: string;
}

export const LEGAL_LAST_UPDATED = '28 December 2026';

export const LEGAL_DOCUMENTS: LegalDocumentMeta[] = [
  {
    slug: 'privacy',
    title: 'Privacy Policy',
    shortTitle: 'Privacy Policy',
    category: 'Core Policies',
    description: 'What personal data SINC collects, how it is used, who can see it, and your privacy rights.',
    updated: LEGAL_LAST_UPDATED,
    href: '/privacy-policy',
  },
  {
    slug: 'terms',
    title: 'Terms of Service',
    shortTitle: 'Terms of Service',
    category: 'Core Policies',
    description: 'Eligibility, account responsibilities, content licensing, acceptable use, intellectual property, and liability.',
    updated: LEGAL_LAST_UPDATED,
    href: '/terms-of-service',
  },
  {
    slug: 'community-guidelines',
    title: 'Community Guidelines',
    shortTitle: 'Community Guidelines',
    category: 'Safety & Community',
    description: 'Standards for respectful professional interaction and prohibited content or behaviour on SINC.',
    updated: LEGAL_LAST_UPDATED,
    href: '/community-guidelines',
  },
  {
    slug: 'moderation',
    title: 'Content Moderation, Reporting & Appeals',
    shortTitle: 'Moderation & Appeals',
    category: 'Safety & Community',
    description: 'How reporting, blocking, content filtering, enforcement, and appeals work on SINC.',
    updated: LEGAL_LAST_UPDATED,
    href: '/content-moderation-policy',
  },
  {
    slug: 'child-safety',
    title: 'Child Safety Standards',
    shortTitle: 'Child Safety Standards',
    category: 'Safety & Community',
    description: 'Zero-tolerance standards against child sexual abuse and exploitation (CSAE/CSAM) and how to report.',
    updated: LEGAL_LAST_UPDATED,
    href: '/child-safety',
  },
  {
    slug: 'data-deletion',
    title: 'Data Deletion & Retention Policy',
    shortTitle: 'Data Deletion & Retention',
    category: 'Data & Technical',
    description: 'How self-service account deletion works, what is removed immediately, and what records are retained.',
    updated: LEGAL_LAST_UPDATED,
    href: '/data-deletion-policy',
  },
  {
    slug: 'device-storage',
    title: 'Cookies & Device Storage Notice',
    shortTitle: 'Device Storage',
    category: 'Data & Technical',
    description: 'How SINC uses localStorage, sessionStorage, and mobile secure storage instead of advertising cookies.',
    updated: LEGAL_LAST_UPDATED,
    href: '/cookies-and-device-storage',
  },
  {
    slug: 'grievance',
    title: 'Grievance Redressal & Contact',
    shortTitle: 'Grievance & Contact',
    category: 'Contact & Redressal',
    description: 'How to contact SINC or submit a formal grievance under applicable Indian law.',
    updated: LEGAL_LAST_UPDATED,
    href: '/grievance-policy',
  },
];

export const LEGAL_CATEGORIES: LegalDocumentMeta['category'][] = [
  'Core Policies',
  'Safety & Community',
  'Data & Technical',
  'Contact & Redressal',
];
