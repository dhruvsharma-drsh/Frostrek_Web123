'use client';

import { Headphones } from 'lucide-react';
import {
  useAuth,
  DashboardShell,
  LoadingScreen,
} from '../_shared';
import HandoffsPanel from '@/components/handoffs/HandoffsPanel';

export default function HandoffsPage() {
  const { tenant, loading, logout } = useAuth();

  if (loading) {
    return (
      <DashboardShell tenant={null} onLogout={logout}>
        <LoadingScreen />
      </DashboardShell>
    );
  }

  const tenantId = String(tenant?.tenant_id || tenant?.id || '').trim();

  return (
    <DashboardShell tenant={tenant} onLogout={logout}>
      <div
        style={{
          maxWidth: 900,
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
        }}
      >
        <div style={{ marginBottom: 4 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginBottom: 8,
            }}
          >
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'rgba(245,158,11,0.14)',
                border: '1px solid rgba(245,158,11,0.3)',
                color: '#f59e0b',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Headphones size={20} />
            </div>
            <h1
              style={{
                fontFamily: 'Outfit, sans-serif',
                fontWeight: 600,
                fontSize: 32,
                margin: 0,
                color: 'var(--foreground)',
              }}
            >
              Human Handoff
            </h1>
          </div>
          <p
            style={{
              fontSize: 14,
              color: 'var(--text-muted)',
              fontFamily: 'Outfit, sans-serif',
              fontWeight: 400,
              margin: 0,
              maxWidth: 560,
              lineHeight: 1.5,
            }}
          >
            Visitors who ask to speak with a human appear here. Claim a request
            to take over that chat — first agent to claim wins.
          </p>
        </div>

        {tenantId ? (
          <HandoffsPanel tenantId={tenantId} standalone />
        ) : (
          <div
            style={{
              padding: 24,
              borderRadius: 14,
              border: '1px solid var(--border-strong)',
              color: 'var(--text-muted)',
              fontFamily: 'Outfit, sans-serif',
              fontSize: 13,
            }}
          >
            Sign in to view handoff requests.
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
