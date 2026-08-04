'use client';
// src/app/dashboard/integrations/page.tsx

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { MessageCircle, Zap } from 'lucide-react';
import { useAuth, DashboardShell, API, getToken, getOAuthStartBase } from '../_shared';
import { GenericPageSkeleton } from '@/components/DashboardSkeleton';
import axios from 'axios';

export default function IntegrationsPage() {
  const { tenant, loading, logout } = useAuth();
  const [googleStatus, setGoogleStatus] = useState<'checking'|'connected'|'disconnected'>('checking');
  const [googleEmail, setGoogleEmail] = useState('');
  const [connecting, setConnecting] = useState(false);

  const [slackStatus, setSlackStatus] = useState<'checking'|'connected'|'disconnected'>('checking');
  const [showSlackComingSoon, setShowSlackComingSoon] = useState(false);


  const [waStatus, setWaStatus] = useState<{connected: boolean, phone?: string}>({connected: false});
  const [waConnecting, setWaConnecting] = useState(false);
  
  useEffect(() => {
    // Load Meta SDK
    if (!(window as any).FB) {
      const script = document.createElement('script');
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).FB.init({
          appId: process.env.NEXT_PUBLIC_META_APP_ID,
          autoLogAppEvents: true,
          xfbml: true,
          version: 'v19.0'
        });
      };
      document.body.appendChild(script);
    }
  }, []);

  useEffect(() => {
    if (!tenant) return;
    const token = getToken();
    axios.get(`${process.env.NEXT_PUBLIC_API_URL}/whatsapp/status`, {
      headers: { Authorization: `Bearer ${token}` }
    }).then(res => {
      if (res.data.connected) {
        setWaStatus({ connected: true, phone: res.data.phone_number });
      }
    }).catch(() => {});
  }, [tenant]);

  useEffect(() => {
    if (tenant) {
      setGoogleStatus(tenant.google_access_token || tenant.google_refresh_token ? 'connected' : 'disconnected');
      setGoogleEmail(tenant.google_email || '');
      setSlackStatus(tenant.slack_access_token ? 'connected' : 'disconnected');
    }
  }, [tenant]);

  const connectWhatsApp = () => {
    if (typeof window !== 'undefined' && window.location.protocol !== 'https:') {
      alert(
        "WhatsApp Login requires HTTPS.\n\n" +
        "Open this app via an HTTPS URL (e.g. your ngrok tunnel), then try Connect again.\n" +
        "http://localhost will not work with Meta Embedded Signup."
      );
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).FB.login(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (response: any) => {
        if (response.authResponse?.code) {
          exchangeMetaCode(response.authResponse.code);
        }
      },
      {
        config_id: process.env.NEXT_PUBLIC_META_CONFIG_ID,
        response_type: 'code',
        override_default_response_type: true,
        extras: {
          setup: {},
          featureType: '',
          sessionInfoVersion: '3',
        }
      }
    );
  };

  const exchangeMetaCode = async (code: string) => {
    try {
      setWaConnecting(true);
      const token = getToken();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tenantId = (tenant as any)?.tenant_id || tenant?.id;
      // Route through Next.js /api proxy (rewrites to backend) to avoid 404.
      // NEXT_PUBLIC_API_URL points to ngrok (Next.js server) which doesn't know /tenant/... directly.
      const res = await axios.post(
        `/api/auth/whatsapp/callback`,
        { code, tenantId, currentUrl: window.location.href },
        { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
      );
      if (res.data.success) {
        setWaStatus({ connected: true, phone: res.data.displayPhone });
        alert('WhatsApp connected successfully!');
      } else {
        alert('Failed to connect WhatsApp: ' + (res.data.error || 'Unknown error'));
      }
    } catch (err: any) {
      console.error(err);
      alert('Failed to connect WhatsApp. Please try again.');
    } finally {
      setWaConnecting(false);
    }
  };

  const connectGoogle = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tenantId = (tenant as any)?.tenant_id || tenant?.id;
    if (!tenantId) {
      alert("Please wait for your profile to load first.");
      return;
    }
    setConnecting(true);
    const frontendUrl = encodeURIComponent(window.location.origin);
    window.location.href = `${getOAuthStartBase()}/integrations/google?tenant_id=${tenantId}&return_to=dashboard/integrations&frontend_url=${frontendUrl}`;
  };

  const disconnectGoogle = async () => {
    if (!confirm('Disconnect Google account? Your assistant will no longer be able to book meetings or send emails.')) return;
    await fetch(`${API}/integrations/google/disconnect`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${getToken()}` },
    }).catch(() => {});
    setGoogleStatus('disconnected');
    setGoogleEmail('');
  };

  const connectSlack = () => {
    setShowSlackComingSoon(true);
  };


  const disconnectWhatsAppAction = async () => {
    if (!confirm('Disconnect WhatsApp Business account?')) return;
    await fetch(`${API}/whatsapp/disconnect`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${getToken()}` },
    }).catch(() => {});
    setWaStatus({ connected: false });
  };

  if (loading) return (
    <DashboardShell tenant={null} onLogout={logout}>
      <GenericPageSkeleton />
    </DashboardShell>
  );

  return (
    <DashboardShell 
      tenant={tenant} 
      onLogout={logout}
      title="Ecosystem Sync"
      subtitle="Connect and orchestrate your digital tools"
    >
      {/* Atmosphere Orbs for Depth */}
      
      

      <div style={{ display: 'flex', flexDirection: 'column', paddingBottom: 100, position: 'relative', zIndex: 10 }} className="w-full pt-6">



        {showSlackComingSoon && (
          <div
            onClick={() => setShowSlackComingSoon(false)}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-5"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl p-6 shadow-2xl"
              style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)' }}
            >
              <div className="flex items-center gap-3 mb-3">
                <span className="text-2xl">💬</span>
                <span className="font-semibold text-lg font-sans" style={{ color: 'var(--foreground)' }}>
                  Slack Coming Soon
                </span>
              </div>
              <p className="text-sm font-sans mb-5" style={{ color: 'var(--text-muted)' }}>
                Slack integration is on the roadmap and will be enabled soon. For now,
                you can continue using Google Calendar and Gmail integrations.
              </p>
              <div className="flex justify-end">
                <button
                  onClick={() => setShowSlackComingSoon(false)}
                  className="px-4 py-2 rounded-lg font-sans font-medium text-sm cursor-pointer transition-all"
                  style={{ background: 'var(--input-bg)', color: 'var(--foreground)', border: '1px solid var(--border-strong)' }}
                >
                  Got it
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-6">
          {/* Integration Row 1: Google */}
          <div className="group flex flex-col md:flex-row md:items-center justify-between p-6 rounded-2xl transition-all duration-300 transform hover:scale-[1.01]" 
               style={{ background: googleStatus === 'connected' ? 'rgba(51,107,85,0.05)' : 'var(--panel-bg)', border: googleStatus === 'connected' ? '1px solid rgba(51,107,85,0.3)' : '1px solid var(--panel-border)', boxShadow: 'var(--neu-shadow)' }}>
            <div className="flex items-start md:items-center gap-4 md:gap-5">
              <div className="p-3 md:p-4 rounded-xl transition-all shrink-0" style={{ background: googleStatus === 'connected' ? 'rgba(51,107,85,0.1)' : 'var(--input-bg)' }}>
                <svg width="24" height="24" className="md:w-[28px] md:h-[28px]" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 md:gap-3 mb-1">
                  <h3 className="font-sans font-bold text-lg md:text-xl truncate" style={{ color: 'var(--foreground)' }}>Google Calendar & Gmail</h3>
                  {googleStatus === 'connected' ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-[#336B55]/10 text-[#336B55] border border-[#336B55]/20 shadow-[0_0_10px_rgba(51,107,85,0.1)]">CONNECTED</span>
                  ) : googleStatus === 'disconnected' ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-slate-500/10 text-slate-500 border border-slate-500/20">DISCONNECTED</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-[#336B55]/10 text-[#336B55] border border-[#336B55]/20">CHECKING...</span>
                  )}
                </div>
                <p className="font-sans font-light text-xs md:text-sm" style={{ color: 'var(--text-muted)' }}>Sync your schedule and emails effortlessly.</p>
                {googleStatus === 'connected' && googleEmail && (
                  <div className="flex items-center gap-2 mt-2">
                    <div className="w-1.5 h-1.5 rounded-full bg-[#336B55] shadow-[0_0_8px_rgba(51,107,85,0.6)] shrink-0"></div>
                    <span className="text-[10px] md:text-xs text-[#336B55] font-sans font-medium truncate">{googleEmail}</span>
                  </div>
                )}
              </div>
            </div>
            <div className="mt-5 md:mt-0 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
              {googleStatus === 'connected' ? (
                <>
                  <Link
                    href="/dashboard/workspace"
                    className="w-full sm:w-48 py-2.5 rounded-xl font-sans font-bold text-sm hover:-translate-y-1 transition-all duration-300 flex items-center justify-center text-center"
                    style={{ background: 'var(--lt-primary)', color: '#fff', border: 'none' }}
                  >
                    Open Workspace
                  </Link>
                  <button onClick={disconnectGoogle} className="w-full sm:w-48 py-2.5 rounded-xl font-sans font-bold text-sm hover:-translate-y-1 transition-all duration-300 flex items-center justify-center" style={{ background: 'var(--input-bg)', color: '#e11d48', border: '1px solid rgba(244,63,94,0.3)' }}>
                    Disconnect Google
                  </button>
                </>
              ) : (
                <button onClick={connectGoogle} disabled={connecting || googleStatus === 'checking'} className="w-full sm:w-48 py-2.5 rounded-xl font-sans font-bold text-sm hover:-translate-y-1 transition-all duration-300 disabled:opacity-50 flex items-center justify-center" style={{ background: 'var(--lt-primary)', color: '#fff', border: 'none' }}>
                  Connect Google
                </button>
              )}
            </div>
          </div>

          {/* Integration Row 2: Slack */}
          <div className="group flex flex-col md:flex-row md:items-center justify-between p-6 rounded-2xl transition-all duration-300 transform hover:scale-[1.01]" 
               style={{ background: slackStatus === 'connected' ? 'rgba(51,107,85,0.05)' : 'var(--panel-bg)', border: slackStatus === 'connected' ? '1px solid rgba(51,107,85,0.3)' : '1px solid var(--panel-border)', boxShadow: 'var(--neu-shadow)' }}>
            <div className="flex items-start md:items-center gap-4 md:gap-5">
              <div className="p-3 md:p-4 rounded-xl transition-all shrink-0" style={{ background: slackStatus === 'connected' ? 'rgba(51,107,85,0.1)' : 'var(--input-bg)' }}>
                <span className="text-2xl md:text-3xl block w-6 h-6 md:w-7 md:h-7 flex items-center justify-center leading-none">💬</span>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 md:gap-3 mb-1">
                  <h3 className="font-sans font-bold text-lg md:text-xl truncate" style={{ color: 'var(--foreground)' }}>Slack</h3>
                  {slackStatus === 'connected' ? (
                     <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-[#336B55]/10 text-[#336B55] border border-[#336B55]/20 shadow-[0_0_10px_rgba(51,107,85,0.1)]">CONNECTED</span>
                  ) : (
                     <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-slate-500/10 text-slate-500 border border-slate-500/20">DISCONNECTED</span>
                  )}
                </div>
                <p className="font-sans font-light text-xs md:text-sm" style={{ color: 'var(--text-muted)' }}>Bring team communications into your workflow.</p>
              </div>
            </div>
            <div className="mt-5 md:mt-0 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
                <button 
                  onClick={connectSlack} 
                  className="w-full sm:w-48 py-2.5 rounded-xl font-sans font-bold text-sm hover:-translate-y-1 transition-all duration-300 flex items-center justify-center"
                  style={{ background: 'var(--lt-primary)', color: '#fff', border: 'none' }}
                >
                  Connect Slack
                </button>
            </div>
          </div>

          {/* Integration Row 4: WhatsApp */}
          <div className="group flex flex-col md:flex-row md:items-center justify-between p-6 rounded-2xl transition-all duration-300 transform hover:scale-[1.01]" 
               style={{ background: waStatus.connected ? 'rgba(51,107,85,0.05)' : 'var(--panel-bg)', border: waStatus.connected ? '1px solid rgba(51,107,85,0.3)' : '1px solid var(--panel-border)', boxShadow: 'var(--neu-shadow)' }}>
            <div className="flex items-start md:items-center gap-4 md:gap-5">
              <div className="p-3 md:p-4 rounded-xl transition-all shrink-0" style={{ background: waStatus.connected ? 'rgba(51,107,85,0.1)' : 'var(--input-bg)', color: waStatus.connected ? '#818cf8' : 'var(--text-muted)' }}>
                <MessageCircle className="w-6 h-6 md:w-7 md:h-7" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 md:gap-3 mb-1">
                  <h3 className="font-sans font-bold text-lg md:text-xl truncate" style={{ color: 'var(--foreground)' }}>WhatsApp Business</h3>
                  {waStatus.connected ? (
                     <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-[#336B55]/10 text-[#336B55] border border-[#336B55]/20 shadow-[0_0_10px_rgba(51,107,85,0.1)]">CONNECTED</span>
                  ) : (
                     <span className="px-2 py-0.5 rounded-full text-[10px] md:text-sm font-sans font-semibold tracking-wider bg-slate-500/10 text-slate-500 border border-slate-500/20">DISCONNECTED</span>
                  )}
                </div>
                <p className="font-sans font-light text-xs md:text-sm" style={{ color: 'var(--text-muted)' }}>Connect with customers directly on WhatsApp.</p>
                {waStatus.connected && waStatus.phone && (
                  <div className="flex items-center gap-2 mt-2">
                    <div className="w-1.5 h-1.5 rounded-full bg-[#336B55] shadow-[0_0_8px_rgba(51,107,85,0.6)] shrink-0"></div>
                    <span className="text-[10px] md:text-xs text-[#336B55] font-sans font-medium truncate">{waStatus.phone}</span>
                  </div>
                )}
              </div>
            </div>
            <div className="mt-5 md:mt-0 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
              {waStatus.connected ? (
                <button onClick={disconnectWhatsAppAction} className="w-full sm:w-48 py-2.5 rounded-xl font-sans font-bold text-sm hover:-translate-y-1 transition-all duration-300 flex items-center justify-center" style={{ background: 'var(--input-bg)', color: '#e11d48', border: '1px solid rgba(244,63,94,0.3)' }}>
                  Disconnect WhatsApp
                </button>
              ) : (
                <button onClick={connectWhatsApp} disabled={waConnecting} className="w-full sm:w-48 py-2.5 rounded-xl font-sans font-bold text-sm hover:-translate-y-1 transition-all duration-300 disabled:opacity-50 flex items-center justify-center" style={{ background: 'var(--lt-primary)', color: '#fff', border: 'none' }}>
                  Connect WhatsApp
                </button>
              )}
            </div>
          </div>

        </div>
      </div>
    </DashboardShell>
  );
}
