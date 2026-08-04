'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import {
  Bot, BookOpen, MessageSquare, BarChart3, Plug, CreditCard,
  ChevronRight, Zap, TrendingUp, Activity,
  X, AlertTriangle, Sparkles, FileText, RefreshCw,
  Settings, ArrowRight, MessageCircle, UserPlus, Key, Code
} from 'lucide-react';
import {
  AreaChart, Area, ResponsiveContainer,
  PieChart, Pie, Cell,
} from 'recharts';
import { useAuth, DashboardShell, getToken } from './_shared';
import AnimatedNumber from '@/components/AnimatedNumber';
import { DashboardPageSkeleton } from '@/components/DashboardSkeleton';
import DashboardAnalytics from '@/components/DashboardAnalytics';

const API = (process.env.NEXT_PUBLIC_API_URL || '/api').replace(/\/+$/, '');
/** Join API base + path without duplicating `/api` when base already ends with it. */
function apiUrl(path: string) {
  const p = path.startsWith('/') ? path : `/${path}`;
  if (API === '/api' || API.endsWith('/api')) {
    // Base already includes /api → strip leading /api from path if present
    return `${API}${p.replace(/^\/api(?=\/)/, '')}`;
  }
  return `${API}${p}`;
}

// ─── Types ─────────────────────────────────────────────────────────────────────
interface InsightCardData {
  id: string;
  icon: React.ReactNode;
  iconColor: string;
  insight: string;
  actionLabel: string;
  actionPath: string;
}

// ─── Design Tokens (unchanged — same palette, same variables) ─────────────────
const T = {
  card: 'var(--lt-card)',
  hero: 'var(--lt-hero-card)',
  quote: 'var(--lt-quote-card)',
  surface: 'var(--lt-surface)',
  border: 'var(--lt-border)',
  divider: 'var(--lt-divider)',
  primary: 'var(--lt-primary)',
  primaryHover: 'var(--lt-primary-hover)',
  sage: 'var(--lt-sage)',
  lightSage: 'var(--lt-light-sage)',
  gold: 'var(--lt-gold)',
  text: 'var(--lt-text-primary)',
  textSec: 'var(--lt-text-secondary)',
  textMuted: 'var(--lt-text-muted)',
  success: 'var(--lt-success)',
  warning: 'var(--lt-warning)',
  error: 'var(--lt-error)',
  shadow: 'var(--lt-shadow)',
  shadowHover: 'var(--lt-shadow-hover)',
};

const FONT = 'Outfit, sans-serif';

// ─── Card Shell (unchanged) ────────────────────────────────────────────────────
function LCard({
  children, style, onClick, className,
}: { children: React.ReactNode; style?: React.CSSProperties; onClick?: () => void; className?: string }) {
  const [hovered, setHovered] = useState(false);
  return (
    <div
      className={className}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        background: T.card,
        border: `1px solid ${T.border}`,
        borderRadius: 20,
        boxShadow: hovered ? T.shadowHover : T.shadow,
        transition: 'all 0.22s ease',
        transform: hovered && onClick ? 'translateY(-1px)' : 'none',
        cursor: onClick ? 'pointer' : 'default',
        ...style }}
    >
      {children}
    </div>
  );
}

// ─── Section Label (unchanged) ─────────────────────────────────────────────────
function SectionLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: T.textMuted, letterSpacing: '0.07em', textTransform: 'uppercase' }}>
        {children}
      </span>
      {right}
    </div>
  );
}

function ViewAllLink({ href }: { href: string }) {
  const router = useRouter();
  return (
    <button
      onClick={() => router.push(href)}
      style={{ fontSize: 12, color: T.primary, background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0, display: 'flex', alignItems: 'center', gap: 4 }}
    >
      View all <ChevronRight size={12} />
    </button>
  );
}

// ─── Sparkline (unchanged) ──────────────────────────────────────────────────────
function Sparkline({ color = T.primary }: { color?: string }) {
  const data = [
    { v: 40 }, { v: 55 }, { v: 38 }, { v: 62 }, { v: 50 }, { v: 70 }, { v: 60 },
  ];
  return (
    <ResponsiveContainer width="100%" height={40}>
      <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`spark_${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.18} />
            <stop offset="95%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          type="monotone" dataKey="v" stroke={color} strokeWidth={1.5}
          fill={`url(#spark_${color.replace('#', '')})`} dot={false} isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ─── Radial Gauge — new primitive used across the snapshot, health & insight zones ──
function RadialGauge({
  value, max = 100, size = 96, strokeWidth = 8, color = T.primary, trackColor, children,
}: {
  value: number; max?: number; size?: number; strokeWidth?: number; color?: string; trackColor?: string; children?: React.ReactNode;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct / 100);
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={trackColor || T.divider} strokeWidth={strokeWidth} />
        <circle
          cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={color} strokeWidth={strokeWidth}
          strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 1s cubic-bezier(0.4,0,0.2,1)' }}
        />
      </svg>
      {children && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {children}
        </div>
      )}
    </div>
  );
}

// ─── Flow metric (ring-backed) — replaces the boxed/divided stat grid ──────────
function FlowMetric({
  label, value, sub, trend, ring,
}: {
  label: string; value: React.ReactNode; sub?: string; trend?: string; ring?: { pct: number; color: string };
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: '1 1 200px', minWidth: 180 }}>
      {ring && (
        <RadialGauge value={ring.pct} size={54} strokeWidth={5} color={ring.color}>
          <span style={{ fontSize: 11, fontWeight: 700, color: T.text }}>{ring.pct}%</span>
        </RadialGauge>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: T.textMuted, fontWeight: 500, marginBottom: 2 }}>{label}</div>
        <div style={{ fontSize: 26, fontWeight: 700, color: T.text, lineHeight: 1.1 }}>{value}</div>
        {sub && <div style={{ fontSize: 11, color: T.textMuted, marginTop: 1 }}>{sub}</div>}
        {trend && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 3 }}>
            <TrendingUp size={10} color={T.success} />
            <span style={{ fontSize: 10, color: T.success, fontWeight: 500 }}>{trend}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Flow metric (spark-backed) — trend-flavoured sibling to FlowMetric ────────
function FlowMetricSpark({
  label, value, sub, sparkColor,
}: {
  label: string; value: React.ReactNode; sub?: string; sparkColor?: string;
}) {
  return (
    <div style={{ flex: '1 1 200px', minWidth: 180 }}>
      <div style={{ fontSize: 11, color: T.textMuted, fontWeight: 500, marginBottom: 2 }}>{label}</div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
        <div style={{ fontSize: 26, fontWeight: 700, color: T.text, lineHeight: 1.1 }}>{value}</div>
        <div style={{ width: 64, height: 26, flexShrink: 0, marginBottom: 2 }}>
          <Sparkline color={sparkColor || T.primary} />
        </div>
      </div>
      {sub && <div style={{ fontSize: 11, color: T.textMuted, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

// ─── Conversation Donut (unchanged) ─────────────────────────────────────────────
function ConversationDonut({ topics, total }: { topics: { topic: string; count: number }[]; total: number }) {
  const PALETTE = ['#3D7A62', '#5A9478', '#C89A57', '#DED3C5'];
  const top5 = topics.slice(0, 5);
  const data = top5.length > 0
    ? top5.map((t, i) => ({ name: t.topic, value: t.count, color: PALETTE[i % PALETTE.length] }))
    : [{ name: 'No data', value: 1, color: T.border }];
  const totalVal = top5.reduce((s, t) => s + t.count, 0) || total || 1;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
      <div style={{ position: 'relative', flexShrink: 0 }}>
        <PieChart width={100} height={100}>
          <Pie data={data} dataKey="value" cx={50} cy={50} innerRadius={30} outerRadius={48} strokeWidth={2} stroke={T.card}>
            {data.map((entry, i) => <Cell key={i} fill={entry.color} />)}
          </Pie>
        </PieChart>
        <div style={{
          position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
          fontSize: 13, fontWeight: 700, color: T.text, textAlign: 'center', lineHeight: 1.2 }}>
          {total.toLocaleString()}<br />
          <span style={{ fontSize: 9, fontWeight: 400, color: T.textMuted }}>Total</span>
        </div>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 7 }}>
        {data.map((item, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: item.color, flexShrink: 0 }} />
            <span style={{ flex: 1, fontSize: 12, color: T.textSec, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {item.name}
            </span>
            <span style={{ fontSize: 12, fontWeight: 600, color: T.textMuted }}>
              {totalVal > 0 ? Math.round((item.value / totalVal) * 100) : 0}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Connection badge — replaces the linear "Knowledge Health" progress bars ───
function ConnBadge({
  icon, label, connected,
}: { icon: React.ReactNode; label: string; connected: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
      <div style={{
        width: 34, height: 34, borderRadius: '50%',
        background: connected ? `${T.success}15` : T.surface,
        border: `1.5px solid ${connected ? T.success : T.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: connected ? T.success : T.textMuted,
        transition: 'all 0.2s ease' }}>
        {icon}
      </div>
      <span style={{ fontSize: 9.5, color: T.textMuted, textAlign: 'center', lineHeight: 1.2, whiteSpace: 'nowrap' }}>{label}</span>
    </div>
  );
}

// ─── Icon action — replaces the bordered Quick Action buttons ─────────────────
function IconAction({ label, icon, href }: { label: string; icon: React.ReactNode; href: string }) {
  const router = useRouter();
  const [hovered, setHovered] = useState(false);
  return (
    <button
      onClick={() => router.push(href)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7,
        background: 'none', border: 'none', cursor: 'pointer', padding: '4px 2px', width: '100%' }}
    >
      <div style={{
        width: 40, height: 40, borderRadius: '50%',
        background: hovered ? `${T.primary}18` : `${T.primary}0c`,
        border: `1px solid ${hovered ? T.primary + '50' : T.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.primary,
        transition: 'all 0.18s ease',
        transform: hovered ? 'translateY(-2px)' : 'none' }}>
        {icon}
      </div>
      <span style={{ fontSize: 10.5, color: T.textSec, fontWeight: 500, textAlign: 'center', lineHeight: 1.2 }}>{label}</span>
    </button>
  );
}

// ─── Timeline row — replaces both the Recent Conversations and Activity list rows ──
function TimelineRow({
  icon, title, sub, time, color, isLast,
}: { icon: React.ReactNode; title: string; sub: string; time: string; color: string; isLast?: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 12 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 1 }}>
        <div style={{
          width: 26, height: 26, borderRadius: '50%', flexShrink: 0,
          background: `${color}15`, border: `1px solid ${color}30`,
          display: 'flex', alignItems: 'center', justifyContent: 'center', color }}>
          {icon}
        </div>
        {!isLast && <div style={{ width: 1, flex: 1, minHeight: 14, background: T.divider, marginTop: 4 }} />}
      </div>
      <div style={{ flex: 1, minWidth: 0, paddingBottom: isLast ? 2 : 16 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
          <span style={{ fontSize: 10.5, color: T.textMuted, flexShrink: 0 }}>{time}</span>
        </div>
        <div style={{ fontSize: 11, color: T.textMuted, marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</div>
      </div>
    </div>
  );
}

function ActivityRow({
  icon, title, sub, time, color,
}: { icon: React.ReactNode; title: string; sub: string; time: string; color: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 0', borderBottom: `1px solid ${T.divider}` }}>
      <div style={{
        width: 28, height: 28, borderRadius: 7, flexShrink: 0,
        background: `${color}15`, border: `1px solid ${color}25`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', color }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: T.text }}>{title}</div>
        <div style={{ fontSize: 11, color: T.textMuted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</div>
      </div>
      <div style={{ fontSize: 11, color: T.textMuted, flexShrink: 0 }}>{time}</div>
    </div>
  );
}

function formatTimeAgo(timeMs: number) {
  const diff = Date.now() - timeMs;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

// ─── Main Dashboard Page ────────────────────────────────────────────────────────
export default function DashboardPage() {
  const router = useRouter();
  const { tenant, loading, refreshTenant, logout: handleLogout } = useAuth();
  const [dismissedInsights, setDismissedInsights] = useState<string[]>([]);
  const [cacheClearing, setCacheClearing] = useState(false);
  const [cacheClean, setCacheClean] = useState(false);
  const [cacheToast, setCacheToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [insightIndex, setInsightIndex] = useState(0);

  const clearBotCache = async () => {
    if (cacheClearing) return;
    setCacheClearing(true);
    setCacheClean(false);
    try {
      const token = document.cookie.split('; ').find(r => r.startsWith('frosty_token='))?.split('=')[1]
        || localStorage.getItem('frosty_token') || '';
      const baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'https://frostyagent.com/api').replace(/\/$/, '');
      const res = await axios.post(`${baseUrl}/tenant/clear-cache`, {}, { headers: { Authorization: `Bearer ${token}` }, withCredentials: true });
      if (res.data?.status === 'success') {
        setCacheToast({ type: 'success', msg: '✅ Bot cache cleared — your bot will use fresh data on the next message.' });
        setCacheClean(true);
      } else {
        setCacheToast({ type: 'error', msg: `❌ ${res.data?.message || 'Failed to clear cache'}` });
      }
    } catch (e: any) {
      setCacheToast({ type: 'error', msg: `❌ ${e?.response?.data?.detail?.error || e?.message || 'Failed'}` });
    } finally {
      setCacheClearing(false);
      setTimeout(() => setCacheToast(null), 5000);
      setTimeout(() => setCacheClean(false), 10000);
    }
  };

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('frosty_dashboard_dismissed_insights') || '[]';
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) setDismissedInsights(parsed);
    } catch { setDismissedInsights([]); }
  }, []);

  useEffect(() => {
    sessionStorage.setItem('frosty_dashboard_dismissed_insights', JSON.stringify(dismissedInsights));
  }, [dismissedInsights]);

  const [meetings, setMeetings] = useState<any[]>([]);
  const [meetingsConnected, setMeetingsConnected] = useState<boolean | null>(null);
  const [activities, setActivities] = useState<any[]>([]);
  const [featuresList, setFeaturesList] = useState<any[]>([]);
  const [botConfig, setBotConfig] = useState<any>(null);
  const [slackConnected, setSlackConnected] = useState(false);
  const [aiInsights, setAiInsights] = useState<any[]>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsStatus, setInsightsStatus] = useState<string | null>(null);
  const [topics, setTopics] = useState<any[]>([]);
  const [convCount, setConvCount] = useState(0);
  const [recentConvs, setRecentConvs] = useState<any[]>([]);
  const insightsPayloadRef = useRef<any>(null);
  const insightsRequestedRef = useRef(false);

  // Reset the insight carousel whenever the underlying insight set changes shape
  useEffect(() => {
    setInsightIndex(0);
  }, [aiInsights, dismissedInsights.length]);

  // Gently rotate through active insights when there's more than one
  useEffect(() => {
    const visibleCount = aiInsights.filter((c: any) => !dismissedInsights.includes(c.id)).length;
    if (visibleCount <= 1) return;
    const id = setInterval(() => {
      setInsightIndex(i => (i + 1) % visibleCount);
    }, 6000);
    return () => clearInterval(id);
  }, [aiInsights, dismissedInsights]);

  const generateNewInsights = async (tenantId: string, payload: any) => {
    if (!payload || !tenantId) return;
    setInsightsLoading(true);
    setInsightsStatus(null);
    try {
      const insightRes = await axios.post(apiUrl('/api/tenant/ai-insights/generate'), payload, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const list = Array.isArray(insightRes.data?.insights) ? insightRes.data.insights : [];
      setAiInsights(list);
      // Only cache non-empty results so a failed/disabled run can retry next visit
      if (list.length > 0) {
        sessionStorage.setItem(`frosty_ai_insights_${tenantId}`, JSON.stringify(list));
        setInsightsStatus(null);
      } else {
        sessionStorage.removeItem(`frosty_ai_insights_${tenantId}`);
        setInsightsStatus('No insights returned — enable Smart AI Insights in Settings (Dominance plan).');
      }
    } catch (err: any) {
      const status = err?.response?.status;
      const detail = err?.response?.data?.detail;
      const msg = typeof detail === 'string' ? detail : detail?.error || detail?.message || err?.message;
      console.warn('[AI Insights] generate failed', status, msg);
      setAiInsights([]);
      sessionStorage.removeItem(`frosty_ai_insights_${tenantId}`);
      if (status === 402 || status === 403) {
        setInsightsStatus(String(msg || 'Smart AI Insights requires Dominance. Upgrade on Billing, then enable in Settings.'));
      } else {
        setInsightsStatus('Could not load AI insights right now.');
      }
    } finally {
      setInsightsLoading(false);
    }
  };

  useEffect(() => { refreshTenant(); }, []);

  useEffect(() => {
    let intervalId: NodeJS.Timeout;
    insightsRequestedRef.current = false;
    const loadSignals = async () => {
      if (!tenant) return;
      try {
        const token = getToken();
        const baseUrl = (process.env.NEXT_PUBLIC_API_URL || "https://frostyagent.com/api").replace(/\/$/, '');
        const tenantId = (tenant as any)?.tenant_id || (tenant as any)?.id || '';
        const cfg = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;

        const requestCompat = async (paths: string[]) => {
          for (const path of paths) {
            try { return await axios.get(`${baseUrl}${path}`, cfg); } catch { /* try next */ }
          }
          return null;
        };

        requestCompat(['/api/tenant/features', '/tenant/features']).then(res => {
          setFeaturesList(Array.isArray(res?.data?.features) ? res.data.features : []);
        }).catch(console.error);

        requestCompat(['/tenant/bot-config', '/api/tenant/bot-config']).then(res => {
          setBotConfig(res?.data || null);
        }).catch(console.error);

        requestCompat([`/auth/slack/status?tenant_id=${encodeURIComponent(tenantId)}`, `/api/auth/slack/status?tenant_id=${encodeURIComponent(tenantId)}`]).then(res => {
          setSlackConnected(Boolean(res?.data?.connected));
        }).catch(console.error);

        const [topicsRes, leadsRes, convRes, meetRes] = await Promise.all([
          requestCompat(['/api/tenant/analytics/top-topics?days=7&limit=20', '/tenant/analytics/top-topics?days=7&limit=20']),
          requestCompat(['/tenant/leads', '/api/tenant/leads']),
          requestCompat(['/tenant/conversations', '/api/tenant/conversations']),
          requestCompat(['/tenant/meetings', '/api/tenant/meetings']),
        ]);

        const topicsData = Array.isArray(topicsRes?.data?.topics) ? topicsRes.data.topics : [];
        setTopics(topicsData);

        const leads = Array.isArray(leadsRes?.data?.leads) ? leadsRes.data.leads : [];
        const convos = Array.isArray(convRes?.data?.conversations) ? convRes.data.conversations : [];
        setConvCount(convos.length);

        // Recent conversations from activity
        const recentActivity: any[] = [];
        leads.slice(0, 3).forEach((l: any) => {
          const t = new Date(String(l.created_at || '')).getTime();
          if (!Number.isNaN(t)) recentActivity.push({ ...l, feedType: 'lead', timestamp: t });
        });
        convos.slice(0, 3).forEach((c: any) => {
          const t = new Date(String(c.created_at || '')).getTime();
          if (!Number.isNaN(t)) recentActivity.push({ ...c, feedType: 'chat', timestamp: t });
        });
        recentActivity.sort((a, b) => b.timestamp - a.timestamp);
        setRecentConvs(recentActivity.slice(0, 4));

        const meetingsData = Array.isArray(meetRes?.data?.meetings) ? meetRes.data.meetings : [];
        setMeetings(meetingsData);
        setMeetingsConnected(typeof meetRes?.data?.connected === 'boolean' ? Boolean(meetRes.data.connected) : null);

        const feed: any[] = [];
        leads.forEach((l: any) => {
          const t = new Date(String(l.created_at || '')).getTime();
          if (!Number.isNaN(t)) feed.push({ ...l, feedType: 'lead', timestamp: t });
        });
        convos.forEach((c: any) => {
          if (String(c?.role || '').toLowerCase() !== 'user') return;
          const t = new Date(String(c.created_at || '')).getTime();
          if (!Number.isNaN(t)) feed.push({ ...c, feedType: 'chat', timestamp: t });
        });
        meetingsData.forEach((m: any) => {
          const t = new Date(String(m?.start_time || m?.start || m?.created_at || '')).getTime();
          if (!Number.isNaN(t)) feed.push({ ...m, feedType: 'meeting', timestamp: t });
        });
        feed.sort((a, b) => b.timestamp - a.timestamp);
        const uniqueFeed: any[] = [];
        const seen = new Set();
        for (const item of feed) {
          if (!seen.has(item.session_id || item.timestamp)) {
            uniqueFeed.push(item);
            seen.add(item.session_id || item.timestamp);
          }
        }
        setActivities(uniqueFeed.slice(0, 5));

        const now = Date.now();
        const hotLeads = leads.filter((l: any) => {
          const created = new Date(String(l?.created_at || '')).getTime();
          return !Number.isNaN(created) && (now - created <= 8 * 3600000) && !!(l?.summary || l?.interest);
        }).length;

        insightsPayloadRef.current = {
          leads: hotLeads,
          topics: topicsData.slice(0, 5).map((t: any) => t.topic).join(', '),
          credits_remaining: tenant?.credits_remaining ?? 0,
          tokens_used: tenant?.tokens_used ?? 0,
          meetings: meetingsData.length,
        };

        // Fetch AI insights once per tenant session (not every 15s poll)
        if (!insightsRequestedRef.current && tenantId) {
          insightsRequestedRef.current = true;
          const cachedInsights = sessionStorage.getItem(`frosty_ai_insights_${tenantId}`);
          if (cachedInsights) {
            try {
              const parsed = JSON.parse(cachedInsights);
              if (Array.isArray(parsed) && parsed.length > 0) {
                setAiInsights(parsed);
              } else {
                sessionStorage.removeItem(`frosty_ai_insights_${tenantId}`);
                generateNewInsights(tenantId, insightsPayloadRef.current);
              }
            } catch {
              sessionStorage.removeItem(`frosty_ai_insights_${tenantId}`);
              generateNewInsights(tenantId, insightsPayloadRef.current);
            }
          } else {
            generateNewInsights(tenantId, insightsPayloadRef.current);
          }
        }
      } catch (err) { console.error("Dashboard signal load failed:", err); }
    };

    loadSignals();
    intervalId = setInterval(loadSignals, 15000);
    return () => clearInterval(intervalId);
  }, [tenant?.tenant_id || tenant?.id]);

  useEffect(() => {
    const link = document.createElement('link');
    link.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,600;1,400&family=Inter:wght@400;500;600;700&display=swap';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }, []);

  const isOnline = featuresList.some(f => (f.feature === 'website_bot' || f.feature === 'whatsapp_bot') && f.is_enabled);
  const botName = botConfig?.bot_name || tenant?.bot_name || 'AI Assistant';

  const getHourGreeting = () => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  };

  if (loading) {
    return (
      <DashboardShell tenant={null} onLogout={handleLogout} title="Dashboard">
        <DashboardPageSkeleton />
      </DashboardShell>
    );
  }

  const iconMap: Record<string, React.ReactNode> = {
    lead: <TrendingUp size={14} />, knowledge: <FileText size={14} />,
    credit: <Zap size={14} />, meeting: <BookOpen size={14} />, warning: <AlertTriangle size={14} />,
  };
  const colorMap: Record<string, string> = {
    lead: T.primary, knowledge: T.sage, credit: T.gold, meeting: T.primary, warning: T.warning,
  };
  const insightCards: InsightCardData[] = aiInsights
    .filter(c => !dismissedInsights.includes(c.id))
    .map(c => ({
      id: c.id, icon: iconMap[c.type] ?? <Sparkles size={14} />,
      iconColor: colorMap[c.type] ?? T.primary,
      insight: c.insight, actionLabel: c.actionLabel, actionPath: c.actionPath,
    }));

  const safeInsightIndex = insightCards.length > 0 ? Math.min(insightIndex, insightCards.length - 1) : 0;
  const currentInsight = insightCards[safeInsightIndex] || null;
  const handleDismissInsight = () => {
    if (currentInsight) setDismissedInsights(prev => [...prev, currentInsight.id]);
  };

  // Derived snapshot ratios — feed the radial rings without touching the source data
  const creditsUsedVal = tenant?.credits_used ?? 0;
  const creditsRemainingVal = tenant?.credits_remaining ?? 0;
  const creditsTotalVal = creditsUsedVal + creditsRemainingVal;
  const creditsUsedPct = creditsTotalVal > 0 ? Math.round((creditsUsedVal / creditsTotalVal) * 100) : 0;
  const creditsRemainingPct = 100 - creditsUsedPct;

  const enabledFeatureCount = featuresList.filter((f: any) => f.is_enabled).length;
  const totalFeatureCount = featuresList.length || 1;
  const healthPct = Math.round((enabledFeatureCount / totalFeatureCount) * 100);
  const healthColor = healthPct > 60 ? T.success : healthPct > 30 ? T.warning : T.error;
  const healthLabel = healthPct > 60 ? 'Healthy' : healthPct > 30 ? 'Needs Attention' : 'Critical';
  const isWebConnected = featuresList.some((f: any) => (f.feature === 'website_bot' || f.feature === 'unified_bot') && f.is_enabled);
  const isWaConnected = featuresList.some((f: any) => (f.feature === 'whatsapp_bot' || f.feature === 'unified_bot') && f.is_enabled);

  return (
    <DashboardShell tenant={tenant} onLogout={handleLogout} title="Dashboard">
      <style>{`
        @keyframes dashPulse { 0%,100%{opacity:1;} 50%{opacity:0.5;} }
        @keyframes dashSpin { to { transform: rotate(360deg); } }
        @keyframes dashPing { 0% { transform: scale(1); opacity: 0.55; } 75%, 100% { transform: scale(2.4); opacity: 0; } }
        @keyframes dashSheen { 0% { left: -30%; } 50% { left: 110%; } 100% { left: 110%; } }
        .dash-input-area:focus { outline: 2px solid ${T.primary}40; }
        .dash-status-dot { position: relative; }
        .dash-status-dot::after {
          content: ''; position: absolute; inset: -5px; border-radius: 50%;
          border: 1px solid currentColor; animation: dashPing 2s cubic-bezier(0,0,0.2,1) infinite;
        }
        .dash-ai-banner { position: relative; overflow: hidden; }
        .dash-ai-banner::before {
          content: ''; position: absolute; top: -60%; left: -30%; width: 45%; height: 220%;
          background: linear-gradient(120deg, transparent, rgba(255,255,255,0.05), transparent);
          transform: rotate(12deg); animation: dashSheen 7s ease-in-out infinite; pointer-events: none;
        }
        @media(max-width:900px){
          .dash-hero-row { flex-direction: column !important; }
          .dash-snapshot-row { flex-direction: column !important; }
          .dash-tri-col { flex-direction: column !important; }
          .dash-bottom-row { flex-direction: column !important; }
          .dash-metrics-split { flex-direction: column !important; gap: 22px !important; }
          .dash-tri-split { flex-direction: column !important; gap: 22px !important; }
          .dash-vdivider { display: none !important; }
          .dash-ai-banner-inner { flex-direction: column !important; align-items: flex-start !important; }
        }
      `}</style>

      {/* Top Greeting Row Removed */}

      {/* Toast */}
      {cacheToast && (
        <div style={{
          position: 'fixed', bottom: 28, right: 28, zIndex: 9999,
          padding: '13px 18px', borderRadius: 14,
          background: cacheToast.type === 'success' ? '#f0faf4' : '#fff5f5',
          border: `1px solid ${cacheToast.type === 'success' ? '#46A96C40' : '#D9646440'}`,
          color: cacheToast.type === 'success' ? T.success : T.error,
          fontWeight: 500, fontSize: 13,
          boxShadow: T.shadowHover }}>
          {cacheToast.msg}
        </div>
      )}

      <div className="dash-main-pad" style={{ padding: '0 32px 32px', display: 'flex', flexDirection: 'column', gap: 20 }}>


        {/* ── Row 2: Today's Snapshot + Conversation Analytics (awwwwards) ── */}
        <div className="dash-snapshot-row" style={{ marginTop: 24, marginBottom: 24 }}>
          <DashboardAnalytics
            allocatedCredits={tenant?.credits_remaining || 0}
            mainBalance={
              tenant?.conversation_limit
              || ((tenant?.credits_used || 0) + (tenant?.credits_remaining || 0))
            }
            analytics={{
              total_chats: convCount,
              total_wa_messages: 0,
              total_leads: 0,
              total_docs: 0,
              meetings_scheduled: 0,
              weekly_activity: [] }}
            headerActions={
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  onClick={clearBotCache}
                  disabled={cacheClearing}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 7,
                    padding: '9px 16px', borderRadius: 12,
                    background: 'transparent',
                    border: `1px solid ${T.border}`,
                    color: T.textSec, fontSize: 13, fontWeight: 500,
                    cursor: cacheClearing ? 'not-allowed' : 'pointer', transition: 'all 0.18s' }}
                >
                  <RefreshCw size={13} style={{ animation: cacheClearing ? 'dashSpin 1s linear infinite' : 'none' }} />
                  {cacheClean ? 'Cache Cleared' : 'Clear Bot Cache'}
                </button>
                <button
                  onClick={() => router.push('/dashboard/website')}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '9px 20px', borderRadius: 12,
                    background: T.primary, border: 'none',
                    color: '#fff', fontSize: 13, fontWeight: 600,
                    cursor: 'pointer', transition: 'all 0.18s' }}
                  onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = T.primaryHover; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = T.primary; }}
                >
                  Configure Bot <ArrowRight size={13} />
                </button>
              </div>
            }
          />
        </div>

        {/* ── Row 3: Recent Conversations & Knowledge Health ── */}
        <div className="dash-tri-col" style={{ display: 'flex', gap: 24, marginBottom: 24 }}>
          {/* Recent Conversations */}
          <LCard style={{ flex: '1 1 50%', padding: '24px 32px' }}>
            <SectionLabel right={<ViewAllLink href="/dashboard/combined?tab=conversations" />}>
              Recent Conversations
            </SectionLabel>
            {recentConvs.length === 0 ? (
              <div style={{ color: T.textMuted, fontSize: 13, padding: '20px 0', textAlign: 'center' }}>
                No recent conversations yet.
              </div>
            ) : (
              <div>
                {recentConvs.map((item, i) => {
                  const isLead = item.feedType === 'lead';
                  const isMeeting = item.feedType === 'meeting';
                  return (
                    <TimelineRow
                      key={i}
                      icon={isLead ? <TrendingUp size={12} /> : isMeeting ? <BookOpen size={12} /> : <MessageSquare size={12} />}
                      title={item.name || item.title || (item.session_id ? `Session ${String(item.session_id).slice(0, 8)}` : 'Conversation')}
                      sub={item.location || item.owner_email || (isLead ? 'Lead captured' : 'User conversation')}
                      time={formatTimeAgo(item.timestamp)}
                      color={isLead ? T.primary : isMeeting ? T.gold : T.sage}
                      isLast={i === recentConvs.length - 1}
                    />
                  );
                })}
              </div>
            )}
          </LCard>

          {/* Quick Actions (Awwwards Redesign) */}
          <LCard style={{ flex: '1 1 50%', padding: '32px 0', overflow: 'hidden' }}>
            <div style={{ padding: '0 32px', marginBottom: 20 }}>
              <SectionLabel>Quick Actions</SectionLabel>
            </div>
            <div className="grid grid-cols-2">
              {[
                { label: 'Website Console', icon: <Bot size={20} />, color: T.primary, href: '/dashboard/combined', desc: 'Manage your primary AI bot' },
                { label: 'Train AI Agent', icon: <Sparkles size={20} />, color: T.primary, href: '/dashboard/combined?tab=settings&sub=knowledge', desc: 'Sync your knowledge base' },
                { label: 'Live Conversations', icon: <MessageSquare size={20} />, color: T.primary, href: '/dashboard/combined?tab=conversations', desc: 'Monitor active chats in real-time' },
                { label: 'View Leads', icon: <UserPlus size={20} />, color: T.primary, href: '/dashboard/combined?tab=leads', desc: 'Manage captured leads' },
                { label: 'Get API Keys', icon: <Key size={20} />, color: T.primary, href: '/dashboard/combined?tab=apikey', desc: 'Connect to external systems' },
                { label: 'Embed on Website', icon: <Code size={20} />, color: T.primary, href: '/dashboard/combined?tab=settings&sub=aesthetics', desc: 'Copy the widget script' },
              ].map((action, idx) => (
                <button
                  key={idx}
                  onClick={() => router.push(action.href)}
                  className="group relative flex flex-col items-center justify-center w-full p-6 text-center transition-all duration-500 overflow-hidden border border-transparent hover:border-black/5"
                >
                  <div className="absolute inset-0 bg-white opacity-0 group-hover:opacity-50 transition-opacity duration-500" />
                  
                  {/* Hover Accent Line */}
                  <div className="absolute left-0 top-0 right-0 h-[4px] opacity-0 group-hover:opacity-100 transition-all duration-500 transform -translate-y-full group-hover:translate-y-0" style={{ background: action.color }} />

                  <div className="relative z-10 flex flex-col items-center gap-3">
                    <div className="w-12 h-12 rounded-full border border-gray-200/60 flex items-center justify-center transition-all duration-500 group-hover:scale-110 group-hover:border-transparent group-hover:bg-white group-hover:shadow-[0_4px_20px_rgba(0,0,0,0.06)]" style={{ color: action.color }}>
                      {action.icon}
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[15px] font-bold tracking-tight transition-colors duration-500 group-hover:text-black leading-tight" style={{ color: T.text }}>
                        {action.label}
                      </span>
                      <span className="text-[12px] font-medium mt-1 opacity-60 group-hover:opacity-100 transition-opacity duration-500 leading-tight" style={{ color: T.textMuted }}>
                        {action.desc}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </LCard>
        </div>

        {/* ── Row 4: AI Suggestions + Recent Activity ── */}
        <div className="dash-bottom-row" style={{ display: 'flex', gap: 20 }}>

          {/* AI Suggestions Banner */}
          <LCard style={{ flex: '1 1 55%', padding: '24px 28px', background: 'var(--sidebar-bg)', border: 'none' }}>
            <div className="dash-ai-banner-inner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, height: '100%' }}>
              
              {/* Left section: Title & Subtitle */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={16} color="var(--lt-gold)" />
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#FFFFFF', letterSpacing: '0.07em', textTransform: 'uppercase' }}>
                    AI Suggestions
                  </span>
                </div>
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)' }}>
                  Based on this week&apos;s data
                </span>
              </div>

              {/* Middle section: Insight Text */}
              <div style={{ flex: 1, fontSize: 13, color: 'rgba(255,255,255,0.85)', lineHeight: 1.4, maxWidth: 300 }}>
                {insightsLoading ? (
                  <div style={{ color: 'rgba(255,255,255,0.4)', animation: 'dashPulse 1.5s infinite' }}>Analyzing activity...</div>
                ) : insightCards.length > 0 ? (
                  insightCards[0].insight
                ) : (
                  insightsStatus || "Enable Smart AI Insights in Settings (Dominance plan) to see live suggestions."
                )}
              </div>

              {/* Right section: Visual Sparkline */}
              <div style={{ width: 100, flexShrink: 0, opacity: 0.8 }}>
                <Sparkline color="var(--lt-gold)" />
              </div>

            </div>
          </LCard>

          {/* Recent Activity */}
          <LCard style={{ flex: '1 1 40%', padding: '18px 24px' }}>
            <SectionLabel right={<ViewAllLink href="/dashboard/conversations" />}>
              Recent Activity
            </SectionLabel>
            {activities.length === 0 ? (
              <div style={{ color: T.textMuted, fontSize: 12, textAlign: 'center', padding: '12px 0' }}>
                No recent activity.
              </div>
            ) : activities.map((item, i) => {
              const isLead = item.feedType === 'lead';
              const isMeeting = item.feedType === 'meeting';
              return (
                <ActivityRow
                  key={i}
                  icon={isLead ? <TrendingUp size={12} /> : isMeeting ? <BookOpen size={12} /> : <MessageSquare size={12} />}
                  title={isLead ? 'Lead captured' : isMeeting ? 'Booking created' : 'New conversation started'}
                  sub={item.name || item.title || item.location || (item.session_id ? `Session ${String(item.session_id).slice(0, 12)}` : 'User activity')}
                  time={formatTimeAgo(item.timestamp)}
                  color={isLead ? T.primary : isMeeting ? T.gold : T.sage}
                />
              );
            })}
          </LCard>
        </div>

      </div>
    </DashboardShell>
  );
}
