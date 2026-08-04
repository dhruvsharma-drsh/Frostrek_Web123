'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import {
  Activity,
  Building2,
  Cpu,
  LayoutDashboard,
  Lock,
} from 'lucide-react';
import { SuperKeyProvider, UnlockGate, useSuperKey } from './_shared';

const NAV = [
  { href: '/ops', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/ops/tenants', label: 'Tenants', icon: Building2 },
  { href: '/ops/models', label: 'Models', icon: Cpu },
  { href: '/ops/bot-health', label: 'Bot Health', icon: Activity },
] as const;

function OpsShell({ children }: { children: ReactNode }) {
  const { superKey, lock } = useSuperKey();
  const pathname = usePathname();

  if (!superKey) {
    return <UnlockGate />;
  }

  return (
    <div style={styles.shell}>
      <aside style={styles.aside}>
        <div style={styles.brand}>
          <div style={styles.brandTitle}>Frostrek</div>
          <div style={styles.brandSub}>Super Admin</div>
        </div>
        <nav style={styles.nav}>
          {NAV.map((item: any) => {
            const active = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                style={{
                  ...styles.navLink,
                  ...(active ? styles.navLinkActive : {}) }}
              >
                <Icon size={16} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <button type="button" onClick={lock} style={styles.lockBtn}>
          <Lock size={14} />
          Lock panel
        </button>
      </aside>
      <main style={styles.main}>{children}</main>
    </div>
  );
}

export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <SuperKeyProvider>
      <OpsShell>{children}</OpsShell>
    </SuperKeyProvider>
  );
}

const styles: Record<string, CSSProperties> = {
  shell: {
    display: 'flex',
    minHeight: '100vh',
    background: '#f8fafc',
    color: '#0f172a',
    },
  aside: {
    width: 220,
    flexShrink: 0,
    background: '#0f172a',
    color: '#e2e8f0',
    padding: '20px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  brand: {
    padding: '4px 10px 18px',
    borderBottom: '1px solid rgba(148, 163, 184, 0.25)',
    marginBottom: 10,
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: 700,
    letterSpacing: '-0.02em',
  },
  brandSub: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 2,
  },
  nav: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    flex: 1,
  },
  navLink: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 12px',
    borderRadius: 8,
    color: '#cbd5e1',
    textDecoration: 'none',
    fontSize: 14,
    fontWeight: 500,
  },
  navLinkActive: {
    background: 'rgba(255,255,255,0.1)',
    color: '#fff',
  },
  lockBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    border: '1px solid rgba(148, 163, 184, 0.35)',
    background: 'transparent',
    color: '#94a3b8',
    borderRadius: 8,
    padding: '10px 12px',
    cursor: 'pointer',
    fontSize: 13,
  },
  main: {
    flex: 1,
    padding: '28px 24px 48px',
    overflow: 'auto',
    minWidth: 0,
  },
};
