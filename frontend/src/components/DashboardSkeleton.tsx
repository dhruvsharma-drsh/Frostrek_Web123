'use client';

import React from 'react';

/* ── shimmer keyframe injected once ────────────────────────────── */
const PULSE_CSS = `
@keyframes sk-shimmer {
  0%   { background-position: -600px 0; }
  100% { background-position:  600px 0; }
}
.sk {
  background: linear-gradient(
    90deg,
    var(--input-bg)       0%,
    var(--panel-border)  30%,
    var(--input-bg)      60%,
    var(--input-bg)     100%
  );
  background-size: 600px 100%;
  animation: sk-shimmer 1.4s linear infinite;
  border-radius: 8px;
}
`;

function injectPulse() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('sk-pulse-css')) return;
  const s = document.createElement('style');
  s.id = 'sk-pulse-css';
  s.textContent = PULSE_CSS;
  document.head.appendChild(s);
}

/* ── primitive skeleton block ──────────────────────────────────── */
export function Sk({
  w = '100%',
  h = 16,
  r = 8,
  style,
}: {
  w?: string | number;
  h?: string | number;
  r?: number;
  style?: React.CSSProperties;
}) {
  injectPulse();
  return (
    <div
      className="sk"
      style={{
        width: w,
        height: h,
        borderRadius: r,
        flexShrink: 0,
        ...style }}
    />
  );
}

/* ── stat card skeleton ────────────────────────────────────────── */
function StatCardSk() {
  return (
    <div style={{
      background: 'var(--panel-bg)',
      border: '1px solid var(--panel-border)',
      borderRadius: 16,
      padding: '22px 24px',
      display: 'flex',
      flexDirection: 'column',
      gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <Sk w={40} h={40} r={10} />
        <Sk w={60} h={20} r={6} />
      </div>
      <Sk w="55%" h={32} r={8} />
      <Sk w="70%" h={14} r={6} />
      <Sk w="50%" h={12} r={6} />
    </div>
  );
}

/* ── panel skeleton ────────────────────────────────────────────── */
function PanelSk({ rows = 4, height }: { rows?: number; height?: number }) {
  return (
    <div style={{
      background: 'var(--panel-bg)',
      border: '1px solid var(--panel-border)',
      borderRadius: 16,
      padding: '22px 24px',
      ...(height ? { height } : {}),
      display: 'flex',
      flexDirection: 'column',
      gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
        <Sk w="40%" h={16} r={6} />
        <Sk w={24} h={24} r={6} />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <Sk key={i} w={`${70 + (i % 3) * 10}%`} h={13} r={6} />
      ))}
    </div>
  );
}

/* ── chart panel skeleton ──────────────────────────────────────── */
function ChartPanelSk({ height = 220 }: { height?: number }) {
  return (
    <div style={{
      background: 'var(--panel-bg)',
      border: '1px solid var(--panel-border)',
      borderRadius: 16,
      overflow: 'hidden' }}>
      <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border-strong)', display: 'flex', justifyContent: 'space-between' }}>
        <Sk w="30%" h={16} r={6} />
        <Sk w={80} h={28} r={8} />
      </div>
      <div style={{ padding: '20px 24px' }}>
        <Sk w="100%" h={height} r={10} />
      </div>
    </div>
  );
}

/* ── header bar skeleton ───────────────────────────────────────── */
function HeaderSk() {
  return (
    <div style={{
      background: 'var(--panel-bg)',
      border: '1px solid var(--panel-border)',
      borderRadius: 16,
      padding: '24px 28px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 24 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Sk w={260} h={22} r={6} />
        <Sk w={180} h={14} r={6} />
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <Sk w={90} h={36} r={10} />
        <Sk w={36} h={36} r={10} />
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════
   PAGE-LEVEL SKELETONS
══════════════════════════════════════════════════════════════════ */

/** Main /dashboard page skeleton */
export function DashboardPageSkeleton() {
  return (
    <div style={{ margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* greeting banner */}
      <HeaderSk />

      {/* stat cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
        {[1, 2, 3, 4].map(i => <StatCardSk key={i} />)}
      </div>

      {/* insights row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
        {[1, 2].map(i => <PanelSk key={i} rows={3} />)}
      </div>

      {/* bottom row */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <PanelSk rows={3} />
        <PanelSk rows={4} />
      </div>
    </div>
  );
}

/** Analytics page skeleton */
export function AnalyticsPageSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* stat row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
        {[1, 2, 3, 4, 5].map(i => <StatCardSk key={i} />)}
      </div>
      <ChartPanelSk height={260} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <ChartPanelSk height={200} />
        <PanelSk rows={6} />
      </div>
      <ChartPanelSk height={300} />
    </div>
  );
}

/** Conversations page skeleton */
export function ConversationsPageSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, marginBottom: 8 }}>
        <Sk w={180} h={36} r={10} />
        <Sk w={120} h={36} r={10} />
      </div>
      {[1, 2, 3, 4, 5, 6].map(i => (
        <div key={i} style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: 14, padding: '16px 20px', display: 'flex', gap: 14, alignItems: 'center' }}>
          <Sk w={40} h={40} r={20} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Sk w="40%" h={14} r={6} />
            <Sk w="70%" h={12} r={6} />
          </div>
          <Sk w={60} h={12} r={6} />
        </div>
      ))}
    </div>
  );
}

/** Leads page skeleton */
export function LeadsPageSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
        {[1, 2, 3].map(i => <StatCardSk key={i} />)}
      </div>
      <div style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: 16, overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-strong)', display: 'flex', gap: 10 }}>
          <Sk w="20%" h={14} r={6} />
          <Sk w="20%" h={14} r={6} />
          <Sk w="20%" h={14} r={6} />
          <Sk w="20%" h={14} r={6} />
        </div>
        {[1, 2, 3, 4, 5, 6].map(i => (
          <div key={i} style={{ padding: '14px 20px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', gap: 10, alignItems: 'center' }}>
            <Sk w={32} h={32} r={16} />
            <Sk w="18%" h={13} r={6} />
            <Sk w="22%" h={13} r={6} />
            <Sk w="14%" h={13} r={6} />
            <Sk w="12%" h={24} r={8} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Knowledge page skeleton */
export function KnowledgePageSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Sk w={200} h={22} r={6} />
        <Sk w={140} h={40} r={10} />
      </div>
      {[1, 2, 3, 4].map(i => (
        <div key={i} style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: 14, padding: '18px 22px', display: 'flex', alignItems: 'center', gap: 16 }}>
          <Sk w={40} h={40} r={10} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Sk w="35%" h={14} r={6} />
            <Sk w="20%" h={12} r={6} />
          </div>
          <Sk w={80} h={30} r={8} />
        </div>
      ))}
    </div>
  );
}

/** Billing page skeleton */
export function BillingPageSkeleton() {
  return (
    <div style={{ maxWidth: 1100, display: 'flex', flexDirection: 'column', gap: 24, margin: '0 auto' }}>
      <div>
        <Sk w={160} h={28} r={8} style={{ marginBottom: 8 }} />
        <Sk w={280} h={14} r={6} />
      </div>
      {/* balance card */}
      <div style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: 16, padding: '24px', display: 'flex', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Sk w={120} h={12} r={6} />
          <Sk w={180} h={36} r={8} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
          <Sk w={80} h={12} r={6} />
          <Sk w={140} h={20} r={6} />
        </div>
      </div>
      {/* credit packs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 14 }}>
        {[1, 2, 3, 4].map(i => (
          <div key={i} style={{ background: 'var(--panel-bg)', border: '1px solid var(--panel-border)', borderRadius: 16, padding: '20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Sk w="60%" h={16} r={6} />
            <Sk w="40%" h={28} r={8} />
            <Sk w="70%" h={12} r={6} />
            <Sk w="100%" h={36} r={10} />
          </div>
        ))}
      </div>
      <PanelSk rows={5} />
    </div>
  );
}

/** Services / bot dashboard skeleton */
export function ServicePageSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* service tabs */}
      <div style={{ display: 'flex', gap: 12 }}>
        {[1, 2, 3, 4].map(i => <Sk key={i} w={110} h={40} r={10} />)}
      </div>
      {/* header card */}
      <HeaderSk />
      {/* stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
        {[1, 2, 3, 4].map(i => <StatCardSk key={i} />)}
      </div>
      <ChartPanelSk height={200} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <PanelSk rows={4} />
        <PanelSk rows={4} />
      </div>
    </div>
  );
}

/** Generic skeleton for unknown pages */
export function GenericPageSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <HeaderSk />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
        {[1, 2, 3].map(i => <StatCardSk key={i} />)}
      </div>
      <ChartPanelSk height={200} />
      <PanelSk rows={5} />
    </div>
  );
}
