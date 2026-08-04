'use client';
// src/app/dashboard/_shared/index.tsx
// Shared auth, sidebar, shell, components used by ALL dashboard pages

import { useEffect, useState, useRef, useCallback, useMemo, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  LayoutDashboard, Bot, BookOpen, MessageSquare,
  BarChart3, Plug, CreditCard, UserRound, Calendar,
  ChevronRight, ChevronDown, Menu, Globe, MessageCircle, Smartphone, Bell, Snowflake,
  Settings, MoreVertical, Sun, Moon, LogOut, Headphones, FileText,
} from 'lucide-react';
import axios from 'axios';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useTheme } from 'next-themes';
import { supabase } from '@/lib/supabase';
import CursorAura from '@/components/CursorAura';
import BrandLogo from "@/app/(marketing)/BrandLogo";

// THREE.js removed

// By using a relative path, Next.js handles the proxying to the backend via rewrites in next.config.ts.
// This is CRITICAL for ngrok/https testing to avoid Mixed Content blocks.
export const API = (process.env.NEXT_PUBLIC_API_URL || '/api').replace(/\/+$/, '');

/** OAuth full-page redirects must hit the backend via Next.js /api proxy. */
export function getOAuthStartBase() {
  return API;
}

/** Admin live-events WebSocket — connect directly to backend in local dev (Next rewrites don't upgrade WS).
 *  In production, Nginx has a dedicated /ws/ location block with Upgrade headers;
 *  the /api/ block does NOT forward WebSocket upgrades, so we must connect via /ws/. */
export function toAdminWsUrl(tenantId: string): string {
  const encoded = encodeURIComponent(tenantId);
  if (typeof window === 'undefined') return '';
  const host = window.location.hostname;
  const isLocal = /^(localhost|127\.0\.0\.1|::1)$/i.test(host);
  if (isLocal) {
    return `ws://${host}:8000/ws/admin/${encoded}`;
  }
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${window.location.host}/ws/admin/${encoded}`;
}

// ─── Types ────────────────────────────────────────────────────────────────────
export interface Tenant {
  id: string;
  tenant_id?: string;
  owner_name: string;
  owner_email: string;
  company_name: string;
  plan: string;
  credits_remaining: number;
  credits_used: number;
  tokens_used: number;
  api_key: string;
  status: string;
  onboarding_completed: boolean;
  onboarding_step?: number;
  google_access_token?: string;
  google_refresh_token?: string;
  google_email?: string;
  phone?: string;
  industry?: string;
  connected_to_whatsapp?: boolean;
  whatsapp_access_token?: string;
  whatsapp_business_account_id?: string;
  whatsapp_phone_number_id?: string;
  slack_access_token?: string;
  slack_channel_id?: string;
  bot_name?: string;
  tone?: string;
  language?: string;
  fallback_message?: string;
  conversation_limit?: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
export const getToken = () =>
  (typeof window !== 'undefined' ? localStorage.getItem('frosty_token') : '') || '';

export const adminHeaders = () => {
  const token = getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
  } as any;
};

// ─── Tenant Context ──────────────────────────────────────────────────────────
interface TenantContextType {
  tenant: Tenant | null;
  loading: boolean;
  refreshTenant: () => Promise<void>;
  logout: () => void;
}

const TenantContext = createContext<TenantContextType | undefined>(undefined);

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchTenant = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const res = await axios.get(`${API}/auth/me`, { 
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const t = res.data.tenant || null;
      if (t && (t.tenant_id || t.id)) {
        // Backend returns tenant_id; UI expects id — normalize both.
        const normalized = {
          ...t,
          id: t.id || t.tenant_id,
          tenant_id: t.tenant_id || t.id,
        };
        setTenant(normalized);
      } else {
        // Valid response but no tenant (stale JWT / switched DB) — force re-login
        localStorage.removeItem('frosty_token');
        setTenant(null);
        router.push('/login');
      }
    } catch (err: any) {
      console.error('Auth check failed:', err);
      // 401/403 → clear bad session and go to login
      const status = err?.response?.status;
      if (status === 401 || status === 403) {
        localStorage.removeItem('frosty_token');
        setTenant(null);
        router.push('/login');
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }
    fetchTenant();
  }, [fetchTenant]);

  // Handle onboarding redirection client-side without refetching network auth
  useEffect(() => {
    if (!tenant) return;
    const isComplete = tenant.onboarding_completed || (tenant.onboarding_step != null && tenant.onboarding_step >= 5);
    const allowDashboardOnboardingEntry =
      pathname.startsWith('/dashboard/services') || pathname.startsWith('/dashboard/onboarding');
    if (!isComplete && !allowDashboardOnboardingEntry) {
      router.push('/onboarding/profile');
    }
  }, [tenant, pathname, router]);

  const logout = useCallback(() => {
    localStorage.removeItem('frosty_token');
    router.push('/login');
  }, [router]);

  const refreshTenant = async () => {
    const token = getToken();
    if (!token) return;
    try {
      const res = await axios.get(`${API}/auth/me`, { 
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const t = res.data.tenant || res.data;
      if (t) {
        setTenant({
          ...t,
          id: t.id || t.tenant_id,
          tenant_id: t.tenant_id || t.id,
        });
      }
    } catch (err) {
      console.error('Refresh tenant failed:', err);
    }
  };

  return (
    <TenantContext.Provider value={{ tenant, loading, refreshTenant, logout }}>
      {children}
    </TenantContext.Provider>
  );
}

// ─── Auth hook ────────────────────────────────────────────────────────────────
export function useAuth() {
  const context = useContext(TenantContext);
  if (context === undefined) {
    // If used outside of TenantProvider (like in onboarding), fallback to local behavior or error
    // For now, we assume it's used within DashboardShell which has the provider.
    // If we need it outside, we can keep the local state logic as a fallback.
    throw new Error('useAuth must be used within a TenantProvider');
  }
  return context;
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────
const SERVICE_ITEMS = [
  { id: 'website',  name: 'Web Agent',         icon: <Globe size={15} /> },
  { id: 'whatsapp', name: 'WA Agent',        icon: <MessageCircle size={15} /> },
  { id: 'web-wa',   name: 'Unified Agent',   icon: <Smartphone size={15} /> },
];

function Sidebar({ 
  tenant, 
  open, 
  onClose, 
  onLogout,
  isExpanded,
  setIsExpanded,
  sidebarBottomNode
}: { 
  tenant: Tenant | null; 
  open: boolean; 
  onClose: () => void; 
  onLogout: () => void;
  isExpanded: boolean;
  setIsExpanded: (v: boolean) => void;
  sidebarBottomNode?: React.ReactNode;
}) {

  const router = useRouter();
  const pathname = usePathname();
  const isServicesActive = pathname.startsWith('/dashboard/services');
  const [servicesOpen, setServicesOpen] = useState(isServicesActive);
  const [activePopup, setActivePopup] = useState<string | null>(null);
  const [renderedPopup, setRenderedPopup] = useState<string | null>(null);
  const [isPopupVisible, setIsPopupVisible] = useState(false);
  const [profileImageUrl, setProfileImageUrl] = useState('');
  const { theme, setTheme } = useTheme();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  
  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (!(e.target as Element).closest('#user-menu-container')) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  const POPUP_EXIT_MS = 360;

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (activePopup) {
      setRenderedPopup(activePopup);
      // Small delay ensures display block computes before opacity shifts
      requestAnimationFrame(() => setIsPopupVisible(true));
    } else {
      setIsPopupVisible(false);
      timer = setTimeout(() => {
        setRenderedPopup(null);
      }, POPUP_EXIT_MS);
    }
    return () => clearTimeout(timer);
  }, [activePopup, POPUP_EXIT_MS]);

  // Close everything if sidebar collapses/expands
  useEffect(() => {
    setServicesOpen(isExpanded && isServicesActive);
    setActivePopup(null);
  }, [isExpanded, isServicesActive]);


  // Close services dropdown if sidebar collapses
  useEffect(() => {
    if (!isExpanded) setServicesOpen(false);
  }, [isExpanded]);

  useEffect(() => {
    let cancelled = false;

    const loadProfileImage = async () => {
      if (!tenant) {
        if (!cancelled) setProfileImageUrl('');
        return;
      }

      let userEmail = '';
      try {
        const { data, error } = await supabase.auth.getUser();
        if (error) {
          await supabase.auth.signOut().catch(() => {});
        }
        const user = data?.user;
        userEmail = (user?.email || '').trim();
        const metaImage =
          (user?.user_metadata?.avatar_url as string | undefined) ||
          (user?.user_metadata?.picture as string | undefined) ||
          '';
        if (!cancelled && metaImage) {
          setProfileImageUrl(metaImage);
          return;
        }
      } catch {
        // Continue to email fallback.
      }

      // Use the signed-in user email/avatar, not the Google Workspace integration account.
      const fallbackEmail = userEmail || (tenant.owner_email || '').trim();
      if (fallbackEmail) {
        const byEmail = `https://www.google.com/s2/photos/profile/${encodeURIComponent(fallbackEmail)}?sz=128`;
        if (!cancelled) {
          setProfileImageUrl(byEmail);
          return;
        }
      }

      if (!cancelled) {
        setProfileImageUrl('');
      }
    };

    loadProfileImage();
    return () => {
      cancelled = true;
    };
  }, [tenant, tenant?.owner_email]);


  const planColor =
    tenant?.plan === 'pro'
      ? 'var(--blue-deep)'
      : tenant?.plan === 'starter'
        ? 'var(--blue-accent)'
        : 'var(--text-muted)';
        
  const navItems: any[] = [
    { icon: <LayoutDashboard size={18} />, label: 'Overview', href: '/dashboard', active: pathname === '/dashboard' || activePopup === 'Overview' },
    { icon: <Globe size={18} />, label: 'Web Agent', href: '/dashboard/website', active: pathname.startsWith('/dashboard/website') },
    { icon: <MessageCircle size={18} />, label: 'WA Agent', href: '/dashboard/whatsapp', active: pathname.startsWith('/dashboard/whatsapp') },
    { icon: <Smartphone size={18} />, label: 'Unified Agent', href: '/dashboard/combined', active: pathname.startsWith('/dashboard/combined') },
    { icon: <Headphones size={18} />, label: 'Human Handoff', href: '/dashboard/handoffs', active: pathname.startsWith('/dashboard/handoffs') },
    { icon: <UserRound size={18} />, label: 'Leads CRM', href: '/dashboard/leads', active: pathname.startsWith('/dashboard/leads') },

    { icon: <BookOpen size={18} />, label: 'Knowledge Base', href: '/dashboard/knowledge', active: pathname.startsWith('/dashboard/knowledge') || activePopup === 'Knowledge Base' },
    { icon: <FileText size={18} />, label: 'Proposals', href: '/dashboard/proposals', active: pathname.startsWith('/dashboard/proposals') || activePopup === 'Proposals' },
    { icon: <BarChart3 size={18} />, label: 'Analytics', href: '/dashboard/analytics', active: pathname.startsWith('/dashboard/analytics') || activePopup === 'Analytics' },
    { icon: <Plug size={18} />, label: 'Integrations', href: '/dashboard/integrations', active: pathname.startsWith('/dashboard/integrations') || activePopup === 'Integrations' },
    { icon: <Calendar size={18} />, label: 'Workspace', href: '/dashboard/workspace', active: pathname.startsWith('/dashboard/workspace') || activePopup === 'Workspace' },
    { icon: <CreditCard size={18} />, label: 'Billing', href: '/dashboard/billing', active: pathname.startsWith('/dashboard/billing') || activePopup === 'Billing' },
    { icon: <Settings size={18} />, label: 'Settings', href: '/dashboard/settings', active: pathname.startsWith('/dashboard/settings') || activePopup === 'Settings' },
  ];

  return (
    <>
      {/* Overlay (mobile) */}
      {open && (
        <div
          onClick={onClose}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
            zIndex: 40, display: 'block' }}
          className="lg:hidden"
        />
      )}

      {/* Sidebar Styles */}
      <style>{`
        .sidebar-nav-item {
          width: 100%; display: flex; align-items: center; gap: 10px;
          padding: 9px 12px; border-radius: 12px; border: none; cursor: pointer;
          margin-bottom: 2px; font-size: 14px;
          text-align: left; transition: all 0.2s ease; position: relative; z-index: 1;
        }
        .sidebar-nav-item.active {
          background: var(--sidebar-active);
          border-left: 2px solid transparent;
          color: #FFFFFF;
          font-weight: 600;
        }
        .sidebar-nav-item:not(.active) {
          background: transparent;
          border-left: 2px solid transparent;
          color: #D4DBD0;
          font-weight: 500;
        }
        .sidebar-nav-item:not(.active):hover {
          background: var(--sidebar-hover);
          color: #FFFFFF;
        }
        .sidebar-sub-item {
          width: 100%; display: flex; align-items: center; gap: 8px;
          padding: 7px 10px; border-radius: 8px; border: none; cursor: pointer;
          margin-bottom: 1px; background: transparent;
          color: #D4DBD0; font-size: 12px;
          text-align: left; transition: all 0.2s ease; position: relative; z-index: 1;
        }
        .sidebar-sub-item:hover {
          background: var(--sidebar-hover);
          color: #FFFFFF;
        }
      `}</style>
      <aside
        className={`${open ? '' : 'dash-hide-mobile-aside'}`}
        style={{
          position: 'fixed', top: 0, left: 0, height: '100vh',
          width: isExpanded ? 260 : 80,
          background: 'var(--sidebar-bg)',
          borderRight: '1px solid var(--sidebar-border)',
          zIndex: 50,
          display: 'flex', flexDirection: 'column',
          transition: 'width 0.4s cubic-bezier(0.4,0,0.2,1)',
          overflow: 'hidden' }}
      >
        {/* Logo area */}
        <div style={{
          padding: isExpanded ? '22px 20px 16px' : '22px 16px 16px',
          display: 'flex', alignItems: 'center',
          justifyContent: isExpanded ? 'space-between' : 'center',
          transition: 'padding 0.4s',
          position: 'relative', zIndex: 1 }}>
          <Link href="/" style={{ textDecoration: 'none' }}>
            <BrandLogo collapsed={!isExpanded} forceLight />
          </Link>
          {isExpanded && (
            <button
              onClick={() => setIsExpanded(false)}
              style={{
                background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 8, width: 28, height: 28, display: 'flex', alignItems: 'center',
                justifyContent: 'center', cursor: 'pointer', color: 'rgba(255,255,255,0.5)',
                transition: 'all 0.2s' }}
              onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }}
              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,0.5)'; }}
            >
              <Menu size={14} />
            </button>
          )}
        </div>

        {!isExpanded && (
           <div style={{ display:'flex', justifyContent:'center', padding:'12px 0' }}>
             <button 
                onClick={() => setIsExpanded(true)}
                style={{ background: 'var(--input-bg)', border: '1px solid var(--border-strong)', borderRadius: 10, width:40, height:40, display:'flex', alignItems:'center', justifyContent:'center', cursor: 'pointer', color: 'var(--foreground)' }}
              >
                <Menu size={18} />
              </button>
           </div>
        )}




        {/* Navigation */}
        <nav style={{ flex: 1, padding: '8px 12px', overflowY: 'auto', position: 'relative', zIndex: 1 }}>
          {navItems.map((item) => (
            <div key={item.href}>
              <button
                className={`sidebar-nav-item ${item.active ? 'active' : ''}`}
                onClick={() => {
                  if (item.hasChildren) {
                    if (isExpanded) setServicesOpen(prev => !prev);
                    else setActivePopup(activePopup === item.label ? null : item.label);
                  } else {
                    router.push(item.href);
                    onClose();
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: isExpanded ? 'flex-start' : 'center', width: '100%', gap: 10 }}>
                  <div style={{ flexShrink: 0, opacity: item.active ? 1 : 0.7 }}>{item.icon}</div>
                  <span style={{ opacity: isExpanded ? 1 : 0, display: isExpanded ? 'inline' : 'none', transition: 'opacity 0.2s', whiteSpace: 'nowrap' }}>
                    {item.label}
                  </span>
                  {isExpanded && item.hasChildren && (
                    <span style={{ marginLeft: 'auto', display: 'flex', transition: 'transform 0.2s', transform: servicesOpen ? 'rotate(0deg)' : 'rotate(-90deg)', color: 'rgba(255,255,255,0.35)' }}>
                      <ChevronDown size={13} />
                    </span>
                  )}
                  {isExpanded && !item.hasChildren && item.active && (
                    <ChevronRight size={13} style={{ marginLeft: 'auto', color: '#90A88E' }} />
                  )}
                </div>
              </button>


              {/* Services sub-menu (Expanded Mode) */}
              {item.hasChildren && (
                <div style={{
                  overflow: 'hidden',
                  maxHeight: (isExpanded && servicesOpen) ? `${SERVICE_ITEMS.length * 36}px` : '0px',
                  transition: 'max-height 0.25s ease-in-out' }}>
                  <div style={{ paddingLeft: 18, paddingTop: 2, paddingBottom: 4 }}>
                    {SERVICE_ITEMS.map(svc => (
                      <button
                        key={svc.id}
                        className="sidebar-sub-item"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (svc.id === 'web-wa') router.push('/dashboard/combined');
                          else if (svc.id === 'website') router.push('/dashboard/website');
                          else if (svc.id === 'whatsapp') router.push('/dashboard/whatsapp');
                          else router.push(`/dashboard/services?type=${svc.id}`);
                          onClose();
                        }}
                      >
                        {svc.icon}
                        <span>{svc.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </nav>

        {/* Floating Sub-menu Popup (Collapsed Mode) */}
        {renderedPopup && !isExpanded && (
           <>
             {/* Invisible overlay capturing clicks outside to dismiss popup */}
             <div 
               style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', zIndex: 80, display: isPopupVisible ? 'block' : 'none' }} 
               onClick={(e) => {
                 e.stopPropagation();
                 setActivePopup(null);
               }} 
             />
             <div 
               className={`services-popup ${isPopupVisible ? 'services-popup-enter' : 'services-popup-exit'}`}
               style={{
                 position:'fixed',
                 left: 80,
                 top: renderedPopup === 'Services' ? 180 : 0, 
                 width: 220,
                 background: 'linear-gradient(135deg, #0d1a2e 0%, #0a1420 100%)',
                 border: '1px solid rgba(78,107,79,0.3)',
                 borderRadius: 20,
                 padding: '16px 12px',
                 zIndex: 9999,
                 boxShadow: '0 8px 32px rgba(0,0,0,0.5), 0 0 0 1px rgba(78,107,79,0.12), inset 0 1px 0 rgba(255,255,255,0.04)',
                 pointerEvents: isPopupVisible ? 'auto' : 'none' }}>

               <div
                 className={`services-popup-title ${isPopupVisible ? 'services-popup-item-enter' : 'services-popup-item-exit'}`}
                 style={{ 
                 padding: '0 12px 14px', 
                 fontSize: 12, 
                 fontWeight: 700, 
                 color: '#90A88E',
                 textTransform: 'uppercase',
                 letterSpacing: '0.05em',
                 animationDelay: isPopupVisible ? '80ms' : '0ms' }}>
                 {activePopup}
               </div>

               {SERVICE_ITEMS.map((svc, index) => (
                 <button
                    key={svc.id}
                    className={`services-popup-item ${isPopupVisible ? 'services-popup-item-enter' : 'services-popup-item-exit'}`}
                    onClick={() => {
                      if (svc.id === 'web-wa') {
                        router.push('/dashboard/combined');
                      } else if (svc.id === 'website') {
                        router.push('/dashboard/website');
                      } else if (svc.id === 'whatsapp') {
                        router.push('/dashboard/whatsapp');
                      } else {
                        router.push(`/dashboard/services?type=${svc.id}`);
                      }
                      setActivePopup(null);
                    }}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                      padding: '12px 14px', borderRadius: 10, border: 'none', cursor: 'pointer',
                      marginBottom: 0,
                      borderBottom: index < SERVICE_ITEMS.length - 1
                        ? '1px solid rgba(255,255,255,0.07)'
                        : 'none',
                      background: 'transparent', color: 'rgba(255,255,255,0.75)',
                      fontSize: 13, fontWeight: 500,
                      textAlign:'left', transition:'all 0.2s',
                      animationDelay: isPopupVisible
                        ? `${120 + index * 36}ms`
                        : `${(SERVICE_ITEMS.length - index - 1) * 26}ms` }}
                    onMouseEnter={e => {
                      (e.currentTarget as any).style.background = 'var(--sidebar-hover)';
                      (e.currentTarget as any).style.color = 'var(--brand-color)';
                    }}
                    onMouseLeave={e => {
                      (e.currentTarget as any).style.background = 'transparent';
                      (e.currentTarget as any).style.color = 'var(--sidebar-text)';
                    }}
                  >
                    <span style={{ opacity: 0.7 }}>{svc.icon}</span>
                    <span>{svc.name}</span>
                 </button>
               ))}
             </div>
           </>
        )}



          <div style={{ padding: '10px 12px', borderTop: '1px solid var(--sidebar-border)' }}>
            {sidebarBottomNode && (
              <div style={{ marginBottom: 12 }}>
                {sidebarBottomNode}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div
                onClick={() => { router.push('/dashboard/profile'); onClose(); }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    router.push('/dashboard/profile');
                    onClose();
                  }
                }}
                style={{
                  flex: 1, display: 'flex', alignItems: 'center', gap: 10,
                  padding: '9px 12px', borderRadius: 10, border: 'none', cursor: 'pointer',
                  background: pathname.startsWith('/dashboard/profile') ? 'var(--sidebar-active)' : 'transparent',
                  transition: 'all 0.18s',
                  minWidth: 0 }}
                onMouseEnter={e => {
                  if (!pathname.startsWith('/dashboard/profile'))
                    (e.currentTarget as HTMLDivElement).style.background = 'rgba(255,255,255,0.07)';
                }}
                onMouseLeave={e => {
                  if (!pathname.startsWith('/dashboard/profile'))
                    (e.currentTarget as HTMLDivElement).style.background = 'transparent';
                }}
              >
                <div style={{ flexShrink: 0 }}>
                  {profileImageUrl ? (
                    <img src={profileImageUrl} alt="Profile" onError={() => setProfileImageUrl('')}
                      style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', border: '1px solid rgba(255,255,255,0.15)' }}
                    />
                  ) : (
                    <div style={{
                      width: 28, height: 28, borderRadius: '50%',
                      background: '#336B55',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 11, fontWeight: 700, color: '#fff' }}>
                      {(tenant?.owner_name || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                </div>
                {isExpanded && (
                  <div style={{ flex: 1, overflow: 'hidden', textAlign: 'left' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {tenant?.owner_name || 'User'}
                    </div>
                    <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', textTransform: 'capitalize' }}>
                      {tenant?.plan || 'free'}
                    </div>
                  </div>
                )}
              </div>
              {isExpanded && (
                <div style={{ flexShrink: 0 }}>
                  
                  <div id="user-menu-container" style={{ position: 'relative' }}>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowUserMenu(!showUserMenu);
                      }}
                      style={{
                        width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: showUserMenu ? 'rgba(255,255,255,0.1)' : 'transparent', border: 'none', borderRadius: 8,
                        color: 'rgba(255,255,255,0.7)', cursor: 'pointer', transition: 'all 0.2s'
                      }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                      onMouseLeave={e => e.currentTarget.style.background = showUserMenu ? 'rgba(255,255,255,0.1)' : 'transparent'}
                    >
                      <MoreVertical size={18} />
                    </button>

                    {showUserMenu && (
                      <div style={{
                        position: 'absolute', bottom: '110%', right: 0, 
                        background: 'var(--panel-bg)', border: '1px solid var(--border-strong)',
                        borderRadius: 12, padding: 6, minWidth: 160, zIndex: 100,
                        boxShadow: '0 10px 25px rgba(0,0,0,0.2)'
                      }}>


                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowUserMenu(false);
                            setShowLogoutConfirm(true);
                          }}
                          style={{
                            width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                            padding: '8px 12px', background: 'transparent', border: 'none',
                            borderRadius: 8, color: 'var(--destructive)', fontSize: 13, fontWeight: 500,
                            cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s'
                          }}
                          onMouseEnter={e => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.1)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <LogOut size={15} />
                          Log Out
                        </button>
                      </div>
                    )}
                  </div>

                </div>
              )}
            </div>
          </div>
      </aside>
      <ConfirmModal
        show={showLogoutConfirm}
        title="Sign Out"
        message="Are you sure you want to log out of your account?"
        confirmText="Log Out"
        onConfirm={() => {
          setShowLogoutConfirm(false);
          onLogout();
        }}
        onCancel={() => setShowLogoutConfirm(false)}
      />
    </>
  );
}

// ─── Dashboard Shell ──────────────────────────────────────────────────────────
export function DashboardShell({ title, subtitle, children, tenant, onLogout, customTitleNode, headerActions, sidebarBottomNode }: {
  title?: string; subtitle?: string; children: React.ReactNode;
  tenant: Tenant|null; onLogout: ()=>void;
  customTitleNode?: React.ReactNode;
  headerActions?: React.ReactNode;
  sidebarBottomNode?: React.ReactNode;
}) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);
  const [bellOpenSnapshotAt, setBellOpenSnapshotAt] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  // Match ThemeProvider defaultTheme="dark" until mounted to avoid SSR/client mismatch
  const isDark = !mounted || resolvedTheme !== 'light';
  const [liveChats, setLiveChats] = useState<Array<{
    session_id: string;
    user_name?: string | null;
    user_email?: string | null;
    updated_at?: string | null;
    mode?: string | null;
    last_user_at?: string | null;
    last_message_at?: string | null;
    last_message?: string | null;
    last_user_message?: string | null;
    pending_user_messages?: number | null;
  }>>([]);
  const lastBellViewedAtRef = useRef(0);
  const lastActivityMapRef = useRef<Record<string, number>>({});
  const didPrimeActivityRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioEnabledRef = useRef(false);

  const parseServerDate = useCallback((value?: string | null) => {
    const raw = String(value || '').trim();
    if (!raw) return null;

    let normalized = raw.replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(normalized)) {
      normalized = `${normalized}Z`;
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?[+-]\d{2}$/.test(normalized)) {
      normalized = `${normalized}:00`;
    }

    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) return parsed;
    return null;
  }, []);

  const formatRelativeTime = useCallback((value?: string | null) => {
    if (!value) return 'now';
    const dt = parseServerDate(value);
    if (!dt) return 'now';

    const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
  }, [parseServerDate]);

  const shortSessionId = useCallback((sessionId?: string | null) => {
    const val = String(sessionId || '').trim();
    if (!val) return 'unknown';
    return val.length > 12 ? `${val.slice(0, 12)}...` : val;
  }, []);

  const liveChatLabel = useCallback((row: {
    session_id: string;
    user_name?: string | null;
    user_email?: string | null;
  }) => {
    const name = String(row.user_name || '').trim();
    if (name) return name;
    const email = String(row.user_email || '').trim();
    if (email) return email;
    return shortSessionId(row.session_id);
  }, [shortSessionId]);

  const getActivityTs = useCallback((row: {
    last_user_at?: string | null;
    last_message_at?: string | null;
    updated_at?: string | null;
  }) => {
    return (
      parseServerDate(String(row.last_user_at || row.last_message_at || row.updated_at || ''))?.getTime() || 0
    );
  }, [parseServerDate]);

  const lastPingAtRef = useRef(0);

  const playNotificationPing = useCallback(() => {
    if (typeof window === 'undefined') return;
    
    console.log('[Notification] playNotificationPing triggered');
    if (!audioEnabledRef.current) {
        console.log('[Notification] Aborted: audioEnabledRef is false (no prior user interaction)');
        return;
    }

    // ── Read notification preferences from localStorage ──
    let prefs = {
      soundEnabled: true,
      volume: 60,
      throttleCooldownMs: 30000,
      snoozedUntil: null as number | null,
    };
    try {
      const raw = localStorage.getItem('frosty_notification_prefs');
      if (raw) prefs = { ...prefs, ...JSON.parse(raw) };
    } catch { /* use defaults */ }

    // Master sound toggle
    if (!prefs.soundEnabled) {
        console.log('[Notification] Aborted: soundEnabled is false in settings');
        return;
    }

    // Snooze check
    if (prefs.snoozedUntil && prefs.snoozedUntil > Date.now()) {
        console.log('[Notification] Aborted: snoozed until', new Date(prefs.snoozedUntil));
        return;
    }

    // Throttle cooldown
    const now = Date.now();
    const timeSinceLast = now - lastPingAtRef.current;
    if (timeSinceLast < prefs.throttleCooldownMs) {
        console.log(`[Notification] Aborted: throttled. Cooldown left: ${prefs.throttleCooldownMs - timeSinceLast}ms`);
        return;
    }
    lastPingAtRef.current = now;

    console.log('[Notification] Proceeding to generate and play WAV');

    // Generate a WAV in-memory and play via HTMLAudioElement.
    // Unlike AudioContext oscillators, Audio.play() works when the tab
    // is minimized or in the background.
    try {
      const sampleRate = 22050;
      const duration = 0.4; // seconds
      const numSamples = Math.floor(sampleRate * duration);
      const vol = Math.max(0.05, prefs.volume / 100);

      // Generate two-tone chime: 920Hz + 1380Hz (offset by 120ms)
      const samples = new Float32Array(numSamples);
      const tone1Freq = 920;
      const tone2Freq = 1380;
      const tone2StartSample = Math.floor(sampleRate * 0.12);

      for (let i = 0; i < numSamples; i++) {
        const t = i / sampleRate;
        let sample = 0;

        // Tone 1: 920Hz with envelope (attack 20ms, decay to silence by 220ms)
        if (t < 0.24) {
          const env1 = t < 0.02
            ? (t / 0.02) // attack
            : Math.exp(-8 * (t - 0.02)); // exponential decay
          sample += Math.sin(2 * Math.PI * tone1Freq * t) * env1 * 0.5;
        }

        // Tone 2: 1380Hz starting at 120ms with envelope
        if (i >= tone2StartSample && t < 0.38) {
          const t2 = t - 0.12;
          const env2 = t2 < 0.02
            ? (t2 / 0.02)
            : Math.exp(-8 * (t2 - 0.02));
          sample += Math.sin(2 * Math.PI * tone2Freq * t) * env2 * 0.3;
        }

        samples[i] = sample * vol;
      }

      // Encode as 16-bit PCM WAV
      const numChannels = 1;
      const bitsPerSample = 16;
      const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
      const blockAlign = numChannels * (bitsPerSample / 8);
      const dataSize = numSamples * numChannels * (bitsPerSample / 8);
      const buffer = new ArrayBuffer(44 + dataSize);
      const view = new DataView(buffer);

      // WAV header
      const writeStr = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + dataSize, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true); // subchunk1 size
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, numChannels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, byteRate, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, bitsPerSample, true);
      writeStr(36, 'data');
      view.setUint32(40, dataSize, true);

      // Write samples
      let offset = 44;
      for (let i = 0; i < numSamples; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        offset += 2;
      }

      const blob = new Blob([buffer], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.volume = Math.min(1, vol);
      audio.play().catch(() => { /* browser may still block if zero interaction */ });
      audio.onended = () => URL.revokeObjectURL(url);
    } catch {
      // silent fallback
    }
  }, []);

  const newLiveChats = useMemo(() => {
    const threshold = bellOpen ? bellOpenSnapshotAt : lastBellViewedAtRef.current;
    return liveChats.filter((row) => getActivityTs(row) > threshold);
  }, [liveChats, bellOpen, bellOpenSnapshotAt, getActivityTs]);

  const olderLiveChats = useMemo(() => {
    const fresh = new Set(newLiveChats.map((x) => x.session_id));
    return liveChats.filter((row) => !fresh.has(row.session_id));
  }, [liveChats, newLiveChats]);

  const toggleBell = useCallback(() => {
    audioEnabledRef.current = true;
    setBellOpen((prev) => {
      const next = !prev;
      if (next) {
        setBellOpenSnapshotAt(lastBellViewedAtRef.current);
        lastBellViewedAtRef.current = Date.now();
      }
      return next;
    });
  }, []);

  const fetchLiveChats = useCallback(async () => {
    if (!tenant) {
      setLiveChats([]);
      return;
    }

    try {
      const res = await axios.get(`${API}/admin/live-signals`, {
        withCredentials: true,
        headers: adminHeaders(),
      });

      const rows = Array.isArray(res.data) ? res.data : [];
      const now = Date.now();
      const active = rows
        .filter((row: any) => {
          const mode = String(row?.mode || '').toLowerCase();
          const lastUser = parseServerDate(String(row?.last_user_at || ''));
          const freshUser = !!lastUser && (now - lastUser.getTime()) <= (10 * 60 * 1000);
          return mode === 'human' || freshUser;
        })
        .sort((a: any, b: any) => {
          const aMode = String(a?.mode || '').toLowerCase() === 'human' ? 1 : 0;
          const bMode = String(b?.mode || '').toLowerCase() === 'human' ? 1 : 0;
          if (aMode !== bMode) return bMode - aMode;

          const aPending = Number(a?.pending_user_messages || 0);
          const bPending = Number(b?.pending_user_messages || 0);
          if (aPending !== bPending) return bPending - aPending;

          const at = parseServerDate(String(a?.last_user_at || a?.last_message_at || a?.updated_at || ''))?.getTime() || 0;
          const bt = parseServerDate(String(b?.last_user_at || b?.last_message_at || b?.updated_at || ''))?.getTime() || 0;
          return bt - at;
        })
        .slice(0, 20);

      const nextMap: Record<string, number> = {};
      let hasNewActivity = false;
      for (const row of active) {
        const ts = getActivityTs(row as any);
        nextMap[String((row as any)?.session_id || '')] = ts;
        const prevTs = lastActivityMapRef.current[String((row as any)?.session_id || '')] || 0;
        if (ts > prevTs && prevTs > 0) {
          hasNewActivity = true;
        }
      }

      if (didPrimeActivityRef.current && hasNewActivity && !bellOpen) {
        playNotificationPing();
      }

      lastActivityMapRef.current = nextMap;
      didPrimeActivityRef.current = true;

      setLiveChats(active);
    } catch {
      // Keep previous live-chat state on transient polling errors.
    }
  }, [tenant, parseServerDate, getActivityTs, playNotificationPing, bellOpen]);

  // Hydration-safe mount + mobile detection + unlock audio on first interaction
  useEffect(() => {
    setMounted(true);
    const checkMobile = () => setIsMobile(window.innerWidth < 1024);
    checkMobile();
    window.addEventListener('resize', checkMobile);

    // Browsers block audio until a user gesture. Unlock on any click/keydown.
    const unlockAudio = () => {
      audioEnabledRef.current = true;
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
    window.addEventListener('click', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    return () => {
      window.removeEventListener('resize', checkMobile);
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // Auto-collapse based on screen width if desired, or persistence
  useEffect(() => {
    const saved = localStorage.getItem('sidebar_expanded');
    if (saved !== null) setIsExpanded(saved === 'true');
  }, []);

  useEffect(() => {
    if (!tenant) {
      setLiveChats([]);
      return;
    }

    // Pre-fill initial state once
    fetchLiveChats();

    let eventSource: EventSource | null = null;
    let reconnectTimeout: NodeJS.Timeout;
    let reconnectDelay = 1000;
    const MAX_DELAY = 30000;

    const tid = String((tenant as any)?.tenant_id || (tenant as any)?.id || '').trim();
    if (!tid) return;

    const connectSSE = () => {
      // Next.js rewrites buffer SSE in local dev, so connect to backend directly for local hosts.
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
      const configuredApi = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/$/, '');
      const localBackendBase = /^https?:\/\//i.test(configuredApi)
        ? configuredApi.replace(/\/api$/, '')
        : 'http://127.0.0.1:8000';
      const sseBase = API;
      const sseUrl = `${sseBase}/admin/live-stream/${encodeURIComponent(tid)}`;

      eventSource = new EventSource(sseUrl);

      eventSource.onopen = () => {
        console.log('[SSE] Connected to live-stream for tenant:', tid, 'via', sseUrl);
        reconnectDelay = 1000; // reset on successful connect
      };

      // Heartbeat listener — keeps connection alive, no action needed
      eventSource.addEventListener('ping', () => {
        // heartbeat received — connection alive
      });

      eventSource.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          
          setLiveChats(prev => {
            let existing = prev.find((p: any) => p.session_id === data.session_id);
            if (existing) {
                // Update existing
                const updated = {
                    ...existing,
                    last_user_at: data.timestamp,
                    last_user_message: data.user_message,
                    last_message: data.user_message,
                    pending_user_messages: Number(existing.pending_user_messages || 0) + 1,
                    updated_at: data.timestamp
                };
                return [updated, ...prev.filter((p: any) => p.session_id !== data.session_id)];
            } else {
                // Insert new tracked chat
                const newItem = {
                    session_id: data.session_id,
                    last_user_at: data.timestamp,
                    last_user_message: data.user_message,
                    last_message: data.user_message,
                    mode: 'ai',
                    pending_user_messages: 1,
                    updated_at: data.timestamp
                };
                return [newItem, ...prev];
            }
          });
          
          // Play ping for incoming events
          playNotificationPing();

        } catch (err) {
          console.error("[SSE] parse error", err);
        }
      };

      eventSource.onerror = () => {
        if (eventSource) {
          eventSource.close();
        }
        // Exponential backoff — don't hammer the server
        clearTimeout(reconnectTimeout);
        reconnectTimeout = setTimeout(() => {
          console.log(`[SSE] Reconnecting in ${reconnectDelay}ms...`);
          reconnectDelay = Math.min(reconnectDelay * 2, MAX_DELAY);
          connectSSE();
        }, reconnectDelay);
      };
    };

    connectSSE();

    return () => {
      if (eventSource) {
        eventSource.close();
      }
      clearTimeout(reconnectTimeout);
    };
  }, [tenant, fetchLiveChats, bellOpen, playNotificationPing]);

  const handleToggleSidebar = (val: boolean) => {
    setIsExpanded(val);
    localStorage.setItem('sidebar_expanded', String(val));
  };

  return (
    <div style={{ minHeight:'100vh', background:'var(--background)', color:'var(--foreground)' }} className="dashboard-root">
      {/* Cursor-reactive aura orbs moved to GlobalBackground */}
      <style>{`
        *,*::before,*::after{box-sizing:border-box;}
        @keyframes spin{to{transform:rotate(360deg);}}
        @keyframes pulse{0%,100%{opacity:1;}50%{opacity:0.4;}}
        @keyframes fadeUp{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:translateY(0);}}
        .fade-up{animation:fadeUp 0.3s ease forwards;}
        ::-webkit-scrollbar{width:3px;}::-webkit-scrollbar-track{background:transparent;}::-webkit-scrollbar-thumb{background:rgba(0,0,0,0.1);border-radius:99px;}
        .dark ::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.1);}
        @media(min-width:1024px){
          .lg\\:translate-x-0{transform:translateX(0)!important;}
          .lg\\:hidden{display:none!important;}
          .dash-hide-mobile-aside { transform: translateX(0) !important; }
        }
        @media(max-width:1024px){
          .dash-flex-row{flex-direction:column!important;}
          .dash-side-nav{width:100%!important;}
          .dash-hide-mobile-aside { transform: translateX(-100%) !important; }
        }
        @media(max-width:900px){.dash-grid-2{grid-template-columns:1fr!important;}.dash-grid-3{grid-template-columns:1fr!important;}}
        @media(max-width:768px){.dash-grid-stats{grid-template-columns:repeat(2,1fr)!important;}.dash-grid-stats-6{grid-template-columns:repeat(2,1fr)!important;}.dash-conversations-grid{grid-template-columns:1fr!important;}.dash-hide-mobile{display:none!important;}.dash-header-pad{padding:8px 12px!important;}.dash-content-pad{padding:12px!important;}.dash-main-pad{padding:0 12px 12px!important;}}
        .dash-flex-row{display:flex;gap:24px;align-items:flex-start;}
        .dash-side-nav{width:260px;flex-shrink:0;display:flex;flex-direction:column;gap:8px;}
        .dash-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:20px;}
        .dash-grid-3{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;}
        .dash-grid-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;}
        .dash-grid-stats-6{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;}
        @media(min-width:1400px){.dash-grid-stats-6{grid-template-columns:repeat(6,1fr);}}
        input,select,textarea{color:var(--foreground)!important;}
        select option{background:var(--background-flat);color:var(--foreground);}
        .glass-panel{background:var(--panel-bg);box-shadow:var(--lt-shadow,var(--neu-shadow));border:1px solid var(--panel-border);border-radius:20px;transition:all 0.25s ease;}
        .glass-panel:hover{transform:translateY(-2px);box-shadow:var(--lt-shadow-hover,0 10px 30px rgba(22,22,22,.06));border-color:var(--lt-border,var(--panel-border));}
        .dark .glass-panel:hover{transform:translateY(-4px);box-shadow:0 20px 48px rgba(0,0,0,0.5);border-color:rgba(255,255,255,0.1);}
        .page-section{margin-bottom:24px;}
        .main-content-area{background:#F7F5F1;}
        .dark .main-content-area{background:transparent;}
      `}</style>
      <Sidebar 
        tenant={tenant} 
        open={open} 
        onClose={() => setOpen(false)} 
        onLogout={onLogout}
        isExpanded={isExpanded}
        setIsExpanded={handleToggleSidebar}
        sidebarBottomNode={sidebarBottomNode}
      />
      <main className="dashboard-main-content" style={{ 
        position:'relative',
        zIndex:10,
        height:'100vh', 
        overflowY:'auto',
        overflowX:'hidden',
        display:'flex', 
        flexDirection:'column',
        marginLeft: (!mounted || open || isMobile) ? 0 : (isExpanded ? 260 : 80),
        transition: 'margin-left 0.4s cubic-bezier(0.4,0,0.2,1)' }} className="main-content-area">

        <div className="dash-header-pad" style={{ display:'flex', alignItems:'center', justifyContent: 'space-between', padding:'12px 32px', position: 'sticky', top: 0, background: 'var(--background)', borderBottom: '1px solid var(--border-subtle)', zIndex: 50 }}>
           <div className="flex items-center gap-2 md:gap-4 min-w-0 flex-1">
             <button onClick={() => setOpen(true)} className="lg:hidden shrink-0" style={{ width:36, height:36, background:'var(--input-bg)',border:'1px solid var(--border-strong)',borderRadius:10,display:'flex',alignItems:'center',justifyContent:'center',cursor:'pointer',color:'var(--foreground)' }}>
               <Menu size={18} />
             </button>
             {customTitleNode ? customTitleNode : title ? (
               <div className="min-w-0">
                  <h1 style={{ fontWeight: 700, fontSize: 24, color: 'var(--foreground)', marginBottom: 0, letterSpacing: '-0.02em' }} className="truncate">{title}</h1>

               </div>
             ) : null}
           </div>
           
           <div className="flex items-center gap-1.5 md:gap-3 ml-auto shrink-0">
             {headerActions && <div className="flex items-center gap-1.5 md:gap-2 mr-1">{headerActions}</div>}
             <div style={{ position: 'relative' }}>
               <button onClick={toggleBell} style={{ width:36, height:36, background:'var(--input-bg)',border:'1px solid var(--border-strong)',borderRadius:10,display:'flex',alignItems:'center',justifyContent:'center',cursor:'pointer',color:'var(--foreground)',position:'relative',transition:'all 0.2s' }} onMouseEnter={e => e.currentTarget.style.background='var(--sidebar-hover)'} onMouseLeave={e => e.currentTarget.style.background='var(--input-bg)'}>
                 <Bell size={18} />
                   {liveChats.length > 0 ? (
                     <div style={{ position:'absolute', top:5, right:5, minWidth:16, height:16, borderRadius:999, background:'#f59e0b', color:'#fff', fontSize:10, fontWeight:700, display:'flex', alignItems:'center', justifyContent:'center', padding:'0 4px', boxShadow:'0 0 10px rgba(245,158,11,0.6)' }}>
                       {liveChats.length > 9 ? '9+' : liveChats.length}
                     </div>
                   ) : (
                     <div style={{ position:'absolute', top:8, right:10, width:8, height:8, borderRadius:'50%', background:'var(--blue-accent)', boxShadow:'0 0 10px var(--blue-accent)' }} />
                   )}
               </button>
               
{bellOpen && (
                <>
                  <div style={{ position:'fixed', inset:0, zIndex:5 }} onClick={() => setBellOpen(false)} />
                  <div style={{ position:'absolute', top:'100%', right:0, marginTop:10, width:320, background: isDark ? '#0d1117' : 'var(--panel-bg)', backdropFilter:'var(--panel-backdrop)', border: isDark ? '1px solid rgba(var(--blue-rgb), 0.2)' : '1px solid var(--panel-border)', borderRadius:16, padding:'16px', zIndex:50, boxShadow: isDark ? '0 8px 32px rgba(var(--blue-rgb), 0.25), 0 16px 48px rgba(56, 189, 248, 0.15)' : 'var(--neu-shadow)' }} className="fade-up">
                   <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
                     <div style={{ fontWeight:600, fontSize:14, color:'var(--foreground)' }}>Notifications</div>
                     <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                       {newLiveChats.length > 0 && (
                         <div style={{ color:'#ef4444', fontSize:11, fontWeight:700 }}>
                           {newLiveChats.length} new
                         </div>
                       )}
                       {liveChats.length > 0 && (
                         <div style={{ color:'#f59e0b', fontSize:11, fontWeight:700 }}>
                           {liveChats.length} live
                         </div>
                       )}
                     </div>
                   </div>
                   
                   <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                     {liveChats.length === 0 ? (
                       <div style={{ padding:'12px', background:'var(--input-bg)', border:'1px solid var(--border-strong)', borderRadius:10 }}>
                         <div style={{ fontSize:12, fontWeight:600, color:'var(--foreground)', marginBottom:4 }}>No active user conversations right now</div>
                         <div style={{ fontSize:11, color:'var(--text-muted)' }}>New user messages and live human handoffs will appear instantly here.</div>
                       </div>
                     ) : (
                       <>
                         {newLiveChats.length > 0 && (
                           <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                             <div style={{ fontSize:11, fontWeight:700, color:'#ef4444', letterSpacing:'0.02em' }}>
                               New Since Last Open
                             </div>
                             {newLiveChats.map((row) => (
                               <button
                                 key={`notif_new_${row.session_id}`}
                                 onClick={() => {
                                   setBellOpen(false);
                                   router.push(`/dashboard/conversations/${encodeURIComponent(row.session_id)}`);
                                 }}
                                 style={{ padding:'12px', background:'rgba(239,68,68,0.08)', border:'1px solid rgba(239,68,68,0.24)', borderRadius:10, cursor:'pointer', textAlign:'left' }}
                               >
                                 <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
                                   <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                                     <div style={{ fontSize:12, fontWeight:700, color:'#ef4444' }}>
                                       {String(row.mode || '').toLowerCase() === 'human' ? 'Live human handoff' : 'User active with bot'}
                                     </div>
                                     {Number(row.pending_user_messages || 0) > 0 && (
                                       <div style={{ padding:'1px 6px', borderRadius:999, fontSize:10, fontWeight:700, background:'rgba(239,68,68,0.14)', color:'#ef4444', border:'1px solid rgba(239,68,68,0.26)' }}>
                                         {Number(row.pending_user_messages)} pending
                                       </div>
                                     )}
                                   </div>
                                   <div style={{ fontSize:10, color:'var(--text-muted)' }}>
                                     {formatRelativeTime(row.last_user_at || row.last_message_at || row.updated_at)}
                                   </div>
                                 </div>
                                 <div style={{ fontSize:12, color:'var(--foreground)', marginTop:4 }}>{liveChatLabel(row)}</div>
                                 <div style={{ fontSize:10, color:'var(--text-muted)', marginTop:4, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                                   {String(row.last_user_message || row.last_message || 'No preview').trim()}
                                 </div>
                                 <div style={{ fontSize:10, color:'var(--text-muted)', marginTop:6 }}>Open chat: {shortSessionId(row.session_id)}</div>
                               </button>
                             ))}
                           </div>
                         )}

                         {olderLiveChats.length > 0 && (
                           <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                             <div style={{ fontSize:11, fontWeight:700, color:'#f59e0b', letterSpacing:'0.02em' }}>
                               Active Conversations
                             </div>
                             {olderLiveChats.map((row) => (
                               <button
                                 key={`notif_${row.session_id}`}
                                 onClick={() => {
                                   setBellOpen(false);
                                   router.push(`/dashboard/conversations/${encodeURIComponent(row.session_id)}`);
                                 }}
                                 style={{ padding:'12px', background:'rgba(245,158,11,0.09)', border:'1px solid rgba(245,158,11,0.22)', borderRadius:10, cursor:'pointer', textAlign:'left' }}
                               >
                                 <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
                                   <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                                     <div style={{ fontSize:12, fontWeight:700, color:'#f59e0b' }}>
                                       {String(row.mode || '').toLowerCase() === 'human' ? 'Live human handoff' : 'User active with bot'}
                                     </div>
                                     {Number(row.pending_user_messages || 0) > 0 && (
                                       <div style={{ padding:'1px 6px', borderRadius:999, fontSize:10, fontWeight:700, background:'rgba(239,68,68,0.14)', color:'#ef4444', border:'1px solid rgba(239,68,68,0.26)' }}>
                                         {Number(row.pending_user_messages)} pending
                                       </div>
                                     )}
                                   </div>
                                   <div style={{ fontSize:10, color:'var(--text-muted)' }}>
                                     {formatRelativeTime(row.last_user_at || row.last_message_at || row.updated_at)}
                                   </div>
                                 </div>
                                 <div style={{ fontSize:12, color:'var(--foreground)', marginTop:4 }}>{liveChatLabel(row)}</div>
                                 <div style={{ fontSize:10, color:'var(--text-muted)', marginTop:4, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
                                   {String(row.last_user_message || row.last_message || 'No preview').trim()}
                                 </div>
                                 <div style={{ fontSize:10, color:'var(--text-muted)', marginTop:6 }}>Open chat: {shortSessionId(row.session_id)}</div>
                               </button>
                             ))}
                           </div>
                         )}
                       </>
                     )}
                   </div>
                 </div>
               </>
             )}
             </div>
           </div>
        </div>
        {/* Page content */}
        <div style={{ padding:'24px', flex:1 }} className="fade-up dash-content-pad">{children}</div>
      </main>
    </div>
  );
}

// ─── Loading screen ───────────────────────────────────────────────────────────
export function LoadingScreen() {
  return (
    <div style={{ minHeight:'100vh',background:'var(--background)',display:'flex',alignItems:'center',justifyContent:'center' }}>
      <style>{`
        @keyframes frostSnowSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>

      <div style={{ width:56, height:56, display:'grid', placeItems:'center', animation:'frostSnowSpin 1.2s linear infinite' }}>
        <Snowflake size={32} strokeWidth={1.9} color="var(--blue-accent)" />
      </div>
    </div>
  );
}

// ─── Glass Card ───────────────────────────────────────────────────────────────
export function Card({ title, action, children, style, className }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; style?: React.CSSProperties; className?: string }) {
  return (
    <div className={`glass-panel ${className || ""}`} style={{ overflow: 'hidden', ...style }}>
      {title && (
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border-strong)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--foreground)' }}>{title}</span>
          {action}
        </div>
      )}
      <div style={{ padding: '24px' }}>
        {children}
      </div>
    </div>
  );
}

// ─── Section header ───────────────────────────────────────────────────────────
export function SectionHeader({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div style={{ display:'flex',alignItems:'center',gap:9,marginBottom:18 }}>
      <div style={{ width:32,height:32,borderRadius:8,background:'var(--blue-glow)',border:'1px solid rgba(var(--blue-rgb),0.22)',display:'flex',alignItems:'center',justifyContent:'center',color:'var(--blue-primary)' }}>{icon}</div>
      <div style={{ fontWeight:600,fontSize:14,color:'var(--foreground)' }}>{title}</div>
    </div>
  );
}

// ─── Primary button ───────────────────────────────────────────────────────────
export function PrimaryBtn({ children, onClick, disabled, style }: { children: React.ReactNode; onClick?: ()=>void; disabled?: boolean; style?: React.CSSProperties }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{ display:'inline-flex',alignItems:'center',justifyContent:'center',gap:7,padding:'10px 20px',background:'linear-gradient(135deg, var(--blue-primary), var(--blue-deep))',border:'none',borderRadius:10,cursor:disabled?'not-allowed':'pointer',opacity:disabled?0.65:1,fontWeight:600,fontSize:13,color:'#fff',transition:'all 0.2s',...style }}
      onMouseEnter={e=>{if(!disabled){const b=e.currentTarget as HTMLButtonElement;b.style.transform='translateY(-2px)';b.style.boxShadow='0 6px 24px rgba(var(--blue-rgb),0.3)';}}}
      onMouseLeave={e=>{const b=e.currentTarget as HTMLButtonElement;b.style.transform='translateY(0)';b.style.boxShadow='none';}}>
      {children}
    </button>
  );
}

// ─── Confirm Modal ───────────────────────────────────────────────────────────
export function ConfirmModal({
  show,
  title,
  message,
  onConfirm,
  onCancel,
  confirmText = 'Delete',
  cancelText = 'Cancel',
  isDanger = true
}: {
  show: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmText?: string;
  cancelText?: string;
  isDanger?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!show || !mounted) return null;

  return createPortal(
    <div style={{
      position: 'fixed',
      inset: 0,
      zIndex: 99999,
      background: 'rgba(15, 23, 14, 0.45)', // Premium forest-green tinted overlay
      backdropFilter: 'blur(10px) saturate(1.2)',
      WebkitBackdropFilter: 'blur(10px) saturate(1.2)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16,
      animation: 'modalFadeIn 0.25s ease-out'
    }}>
      <style>{`
        @keyframes modalFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes modalScaleIn {
          from { transform: scale(0.96); opacity: 0; }
          to { transform: scale(1); opacity: 1; }
        }
      `}</style>
      <div style={{
        background: 'var(--panel-bg)',
        border: '1px solid var(--panel-border)',
        borderRadius: 28,
        width: '100%',
        maxWidth: 480,
        boxShadow: 'var(--neu-shadow), 0 20px 48px rgba(0,0,0,0.18)',
        overflow: 'hidden',
        animation: 'modalScaleIn 0.28s cubic-bezier(0.16, 1, 0.3, 1)',
        display: 'flex',
        flexDirection: 'column'
      }}>
        {/* Top accent bar */}
        <div style={{
          height: 4,
          background: 'linear-gradient(90deg, var(--blue-primary), var(--blue-deep))'
        }} />

        {/* Content */}
        <div style={{ padding: '32px 32px 24px' }}>
          <h3 style={{
            fontWeight: 700,
            fontSize: 21,
            color: 'var(--foreground)',
            marginBottom: 10
          }}>
            {title}
          </h3>
          <p style={{
            fontSize: 14,
            color: 'var(--text-muted-heavy)',
            lineHeight: 1.6,
            margin: 0
          }}>
            {message}
          </p>
        </div>

        {/* Footer Actions */}
        <div style={{
          padding: '0 32px 32px',
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 12 }}>
          <button
            onClick={onCancel}
            style={{
              padding: '10px 22px',
              borderRadius: 12,
              border: '1px solid var(--border-strong)',
              background: 'var(--input-bg)',
              color: 'var(--text-muted-heavy)',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s'
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = 'var(--panel-bg)';
              e.currentTarget.style.color = 'var(--foreground)';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = 'var(--input-bg)';
              e.currentTarget.style.color = 'var(--text-muted-heavy)';
            }}
          >
            {cancelText}
          </button>
          <button
            onClick={onConfirm}
            style={{
              padding: '10px 24px',
              borderRadius: 12,
              border: 'none',
              background: 'linear-gradient(135deg, var(--blue-primary), var(--blue-deep))',
              color: '#fff',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s',
              boxShadow: '0 4px 12px rgba(var(--blue-rgb), 0.25)'
            }}
            onMouseEnter={e => {
              e.currentTarget.style.transform = 'translateY(-1px)';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.transform = 'translateY(0)';
            }}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Input style ──────────────────────────────────────────────────────────────
export const inputStyle: React.CSSProperties = {
  background:'var(--input-bg)',border:'1px solid var(--input-border)',borderRadius:12,padding:'10px 13px',color:'var(--foreground)',fontSize:13,outline:'none',width:'100%',
};

export const labelStyle: React.CSSProperties = {
  display:'block',fontSize:12,color:'var(--text-muted)',marginBottom:5,fontWeight:500,
};

