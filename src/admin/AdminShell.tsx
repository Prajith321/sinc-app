'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { History, LogOut, Moon, Sun, UsersRound, type LucideIcon } from 'lucide-react';
import BrandLogo from '@/components/brand/BrandLogo';
import { useTheme } from '@/context/ThemeContext';
import { useAdmin } from './context';
import { Person } from './ui';
import { ROLE_NAME } from './words';

const SECTIONS: { href: string; label: string; short?: string; icon: LucideIcon; needs: string }[] = [
  { href: '/admin/team', label: 'Team', icon: UsersRound, needs: 'view_team' },
  { href: '/admin/activity', label: 'Activity log', short: 'Activity', icon: History, needs: 'view_log' },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { me, can, signOut } = useAdmin();
  const { effectiveTheme, setTheme } = useTheme();
  const pathname = usePathname();
  const [leaving, setLeaving] = useState(false);
  const sections = SECTIONS.filter((s) => can(s.needs));
  const isCurrent = (href: string) => (href === '/admin' ? pathname === href : pathname.startsWith(href));
  const nextTheme = effectiveTheme === 'dark' ? 'light' : 'dark';

  return (
    <div className="adm">
      <div className="adm-side">
        <Link href="/admin" className="adm-brand" aria-label="SINC admin, first page">
          <BrandLogo size="sm" variant="lockup" alt="" />
          <span>Admin</span>
        </Link>
        <nav className="adm-nav" aria-label="Sections">
          {sections.map(({ href, label, short, icon: Icon }) => (
            <Link key={href} href={href} aria-current={isCurrent(href) ? 'page' : undefined}>
              <Icon size={20} aria-hidden />
              <span className="adm-nav-long">{label}</span>
              <span className="adm-nav-short" aria-hidden>{short ?? label}</span>
            </Link>
          ))}
        </nav>
        <div className="adm-me">
          <Person username={me.username} name={ROLE_NAME[me.role]} avatarUrl={me.avatar_url} />
          <button type="button" className="sinc-icon-btn" aria-label={`Use the ${nextTheme} theme`} onClick={() => setTheme(nextTheme)}>
            {nextTheme === 'light' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button type="button" className="sinc-icon-btn" aria-label="Log out" disabled={leaving} onClick={() => { setLeaving(true); void signOut(); }}>
            <LogOut size={18} />
          </button>
        </div>
      </div>
      <main id="sinc-main-content" className="adm-main" tabIndex={-1}>
        <div key={pathname} className="adm-page">{children}</div>
      </main>
    </div>
  );
}
