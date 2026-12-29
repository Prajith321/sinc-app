import React from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { BRAND } from '@sinc/shared';
import type { DomainIcon } from '@sinc/shared';
import BrandLogo from './brand/BrandLogo';
import DomainGlyph from './common/DomainGlyph';

interface AuthLayoutProps {
  /** Large line on the left, above the picture. */
  headline: string;
  /** Decorative picture under the headline. Not shown, or downloaded, on phones. */
  picture: React.ReactNode;
  title: string;
  intro?: React.ReactNode;
  /** Shows a back arrow above the title. */
  onBack?: () => void;
  children: React.ReactNode;
}

/** Shared by sign-in, sign-up, password reset and the terms step: a story on the left, the form on the right. */
export default function AuthLayout({ headline, picture, title, intro, onBack, children }: AuthLayoutProps) {
  return (
    <div className="login-page">
      <section className="login-story" aria-label={`About ${BRAND.name}`}>
        <BrandLogo size={44} variant="lockup" />
        <p className="login-headline">{headline}</p>
        {/* Decorative: the photos are generated, not SINC members. */}
        <div className="login-collage" aria-hidden="true">
          <div className="login-photos">{picture}</div>
        </div>
      </section>

      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-form-area">
          {onBack && (
            <button type="button" className="login-back" onClick={onBack} aria-label="Back to sign in">
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
          )}
          <h1 className="login-title" id="login-title">{title}</h1>
          {intro && <p className="login-intro">{intro}</p>}
          {children}
        </div>
        <nav className="login-legal" aria-label="Legal">
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/child-safety">Child safety</Link>
        </nav>
      </section>
    </div>
  );
}

interface AuthPhotoProps {
  name: string;
  size: [width: number, height: number];
  place: 'left' | 'right' | 'front' | 'wide';
  domain?: { icon: DomainIcon; label: string };
  message?: string;
}

export function AuthPhoto({ name, size: [width, height], place, domain, message }: AuthPhotoProps) {
  return (
    <figure className={`login-photo login-photo--${place}`}>
      <img src={`/images/login/${name}.webp`} alt="" width={width} height={height} loading="lazy" decoding="sync" draggable={false} />
      {domain && <span className="login-chip"><DomainGlyph iconType={domain.icon} />{domain.label}</span>}
      {message && <span className="login-message">{message}</span>}
    </figure>
  );
}
