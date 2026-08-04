'use client';

import { useAuth, DashboardShell, LoadingScreen, getToken } from '../_shared';
import UnifiedBotDashboard from '@/components/UnifiedBotDashboard';
import { useEffect, useState, Suspense } from 'react';
import { API } from '../_shared';
import { BarChart2, MessageSquare, ClipboardIcon, Calendar, Settings, Wallet, Bell } from 'lucide-react';
import { formatCreditsAsRupees } from '@/lib/creditsMoney';

const TABS = [
  { id: 'analytics',  label: 'Analytics',    icon: BarChart2    },
  { id: 'chats',      label: 'Chats',         icon: MessageSquare },
  { id: 'leads',      label: 'Leads',         icon: ClipboardIcon },
  { id: 'meetings',   label: 'Meetings',      icon: Calendar     },
  { id: 'settings',   label: 'Settings',      icon: Settings     },
] as const;

type TabId = typeof TABS[number]['id'];

export default function CombinedBotPage() {
  const { tenant, loading, logout } = useAuth();
  const tenantLike = tenant as unknown as { id?: string; tenant_id?: string };
  const resolvedTenantId = tenantLike?.tenant_id ?? tenantLike?.id ?? '';
  const [balance, setBalance] = useState<number>(0);
  const [allocatedCredits, setAllocatedCredits] = useState<number>(0);
  const [isUnifiedEnabled, setIsUnifiedEnabled] = useState<boolean>(true);
  const [hubTab, setHubTab] = useState<TabId>('analytics');

  const fetchBalances = async () => {
    const token = getToken();
    if (!token) return;
    try {
      const res = await fetch(`${API}/wallet/balance`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setBalance(data.master?.unallocated ?? 0);
      const bot = (data.bots || []).find((b: any) => b.bot_id === 'unified_bot');
      setAllocatedCredits(bot?.remaining ?? 0);
    } catch (err) {
      console.error('Failed to fetch balances', err);
    }
  };

  useEffect(() => {
    if (tenant) fetchBalances();
  }, [tenant]);

  if (loading) return <LoadingScreen />;

  const MobileNav = (
    <nav
      className="md:hidden"
      style={{
        position: 'fixed',
        bottom: 16,
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'calc(100% - 32px)',
        maxWidth: 400,
        zIndex: 99999,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-around',
          padding: '10px 12px',
          borderRadius: 32,
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          background: 'rgba(239,236,231,0.55)',
          border: '1px solid rgba(255,255,255,0.5)',
          boxShadow: '0 8px 32px rgba(0,0,0,0.10), 0 1px 4px rgba(0,0,0,0.06)',
        }}
      >
        {TABS.map(tab => {
          const isActive = hubTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setHubTab(tab.id)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                minWidth: 52,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                padding: 0,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 16,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: isActive
                    ? 'linear-gradient(135deg, #495D44 0%, #3D7A5A 100%)'
                    : 'transparent',
                  boxShadow: isActive ? '0 4px 14px rgba(73,93,68,0.35)' : 'none',
                  transform: isActive ? 'scale(1.06)' : 'scale(1)',
                  transition: 'all 0.2s cubic-bezier(0.34,1.56,0.64,1)',
                }}
              >
                <tab.icon
                  size={20}
                  style={{ color: isActive ? '#fff' : '#8A837A', transition: 'color 0.2s' }}
                />
              </div>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: '-0.01em',
                  color: isActive ? '#495D44' : '#8A837A',
                  opacity: isActive ? 1 : 0.75,
                  transition: 'all 0.2s',
                }}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );

  return (
    <>
      <DashboardShell
        tenant={tenant}
        onLogout={logout}
        customTitleNode={
          <div className="flex items-center gap-2 md:gap-8 min-w-0">
            <h1 className="text-base sm:text-lg md:text-3xl font-bold text-[var(--foreground)] tracking-tight mb-0.5 truncate">
              Unified Agent
            </h1>
            <div className="hidden md:flex no-scrollbar gap-6 overflow-x-auto overflow-y-hidden [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
              {TABS.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setHubTab(tab.id)}
                  className={`relative py-1.5 transition-all flex items-center gap-2 text-sm font-bold tracking-tight whitespace-nowrap ${
                    hubTab === tab.id ? 'text-[var(--lt-primary)]' : 'text-muted hover:text-foreground'
                  }`}
                >
                  <tab.icon size={16} /> {tab.id === 'chats' ? 'Conversations' : tab.label}
                  {hubTab === tab.id && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[var(--lt-primary)]" />
                  )}
                </button>
              ))}
            </div>
            <span className="hidden sm:inline md:hidden text-xs font-semibold" style={{ color: 'var(--lt-primary)' }}>
              {TABS.find(t => t.id === hubTab)?.label === 'Chats' ? 'Conversations' : TABS.find(t => t.id === hubTab)?.label}
            </span>
          </div>
        }
        headerActions={
          <div className="flex items-center gap-1.5 md:gap-3">
            <div className="flex items-center bg-input-bg px-2 md:px-3 py-1 md:py-1.5 rounded-xl gap-1.5 md:gap-2">
              <Wallet size={14} className="text-muted shrink-0" />
              <span className="text-xs md:text-sm font-extrabold text-foreground whitespace-nowrap">{formatCreditsAsRupees(allocatedCredits)}</span>
            </div>
            <div className="flex items-center gap-1.5 md:gap-2 bg-panel px-2 md:px-3 py-1 rounded-xl border border-panel-border shadow-sm">
              <span className="hidden sm:inline text-[10px] font-bold tracking-widest text-[var(--lt-primary)] uppercase">{isUnifiedEnabled ? 'Active' : 'Paused'}</span>
              <button onClick={() => setIsUnifiedEnabled(prev => !prev)} className={`w-7 md:w-8 h-4 rounded-full transition-colors relative ${isUnifiedEnabled ? 'bg-[var(--lt-primary)]' : 'bg-muted/40'}`}>
                <div className={`w-3 h-3 bg-white rounded-full absolute top-0.5 transition-transform ${isUnifiedEnabled ? 'right-0.5' : 'left-0.5'}`} />
              </button>
            </div>
          </div>
        }
      >
        <div className="md:pb-0 pb-28">
          <Suspense fallback={<LoadingScreen />}>
            <UnifiedBotDashboard
              hubTab={hubTab}
              onHubTabChange={setHubTab}
              tenantId={resolvedTenantId}
              allocatedCredits={allocatedCredits}
              mainBalance={balance}
              isEnabled={isUnifiedEnabled}
              refreshBalances={fetchBalances}
            />
          </Suspense>
        </div>
      </DashboardShell>

      {/* ── Mobile Nav rendered OUTSIDE DashboardShell for true viewport-fixed positioning ── */}
      {MobileNav}
    </>
  );
}
