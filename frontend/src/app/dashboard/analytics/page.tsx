'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo, useId } from 'react';
import {
  Bot, MessageSquare, Users, BarChart3,
  TrendingUp, TrendingDown,
  Minus, RefreshCw, Download, Calendar, Activity,
  Target, Zap, Clock, Eye, Flame,
  ArrowRight, Sparkles, MoreVertical
} from 'lucide-react';
import axios from 'axios';
import { useRouter } from 'next/navigation';
import { useAuth, getToken, DashboardShell } from '../_shared';
import { AnalyticsPageSkeleton } from '@/components/DashboardSkeleton';
import * as XLSX from 'xlsx';

const API = process.env.NEXT_PUBLIC_API_URL || 'https://frostyagent.com/api';
const FONT = 'Outfit, sans-serif';

const T = {
  card: 'var(--lt-card)',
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
  success: '#3D7A62', // T.sage equivalent
  warning: '#D98A4B',
  error: '#C76D6D',
  shadow: 'var(--lt-shadow)',
  shadowHover: 'var(--lt-shadow-hover)',
  chartGrid: 'var(--lt-chart-grid)',
};

const C = {
  cyan: 'var(--blue-accent)',
  blue: '#0088ff',
};

const RANGES = [
  { label: '7d', days: 7 },
  { label: '14d', days: 14 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
];

// Donut chart multi-color palette (distinct premium hues)
const DONUT_COLORS = [
  '#336B55', // Forest Green
  '#D98A4B', // Burnt Orange
  '#6F6B99', // Soft Indigo
  '#4B8E8D', // Muted Teal
  '#C76D6D', // Dusty Rose
  '#547A9B', // Slate Blue
  '#D4AF37', // Mustard Gold
  '#8B8276', // Warm Taupe
];

/* ── Utilities ───────────────────────────────────────────────── */
function resolveCanvasColor(color: string): string {
  const m = color.trim().match(/^var\((--[^)]+)\)$/);
  if (!m || typeof window === 'undefined') return color;
  return getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || color;
}

function withAlpha(color: string, alpha: number): string {
  const base = resolveCanvasColor(color).trim();
  const hex = base.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    const exp = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw;
    return `rgba(${parseInt(exp.slice(0, 2), 16)},${parseInt(exp.slice(2, 4), 16)},${parseInt(exp.slice(4, 6), 16)},${alpha})`;
  }
  const rgb = base.match(/^rgb\(([^)]+)\)$/i);
  if (rgb) return `rgba(${rgb[1]},${alpha})`;
  return base;
}

function buildUsageSeriesFromConversations(payload: any, days: number) {
  const convs = Array.isArray(payload?.conversations) ? payload.conversations : [];
  const stats = payload?.session_stats && typeof payload.session_stats === 'object' ? payload.session_stats : {};
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end); start.setDate(start.getDate() - Math.max(0, days - 1));
  const first = new Map<string, string>();
  convs.forEach((r: any) => {
    const sid = String(r?.session_id || '').trim();
    const ca = String(r?.created_at || '').trim();
    if (!sid || !ca) return;
    if (!first.has(sid) || ca < (first.get(sid) || '')) first.set(sid, ca);
  });
  const byDay = new Map<string, { tokens: number; credits: number }>();
  first.forEach((ca, sid) => {
    const dt = new Date(ca); if (isNaN(dt.getTime())) return;
    const day = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    if (day < start || day > end) return;
    const k = day.toISOString().slice(0, 10);
    const s = stats[sid] || {};
    const prev = byDay.get(k) || { tokens: 0, credits: 0 };
    byDay.set(k, { tokens: prev.tokens + Math.max(0, Number(s.tokens) || 0), credits: prev.credits + Math.max(0, Number(s.credits) || 0) });
  });
  const out: { day: string; tokens: number; credits: number }[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = d.toISOString().slice(0, 10);
    const v = byDay.get(k) || { tokens: 0, credits: 0 };
    out.push({ day: k, ...v });
  }
  return out;
}

function projectLinearTrend(values: number[], horizon = 7) {
  const n = values.length;
  if (!n) return { predicted: Array(horizon).fill(0), lower: Array(horizon).fill(0), upper: Array(horizon).fill(0) };
  const ys = values.map(v => Math.max(0, Number(v) || 0));
  const xs = Array.from({ length: n }, (_, i) => i);
  let slope = 0, intercept = ys[n - 1] || 0;
  if (n >= 2) {
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    const num = xs.reduce((acc, x, i) => acc + (x - mx) * (ys[i] - my), 0);
    const den = xs.reduce((acc, x) => acc + (x - mx) * (x - mx), 0);
    slope = den === 0 ? 0 : num / den;
    intercept = my - slope * mx;
  }
  const fit = xs.map(x => Math.max(0, slope * x + intercept));
  const sigma = Math.sqrt(ys.reduce((a, y, i) => a + (y - fit[i]) ** 2, 0) / Math.max(1, n - 2));
  const predicted: number[] = [], lower: number[] = [], upper: number[] = [];
  for (let i = 0; i < horizon; i++) {
    const y = Math.max(0, slope * (n + i) + intercept);
    const s = sigma * (1 + i * 0.12);
    predicted.push(y); lower.push(Math.max(0, y - s)); upper.push(y + s);
  }
  return { predicted, lower, upper };
}

/* ── GlassCard ───────────────────────────────────────────────── */
function GlassCard({ children, style, className }: {
  children: React.ReactNode; style?: React.CSSProperties; className?: string;
}) {
  const [h, setH] = useState(false);
  return (
    <div className={`glass-card ${className || ''}`}
      onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
      style={{
        background: T.card, border: `1px solid ${T.border}`, borderRadius: 20,
        boxShadow: h ? T.shadowHover : T.shadow,
        transform: h ? 'translateY(-2px)' : 'none',
        transition: 'all 0.3s cubic-bezier(0.22,0.61,0.36,1)',
        position: 'relative', overflow: 'hidden', ...style }}
    >
      {children}
    </div>
  );
}

/* ── Animated count ──────────────────────────────────────────── */
function useCountUp(target: number, dur = 900) {
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(target)) { setVal(target); return; }
    let s: number | null = null, raf = 0;
    const go = (ts: number) => {
      if (s === null) s = ts;
      const t = Math.min((ts - s) / dur, 1);
      setVal(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) raf = requestAnimationFrame(go);
    };
    setVal(0); raf = requestAnimationFrame(go);
    return () => cancelAnimationFrame(raf);
  }, [target, dur]);
  return val;
}

/* ── Inline Metric (compact, no box) ─────────────────────────── */
function InlineMetric({ icon, label, value, sub, trend, color }: {
  icon: React.ReactNode; label: string; value: string | number;
  sub?: string; trend?: number | null; color: string;
}) {
  const numMatch = typeof value === 'string' ? value.match(/^(-?\d+(?:\.\d+)?)(%?)$/) : null;
  const target = typeof value === 'number' ? value : numMatch ? Number(numMatch[1]) : NaN;
  const suffix = numMatch ? numMatch[2] : '';
  const decimals = typeof value === 'string' && value.includes('.') ? value.split('.')[1]?.replace('%', '').length || 0 : typeof value === 'number' && !Number.isInteger(value) ? 1 : 0;
  const anim = useCountUp(Number.isFinite(target) ? target : 0);
  const display = Number.isFinite(target)
    ? `${anim.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`
    : value;

  return (
    <div className="metric-group flex items-center gap-2 sm:gap-3 flex-1 min-w-0 cursor-default">
      <div className="metric-icon-box w-8 h-8 sm:w-10 sm:h-10 rounded-xl shrink-0 flex items-center justify-center" style={{
        background: `linear-gradient(135deg, ${color}15, ${color}05)`, border: `1px solid ${color}30`, color,
        boxShadow: `inset 0 2px 4px ${color}10`, transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
      }}>
        {/* We use scale to shrink the fixed-size icon on mobile slightly */}
        <div className="transform scale-75 sm:scale-100 flex items-center justify-center">{icon}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[9px] sm:text-[10px] font-semibold uppercase tracking-wider mb-0.5" style={{ color: T.textMuted, wordBreak: 'break-word', whiteSpace: 'normal' }}>{label}</div>
        <div className="flex items-baseline gap-1 sm:gap-1.5 flex-wrap">
          <span className="font-extrabold text-base sm:text-[22px] leading-none tracking-tight" style={{ color: T.text }}>{display}</span>
          {trend != null && trend !== 0 && (
            <span className="px-1 py-0.5 sm:px-1.5 sm:py-0.5 rounded-md text-[9px] sm:text-[10px] font-bold flex items-center gap-0.5" style={{ background: trend > 0 ? `${T.success}15` : `${T.error}15`, color: trend > 0 ? T.success : T.error }}>
              {trend > 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}{trend > 0 ? '+' : ''}{trend}%
            </span>
          )}
        </div>
        {sub && <div className="text-[9px] sm:text-[10px] mt-0.5 sm:mt-1" style={{ color: T.textSec, wordBreak: 'break-word', whiteSpace: 'normal' }}>{sub}</div>}
      </div>
      <style>{`
        .metric-group:hover .metric-icon-box { transform: translateY(-3px) scale(1.05); box-shadow: 0 8px 16px ${color}20; background: ${color}20; }
      `}</style>
    </div>
  );
}

/* ── Legend ───────────────────────────────────────────────────── */
function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: color }} />
      <span style={{ fontSize: 10, color: T.textMuted }}>{label}</span>
    </div>
  );
}

/* ── Empty ────────────────────────────────────────────────────── */
function Empty({ msg }: { msg: string }) {
  return (
    <div style={{
      flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      minHeight: 120, width: '100%', position: 'relative', overflow: 'hidden',
      borderRadius: 12, border: `1px dashed ${T.divider}`, background: `${T.card}40`
    }}>
      {/* Background Grid */}
      <svg width="100%" height="100%" style={{ position: 'absolute', top: 0, left: 0, opacity: 0.2, pointerEvents: 'none' }}>
        <defs>
          <pattern id="zgrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke={T.textMuted} strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#zgrid)" />
      </svg>
      
      {/* Animated Pulse Ring */}
      <div style={{ position: 'relative', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
        <div style={{ position: 'absolute', width: '100%', height: '100%', borderRadius: '50%', background: `${T.primary}40`, animation: 'pulseRing 2.5s cubic-bezier(0.4, 0, 0.6, 1) infinite' }} />
        <div style={{ position: 'absolute', width: '70%', height: '70%', borderRadius: '50%', background: `${T.primary}20` }} />
        <Activity size={18} color={T.primary} style={{ opacity: 0.9, zIndex: 1 }} />
      </div>

      <span style={{ fontSize: 13, fontWeight: 600, color: T.text, zIndex: 1 }}>Awaiting Traffic</span>
      <span style={{ fontSize: 11, color: T.textMuted, marginTop: 4, zIndex: 1, textAlign: 'center', padding: '0 10px' }}>{msg}</span>

      <style>{`
        @keyframes pulseRing { 0% { transform: scale(0.6); opacity: 0.8; } 100% { transform: scale(2.2); opacity: 0; } }
      `}</style>
    </div>
  );
}

/* ── Mini Sparkline SVG ──────────────────────────────────────── */
function MiniSpark({ data, color, width = 80, height = 28 }: {
  data: number[]; color: string; width?: number; height?: number;
}) {
  if (data.length < 2) return null;
  const max = Math.max(...data, 1);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * width},${height - (v / max) * height * 0.85 - 2}`);
  return (
    <svg width={width} height={height} style={{ display: 'block', flexShrink: 0 }}>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ── Donut Chart ─────────────────────────────────────────────── */
function DonutChart({ slices, size = 140, strokeWidth = 24, onHover, activeIdx, children }: {
  slices: { value: number; color: string; label: string }[];
  size?: number; strokeWidth?: number; onHover?: (idx: number | null) => void; activeIdx?: number | null; children?: React.ReactNode;
}) {
  const chartId = useId().replace(/:/g, '_');
  const [internalHover, setInternalHover] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const hoverIdx = activeIdx !== undefined ? activeIdx : internalHover;
  const setHover = (idx: number | null) => {
    setInternalHover(idx);
    onHover?.(idx);
  };

  useEffect(() => { const t = setTimeout(() => setMounted(true), 80); return () => clearTimeout(t); }, []);

  const total = slices.reduce((s, sl) => s + sl.value, 0);
  if (total === 0) return <Empty msg="No data yet" />;

  const cx = size / 2, cy = size / 2;
  const outerR = size / 2 - 4;
  const innerR = outerR - strokeWidth;
  const gap = 0.02;

  const arcPath = (startAngle: number, endAngle: number, outer: number, inner: number) => {
    const s1 = startAngle, s2 = endAngle;
    const x1 = cx + outer * Math.cos(s1), y1 = cy + outer * Math.sin(s1);
    const x2 = cx + outer * Math.cos(s2), y2 = cy + outer * Math.sin(s2);
    const x3 = cx + inner * Math.cos(s2), y3 = cy + inner * Math.sin(s2);
    const x4 = cx + inner * Math.cos(s1), y4 = cy + inner * Math.sin(s1);
    const large = s2 - s1 > Math.PI ? 1 : 0;
    return `M ${x1} ${y1} A ${outer} ${outer} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${inner} ${inner} 0 ${large} 0 ${x4} ${y4} Z`;
  };

  let angle = -Math.PI / 2;
  const sliceData = slices.map((sl, i) => {
    const sweep = (sl.value / total) * Math.PI * 2;
    const start = angle + gap / 2;
    const end = angle + sweep - gap / 2;
    const mid = angle + sweep / 2;
    angle += sweep;
    return { ...sl, start, end, mid, i };
  });

  return (
    <div style={{ position: 'relative', width: size, height: size }} onMouseLeave={() => setHover(null)}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <defs>
          {sliceData.map((sl) => (
            <linearGradient key={sl.i} id={`dg_${chartId}_${sl.i}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={sl.color} stopOpacity="1" />
              <stop offset="100%" stopColor={sl.color} stopOpacity="0.7" />
            </linearGradient>
          ))}
        </defs>
        <circle cx={cx} cy={cy} r={outerR + 2} fill="none" stroke={T.divider} strokeWidth={1} opacity={0.2} />
        {sliceData.map((sl) => {
          const isHovered = hoverIdx === sl.i;
          const isOtherHovered = hoverIdx !== null && hoverIdx !== sl.i;
          const tx = isHovered ? (Math.cos(sl.mid) * 5) : 0;
          const ty = isHovered ? (Math.sin(sl.mid) * 5) : 0;
          return (
            <path key={sl.i}
              d={arcPath(sl.start, sl.end, outerR, innerR)}
              fill={`url(#dg_${chartId}_${sl.i})`}
              style={{
                transform: `translate(${tx}px, ${ty}px)`,
                opacity: mounted ? (isOtherHovered ? 0.3 : 1) : 0,
                transition: 'all 0.4s cubic-bezier(0.22, 0.61, 0.36, 1)',
                cursor: 'pointer',
                filter: isHovered ? `drop-shadow(0 4px 12px ${sl.color}55)` : 'none' }}
              onMouseEnter={() => setHover(sl.i)}
            />
          );
        })}
        <circle cx={cx} cy={cy} r={innerR - 2} fill={T.card} opacity={0.9} />
        <circle cx={cx} cy={cy} r={innerR - 2} fill="none" stroke={T.divider} strokeWidth={1} opacity={0.15} />
      </svg>
      {children && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          {children}
        </div>
      )}
    </div>
  );
}

/* ── Weekly Activity Heatmap (Replacement for Forecast) ────────── */
function WeeklyActivityHeatmap({ data }: { data: { dow: number; hour: number; messages: number }[] }) {
  const [hoverData, setHoverData] = useState<{ d: number, h: number, m: number } | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  
  // Create a 7x24 grid
  const maxM = Math.max(1, ...data.map(d => d.messages));
  const grid = Array.from({ length: 7 }, (_, d) => 
    Array.from({ length: 24 }, (_, h) => {
      const match = data.find(x => x.dow === d && x.hour === h);
      return match ? match.messages : 0;
    })
  );

  return (
    <div 
      ref={wrapRef}
      style={{ position: 'relative', width: '100%', overflowX: 'auto', paddingBottom: 10 }}
      onMouseMove={(e) => {
        if (!wrapRef.current) return;
        const rect = wrapRef.current.getBoundingClientRect();
        setTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Activity size={16} color={T.primary} />
          <span style={{ fontWeight: 600, fontSize: 14, color: T.text }}>Engagement Heatmap</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 10, color: T.textMuted }}>Less</span>
          {[0.1, 0.3, 0.6, 0.9].map((op, i) => (
            <div key={i} style={{ width: 12, height: 12, borderRadius: 3, background: T.primary, opacity: op }} />
          ))}
          <span style={{ fontSize: 10, color: T.textMuted }}>More</span>
        </div>
      </div>
      
      <div style={{ display: 'flex', gap: 12, minWidth: 600 }}>
        {/* Y Axis (Days) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 24 }}>
          {dowNames.map(d => (
            <div key={d} style={{ height: 20, display: 'flex', alignItems: 'center', fontSize: 11, fontWeight: 500, color: T.textMuted }}>
              {d}
            </div>
          ))}
        </div>
        
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {/* X Axis (Hours) */}
          <div style={{ display: 'flex', gap: 4, height: 20 }}>
            {Array.from({ length: 24 }).map((_, h) => (
              <div key={h} style={{ flex: 1, display: 'flex', justifyContent: 'center', fontSize: 10, color: T.textMuted }}>
                {h % 3 === 0 ? `${h}h` : ''}
              </div>
            ))}
          </div>
          
          {/* Grid Cells */}
          {grid.map((dayRow, d) => (
            <div key={d} style={{ display: 'flex', gap: 4 }}>
              {dayRow.map((msgs, h) => {
                const intensity = msgs / maxM;
                const isHovered = hoverData?.d === d && hoverData?.h === h;
                const isOtherHovered = hoverData !== null && !isHovered;
                return (
                  <div key={h}
                    onMouseEnter={() => setHoverData({ d, h, m: msgs })}
                    onMouseLeave={() => setHoverData(null)}
                    style={{
                      flex: 1, height: 20, borderRadius: 4, cursor: 'pointer',
                      background: msgs > 0 ? T.primary : T.divider,
                      opacity: isHovered ? 1 : isOtherHovered ? (msgs > 0 ? Math.max(0.2, intensity * 0.5) : 0.1) : (msgs > 0 ? Math.max(0.15, intensity) : 0.1),
                      transform: isHovered ? 'scale(1.2)' : 'scale(1)',
                      boxShadow: isHovered ? `0 0 12px ${T.primary}80` : 'none',
                      transition: 'all 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
                      zIndex: isHovered ? 10 : 1
                    }}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      
      {/* Tooltip Overlay */}
      <div style={{
        position: 'absolute', 
        left: tooltipPos.x,
        top: tooltipPos.y - 12,
        transform: 'translate(-50%, -100%)',
        padding: '8px 12px', borderRadius: 8,
        background: T.card, border: `1px solid ${T.border}`, boxShadow: `0 8px 24px rgba(0,0,0,0.15)`,
        opacity: hoverData ? 1 : 0, 
        transition: 'opacity 0.2s cubic-bezier(0.22, 1, 0.36, 1)', 
        pointerEvents: 'none', zIndex: 20,
        whiteSpace: 'nowrap'
      }}>
        {hoverData && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: T.text }}>
              {dowNames[hoverData.d]}, {hoverData.h}:00
            </span>
            <span style={{ fontSize: 11, color: T.textMuted }}>
              <strong style={{ color: T.primary }}>{hoverData.m}</strong> messages
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Interactive SVG Line Chart (compact) ────────────────────── */
function CompactLineChart({ datasets, height = 180 }: {
  datasets: { label: string; color: string; data: { x: string; y: number }[] }[];
  height?: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const gradId = useId().replace(/:/g, '_');

  if (!datasets.length || !datasets[0].data.length) return <Empty msg="No data yet" />;

  const W = 600, H = height;
  const PAD = { top: 12, right: 14, bottom: 28, left: 40 };
  const cW = W - PAD.left - PAD.right, cH = H - PAD.top - PAD.bottom;
  const allY = datasets.flatMap(d => d.data.map(p => p.y));
  const maxY = Math.max(...allY, 1);
  const labels = datasets[0].data.map(p => p.x);
  const n = labels.length;
  const xP = (i: number) => PAD.left + (i / Math.max(n - 1, 1)) * cW;
  const yP = (v: number) => PAD.top + cH - (v / maxY) * cH;

  const buildPath = (data: { y: number }[]) => {
    if (data.length < 2) return `M ${xP(0)} ${yP(data[0]?.y || 0)}`;
    const pts = data.map((p, i) => ({ x: xP(i), y: yP(p.y) }));
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      const cp = (pts[i - 1].x + pts[i].x) / 2;
      d += ` C ${cp} ${pts[i - 1].y}, ${cp} ${pts[i].y}, ${pts[i].x} ${pts[i].y}`;
    }
    return d;
  };

  const buildArea = (data: { y: number }[]) =>
    `${buildPath(data)} L ${xP(data.length - 1)} ${PAD.top + cH} L ${xP(0)} ${PAD.top + cH} Z`;

  const gridSteps = 4;
  const xStep = Math.max(1, Math.floor(n / 6));

  return (
    <div ref={wrapRef} style={{ position: 'relative' }} onMouseLeave={() => setHoverIdx(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        <defs>
          {datasets.map((ds, i) => (
            <linearGradient key={i} id={`cg_${gradId}_${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={ds.color} stopOpacity="0.16" />
              <stop offset="100%" stopColor={ds.color} stopOpacity="0.01" />
            </linearGradient>
          ))}
        </defs>
        {Array.from({ length: gridSteps + 1 }, (_, i) => {
          const y = PAD.top + (i / gridSteps) * cH;
          return (
            <g key={i}>
              <line x1={PAD.left} y1={y} x2={W - PAD.right} y2={y} stroke={T.chartGrid} strokeWidth="1" />
              <text x={PAD.left - 6} y={y + 3} textAnchor="end" style={{ fontSize: 9, fill: T.textMuted }}>
                {Math.round(maxY - (i / gridSteps) * maxY)}
              </text>
            </g>
          );
        })}
        {labels.map((lbl, i) => {
          if (i % xStep !== 0 && i !== n - 1) return null;
          const d = new Date(lbl);
          return <text key={i} x={xP(i)} y={H - 6} textAnchor="middle" style={{ fontSize: 9, fill: T.textMuted }}>{d.getMonth() + 1}/{d.getDate()}</text>;
        })}
        {datasets.map((ds, di) => (
          <g key={di}>
            <path d={buildArea(ds.data)} fill={`url(#cg_${gradId}_${di})`} />
            <path d={buildPath(ds.data)} fill="none" stroke={ds.color} strokeWidth="2" strokeLinecap="round" />
          </g>
        ))}
        {hoverIdx != null && (
          <line x1={xP(hoverIdx)} y1={PAD.top} x2={xP(hoverIdx)} y2={PAD.top + cH} stroke={T.textMuted} strokeWidth="1" strokeDasharray="3 3" opacity="0.4" />
        )}
        {datasets.map((ds, di) => (
          <g key={`ds-pts-${di}`}>
            {ds.data.map((p, i) => (
              <g key={`pt-${i}`}>
                {/* Permanent visible dot */}
                <circle cx={xP(i)} cy={yP(p.y)} r={hoverIdx === i ? 5 : 2.5} fill={ds.color} stroke={T.card} strokeWidth={hoverIdx === i ? 2 : 0} style={{ pointerEvents: 'none', transition: 'all 0.15s ease' }} />
                
                {/* Invisible precise hitbox */}
                <circle cx={xP(i)} cy={yP(p.y)} r={14} fill="transparent" style={{ cursor: 'crosshair' }}
                  onMouseEnter={(e) => {
                    setHoverIdx(i);
                    const rect = wrapRef.current?.getBoundingClientRect(); 
                    if (rect) setTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                  }}
                  onMouseMove={(e) => {
                    const rect = wrapRef.current?.getBoundingClientRect(); 
                    if (rect) setTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                  }}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </g>
            ))}
          </g>
        ))}
      </svg>
      {hoverIdx != null && (
        <div style={{
          position: 'absolute',
          left: Math.min(tooltipPos.x + 12, (wrapRef.current?.clientWidth || 400) - 170),
          top: Math.max(0, tooltipPos.y - 60),
          background: T.card, border: `1px solid ${T.border}`, borderRadius: 10,
          boxShadow: T.shadowHover, padding: '8px 12px', pointerEvents: 'none', zIndex: 10 }}>
          <div style={{ fontSize: 10, color: T.textMuted, marginBottom: 4 }}>
            {new Date(labels[hoverIdx]).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
          </div>
          {datasets.map((ds, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 1 }}>
              <span style={{ width: 5, height: 5, borderRadius: '50%', background: ds.color }} />
              <span style={{ fontSize: 11, color: T.textSec }}>{ds.label}:</span>
              <span style={{ fontSize: 11, fontWeight: 700, color: T.text, marginLeft: 'auto' }}>{(ds.data[hoverIdx]?.y ?? 0).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Radial Gauge ────────────────────────────────────────────── */
function RadialGauge({ value, max = 100, size = 90, sw = 7, color = T.primary, children }: {
  value: number; max?: number; size?: number; sw?: number; color?: string; children?: React.ReactNode;
}) {
  const chartId = useId().replace(/:/g, '_');
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const r = (size - sw) / 2 - 4; // padding for glow
  const c = 2 * Math.PI * r;
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <defs>
          <filter id={`rg_glow_${chartId}`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feFlood floodColor={color} floodOpacity="0.5" result="color" />
            <feComposite in="color" in2="blur" operator="in" result="shadow" />
            <feMerge><feMergeNode in="shadow" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={T.divider} strokeWidth={sw} opacity={0.4} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={sw}
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          filter={`url(#rg_glow_${chartId})`}
          style={{ transition: 'stroke-dashoffset 1.5s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.4s ease' }}
        />
      </svg>
      {children && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{children}</div>}
    </div>
  );
}

/* ── Peak Hours Mini Bar ─────────────────────────────────────── */
function PeakHoursMini({ data, onHover }: { data: { hour: number; messages: number }[], onHover?: (hour: { hour: number, messages: number } | null) => void }) {
  const byHour = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    messages: data.filter(d => d.hour === h).reduce((s, d) => s + d.messages, 0),
  }));
  const max = Math.max(...byHour.map(d => d.messages), 1);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  const handleHover = (i: number | null) => {
    setHoveredHour(i);
    if (onHover) onHover(i !== null ? byHour[i] : null);
  };

  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 140, padding: '0 2px', width: '100%' }} onMouseLeave={() => handleHover(null)}>
      {byHour.map((d, i) => {
        const h = Math.max(6, (d.messages / max) * 130);
        const intensity = d.messages / max;
        const isHovered = hoveredHour === i;
        const isOther = hoveredHour !== null && hoveredHour !== i;
        return (
          <div key={i} style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', cursor: 'pointer' }}
            onMouseEnter={() => handleHover(i)}>
            <div style={{
              width: '100%', height: h, borderRadius: '4px 4px 0 0',
              background: intensity > 0.7 ? T.primary : intensity > 0.3 ? T.sage : T.surface,
              opacity: isHovered ? 1 : isOther ? 0.3 : Math.max(0.5, intensity),
              transition: 'all 0.3s cubic-bezier(0.4,0,0.2,1)',
              border: isHovered ? `1px solid ${T.primary}` : '1px solid transparent',
              boxShadow: isHovered ? `0 0 10px ${T.primary}30` : 'none',
              transform: isHovered ? 'scaleY(1.05)' : 'none',
              transformOrigin: 'bottom'
            }} />
          </div>
        );
      })}
    </div>
  );
}

/* ── Predictive Projection ───────────────────────────────────── */
function PredictiveProjectionCard({ data }: { data: { day: string; tokens: number; credits: number }[] }) {
  const [metric, setMetric] = useState<'tokens' | 'credits'>('tokens');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const gradId = useId().replace(/:/g, '_');

  const historical = useMemo(() => data.map(d => Math.max(0, Number(d[metric]) || 0)), [data, metric]);
  const projection = useMemo(() => projectLinearTrend(historical, 7), [historical]);

  if (!data.length) return null;

  const W = 700, H = 220;
  const PAD = { top: 18, right: 18, bottom: 28, left: 44 };
  const cW = W - PAD.left - PAD.right, cH = H - PAD.top - PAD.bottom;
  const allV = [...historical, ...projection.predicted, ...projection.upper];
  const maxV = Math.max(1, ...allV);
  const totalN = historical.length + projection.predicted.length;
  const xP = (i: number) => PAD.left + (i / Math.max(totalN - 1, 1)) * cW;
  const yP = (v: number) => PAD.top + cH - (v / maxV) * cH;

  const histPath = historical.map((v, i) => `${i === 0 ? 'M' : 'L'} ${xP(i)} ${yP(v)}`).join(' ');
  const areaPath = `${histPath} L ${xP(historical.length - 1)} ${PAD.top + cH} L ${xP(0)} ${PAD.top + cH} Z`;
  const futurePts = projection.predicted.map((v, i) => ({ x: xP(historical.length + i), y: yP(v), raw: v }));
  const ghostPath = [`M ${xP(historical.length - 1)} ${yP(historical[historical.length - 1] || 0)}`].concat(futurePts.map(p => `L ${p.x} ${p.y}`)).join(' ');
  const upperPts = projection.upper.map((v, i) => ({ x: xP(historical.length + i), y: yP(v) }));
  const lowerPts = projection.lower.map((v, i) => ({ x: xP(historical.length + i), y: yP(v) }));
  const confPath = [`M ${xP(historical.length - 1)} ${yP(historical[historical.length - 1] || 0)}`, ...upperPts.map(p => `L ${p.x} ${p.y}`), ...lowerPts.slice().reverse().map(p => `L ${p.x} ${p.y}`), 'Z'].join(' ');
  const divX = (xP(historical.length - 1) + xP(historical.length)) / 2;
  const fmt = (v: number) => Math.round(v).toLocaleString();

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={14} color={T.primary} />
          <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>7-Day Forecast</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['tokens', 'credits'] as const).map(m => (
            <button key={m} onClick={() => setMetric(m)} style={{
              padding: '4px 10px', borderRadius: 6, fontSize: 10, fontWeight: 600,
              background: metric === m ? T.primary : 'transparent',
              color: metric === m ? '#fff' : T.textMuted,
              border: `1px solid ${metric === m ? T.primary : T.border}`,
              cursor: 'pointer', transition: 'all 0.15s' }}>{m === 'tokens' ? 'Tokens' : 'Credits'}</button>
          ))}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        <defs>
          <linearGradient id={`ph_${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={T.primary} stopOpacity="0.14" />
            <stop offset="100%" stopColor={T.primary} stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id={`pc_${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={T.gold} stopOpacity="0.12" />
            <stop offset="100%" stopColor={T.gold} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((p, i) => {
          const y = PAD.top + cH * p;
          return <g key={i}><line x1={PAD.left} y1={y} x2={W - PAD.right} y2={y} stroke={T.chartGrid} strokeWidth="1" /><text x={PAD.left - 6} y={y + 3} textAnchor="end" style={{ fontSize: 9, fill: T.textMuted }}>{fmt(maxV * (1 - p))}</text></g>;
        })}
        <path d={areaPath} fill={`url(#ph_${gradId})`} />
        <path d={histPath} fill="none" stroke={T.primary} strokeWidth="2" strokeLinecap="round" />
        <path d={confPath} fill={`url(#pc_${gradId})`} />
        <path d={ghostPath} fill="none" stroke={T.gold} strokeWidth="2" strokeDasharray="6 4" strokeLinecap="round" />
        <line x1={divX} y1={PAD.top} x2={divX} y2={PAD.top + cH} stroke={T.divider} strokeWidth="1" strokeDasharray="3 3" />
        <text x={divX} y={PAD.top - 4} textAnchor="middle" style={{ fontSize: 9, fontWeight: 600, fill: T.textMuted }}>Today</text>
        <rect x={divX} y={PAD.top} width={W - PAD.right - divX} height={cH} fill="transparent"
          onMouseMove={e => {
            const rect = wrapRef.current?.getBoundingClientRect(); if (!rect) return;
            const lx = ((e.clientX - rect.left) / rect.width) * W;
            let best = 0, bd = Infinity;
            for (let i = 0; i < futurePts.length; i++) { const d = Math.abs(lx - futurePts[i].x); if (d < bd) { bd = d; best = i; } }
            setHoverIdx(best);
            setTooltipPos({ x: e.clientX - rect.left + 10, y: e.clientY - rect.top });
          }}
          onMouseLeave={() => setHoverIdx(null)}
          style={{ cursor: 'crosshair' }}
        />
        {hoverIdx != null && futurePts[hoverIdx] && <circle cx={futurePts[hoverIdx].x} cy={futurePts[hoverIdx].y} r={4} fill={T.gold} />}
      </svg>
      <div style={{ display: 'flex', gap: 16, marginTop: 8 }}>
        <div style={{ fontSize: 10, color: T.textMuted }}>Historical: <strong style={{ color: T.text }}>{fmt(historical.reduce((a, b) => a + b, 0))}</strong></div>
        <div style={{ fontSize: 10, color: T.textMuted }}>Projected: <strong style={{ color: T.text }}>{fmt(projection.predicted.reduce((a, b) => a + b, 0))}</strong></div>
      </div>
      {hoverIdx != null && projection.predicted[hoverIdx] != null && (
        <div style={{
          position: 'absolute', left: tooltipPos.x, top: tooltipPos.y,
          background: T.card, border: `1px solid ${T.border}`, borderRadius: 8,
          boxShadow: T.shadow, padding: '6px 10px', pointerEvents: 'none', zIndex: 10 }}>
          <div style={{ fontSize: 10, color: T.textMuted }}>Day {hoverIdx + 1}</div>
          <div style={{ fontSize: 12, fontWeight: 700, color: T.text }}>{fmt(projection.predicted[hoverIdx])} {metric}</div>
        </div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════
   MAIN PAGE
   ════════════════════════════════════════════════════════════════ */
export default function AnalyticsPage() {
  const router = useRouter();
  const [fetching, setFetching] = useState(false);
  const [days, setDays] = useState(30);
  const [overview, setOverview] = useState<any>(null);
  const [convTime, setConvTime] = useState<any[]>([]);
  const [leadsTime, setLeadsTime] = useState<any[]>([]);
  const [topics, setTopics] = useState<{ topic: string; count: number }[]>([]);
  const [heatmap, setHeatmap] = useState<any[]>([]);
  const [usageDaily, setUsageDaily] = useState<{ day: string; tokens: number; credits: number }[]>([]);
  const [error, setError] = useState('');
  const [activeTopicIdx, setActiveTopicIdx] = useState<number | null>(null);
  const [hoverFunnel, setHoverFunnel] = useState<number | null>(null);
  const [hoverPeak, setHoverPeak] = useState<{hour: number, messages: number} | null>(null);
  const [activeSessionIdx, setActiveSessionIdx] = useState<number | null>(null);
  const [hoveredSessionItem, setHoveredSessionItem] = useState<number | null>(null);
  const [activeCreditIdx, setActiveCreditIdx] = useState<number | null>(null);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const { tenant, loading, logout: handleLogoutHook } = useAuth();

  useEffect(() => {
    const link = document.createElement('link');
    link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
    link.rel = 'stylesheet'; document.head.appendChild(link);
  }, []);

  const fetchAll = useCallback(async (d: number, isCancelled: () => boolean = () => false) => {
    setFetching(true); setError('');
    try {
      const token = getToken();
      const cfg = { headers: { 'Authorization': `Bearer ${token}` } };
      const [ov, ct, lt, tp, hm, conv] = await Promise.all([
        axios.get(`${API}/tenant/analytics/overview?days=${d}`, cfg),
        axios.get(`${API}/tenant/analytics/conversations-over-time?days=${d}`, cfg),
        axios.get(`${API}/tenant/analytics/leads-over-time?days=${d}`, cfg),
        axios.get(`${API}/tenant/analytics/top-topics?days=${d}&limit=8`, cfg),
        axios.get(`${API}/tenant/analytics/heatmap?days=${d}`, cfg),
        axios.get(`${API}/tenant/conversations`, cfg),
      ]);
      
      if (isCancelled()) return;
      
      setOverview(ov.data);
      setConvTime(ct.data.data ?? []);
      setLeadsTime(lt.data.data ?? []);
      setTopics(tp.data.topics ?? []);
      setHeatmap(hm.data.data ?? []);
      setUsageDaily(buildUsageSeriesFromConversations(conv.data, d));
    } catch (e: any) {
      if (!isCancelled()) {
        setError(e?.response?.data?.error || 'Failed to load analytics');
      }
    } finally { 
      if (!isCancelled()) setFetching(false); 
    }
  }, []);

  useEffect(() => { 
    let cancelled = false;
    if (tenant) fetchAll(days, () => cancelled); 
    return () => { cancelled = true; };
  }, [tenant, days, fetchAll]);

  const localHeatmap = useMemo(() => {
    const now = new Date();
    return heatmap.map(d => ({ ...d, hour: new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), d.hour)).getHours() }));
  }, [heatmap]);

  const handleLogout = async () => { await axios.post(`${API}/auth/logout`, {}); router.push('/login'); };

  const handleExport = () => {
    try {
      const rows: any[][] = [['Date', 'Conversations', 'Messages', 'Leads', 'Followed Up', 'Tokens', 'Credits']];
      const num = Math.max(convTime.length, leadsTime.length, usageDaily.length);
      for (let i = 0; i < num; i++) {
        const ct = convTime[i] || {}; const lt = leadsTime[i] || {}; const ud = usageDaily[i] || {};
        rows.push([ct.day || ud.day || '', ct.conversations || 0, ct.messages || 0, lt.leads || 0, lt.followed_up || 0, ud.tokens || 0, ud.credits || 0]);
      }
      const wb = XLSX.utils.book_new(); const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 10 }, { wch: 15 }, { wch: 15 }, { wch: 15 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Analytics');
      XLSX.writeFile(wb, `analytics_export_${days}_days.xlsx`);
    } catch (e) { console.error('Export failed', e); }
  };

  if (loading) return <DashboardShell tenant={null} onLogout={handleLogoutHook}><AnalyticsPageSkeleton /></DashboardShell>;

  // Derived data
  const convDataset = convTime.map(r => ({ x: r.day, y: r.conversations }));
  const msgDataset = convTime.map(r => ({ x: r.day, y: r.messages }));
  const leadDataset = leadsTime.map(r => ({ x: r.day, y: r.leads }));
  const fupDataset = leadsTime.map(r => ({ x: r.day, y: r.followed_up }));
  const convRateDataset = convTime.map((r, i) => {
    const lr = leadsTime[i];
    return { x: r.day, y: r.conversations > 0 && lr ? Math.round((lr.leads / r.conversations) * 100) : 0 };
  });

  const totalConvs = overview?.total_conversations ?? 0;
  const totalMsgs = overview?.total_messages ?? 0;
  const totalLeads = overview?.total_leads ?? 0;
  const convRate = totalConvs > 0 ? Math.round((totalLeads / totalConvs) * 100) : 0;
  const avgPerSession = overview?.avg_messages_per_session ?? 0;

  const hourTotals = Array.from({ length: 24 }, (_, h) => ({ hour: h, messages: localHeatmap.filter(d => d.hour === h).reduce((s: number, d: any) => s + d.messages, 0) }));
  const peakHour = hourTotals.reduce((b, c) => c.messages > b.messages ? c : b, { hour: 0, messages: 0 });
  const peakLabel = peakHour.hour === 0 ? '12am' : peakHour.hour < 12 ? `${peakHour.hour}am` : peakHour.hour === 12 ? '12pm' : `${peakHour.hour - 12}pm`;

  const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dowTotals = Array.from({ length: 7 }, (_, dow) => ({ dow, messages: heatmap.filter(d => d.dow === dow).reduce((s: number, d: any) => s + d.messages, 0) }));
  const busiestDow = dowTotals.reduce((b, c) => c.messages > b.messages ? c : b, { dow: 0, messages: 0 });

  const creditBalance = tenant?.credits_remaining ?? 0;
  const creditsUsed = tenant?.credits_used ?? 0;
  const totalCredits = creditBalance + creditsUsed;
  const tokensUsed = tenant?.tokens_used ?? 0;

  // Topics donut slices
  const topicSlices = topics.map((t, i) => ({ value: t.count, color: DONUT_COLORS[i % DONUT_COLORS.length], label: t.topic }));
  const topicTotal = topics.reduce((s, t) => s + t.count, 0);

  // Session breakdown donut
  const engagementScore = Math.min(100, Math.round((avgPerSession / 10) * 100));
  const engagementColor = engagementScore > 60 ? T.success : engagementScore > 30 ? T.warning : T.error;

  // Credit burn
  const dailyCredits = usageDaily.filter(d => d.credits > 0);
  const avgBurn = dailyCredits.length > 0 ? dailyCredits.reduce((s, d) => s + d.credits, 0) / dailyCredits.length : 0;
  const daysRemaining = avgBurn > 0 ? Math.round(creditBalance / avgBurn) : Infinity;

  return (
    <DashboardShell tenant={tenant} onLogout={handleLogout} title="Analytics" subtitle="Insights and metrics for your ecosystem.">
      <style>{`
        @keyframes aFadeUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
        .a-fade { animation: aFadeUp 0.45s cubic-bezier(0.22,0.61,0.36,1) both; }
        .a-d1 { animation-delay: 0.04s; } .a-d2 { animation-delay: 0.08s; }
        .a-d3 { animation-delay: 0.12s; } .a-d4 { animation-delay: 0.16s; }
        .a-d5 { animation-delay: 0.20s; } .a-d6 { animation-delay: 0.24s; }
        @keyframes shimmerBg { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
        .an-row { display: flex; gap: 20px; }
        .an-col-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
        .an-col-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; }
        .an-col-2-1 { display: grid; grid-template-columns: 2fr 1fr; gap: 20px; }
        .an-col-1-2 { display: grid; grid-template-columns: 1fr 2fr; gap: 20px; }
        @media (max-width: 1024px) {
          .an-col-3 { grid-template-columns: 1fr 1fr; }
          .an-col-2-1 { grid-template-columns: 1fr 1fr; }
          .an-col-1-2 { grid-template-columns: 1fr 1fr; }
        }
        @media (max-width: 700px) {
          .an-col-2, .an-col-3, .an-col-2-1, .an-col-1-2 { grid-template-columns: 1fr; }
          .an-row { flex-direction: column; }
        }
      `}</style>

      {fetching && !overview && <AnalyticsPageSkeleton />}
      {(!fetching || overview) && (
        <div style={{ maxWidth: 1200, margin: '0 auto', padding: '0 12px' }}>

          {/* ── UNIFIED HERO STRIP (Header + Stats) ── */}
          <div className="a-fade" style={{ marginBottom: 24, position: 'relative' }}>
            <GlassCard style={{ padding: 0, overflow: 'hidden', position: 'relative' }}>
              
              {/* MAGICAL LOADING BACKGROUND */}
              <div style={{
                position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                background: `linear-gradient(120deg, transparent, ${T.primary}15, transparent)`,
                backgroundSize: '200% 100%',
                animation: 'shimmerBg 2s infinite linear',
                opacity: fetching ? 1 : 0,
                pointerEvents: 'none',
                transition: 'opacity 0.4s ease',
                zIndex: 0
              }} />


              {/* TOP HEADER SECTION */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5" style={{ 
                background: `linear-gradient(to right, ${T.surface}, transparent)`,
                borderBottom: `1px solid ${T.divider}`,
                position: 'relative', zIndex: 1 
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 12, background: `linear-gradient(135deg, ${T.primary}25, ${T.sage}15)`, border: `1px solid ${T.primary}40`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: T.primary, boxShadow: `0 4px 12px ${T.primary}15`, flexShrink: 0 }}>
                    <BarChart3 size={20} />
                  </div>
                  <div>
                    <h1 style={{ fontSize: 20, fontWeight: 700, color: '#000000', margin: 0, letterSpacing: '-0.02em' }}>Analytics</h1>
                    <p style={{ fontSize: 11, color: T.textMuted, margin: 0, marginTop: 2 }}>Real-time insights and metrics</p>
                  </div>
                </div>
                <div className="flex flex-nowrap items-center gap-2 sm:gap-3">
                  
                  {/* Segmented Control for Dates */}
                  <div style={{ display: 'flex', background: T.surface, padding: 4, borderRadius: 10, border: `1px solid ${T.divider}`, boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.02)', position: 'relative' }}>
                    {RANGES.map(r => (
                      <button key={r.days} onClick={() => setDays(r.days)} disabled={fetching} className="px-2 sm:px-3.5 py-1 sm:py-1.5" style={{
                        borderRadius: 8, fontWeight: 600, fontSize: 11,
                        background: days === r.days ? T.primary : 'transparent', 
                        color: days === r.days ? '#fff' : T.textMuted,
                        border: 'none', cursor: fetching ? 'wait' : 'pointer', transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                        boxShadow: days === r.days ? `0 2px 8px ${T.primary}40` : 'none',
                        opacity: fetching && days !== r.days ? 0.5 : 1
                      }}>{r.label}</button>
                    ))}
                  </div>

                  {/* 3-Dot Actions Menu */}
                  <div style={{ position: 'relative' }}>
                    <button 
                      onClick={() => setShowActionsMenu(!showActionsMenu)} 
                      style={{ 
                        display: 'flex', alignItems: 'center', justifyContent: 'center', 
                        width: 36, height: 36, borderRadius: 10, background: showActionsMenu ? `${T.divider}50` : T.surface, 
                        border: `1px solid ${T.divider}`, color: T.text, cursor: 'pointer', transition: 'all 0.2s' 
                      }}
                    >
                      <MoreVertical size={18} />
                    </button>
                    {showActionsMenu && (
                      <>
                        <div 
                          style={{ position: 'fixed', inset: 0, zIndex: 40 }} 
                          onClick={() => setShowActionsMenu(false)} 
                        />
                        <div style={{ 
                          position: 'absolute', top: '100%', right: 0, marginTop: 8, 
                          background: T.card, border: `1px solid ${T.divider}`, borderRadius: 12, 
                          boxShadow: T.shadowHover, minWidth: 160, zIndex: 50, overflow: 'hidden',
                          display: 'flex', flexDirection: 'column' 
                        }}>
                          <button onClick={() => { setShowActionsMenu(false); fetchAll(days); }} disabled={fetching} style={{ 
                            display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', background: 'transparent', 
                            border: 'none', color: fetching ? T.primary : T.text, fontSize: 13, fontWeight: 500, 
                            cursor: fetching ? 'wait' : 'pointer', transition: 'all 0.2s', width: '100%', textAlign: 'left',
                            borderBottom: `1px solid ${T.divider}40`
                          }}
                          onMouseEnter={e => !fetching && (e.currentTarget.style.background = `${T.divider}30`)}
                          onMouseLeave={e => !fetching && (e.currentTarget.style.background = 'transparent')}
                          >
                            <RefreshCw size={16} style={{ animation: fetching ? 'spin 0.8s linear infinite' : 'none' }} /> Refresh Data
                          </button>
                          <button onClick={() => { setShowActionsMenu(false); handleExport(); }} style={{ 
                            display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', background: 'transparent', 
                            border: 'none', color: T.text, fontSize: 13, fontWeight: 500, 
                            cursor: 'pointer', transition: 'all 0.2s', width: '100%', textAlign: 'left'
                          }}
                          onMouseEnter={e => (e.currentTarget.style.background = `${T.divider}30`)}
                          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                          >
                            <Download size={16} /> Export CSV
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* STATS STRIP SECTION */}
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4 p-4" style={{ 
                background: `${T.card}40`, position: 'relative', zIndex: 1,
                opacity: fetching ? 0.4 : 1, transform: fetching ? 'scale(0.995)' : 'scale(1)',
                transition: 'opacity 0.4s ease, transform 0.4s ease'
              }}>
                <InlineMetric icon={<MessageSquare size={18} />} label="Conversations" value={totalConvs} sub="sessions" trend={overview?.trends?.conversations} color={T.primary} />
                <InlineMetric icon={<Bot size={18} />} label="Messages" value={totalMsgs} sub="exchanged" trend={null} color={T.sage} />
                <InlineMetric icon={<Users size={18} />} label="Leads" value={totalLeads} sub="captured" trend={overview?.trends?.leads} color={T.gold} />
                <InlineMetric icon={<Target size={18} />} label="Conversion" value={`${convRate}%`} sub="lead rate" trend={null} color={T.success} />
                <InlineMetric icon={<Activity size={18} />} label="Avg/Session" value={Number(avgPerSession).toFixed(1)} sub="messages" trend={null} color={T.primary} />
                <InlineMetric icon={<Clock size={18} />} label="Peak Hour" value={peakLabel} sub={`${dowNames[busiestDow.dow]} busiest`} trend={null} color={T.gold} />
              </div>
            </GlassCard>
            
            {/* THIN LOADING PROGRESS BAR ON TOP OF CARD */}
            <div style={{
              position: 'absolute', top: 0, left: 0, height: 3, background: T.primary,
              width: fetching ? '100%' : '0%', opacity: fetching ? 1 : 0,
              transition: 'width 0.8s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.4s ease',
              borderTopLeftRadius: 16, borderTopRightRadius: 16, zIndex: 10,
              boxShadow: `0 0 8px ${T.primary}`
            }} />
          </div>

          {/* ── ROW 1: Conversations chart + Topics donut ── */}
          <div className="an-col-2-1 a-fade a-d2" style={{ marginBottom: 20 }}>
            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Conversations & Messages</span>
                <div style={{ display: 'flex', gap: 12 }}><Legend color={T.primary} label="Conversations" /><Legend color={T.sage} label="Messages" /></div>
              </div>
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {convDataset.length > 0
                  ? <CompactLineChart datasets={[{ label: 'Conversations', color: T.primary, data: convDataset }, { label: 'Messages', color: T.sage, data: msgDataset }]} height={230} />
                  : <Empty msg="No conversation data yet" />
                }
              </div>
              {convDataset.length > 0 && (
                <div style={{ display: 'flex', gap: 24, marginTop: 'auto', paddingTop: 16, borderTop: `1px solid ${T.divider}` }}>
                   <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                     <MessageSquare size={14} color={T.primary} />
                     <span style={{ fontSize: 11, color: T.textMuted }}>Period Convs: <strong style={{ color: T.text }}>{convDataset.reduce((a, b) => a + b.y, 0).toLocaleString()}</strong></span>
                   </div>
                   <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                     <Bot size={14} color={T.sage} />
                     <span style={{ fontSize: 11, color: T.textMuted }}>Period Msgs: <strong style={{ color: T.text }}>{msgDataset.reduce((a, b) => a + b.y, 0).toLocaleString()}</strong></span>
                   </div>
                </div>
              )}
            </GlassCard>

            <GlassCard style={{ padding: '18px 22px' }}>
              <div style={{ marginBottom: 12 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Top Topics</span>
              </div>
              {topics.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
                  <DonutChart slices={topicSlices} size={160} strokeWidth={24} activeIdx={activeTopicIdx} onHover={setActiveTopicIdx}>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 24, fontWeight: 700, color: activeTopicIdx != null ? topicSlices[activeTopicIdx].color : T.text, lineHeight: 1, transition: 'color 0.3s' }}>
                        {activeTopicIdx != null ? topicSlices[activeTopicIdx].value : topicTotal}
                      </div>
                      <div style={{ fontSize: 11, color: T.textMuted, transition: 'opacity 0.3s' }}>
                        {activeTopicIdx != null ? topicSlices[activeTopicIdx].label : 'mentions'}
                      </div>
                    </div>
                  </DonutChart>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px', width: '100%', marginTop: 8 }}>
                    {topics.map((t, i) => {
                      const isHovered = activeTopicIdx === i;
                      const isOther = activeTopicIdx != null && activeTopicIdx !== i;
                      return (
                        <div key={i} 
                          onMouseEnter={() => setActiveTopicIdx(i)}
                          onMouseLeave={() => setActiveTopicIdx(null)}
                          style={{ 
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '6px 10px', borderRadius: 6,
                            background: isHovered ? `${T.primary}0D` : 'transparent',
                            opacity: isOther ? 0.3 : 1, transition: 'all 0.3s', cursor: 'pointer',
                            transform: isHovered ? 'translateX(2px)' : 'none'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
                            <span style={{ width: 9, height: 9, borderRadius: '50%', flexShrink: 0, background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
                            <span style={{ fontSize: 13, color: isHovered ? T.text : T.textSec, textTransform: 'capitalize', transition: 'color 0.3s', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.topic}</span>
                          </div>
                          <span style={{ fontSize: 13, fontWeight: 700, color: T.text, marginLeft: 8 }}>{t.count}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : <Empty msg="No topic data yet" />}
            </GlassCard>
          </div>

          {/* ── ROW 2: Leads + Conversion Rate + Peak Hours ── */}
          <div className="an-col-3 a-fade a-d3" style={{ marginBottom: 20 }}>
            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Leads</span>
                <div style={{ display: 'flex', gap: 8 }}><Legend color={T.gold} label="New" /><Legend color={T.lightSage} label="Followed" /></div>
              </div>
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {leadDataset.length > 0
                  ? <CompactLineChart datasets={[{ label: 'Leads', color: T.gold, data: leadDataset }, { label: 'Followed Up', color: T.lightSage, data: fupDataset }]} height={260} />
                  : <Empty msg="No lead data" />}
              </div>
              {leadDataset.length > 0 && (
                <div style={{ display: 'flex', gap: 20, marginTop: 'auto', paddingTop: 14, borderTop: `1px solid ${T.divider}` }}>
                   <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                     <Users size={12} color={T.gold} />
                     <span style={{ fontSize: 10, color: T.textMuted }}>Period Leads: <strong style={{ color: T.text }}>{leadDataset.reduce((a, b) => a + b.y, 0).toLocaleString()}</strong></span>
                   </div>
                   <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                     <Target size={12} color={T.lightSage} />
                     <span style={{ fontSize: 10, color: T.textMuted }}>Followed Up: <strong style={{ color: T.text }}>{fupDataset.reduce((a, b) => a + b.y, 0).toLocaleString()}</strong></span>
                   </div>
                </div>
              )}
            </GlassCard>

            <GlassCard style={{ padding: '18px 22px' }}>
              <div style={{ marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Conversion Funnel</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                <RadialGauge 
                  value={hoverFunnel === 0 ? 100 : hoverFunnel === 1 ? convRate : convRate} 
                  size={130} sw={12} 
                  color={hoverFunnel === 0 ? T.primary : hoverFunnel === 1 ? T.gold : T.success}
                >
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: 24, fontWeight: 700, color: hoverFunnel === 0 ? T.primary : hoverFunnel === 1 ? T.gold : T.text, lineHeight: 1, transition: 'color 0.3s' }}>
                      {hoverFunnel === 0 ? totalConvs : hoverFunnel === 1 ? totalLeads : `${convRate}%`}
                    </div>
                    <div style={{ fontSize: 9, color: T.textMuted, transition: 'opacity 0.3s' }}>
                      {hoverFunnel === 0 ? 'total' : hoverFunnel === 1 ? 'captured' : 'conversion'}
                    </div>
                  </div>
                </RadialGauge>
                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {[
                    { label: 'Conversations', val: totalConvs, color: T.primary },
                    { label: 'Leads Captured', val: totalLeads, color: T.gold },
                  ].map((s, i) => {
                    const isHovered = hoverFunnel === i;
                    const isOther = hoverFunnel != null && hoverFunnel !== i;
                    return (
                      <div key={i} 
                        onMouseEnter={() => setHoverFunnel(i)}
                        onMouseLeave={() => setHoverFunnel(null)}
                        style={{ 
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between', 
                          padding: '6px 8px', borderRadius: 8,
                          background: isHovered ? `${s.color}15` : 'transparent',
                          opacity: isOther ? 0.4 : 1, transition: 'all 0.3s', cursor: 'pointer',
                          transform: isHovered ? 'translateX(4px)' : 'none'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 6, height: 6, borderRadius: '50%', background: s.color }} />
                          <span style={{ fontSize: 11, color: isHovered ? T.text : T.textSec, transition: 'color 0.3s' }}>{s.label}</span>
                        </div>
                        <span style={{ fontSize: 12, fontWeight: 700, color: T.text }}>{s.val.toLocaleString()}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </GlassCard>

            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Peak Hours</span>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
                {localHeatmap.length > 0 ? (
                  <>
                    <PeakHoursMini data={localHeatmap} onHover={setHoverPeak} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, padding: '0 2px' }}>
                      {['12a', '6a', '12p', '6p', '11p'].map((l, i) => (
                        <span key={i} style={{ fontSize: 9, color: T.textMuted }}>{l}</span>
                      ))}
                    </div>
                    <div style={{ 
                        marginTop: 18, padding: '12px 14px', borderRadius: 10, 
                        background: hoverPeak ? `${T.primary}0D` : T.surface, 
                        border: `1px solid ${hoverPeak ? T.primary : T.divider}`, 
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        transition: 'all 0.3s ease'
                      }}>
                      <span style={{ fontSize: 11, color: hoverPeak ? T.primary : T.textMuted, fontWeight: hoverPeak ? 600 : 400, transition: 'all 0.3s' }}>
                        {hoverPeak ? 'Hourly Traffic' : 'Peak'}
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 700, color: T.text }}>
                        {hoverPeak 
                          ? `${hoverPeak.hour === 0 ? '12am' : hoverPeak.hour < 12 ? `${hoverPeak.hour}am` : hoverPeak.hour === 12 ? '12pm' : `${hoverPeak.hour - 12}pm`} · ${hoverPeak.messages} msgs` 
                          : `${peakLabel} · ${peakHour.messages} msgs`}
                      </span>
                    </div>
                  </>
                ) : <Empty msg="No data" />}
              </div>
            </GlassCard>
          </div>

          {/* ── ROW 3: Session Insights (pie) + Conversion Rate Trend ── */}
          <div className="an-col-2 a-fade a-d4" style={{ marginBottom: 20 }}>
            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ marginBottom: 12 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Session Insights</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap', flex: 1 }}>
                <DonutChart
                  slices={[
                    { value: totalLeads, color: DONUT_COLORS[2], label: 'Leads' },
                    { value: Math.max(0, totalConvs - totalLeads), color: DONUT_COLORS[0], label: 'Resolved' },
                    { value: totalConvs > 0 ? Math.round(avgPerSession * 10) : 0, color: DONUT_COLORS[1], label: 'Engagement' },
                  ]}
                  size={160} strokeWidth={24}
                  activeIdx={activeSessionIdx} onHover={setActiveSessionIdx}
                >
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ 
                      fontSize: 22, fontWeight: 700, lineHeight: 1, transition: 'color 0.3s',
                      color: hoveredSessionItem === 0 ? T.text 
                        : hoveredSessionItem === 1 ? DONUT_COLORS[2] 
                        : hoveredSessionItem === 2 ? DONUT_COLORS[0]
                        : hoveredSessionItem === 3 ? DONUT_COLORS[1] 
                        : hoveredSessionItem === 4 ? engagementColor 
                        : hoveredSessionItem === 5 ? T.gold
                        : activeSessionIdx != null ? [DONUT_COLORS[2], DONUT_COLORS[0], DONUT_COLORS[1]][activeSessionIdx] 
                        : T.text
                    }}>
                      {hoveredSessionItem === 0 ? totalConvs
                        : hoveredSessionItem === 1 ? totalLeads
                        : hoveredSessionItem === 2 ? Math.max(0, totalConvs - totalLeads)
                        : hoveredSessionItem === 3 ? Number(avgPerSession).toFixed(1)
                        : hoveredSessionItem === 4 ? `${engagementScore}%`
                        : hoveredSessionItem === 5 ? (busiestDow.messages > 0 ? dowNames[busiestDow.dow] : '-')
                        : activeSessionIdx != null ? [totalLeads, Math.max(0, totalConvs - totalLeads), `${engagementScore}%`][activeSessionIdx]
                        : totalConvs}
                    </div>
                    <div style={{ fontSize: 10, color: T.textMuted, transition: 'opacity 0.3s' }}>
                      {hoveredSessionItem === 0 ? 'sessions'
                        : hoveredSessionItem === 1 ? 'leads'
                        : hoveredSessionItem === 2 ? 'resolved'
                        : hoveredSessionItem === 3 ? 'avg msgs'
                        : hoveredSessionItem === 4 ? 'score'
                        : hoveredSessionItem === 5 ? 'busiest'
                        : activeSessionIdx != null ? ['leads', 'resolved', 'score'][activeSessionIdx]
                        : 'sessions'}
                    </div>
                  </div>
                </DonutChart>
                <div style={{ flex: 1, minWidth: 160, display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'center' }}>
                  {[
                    { label: 'Total Sessions', val: totalConvs.toLocaleString(), dot: DONUT_COLORS[0], sliceIdx: null as number | null },
                    { label: 'Leads Captured', val: totalLeads.toLocaleString(), dot: DONUT_COLORS[2], sliceIdx: 0 as number | null },
                    { label: 'Resolved', val: Math.max(0, totalConvs - totalLeads).toLocaleString(), dot: DONUT_COLORS[0], sliceIdx: 1 as number | null },
                    { label: 'Avg Msgs/Session', val: totalConvs > 0 ? Number(avgPerSession).toFixed(1) : '-', dot: DONUT_COLORS[1], sliceIdx: 2 as number | null },
                    { label: 'Engagement Score', val: totalConvs > 0 ? `${engagementScore}%` : '-', dot: totalConvs > 0 ? engagementColor : T.textMuted, sliceIdx: null as number | null },
                    { label: 'Busiest Day', val: busiestDow.messages > 0 ? dowNames[busiestDow.dow] : '-', dot: busiestDow.messages > 0 ? T.gold : T.textMuted, sliceIdx: null as number | null },
                  ].map((item, i) => {
                    const isHoveredByList = hoveredSessionItem === i;
                    const isHoveredBySlice = hoveredSessionItem === null && activeSessionIdx !== null && item.sliceIdx === activeSessionIdx;
                    const isHovered = isHoveredByList || isHoveredBySlice;
                    const anyHovered = hoveredSessionItem !== null || activeSessionIdx !== null;
                    const isOther = anyHovered && !isHovered;
                    return (
                      <div key={i} 
                        onMouseEnter={() => { 
                          setHoveredSessionItem(i);
                          if (item.sliceIdx !== null) setActiveSessionIdx(item.sliceIdx); 
                        }}
                        onMouseLeave={() => {
                          setHoveredSessionItem(null);
                          setActiveSessionIdx(null);
                        }}
                        style={{ 
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          padding: '4px 8px', borderRadius: 6,
                          background: isHovered ? `${item.dot}15` : 'transparent',
                          opacity: isOther ? 0.3 : 1, transition: 'all 0.3s ease', cursor: 'pointer',
                          transform: isHovered ? 'translateX(4px)' : 'none'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 5, height: 5, borderRadius: '50%', background: item.dot }} />
                          <span style={{ fontSize: 11, color: isHovered ? T.text : T.textMuted, transition: 'color 0.3s' }}>{item.label}</span>
                        </div>
                        <span style={{ fontSize: 11, fontWeight: 600, color: isHovered && item.label === 'Busiest Day' ? T.gold : T.text, transition: 'all 0.3s' }}>
                          {item.label === 'Busiest Day' && isHovered && busiestDow.messages > 0 ? `${busiestDow.messages} msgs` : item.val}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </GlassCard>

            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Conversion Rate Trend</span>
                <Legend color={T.success} label="% per day" />
              </div>
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {convRateDataset.filter(d => d.y > 0).length > 0
                  ? <CompactLineChart datasets={[{ label: 'Conversion %', color: T.success, data: convRateDataset }]} height={220} />
                  : <Empty msg="Not enough data" />}
              </div>
              {convRateDataset.filter(d => d.y > 0).length > 0 && (
                <div style={{ display: 'flex', gap: 20, marginTop: 'auto', paddingTop: 14, borderTop: `1px solid ${T.divider}` }}>
                   <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                     <Target size={12} color={T.success} />
                     <span style={{ fontSize: 10, color: T.textMuted }}>Avg Rate: <strong style={{ color: T.text }}>{Math.round(convRateDataset.filter(d => d.y > 0).reduce((a, b) => a + b.y, 0) / Math.max(1, convRateDataset.filter(d => d.y > 0).length))}%</strong></span>
                   </div>
                   <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                     <TrendingUp size={12} color={T.success} />
                     <span style={{ fontSize: 10, color: T.textMuted }}>Peak: <strong style={{ color: T.text }}>{Math.max(...convRateDataset.map(d => d.y))}%</strong></span>
                   </div>
                </div>
              )}
            </GlassCard>
          </div>

          {/* ── ROW 4: Credit overview (donut + burn + usage chart) ── */}
          <div className="an-col-3 a-fade a-d5" style={{ marginBottom: 20 }}>
            {/* Credit Balance Donut */}
            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ marginBottom: 12 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Credit Balance</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                <DonutChart
                  slices={totalCredits > 0 ? [
                    { value: creditsUsed, color: DONUT_COLORS[2], label: 'Used' },
                    { value: creditBalance, color: DONUT_COLORS[0], label: 'Remaining' },
                  ] : [
                    { value: 1, color: T.divider, label: 'No data' },
                  ]}
                  size={130} strokeWidth={20}
                  activeIdx={activeCreditIdx === 2 ? null : activeCreditIdx} onHover={setActiveCreditIdx}
                >
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: 16, fontWeight: 700, color: activeCreditIdx != null ? [DONUT_COLORS[2], DONUT_COLORS[0], T.sage][activeCreditIdx] : T.text, lineHeight: 1, transition: 'color 0.3s' }}>
                      {activeCreditIdx != null ? [creditsUsed.toLocaleString(), creditBalance.toLocaleString(), tokensUsed > 999 ? `${(tokensUsed / 1000).toFixed(1)}k` : String(tokensUsed)][activeCreditIdx] : creditBalance.toLocaleString()}
                    </div>
                    <div style={{ fontSize: 8, color: T.textMuted, transition: 'opacity 0.3s' }}>
                      {activeCreditIdx != null ? ['used', 'remaining', 'tokens'][activeCreditIdx] : 'remaining'}
                    </div>
                  </div>
                </DonutChart>
                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {[
                    { label: 'Used', val: creditsUsed.toLocaleString(), color: DONUT_COLORS[2], idx: 0 },
                    { label: 'Remaining', val: creditBalance.toLocaleString(), color: DONUT_COLORS[0], idx: 1 },
                    { label: 'Tokens Used', val: tokensUsed > 999 ? `${(tokensUsed / 1000).toFixed(1)}k` : String(tokensUsed), color: T.sage, idx: 2 },
                  ].map((item, i) => {
                    const isHovered = activeCreditIdx !== null && activeCreditIdx === item.idx;
                    const isOther = activeCreditIdx !== null && activeCreditIdx !== item.idx;
                    return (
                      <div key={i} 
                        onMouseEnter={() => { if (item.idx !== null) setActiveCreditIdx(item.idx); }}
                        onMouseLeave={() => setActiveCreditIdx(null)}
                        style={{ 
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                          padding: '4px 6px', borderRadius: 4,
                          background: isHovered ? `${item.color}15` : 'transparent',
                          opacity: isOther ? 0.3 : 1, transition: 'all 0.3s ease', cursor: item.idx !== null ? 'pointer' : 'default',
                          transform: isHovered ? 'translateX(4px)' : 'none'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ width: 5, height: 5, borderRadius: '50%', background: item.color }} />
                          <span style={{ fontSize: 10, color: isHovered ? T.text : T.textMuted, transition: 'color 0.3s' }}>{item.label}</span>
                        </div>
                        <span style={{ fontSize: 11, fontWeight: 600, color: T.text }}>{item.val}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </GlassCard>

            {/* Credit Burn Rate */}
            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <Flame size={14} color={T.gold} />
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Burn Rate</span>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                {avgBurn > 0 ? (
                  <>
                    <RadialGauge value={Math.min(100, Math.round((creditsUsed / totalCredits) * 100))} size={120} sw={12}
                      color={daysRemaining < 30 ? T.error : daysRemaining < 90 ? T.warning : T.success}>
                      <div style={{ textAlign: 'center' }}>
                        <div style={{ fontSize: 20, fontWeight: 700, color: T.text, lineHeight: 1 }}>{Math.round(avgBurn)}</div>
                        <div style={{ fontSize: 9, color: T.textMuted }}>/ day</div>
                      </div>
                    </RadialGauge>
                    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6, marginTop: 'auto' }}>
                      {[
                        { label: 'Avg Daily Burn', val: `${Math.round(avgBurn)} credits` },
                        { label: 'Days Remaining', val: daysRemaining < Infinity ? `${daysRemaining} days` : '∞' },
                        { label: 'Est. Depletion', val: daysRemaining < Infinity ? new Date(Date.now() + daysRemaining * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'N/A' },
                      ].map((item, i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: i === 0 ? `1px solid ${T.divider}` : 'none' }}>
                          <span style={{ fontSize: 11, color: T.textMuted }}>{item.label}</span>
                          <span style={{ fontSize: 11, fontWeight: 600, color: T.text }}>{item.val}</span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <Empty msg="Not enough data" />
                )}
              </div>
            </GlassCard>

            {/* Credit Usage Chart */}
            <GlassCard style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: T.text }}>Credit Usage</span>
                <Legend color={T.gold} label="/ day" />
              </div>
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                {usageDaily.some(d => d.credits > 0)
                  ? <CompactLineChart datasets={[{ label: 'Credits', color: T.gold, data: usageDaily.map(d => ({ x: d.day, y: d.credits })) }]} height={190} />
                  : <Empty msg="No credit usage data" />}
              </div>
              {usageDaily.some(d => d.credits > 0) && (
                <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                  <MiniSpark data={usageDaily.map(d => d.credits)} color={T.gold} width={50} height={16} />
                  <span style={{ fontSize: 9, color: T.textMuted }}>
                    Total: <strong style={{ color: T.text }}>{usageDaily.reduce((s, d) => s + d.credits, 0).toLocaleString()}</strong> credits
                  </span>
                </div>
              )}
            </GlassCard>
          </div>

          {/* ── ROW 5: Weekly Activity Heatmap ── */}
          <div className="a-fade a-d6" style={{ marginBottom: 24 }}>
            <GlassCard style={{ padding: '18px 22px' }}>
              <WeeklyActivityHeatmap data={localHeatmap} />
            </GlassCard>
          </div>

        </div>
      )}
    </DashboardShell>
  );
}

