'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  MessageSquare, TrendingUp, TrendingDown, Users, Zap,
  ArrowUpRight, ArrowDownRight, Hash, Sparkles, Activity,
  MessageCircle, Globe, BarChart3, Flame, Target
} from 'lucide-react';
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Cell
} from 'recharts';
import { motion, AnimatePresence } from 'framer-motion';
import { adminHeaders } from '../app/dashboard/_shared';
import { formatCreditsAsRupees } from '@/lib/creditsMoney';

// ─── Design Tokens ───────────────────────────────────────────────────
const T = {
  card: 'var(--lt-card)',
  surface: 'var(--lt-surface)',
  border: 'var(--lt-border)',
  divider: 'var(--lt-divider)',
  primary: 'var(--lt-primary)',
  sage: 'var(--lt-sage)',
  lightSage: 'var(--lt-light-sage)',
  gold: 'var(--lt-gold)',
  text: 'var(--foreground)',
  textSec: 'var(--lt-text-secondary)',
  textMuted: 'var(--lt-text-muted)',
};

// ─── Animated Counter ────────────────────────────────────────────────
const CountUp = ({ end, duration = 1200, prefix = '', suffix = '' }: {
  end: number; duration?: number; prefix?: string; suffix?: string;
}) => {
  const [count, setCount] = useState(0);
  const ref = useRef<number | null>(null);

  useEffect(() => {
    const start = 0;
    const startTime = performance.now();
    const animate = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // ease-out expo
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setCount(Math.floor(start + (end - start) * eased));
      if (progress < 1) ref.current = requestAnimationFrame(animate);
    };
    ref.current = requestAnimationFrame(animate);
    return () => { if (ref.current) cancelAnimationFrame(ref.current); };
  }, [end, duration]);

  return <span>{prefix}{count.toLocaleString()}{suffix}</span>;
};

// ─── Spark Line (tiny inline chart) ──────────────────────────────────
const SparkLine = ({ data, color, height = 32 }: {
  data: number[]; color: string; height?: number;
}) => {
  if (!data.length) return null;
  const max = Math.max(...data, 1);
  const min = Math.min(...data, 0);
  const range = max - min || 1;
  const w = 80;
  const points = data.map((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = height - ((v - min) / range) * (height - 4);
    return `${x},${y}`;
  }).join(' ');

  return (
    <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} className="overflow-visible">
      <defs>
        <linearGradient id={`spark-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.3} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <polygon
        points={`0,${height} ${points} ${w},${height}`}
        fill={`url(#spark-${color.replace('#', '')})`}
      />
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

// ─── Custom Tooltip ──────────────────────────────────────────────────
const ChartTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[var(--lt-card)] border border-[var(--lt-border)] rounded-2xl p-4 shadow-xl backdrop-blur-xl">
      <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--lt-text-muted)] mb-1.5">{label}</div>
      {payload.map((p: any, i: number) => (
        <div key={i} className="flex items-center gap-2 mt-0.5">
          <div className="w-2 h-2 rounded-full" style={{ background: p.color }} />
          <span className="text-xs font-semibold text-[var(--foreground)]">{p.name}: <strong>{p.value?.toLocaleString()}</strong></span>
        </div>
      ))}
    </div>
  );
};

// ─── Credit Gauge Ring ───────────────────────────────────────────────
const CreditGauge = ({ used, total, label }: { used: number; total: number; label: string }) => {
  const pct = total > 0 ? Math.min((used / total) * 100, 100) : 0;
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;
  const remaining = Math.max(total - used, 0);

  // Dynamic gradient based on usage
  const isDanger = pct > 85;
  const isWarning = pct > 60;
  const startColor = isDanger ? '#FF6B6B' : isWarning ? '#F2C94C' : '#495D44';
  const endColor = isDanger ? '#D93838' : isWarning ? '#C59A55' : '#738F6A';

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      <div className="relative flex items-center justify-center" style={{ width: 170, height: 170 }}>
        <svg width="170" height="170" viewBox="0 0 170 170" className="transform -rotate-90">
          <defs>
            <linearGradient id="gaugeGradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={startColor} />
              <stop offset="100%" stopColor={endColor} />
            </linearGradient>
            <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="6" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
          </defs>
          
          {/* Subtle Outer Ring */}
          <circle cx="85" cy="85" r={radius + 8} fill="none" stroke="rgba(0,0,0,0.015)" strokeWidth={1} />
          
          {/* Background Track */}
          <circle cx="85" cy="85" r={radius} fill="none" stroke="rgba(0,0,0,0.03)" strokeWidth={12} />
          
          {/* Pulsing Shadow behind progress */}
          <motion.circle
            cx="85" cy="85" r={radius}
            fill="none" stroke={startColor} strokeWidth={12}
            strokeLinecap="round" strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference, opacity: 0 }}
            animate={{ strokeDashoffset: offset, opacity: 0.2 }}
            transition={{ duration: 1.8, ease: [0.16, 1, 0.3, 1] }}
            filter="url(#glow)"
          />
          
          {/* Foreground Progress Arc */}
          <motion.circle
            cx="85" cy="85" r={radius}
            fill="none" stroke="url(#gaugeGradient)" strokeWidth={12}
            strokeLinecap="round" strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 1.8, ease: [0.16, 1, 0.3, 1] }}
          />
        </svg>
        
        {/* Center Content */}
        <div className="absolute inset-0 flex flex-col items-center justify-center translate-y-[2px]">
          <span className="text-3xl font-extrabold text-[var(--foreground)] leading-none tracking-tight">
            <CountUp end={Math.round(pct)} suffix="%" />
          </span>
          <span className="text-[9px] font-bold uppercase tracking-widest text-[var(--lt-text-muted)] mt-1">
            Utilized
          </span>
        </div>
      </div>

      <div className="text-center">
        <div className="text-[10px] font-bold uppercase tracking-widest text-[var(--lt-text-muted)]">{label}</div>
        <div className="flex items-baseline justify-center gap-2 mt-1.5">
          <span className="text-xl font-extrabold text-[var(--foreground)] tracking-tight">{remaining.toLocaleString()}</span>
          <span className="text-xs font-semibold text-[var(--lt-text-muted)]">/ {total.toLocaleString()} CR</span>
        </div>
      </div>
    </div>
  );
};

// ─── Topic Pill ──────────────────────────────────────────────────────
const TopicBar = ({ topic, count, maxCount, index }: {
  topic: string; count: number; maxCount: number; index: number;
}) => {
  const pct = maxCount > 0 ? (count / maxCount) * 100 : 0;
  const colors = [
    { bg: 'rgba(73,93,68,0.08)', bar: '#495D44', text: '#495D44' },
    { bg: 'rgba(197,154,85,0.08)', bar: '#C59A55', text: '#C59A55' },
    { bg: 'rgba(93,118,83,0.08)', bar: '#3D7A62', text: '#3D7A62' },
    { bg: 'rgba(122,140,104,0.08)', bar: '#5A9478', text: '#5A9478' },
    { bg: 'rgba(139,115,85,0.08)', bar: '#8B7355', text: '#8B7355' },
    { bg: 'rgba(180,160,130,0.08)', bar: '#B4A082', text: '#B4A082' },
  ];
  const c = colors[index % colors.length];

  return (
    <motion.div
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: index * 0.06, type: 'spring', stiffness: 300, damping: 30 }}
      className="group"
    >
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-2">
          <Hash size={12} style={{ color: c.text, opacity: 0.5 }} />
          <span className="text-xs font-bold capitalize text-[var(--foreground)]">{topic}</span>
        </div>
        <span style={{ fontSize: 13, fontWeight: 800, color: c.text }}>{count}</span>
      </div>
      <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: c.bg }}>
        <motion.div
          className="h-full rounded-full"
          style={{ background: c.bar }}
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.8, delay: index * 0.06, ease: [0.16, 1, 0.3, 1] }}
        />
      </div>
    </motion.div>
  );
};

// ─── Trend Badge ─────────────────────────────────────────────────────
const TrendBadge = ({ value }: { value: number | null }) => {
  if (value === null || value === undefined) return <span className="text-xs font-semibold text-[var(--lt-text-muted)]">—</span>;
  const isPositive = value >= 0;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${
      isPositive ? 'bg-[var(--lt-primary)]/10 text-[var(--lt-primary)]' : 'bg-[var(--lt-error)]/10 text-[var(--lt-error)]'
    }`}>
      {isPositive ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
      {Math.abs(value)}%
    </span>
  );
};

// ═════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═════════════════════════════════════════════════════════════════════

function fillMissingDates(data: any[], days: number, defaultFields: Record<string, number>) {
  const filled = [];
  const today = new Date();
  const dataMap = new Map(data.map(d => [d.day, d]));
  
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const dateStr = `${yyyy}-${mm}-${dd}`;
    
    if (dataMap.has(dateStr)) {
      filled.push(dataMap.get(dateStr));
    } else {
      filled.push({ day: dateStr, ...defaultFields });
    }
  }
  return filled;
}


interface DashboardAnalyticsProps {
  allocatedCredits: number;
  mainBalance: number;
  analytics: {
    total_chats: number;
    total_wa_messages: number;
    total_leads: number;
    total_docs: number;
    meetings_scheduled: number;
    weekly_activity: { name: string; count: number }[];
  };
  headerActions?: React.ReactNode;
}

export default function DashboardAnalytics({
  allocatedCredits,
  mainBalance,
  analytics,
  headerActions,
}: DashboardAnalyticsProps) {
  const [period, setPeriod] = useState<7 | 14 | 30>(30);

  const creditInfo = useMemo(() => {
    const totalAllocated = allocatedCredits + Math.max(0, mainBalance - allocatedCredits);
    const used = Math.max(totalAllocated - allocatedCredits, 0);
    return { balance: allocatedCredits, used };
  }, [allocatedCredits, mainBalance]);

  const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
  const headers = adminHeaders();

  const { data: analyticsData } = useQuery({
    queryKey: ['tenant-analytics', period],
    queryFn: async () => {
      const [ovRes, conRes, leadRes, topicRes] = await Promise.allSettled([
        fetch(`${apiBase}/tenant/analytics/overview?days=${period}`, { headers }),
        fetch(`${apiBase}/tenant/analytics/conversations-over-time?days=${period}`, { headers }),
        fetch(`${apiBase}/tenant/analytics/leads-over-time?days=${period}`, { headers }),
        fetch(`${apiBase}/tenant/analytics/top-topics?days=${period}&limit=6`, { headers }),
      ]);

      let overview = null;
      let convoTimeline: { day: string; conversations: number; messages: number }[] = [];
      let leadsTimeline: { day: string; leads: number; followed_up: number }[] = [];
      let topics: { topic: string; count: number }[] = [];

      if (ovRes.status === 'fulfilled' && ovRes.value.ok) {
        overview = await ovRes.value.json();
      }
      if (conRes.status === 'fulfilled' && conRes.value.ok) {
        const d = await conRes.value.json();
        convoTimeline = fillMissingDates(d.data || [], period, { conversations: 0, messages: 0 });
      }
      if (leadRes.status === 'fulfilled' && leadRes.value.ok) {
        const d = await leadRes.value.json();
        leadsTimeline = fillMissingDates(d.data || [], period, { leads: 0, followed_up: 0 });
      }
      if (topicRes.status === 'fulfilled' && topicRes.value.ok) {
        const d = await topicRes.value.json();
        topics = d.topics || [];
      }

      return { overview, convoTimeline, leadsTimeline, topics };
    },
  });

  const overview = analyticsData?.overview ?? null;
  const convoTimeline = analyticsData?.convoTimeline ?? [];
  const leadsTimeline = analyticsData?.leadsTimeline ?? [];
  const topics = analyticsData?.topics ?? [];

  // ─── Derived data ───
  const totalConversations = overview?.total_conversations ?? (analytics.total_chats + analytics.total_wa_messages);
  const totalMessages = overview?.total_messages ?? 0;
  const totalLeads = overview?.total_leads ?? analytics.total_leads;
  const avgMessages = overview?.avg_messages_per_session ?? 0;
  const convoTrend = overview?.trends?.conversations ?? null;
  const leadsTrend = overview?.trends?.leads ?? null;

  // Sparkline data
  const convoSparkData = convoTimeline.map(d => d.conversations);
  const leadsSparkData = leadsTimeline.map(d => d.leads);
  const msgSparkData = convoTimeline.map(d => d.messages);

  // Chart data formatting — show day name
  const chartData = useMemo(() => {
    return convoTimeline.map(d => {
      const date = new Date(d.day);
      const dayName = date.toLocaleDateString('en-US', { weekday: 'short' });
      const dayNum = date.getDate();
      return {
        label: `${dayName} ${dayNum}`,
        conversations: d.conversations,
        messages: d.messages,
      };
    });
  }, [convoTimeline]);

  const leadsChartData = useMemo(() => {
    return leadsTimeline.map(d => {
      const date = new Date(d.day);
      const dayName = date.toLocaleDateString('en-US', { weekday: 'short' });
      const dayNum = date.getDate();
      return {
        label: `${dayName} ${dayNum}`,
        leads: d.leads,
        followed_up: d.followed_up,
      };
    });
  }, [leadsTimeline]);

  const maxTopicCount = topics.length > 0 ? Math.max(...topics.map(t => t.count)) : 1;

  return (
    <>
      <style>{`
        .dash-metric { position: relative; overflow: hidden; }
        .dash-metric::before {
          content: '';
          position: absolute;
          inset: 0;
          opacity: 0;
          transition: opacity 0.6s ease;
          pointer-events: none;
        }
        .dash-metric:hover::before { opacity: 1; }
        .dash-metric:hover { transform: translateY(-2px); }
        .dash-metric { transition: transform 0.5s cubic-bezier(0.16, 1, 0.3, 1); }
        .period-btn { 
          transition: all 0.3s ease;
          border: none;
          cursor: pointer;
          outline: none;
        }
        .period-btn:hover { background: rgba(73,93,68,0.06); }
        .topic-section { position: relative; }
        .topic-section::after {
          content: '';
          position: absolute;
          bottom: 0;
          left: 50%;
          transform: translateX(-50%);
          width: 80%;
          height: 1px;
          background: linear-gradient(90deg, transparent, rgba(0,0,0,0.06), transparent);
        }
      `}</style>

      <div className="relative z-10" >

        {/* ═══ PERIOD SELECTOR ═══ */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 mb-10">
          <div>
            <motion.h1
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-3xl font-bold text-[#000000] tracking-tight m-0 leading-tight"
            >
              Analytics
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05 }}
              className="text-sm text-[var(--lt-text-muted)] mt-1 font-medium"
            >
              Last {period} days analytics at a glance
            </motion.p>
          </div>
          <div className="flex flex-wrap items-center gap-4 w-full md:w-auto">
            {headerActions}
            <div className="flex items-center p-1 rounded-full" style={{ background: 'rgba(0,0,0,0.03)' }}>
            {([7, 14, 30] as const).map(p => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className="period-btn px-4 py-2 rounded-full text-xs font-bold"
                style={{
                  background: period === p ? '#fff' : 'transparent',
                  color: period === p ? '#1F1C19' : '#8A837A',
                  boxShadow: period === p ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
                  letterSpacing: 0.5 }}
              >
                {p}D
              </button>
            ))}
            </div>
          </div>
        </div>

        {/* ═══ 1. HERO METRICS ROW ═══ */}
        <motion.div
          initial="hidden"
          animate="visible"
          variants={{ hidden: { opacity: 0 }, visible: { opacity: 1, transition: { staggerChildren: 0.08 } } }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-10"
        >
          {/* Conversations */}
          <motion.div
            variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}
            className="dash-metric relative rounded-[24px] overflow-hidden p-6 cursor-default transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_8px_30px_rgba(73,93,68,0.12)] group"
            style={{ background: 'linear-gradient(145deg, rgba(255,255,255,0.7) 0%, rgba(255,255,255,0.3) 100%)', backdropFilter: 'blur(20px)' }}
          >
            <div className="absolute inset-0 rounded-[24px] pointer-events-none transition-colors duration-300 group-hover:border-[rgba(73,93,68,0.2)]" style={{ border: '1px solid rgba(73,93,68,0.08)' }} />
            <div className="shimmer-effect" />
            <div className="flex items-start justify-between mb-4 relative z-10">
              <motion.div 
                animate={{ y: [0, -4, 0] }} transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                className="w-12 h-12 rounded-[14px] flex items-center justify-center transition-transform duration-300 group-hover:scale-110" style={{ background: 'linear-gradient(135deg, rgba(73,93,68,0.1) 0%, rgba(73,93,68,0.02) 100%)' }}>
                <MessageSquare size={20} style={{ color: '#495D44' }} />
              </motion.div>
              <TrendBadge value={convoTrend} />
            </div>
            <div className="text-4xl font-extrabold text-[var(--foreground)] leading-none tracking-tight">
              <CountUp end={totalConversations} />
            </div>
            <div className="flex items-center justify-between mt-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--lt-text-muted)]">Conversations</span>
              <div className="w-[60px] opacity-70 group-hover:opacity-100 transition-opacity">
                <SparkLine data={convoSparkData} color="#495D44" />
              </div>
            </div>
          </motion.div>

          {/* Messages */}
          <motion.div
            variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}
            className="dash-metric relative rounded-[24px] overflow-hidden p-6 cursor-default transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_8px_30px_rgba(197,154,85,0.12)] group"
            style={{ background: 'linear-gradient(145deg, rgba(255,255,255,0.7) 0%, rgba(255,255,255,0.3) 100%)', backdropFilter: 'blur(20px)' }}
          >
            <div className="absolute inset-0 rounded-[24px] pointer-events-none transition-colors duration-300 group-hover:border-[rgba(197,154,85,0.2)]" style={{ border: '1px solid rgba(197,154,85,0.08)' }} />
            <div className="shimmer-effect" style={{ animationDelay: '0.2s' }} />
            <div className="flex items-start justify-between mb-4 relative z-10">
              <motion.div 
                animate={{ y: [0, -4, 0] }} transition={{ duration: 4, delay: 1, repeat: Infinity, ease: "easeInOut" }}
                className="w-12 h-12 rounded-[14px] flex items-center justify-center transition-transform duration-300 group-hover:scale-110" style={{ background: 'linear-gradient(135deg, rgba(73,93,68,0.1) 0%, rgba(73,93,68,0.02) 100%)' }}>
                <MessageCircle size={20} style={{ color: '#495D44' }} />
              </motion.div>
              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full shadow-sm" style={{
                background: '#fff', border: '1px solid rgba(197,154,85,0.15)', color: '#C59A55', fontSize: 11, fontWeight: 700 }}>
                <Activity size={12} />
                ~{avgMessages}/chat
              </span>
            </div>
            <div className="text-4xl font-extrabold text-[var(--foreground)] leading-none tracking-tight">
              <CountUp end={totalMessages} />
            </div>
            <div className="flex items-center justify-between mt-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--lt-text-muted)]">Messages</span>
              <div className="w-[60px] opacity-70 group-hover:opacity-100 transition-opacity">
                <SparkLine data={msgSparkData} color="#C59A55" />
              </div>
            </div>
          </motion.div>

          {/* Leads */}
          <motion.div
            variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}
            className="dash-metric relative rounded-[24px] overflow-hidden p-6 cursor-default transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_8px_30px_rgba(93,118,83,0.12)] group"
            style={{ background: 'linear-gradient(145deg, rgba(255,255,255,0.7) 0%, rgba(255,255,255,0.3) 100%)', backdropFilter: 'blur(20px)' }}
          >
            <div className="absolute inset-0 rounded-[24px] pointer-events-none transition-colors duration-300 group-hover:border-[rgba(93,118,83,0.2)]" style={{ border: '1px solid rgba(93,118,83,0.08)' }} />
            <div className="shimmer-effect" style={{ animationDelay: '0.4s' }} />
            <div className="flex items-start justify-between mb-4 relative z-10">
              <motion.div 
                animate={{ y: [0, -4, 0] }} transition={{ duration: 4, delay: 2, repeat: Infinity, ease: "easeInOut" }}
                className="w-12 h-12 rounded-[14px] flex items-center justify-center transition-transform duration-300 group-hover:scale-110" style={{ background: 'linear-gradient(135deg, rgba(51,107,85,0.1) 0%, rgba(51,107,85,0.02) 100%)' }}>
                <Target size={20} style={{ color: '#336B55' }} />
              </motion.div>
              <TrendBadge value={leadsTrend} />
            </div>
            <div className="text-4xl font-extrabold text-[var(--foreground)] leading-none tracking-tight">
              <CountUp end={totalLeads} />
            </div>
            <div className="flex items-center justify-between mt-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--lt-text-muted)]">Leads Captured</span>
              <div className="w-[60px] opacity-70 group-hover:opacity-100 transition-opacity">
                <SparkLine data={leadsSparkData} color="#3D7A62" />
              </div>
            </div>
          </motion.div>

          {/* Credit Balance */}
          <motion.div
            variants={{ hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } }}
            className="dash-metric relative rounded-[24px] overflow-hidden p-6 cursor-default transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_8px_30px_rgba(197,154,85,0.12)] group"
            style={{ background: 'linear-gradient(145deg, rgba(255,255,255,0.7) 0%, rgba(255,255,255,0.3) 100%)', backdropFilter: 'blur(20px)' }}
          >
            <div className="absolute inset-0 rounded-[24px] pointer-events-none transition-colors duration-300 group-hover:border-[rgba(197,154,85,0.2)]" style={{ border: '1px solid rgba(197,154,85,0.08)' }} />
            <div className="shimmer-effect" style={{ animationDelay: '0.6s' }} />
            <div className="flex items-start justify-between mb-4 relative z-10">
              <motion.div 
                animate={{ y: [0, -4, 0] }} transition={{ duration: 4, delay: 3, repeat: Infinity, ease: "easeInOut" }}
                className="w-12 h-12 rounded-[14px] flex items-center justify-center transition-transform duration-300 group-hover:scale-110" style={{ background: 'linear-gradient(135deg, rgba(73,93,68,0.1) 0%, rgba(73,93,68,0.02) 100%)' }}>
                <Zap size={20} style={{ color: '#495D44' }} />
              </motion.div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', border: '1px solid rgba(197,154,85,0.15)', padding: '4px 10px', borderRadius: 999, boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
                <span style={{ fontSize: 11, color: '#C59A55', fontWeight: 700, lineHeight: 1 }}>{formatCreditsAsRupees(allocatedCredits)}</span>
              </div>
            </div>
            <div className="text-4xl font-extrabold text-[var(--foreground)] leading-none tracking-tight">
              <CountUp end={allocatedCredits} />
            </div>
            <div className="flex items-center justify-between mt-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--lt-text-muted)]">Credits Left</span>
              {/* Mini progress bar */}
              <div className="w-20 h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(0,0,0,0.06)' }}>
                <motion.div
                  className="h-full rounded-full"
                  style={{ background: 'linear-gradient(90deg, #C59A55, #B8860B)' }}
                  initial={{ width: 0 }}
                  animate={{
                    width: `${allocatedCredits + creditInfo.used > 0
                      ? Math.min((allocatedCredits / (allocatedCredits + creditInfo.used)) * 100, 100)
                      : 100
                    }%`
                  }}
                  transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
                />
              </div>
            </div>
          </motion.div>
        </motion.div>

        {/* ═══ 2. MAIN CHART — CONVERSATIONS & MESSAGES ═══ */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="relative rounded-[24px] p-6 pb-2 mb-8 overflow-hidden"
          style={{ background: 'rgba(255,255,255,0.45)', backdropFilter: 'blur(20px)', border: '1px solid rgba(0,0,0,0.04)' }}
        >
          {/* Subtle gradient background */}
          <div className="absolute inset-0 pointer-events-none" style={{
            background: 'radial-gradient(circle at 0% 0%, rgba(73,93,68,0.03) 0%, transparent 50%), radial-gradient(circle at 100% 100%, rgba(197,154,85,0.03) 0%, transparent 50%)' }} />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 relative z-10">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'rgba(73,93,68,0.06)' }}>
                <BarChart3 size={16} style={{ color: '#495D44' }} />
              </div>
              <div>
                <h3 className="text-xl font-bold text-[var(--foreground)] m-0">Conversations & Messages</h3>
                <p className="text-xs text-[var(--lt-text-muted)] m-0">Daily activity over the last {period} days</p>
              </div>
            </div>
            <div className="flex items-center gap-5">
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full" style={{ background: '#495D44' }} />
                <span style={{ fontSize: 11, fontWeight: 600, color: '#8A837A' }}>Conversations</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full" style={{ background: '#C59A55' }} />
                <span style={{ fontSize: 11, fontWeight: 600, color: '#8A837A' }}>Messages</span>
              </div>
            </div>
          </div>

          <div className="h-[280px] w-full relative z-10">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradConvo" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#495D44" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#495D44" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gradMsg" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#C59A55" stopOpacity={0.15} />
                    <stop offset="95%" stopColor="#C59A55" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(0,0,0,0.03)" />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#8A837A', fontWeight: 600 }} dy={8} />
                <YAxis 
                  axisLine={false} 
                  tickLine={false} 
                  tick={{ fontSize: 11, fill: '#8A837A', fontWeight: 600 }} 
                  dx={-5} 
                  allowDecimals={false}
                  domain={[0, (dataMax: number) => Math.max(dataMax, 4)]}
                />
                <Tooltip content={<ChartTooltip />} />
                <Area
                  type="monotone" dataKey="conversations" name="Conversations"
                  stroke="#495D44" strokeWidth={2.5}
                  fillOpacity={1} fill="url(#gradConvo)"
                  activeDot={{ r: 5, strokeWidth: 0, fill: '#495D44' }}
                />
                <Area
                  type="monotone" dataKey="messages" name="Messages"
                  stroke="#C59A55" strokeWidth={2} strokeDasharray="6 3"
                  fillOpacity={1} fill="url(#gradMsg)"
                  activeDot={{ r: 5, strokeWidth: 0, fill: '#C59A55' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </motion.div>

        {/* ═══ 3. BOTTOM ROW: TOPICS + LEADS CHART + CREDITS ═══ */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

          {/* ── Top Topics ── */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="relative rounded-[24px] p-6 overflow-hidden"
            style={{ background: 'rgba(255,255,255,0.45)', backdropFilter: 'blur(20px)', border: '1px solid rgba(0,0,0,0.04)' }}
          >
            <div className="flex items-center gap-3 mb-6">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'rgba(73,93,68,0.06)' }}>
                <Flame size={16} style={{ color: '#495D44' }} />
              </div>
              <div>
                <h3 className="text-base font-bold text-[var(--foreground)] m-0">Top Topics</h3>
                <p className="text-xs text-[var(--lt-text-muted)] m-0">Most discussed subjects</p>
              </div>
            </div>

            {topics.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Sparkles size={28} style={{ color: '#8A837A', opacity: 0.3, marginBottom: 12 }} />
                <span style={{ fontSize: 12, fontWeight: 600, color: '#8A837A', textTransform: 'uppercase' as const, letterSpacing: 2 }}>
                  No topics yet
                </span>
                <p style={{ fontSize: 12, color: '#8A837A', marginTop: 4, opacity: 0.6 }}>Topics will appear after conversations start flowing</p>
              </div>
            ) : (
              <div className="space-y-4">
                {topics.slice(0, 6).map((t, i) => (
                  <TopicBar key={t.topic} topic={t.topic} count={t.count} maxCount={maxTopicCount} index={i} />
                ))}
              </div>
            )}
          </motion.div>

          {/* ── Leads Funnel / Bar Chart ── */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5 }}
            className="relative rounded-[24px] p-6 pb-2 overflow-hidden"
            style={{ background: 'rgba(255,255,255,0.45)', backdropFilter: 'blur(20px)', border: '1px solid rgba(0,0,0,0.04)' }}
          >
            <div className="flex items-center gap-3 mb-6">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'rgba(51,107,85,0.06)' }}>
                <Users size={16} style={{ color: '#336B55' }} />
              </div>
              <div>
                <h3 className="text-xl font-bold text-[var(--foreground)] m-0">Leads Over Time</h3>
                <p className="text-xs text-[var(--lt-text-muted)] m-0">Capture & follow-up rate</p>
              </div>
            </div>

            {leadsChartData.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Target size={28} style={{ color: '#8A837A', opacity: 0.3, marginBottom: 12 }} />
                <span style={{ fontSize: 12, fontWeight: 600, color: '#8A837A', textTransform: 'uppercase' as const, letterSpacing: 2 }}>
                  No leads data
                </span>
              </div>
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={leadsChartData} margin={{ top: 5, right: 5, left: -20, bottom: 0 }} barGap={2}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(0,0,0,0.03)" />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#8A837A', fontWeight: 600 }} dy={6} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#8A837A', fontWeight: 600 }} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey="leads" name="Leads" fill="#3D7A62" radius={[6, 6, 0, 0]} barSize={16} />
                    <Bar dataKey="followed_up" name="Followed Up" fill="#C59A55" radius={[6, 6, 0, 0]} barSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="flex items-center justify-center gap-5 mt-2 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-sm" style={{ background: '#3D7A62' }} />
                <span style={{ fontSize: 11, fontWeight: 600, color: '#8A837A' }}>Leads</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-sm" style={{ background: '#C59A55' }} />
                <span style={{ fontSize: 11, fontWeight: 600, color: '#8A837A' }}>Followed Up</span>
              </div>
            </div>
          </motion.div>

          {/* ── Credit Balance Gauge ── */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6 }}
            className="relative rounded-[24px] p-6 overflow-hidden flex flex-col items-center justify-center"
            style={{ background: 'rgba(255,255,255,0.45)', backdropFilter: 'blur(20px)', border: '1px solid rgba(0,0,0,0.04)' }}
          >
            {/* Subtle decorative gradient */}
            <div className="absolute inset-0 pointer-events-none" style={{
              background: 'radial-gradient(circle at 50% 30%, rgba(197,154,85,0.04) 0%, transparent 60%)' }} />

            <div className="flex items-center gap-3 mb-6 self-start w-full">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'rgba(73,93,68,0.06)' }}>
                <Zap size={16} style={{ color: '#495D44' }} />
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-xl font-bold text-[var(--foreground)] m-0 tracking-tight">Credit Balance</h3>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(197,154,85,0.08)', padding: '4px 10px', borderRadius: 999, alignSelf: 'flex-start' }}>
                  <span style={{ fontSize: 12, color: '#C59A55', fontWeight: 700, lineHeight: 1 }}>{formatCreditsAsRupees(allocatedCredits)}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: 1, color: '#8A837A', lineHeight: 1 }}>remaining</span>
                </div>
              </div>
            </div>

            <div className="flex-1 flex items-center justify-center relative z-10">
              <CreditGauge
                used={creditInfo.used}
                total={allocatedCredits + creditInfo.used}
                label="Budget Utilization"
              />
            </div>

            {/* Bottom stats */}
            <div className="flex items-center justify-between w-full mt-4 pt-4 relative z-10" style={{ borderTop: '1px solid rgba(0,0,0,0.04)' }}>
              <div className="text-center flex-1">
                <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: 1.5, color: '#8A837A' }}>Allocated</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#1F1C19', marginTop: 2 }}>{(allocatedCredits + creditInfo.used).toLocaleString()}</div>
              </div>
              <div style={{ width: 1, height: 28, background: 'rgba(0,0,0,0.04)' }} />
              <div className="text-center flex-1">
                <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: 1.5, color: '#8A837A' }}>Used</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#C59A55', marginTop: 2 }}>{creditInfo.used.toLocaleString()}</div>
              </div>
              <div style={{ width: 1, height: 28, background: 'rgba(0,0,0,0.04)' }} />
              <div className="text-center flex-1">
                <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: 1.5, color: '#8A837A' }}>Remaining</div>
                <div style={{ fontSize: 15, fontWeight: 800, color: '#495D44', marginTop: 2 }}>{allocatedCredits.toLocaleString()}</div>
              </div>
            </div>
          </motion.div>

        </div>

      </div>
    </>
  );
}

