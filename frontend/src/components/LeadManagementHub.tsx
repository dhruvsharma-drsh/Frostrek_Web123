'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Users, Mail, Phone, Globe, MessageCircle, Search, Filter, Download,
  TrendingUp, Flame, Thermometer, Snowflake, Send, Sparkles, X, ChevronDown,
  ChevronLeft, ChevronRight, Check, Clock, ArrowRight, Loader2, Eye, MailCheck, Archive, Star,
  RefreshCw, AlertCircle, Copy, ExternalLink, MessageSquare, Smartphone,
  UserCheck, CalendarCheck, Inbox, LucideIcon
} from 'lucide-react';
import { adminHeaders, API } from '../app/dashboard/_shared';

// ── Types ──────────────────────────────────────────────────────────────────

interface Lead {
  id: number;
  name: string;
  email: string;
  phone: string;
  interest: string;
  follow_up_sent: boolean;
  session_id: string;
  created_at: string;
  channel: string;
  score: number | null;
  category: string | null;
  crm_status: string;
  summary: string;
  outreach_count: number;
  last_outreach_at: string | null;
}

interface OutreachRecord {
  id: number;
  to_email: string;
  subject: string;
  body: string;
  sent_via: string;
  sent_at: string | null;
}

type ChannelFilter = 'all' | 'website' | 'whatsapp' | 'email_only';
type StatusFilter = 'all' | 'new' | 'contacted' | 'meeting_booked' | 'converted' | 'archived';
type ToneOption = 'professional' | 'consultative' | 'urgent' | 'special_offer';

// ── Utility ────────────────────────────────────────────────────────────────

const fmtDate = (d: string | null) => {
  if (!d) return '—';
  const dt = new Date(d);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtDateTime = (d: string | null) => {
  if (!d) return '—';
  const dt = new Date(d);
  return dt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const getCategoryColor = (cat: string | null) => {
  switch ((cat || '').toUpperCase()) {
    case 'HOT': return { bg: 'rgba(239,68,68,0.12)', text: '#ef4444', border: 'rgba(239,68,68,0.25)' };
    case 'WARM': return { bg: 'rgba(245,158,11,0.12)', text: '#f59e0b', border: 'rgba(245,158,11,0.25)' };
    case 'COLD': return { bg: 'rgba(99,102,241,0.12)', text: '#6366f1', border: 'rgba(99,102,241,0.25)' };
    default: return { bg: 'rgba(161,161,170,0.12)', text: '#a1a1aa', border: 'rgba(161,161,170,0.25)' };
  }
};

const getStatusConfig = (status: string) => {
  switch (status) {
    case 'new': return { label: 'New', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', icon: <Inbox size={10} /> };
    case 'contacted': return { label: 'Contacted', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', icon: <MailCheck size={10} /> };
    case 'meeting_booked': return { label: 'Meeting Booked', color: '#8b5cf6', bg: 'rgba(139,92,246,0.12)', icon: <CalendarCheck size={10} /> };
    case 'converted': return { label: 'Converted', color: '#22c55e', bg: 'rgba(34,197,94,0.12)', icon: <UserCheck size={10} /> };
    case 'archived': return { label: 'Archived', color: '#71717a', bg: 'rgba(113,113,122,0.12)', icon: <Archive size={10} /> };
    default: return { label: 'New', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', icon: <Inbox size={10} /> };
  }
};

const getChannelBadge = (channel: string) => {
  const isWa = channel === 'whatsapp' || (channel || '').toLowerCase().includes('whatsapp');
  return {
    label: isWa ? 'WHATSAPP' : 'WEBSITE',
    color: isWa ? 'var(--wa-primary, #25d366)' : 'var(--lt-primary, #336B55)',
    bg: isWa ? 'color-mix(in srgb, var(--wa-primary, #25d366) 12%, transparent)' : 'color-mix(in srgb, var(--lt-primary, #336B55) 12%, transparent)',
    icon: isWa ? <MessageCircle size={10} /> : <Globe size={10} />,
  };
};

// ── Component ──────────────────────────────────────────────────────────────

interface Props {
  tenantId: string;
}

export default function LeadManagementHub({ tenantId }: Props) {
  const queryClient = useQueryClient();

  const [isMobileView, setIsMobileView] = useState(false);
  useEffect(() => {
    const handleResize = () => setIsMobileView(window.innerWidth < 768);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const { data: leadsData, isLoading: loading, refetch: fetchLeads } = useQuery({
    queryKey: ['tenant-leads'],
    queryFn: async () => {
      const res = await fetch(`${API}/leads/crm`, { headers: adminHeaders() });
      if (!res.ok) throw new Error('Failed to fetch CRM leads');
      const data = await res.json();
      return (data.leads || []) as Lead[];
    },
  });

  const leads = leadsData || [];

  // ── State ──
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [topStatusOpen, setTopStatusOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // AI Draft state
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [selectedTone, setSelectedTone] = useState<ToneOption>('professional');
  const [sendLoading, setSendLoading] = useState(false);
  const [sendResult, setSendResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Outreach history
  const [outreachHistory, setOutreachHistory] = useState<OutreachRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Status dropdown
  const [statusDropdownOpen, setStatusDropdownOpen] = useState<string | null>(null);

  // ── Fetch Outreach History ──
  const fetchHistory = useCallback(async (sessionId: string) => {
    setHistoryLoading(true);
    try {
      const res = await fetch(`${API}/leads/outreach-history?session_id=${sessionId}`, { headers: adminHeaders() });
      const data = await res.json();
      setOutreachHistory(data.history || []);
    } catch {
      setOutreachHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // ── AI Draft ──
  const generateDraft = async (lead: Lead) => {
    setDraftLoading(true);
    setDraftSubject('');
    setDraftBody('');
    setSendResult(null);
    try {
      const res = await fetch(`${API}/leads/draft-followup`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ session_id: lead.session_id, tone: selectedTone }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setDraftSubject(data.subject || '');
        setDraftBody(data.body || '');
      } else {
        const errMsg = typeof data.detail === 'string'
          ? data.detail
          : (data.detail?.error || data.message || 'Failed to generate draft');
        setSendResult({ ok: false, msg: errMsg });
      }
    } catch (err: unknown) {
      setSendResult({ ok: false, msg: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setDraftLoading(false);
    }
  };

  // ── Send Email ──
  const sendEmail = async () => {
    if (!selectedLead || !draftSubject || !draftBody) return;
    setSendLoading(true);
    setSendResult(null);
    try {
      const res = await fetch(`${API}/leads/send-email`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({
          session_id: selectedLead.session_id,
          to_email: selectedLead.email,
          subject: draftSubject,
          body: draftBody,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSendResult({ ok: true, msg: `Email sent to ${selectedLead.email}` });
        fetchLeads();
        fetchHistory(selectedLead.session_id);
      } else {
        setSendResult({ ok: false, msg: data.detail || 'Failed to send' });
      }
    } catch (err: unknown) {
      setSendResult({ ok: false, msg: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setSendLoading(false);
    }
  };

  // ── Update Status ──
  const updateStatus = async (sessionId: string, status: string) => {
    try {
      await fetch(`${API}/leads/${sessionId}/status`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: JSON.stringify({ status }),
      });
      await queryClient.invalidateQueries({ queryKey: ['tenant-leads'] });
      setStatusDropdownOpen(null);
    } catch (err) {
      console.error('Failed to update status', err);
    }
  };

  // ── Open Action Drawer ──
  const openDrawer = (lead: Lead) => {
    setSelectedLead(lead);
    setDrawerOpen(true);
    setDraftSubject('');
    setDraftBody('');
    setSendResult(null);
    setOutreachHistory([]);
    if (lead.session_id) fetchHistory(lead.session_id);
  };

  // ── Filtering & Searching ──
  const filteredLeads = leads.filter(l => {
    // Channel filter
    if (channelFilter === 'website' && l.channel !== 'website') return false;
    if (channelFilter === 'whatsapp' && l.channel !== 'whatsapp') return false;
    if (channelFilter === 'email_only' && !l.email && !l.phone) return false;

    // Status filter
    if (statusFilter !== 'all' && l.crm_status !== statusFilter) return false;

    // Search
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const terms = q.split(/\s+/).filter(Boolean);
      
      // Combine target lead identity fields (name, email, phone, interest)
      const targetFields = [l.name, l.email, l.phone, l.interest]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      // All terms in search query must match within the lead's contact details
      const match = terms.every(term => targetFields.includes(term));
      if (!match) return false;
    }

    return true;
  });

  // ── Pagination Calculation ──
  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / ITEMS_PER_PAGE));
  const paginatedLeads = filteredLeads.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

  // ── KPI Stats ──
  const totalLeads = leads.length;
  const emailCaptured = leads.filter(l => l.email).length;
  const hotLeads = leads.filter(l => (l.category || '').toUpperCase() === 'HOT').length;
  const followUpsSent = leads.filter(l => l.outreach_count > 0).length;

  // ── Export CSV ──
  const exportCSV = () => {
    const headers = ['Name', 'Email', 'Phone', 'Channel', 'Score', 'Category', 'Status', 'Interest', 'Date'];
    const rows = filteredLeads.map(l => [
      l.name || '', l.email || '', l.phone || '', l.channel || '',
      String(l.score ?? ''), l.category || '', l.crm_status || '',
      (l.interest || '').replace(/,/g, ';'), fmtDate(l.created_at),
    ]);
    const csv = [headers.join(','), ...rows.map(r => r.map(c => `"${c}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leads_export_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Tone Options ──
  const toneOptions: { value: ToneOption; label: string; desc: string }[] = [
    { value: 'professional', label: 'Professional', desc: 'Polished & courteous' },
    { value: 'consultative', label: 'Consultative', desc: 'Expert & helpful' },
    { value: 'urgent', label: 'Urgent Follow-up', desc: 'Time-sensitive' },
    { value: 'special_offer', label: 'Special Offer', desc: 'Exclusive deal' },
  ];

  return (
    <div className="dash-main-pad" style={{ padding: isMobileView ? '20px 16px 100px 16px' : '28px 32px', maxWidth: 1600, margin: '0 auto' }}>

      {/* ── Subtitle ── */}
      <div style={{ marginBottom: 20 }}>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0, fontFamily: "'Inter', sans-serif" }}>
          Manage, qualify, and engage your leads with AI-powered outreach
        </p>
      </div>

      {/* ── KPI Cards ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobileView ? 'repeat(2, 1fr)' : 'repeat(auto-fit, minmax(200px, 1fr))', gap: isMobileView ? 12 : 16, marginBottom: 28 }}>
        {([
          { label: 'Total Leads', value: totalLeads, Icon: Users, color: '#3b82f6', gradient: 'linear-gradient(135deg, rgba(59,130,246,0.15), rgba(59,130,246,0.05))' },
          { label: 'Emails Captured', value: emailCaptured, Icon: Mail, color: '#8b5cf6', gradient: 'linear-gradient(135deg, rgba(139,92,246,0.15), rgba(139,92,246,0.05))' },
          { label: 'Hot Leads', value: hotLeads, Icon: Flame, color: '#ef4444', gradient: 'linear-gradient(135deg, rgba(239,68,68,0.15), rgba(239,68,68,0.05))' },
          { label: 'Follow-ups Sent', value: followUpsSent, Icon: Send, color: '#22c55e', gradient: 'linear-gradient(135deg, rgba(34,197,94,0.15), rgba(34,197,94,0.05))' },
        ] as { label: string; value: number | string; Icon: LucideIcon; color: string; gradient: string }[]).map((kpi, i) => (
          <div key={i} style={{
            background: kpi.gradient,
            border: '1px solid var(--panel-border)',
            borderRadius: 16,
            padding: isMobileView ? '16px' : '20px 22px',
            display: 'flex', flexDirection: isMobileView ? 'column' : 'row', alignItems: isMobileView ? 'flex-start' : 'center', gap: isMobileView ? 12 : 16,
          }}>
            <div style={{
              width: isMobileView ? 36 : 44, height: isMobileView ? 36 : 44, borderRadius: 12,
              background: `${kpi.color}20`, color: kpi.color,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <kpi.Icon size={isMobileView ? 16 : 20} />
            </div>
            <div>
              <div style={{ fontSize: isMobileView ? 20 : 26, fontWeight: 800, color: 'var(--foreground)', lineHeight: 1 }}>{kpi.value}</div>
              <div style={{ fontSize: isMobileView ? 11 : 12, color: 'var(--text-muted)', fontWeight: 600, marginTop: isMobileView ? 4 : 2 }}>{kpi.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* ── Toolbar: Channel Tabs + Search + Filters ── */}
      <div style={{
        background: 'var(--panel-bg)',
        border: '1px solid var(--panel-border)',
        borderRadius: 16,
        padding: '16px 20px',
        marginBottom: 20,
        display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center',
      }}>
        {/* Channel Tabs */}
        {!isMobileView && (
          <div style={{ display: 'flex', gap: 4, background: 'var(--input-bg)', borderRadius: 10, padding: 3 }}>
            {([
              { value: 'all', label: 'All Channels', icon: <Users size={13} /> },
              { value: 'website', label: 'Website', icon: <Globe size={13} /> },
              { value: 'whatsapp', label: 'WhatsApp', icon: <MessageCircle size={13} /> },
              { value: 'email_only', label: 'Contacts Only', icon: <Mail size={13} /> },
            ] as { value: ChannelFilter; label: string; icon: React.ReactNode }[]).map(tab => (
              <button
                key={tab.value}
                onClick={() => { setChannelFilter(tab.value); setPage(1); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 5,
                  padding: '7px 14px', borderRadius: 8, border: 'none', cursor: 'pointer',
                  fontSize: 12, fontWeight: 700, fontFamily: "'Inter', sans-serif",
                  transition: 'all 0.2s',
                  background: channelFilter === tab.value ? 'var(--foreground)' : 'transparent',
                  color: channelFilter === tab.value ? 'var(--panel-bg)' : 'var(--text-muted)',
                }}
              >
                {tab.icon} {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Custom Status Filter Dropdown matching Row Statuses */}
        <div style={{ position: 'relative' }}>
          <button
            onClick={() => setTopStatusOpen(!topStatusOpen)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 14px', borderRadius: 8, fontSize: 12, fontWeight: 700,
              background: statusFilter === 'all' ? 'var(--input-bg)' : getStatusConfig(statusFilter).bg,
              color: statusFilter === 'all' ? 'var(--foreground)' : getStatusConfig(statusFilter).color,
              border: '1px solid var(--panel-border)', cursor: 'pointer',
              fontFamily: "'Inter', sans-serif",
              transition: 'all 0.2s',
            }}
          >
            {statusFilter === 'all' ? <Inbox size={12} style={{ color: 'var(--text-muted)' }} /> : getStatusConfig(statusFilter).icon}
            <span>{statusFilter === 'all' ? 'All Statuses' : getStatusConfig(statusFilter).label}</span>
            <ChevronDown size={12} style={{ color: 'var(--text-muted)' }} />
          </button>

          {topStatusOpen && (
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onClick={() => setTopStatusOpen(false)} />
              <div style={{
                position: 'absolute', top: '100%', left: 0, marginTop: 4,
                background: 'var(--panel-bg)', border: '1px solid var(--panel-border)',
                borderRadius: 10, padding: 4, zIndex: 50, minWidth: 160,
                boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
              }}>
                {([
                  { value: 'all' as StatusFilter, label: 'All Statuses', icon: <Inbox size={12} />, color: 'var(--foreground)' },
                  ...['new', 'contacted', 'meeting_booked', 'converted', 'archived'].map(s => {
                    const cfg = getStatusConfig(s);
                    return { value: s as StatusFilter, label: cfg.label, icon: cfg.icon, color: cfg.color };
                  })
                ]).map(opt => (
                  <button
                    key={opt.value}
                    onClick={() => {
                      setStatusFilter(opt.value);
                      setTopStatusOpen(false);
                      setPage(1);
                    }}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                      padding: '8px 12px', borderRadius: 6, border: 'none', cursor: 'pointer',
                      background: statusFilter === opt.value ? 'var(--input-bg)' : 'transparent',
                      color: statusFilter === opt.value ? opt.color : 'var(--foreground)',
                      fontSize: 12, fontWeight: 600, textAlign: 'left',
                      transition: 'all 0.15s',
                    }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--input-bg)'}
                    onMouseLeave={e => e.currentTarget.style.background = statusFilter === opt.value ? 'var(--input-bg)' : 'transparent'}
                  >
                    <span style={{ color: opt.color, display: 'flex', alignItems: 'center' }}>{opt.icon}</span>
                    <span style={{ flex: 1 }}>{opt.label}</span>
                    {statusFilter === opt.value && <Check size={12} style={{ color: opt.color }} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Search */}
        <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input
            type="text"
            placeholder="Search leads by name, email, phone, interest..."
            value={searchQuery}
            onChange={e => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            style={{
              width: '100%', background: 'var(--input-bg)', border: '1px solid var(--panel-border)',
              borderRadius: 8, padding: searchQuery ? '7px 28px 7px 30px' : '7px 12px 7px 30px', fontSize: 12, color: 'var(--foreground)',
              fontFamily: "'Inter', sans-serif", outline: 'none',
            }}
          />
          {searchQuery && (
            <button
              onClick={() => {
                setSearchQuery('');
                setPage(1);
              }}
              style={{
                position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                background: 'transparent', border: 'none', cursor: 'pointer', padding: 2,
                color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                borderRadius: '50%',
              }}
              title="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Actions */}
        <button
          onClick={() => { fetchLeads(); }}
          style={{
            background: 'var(--input-bg)', border: '1px solid var(--panel-border)',
            borderRadius: 8, padding: '7px 12px', cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 5,
            fontSize: 12, fontWeight: 600, color: 'var(--text-muted)',
          }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
        <button
          onClick={exportCSV}
          style={{
            background: 'var(--input-bg)', border: '1px solid var(--panel-border)',
            borderRadius: 8, padding: '7px 12px', cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 5,
            fontSize: 12, fontWeight: 600, color: 'var(--text-muted)',
          }}
        >
          <Download size={13} /> Export CSV
        </button>
      </div>

      {/* ── Leads Table ── */}
      <div style={{
        background: 'var(--panel-bg)',
        border: '1px solid var(--panel-border)',
        borderRadius: 16,
        overflow: 'hidden',
      }}>
        {loading ? (
          <div style={{ padding: 60, textAlign: 'center', color: 'var(--text-muted)' }}>
            <Loader2 size={28} style={{ animation: 'spin 1s linear infinite' }} />
            <p style={{ marginTop: 12, fontSize: 13 }}>Loading leads...</p>
          </div>
        ) : filteredLeads.length === 0 ? (
          <div style={{ padding: 60, textAlign: 'center', color: 'var(--text-muted)' }}>
            <Users size={32} style={{ opacity: 0.3, margin: '0 auto 12px auto', display: 'block' }} />
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--foreground)', margin: 0 }}>
              {searchQuery.trim() ? `No leads matching "${searchQuery.trim()}"` : 'No leads found'}
            </p>
            <p style={{ fontSize: 12, marginTop: 4 }}>
              {searchQuery.trim()
                ? 'Try adjusting your search query or channel/status filters'
                : 'Leads captured from your chatbot will appear here'}
            </p>
            {searchQuery.trim() && (
              <button
                onClick={() => { setSearchQuery(''); setPage(1); }}
                style={{
                  marginTop: 12, background: 'var(--input-bg)', border: '1px solid var(--panel-border)',
                  borderRadius: 8, padding: '6px 14px', fontSize: 12, fontWeight: 600,
                  color: 'var(--foreground)', cursor: 'pointer',
                }}
              >
                Clear Search
              </button>
            )}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, fontFamily: "'Inter', sans-serif" }}>
              <thead>
                <tr style={{ background: 'var(--input-bg)', borderBottom: '1px solid var(--panel-border)' }}>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Lead</th>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Contact</th>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Channel</th>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Score</th>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Status</th>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Outreach</th>
                  <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Date</th>
                  <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {paginatedLeads.map((l, i) => {
                  const catColor = getCategoryColor(l.category);
                  const statusCfg = getStatusConfig(l.crm_status);
                  const channelBadge = getChannelBadge(l.channel);
                  return (
                    <tr
                      key={l.session_id || i}
                      style={{
                        borderBottom: '1px solid var(--panel-border)',
                        transition: 'background 0.15s',
                        cursor: 'pointer',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--input-bg)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                      onClick={() => openDrawer(l)}
                    >
                      {/* Lead Name */}
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{
                            width: 36, height: 36, borderRadius: '50%',
                            background: catColor.bg, color: catColor.text, border: `1px solid ${catColor.border}`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: 14, fontWeight: 800, flexShrink: 0,
                          }}>
                            {(l.name || '?')[0].toUpperCase()}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, color: 'var(--foreground)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}>
                              {l.name || '—'}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}>
                              {l.summary || l.interest || '—'}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Contact */}
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          {l.email && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--foreground)' }}>
                              <Mail size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}>{l.email}</span>
                            </div>
                          )}
                          {l.phone && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--foreground)' }}>
                              <Phone size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                              <span>{l.phone}</span>
                            </div>
                          )}
                          {!l.email && !l.phone && <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>—</span>}
                        </div>
                      </td>

                      {/* Channel */}
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 800,
                          background: channelBadge.bg, color: channelBadge.color,
                          letterSpacing: '0.5px',
                        }}>
                          {channelBadge.icon} {channelBadge.label}
                        </span>
                      </td>

                      {/* Score */}
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{
                            fontWeight: 800, fontSize: 14, color: catColor.text, minWidth: 28,
                          }}>
                            {l.score != null ? l.score : '—'}
                          </span>
                          {l.category && (
                            <span style={{
                              padding: '2px 8px', borderRadius: 6, fontSize: 9, fontWeight: 800,
                              background: catColor.bg, color: catColor.text, border: `1px solid ${catColor.border}`,
                              letterSpacing: '0.5px',
                            }}>
                              {l.category.toUpperCase()}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Status */}
                      <td style={{ padding: '14px 16px' }} onClick={e => e.stopPropagation()}>
                        <div style={{ position: 'relative' }}>
                          <button
                            onClick={() => setStatusDropdownOpen(statusDropdownOpen === l.session_id ? null : l.session_id)}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 5,
                              padding: '4px 10px', borderRadius: 8, fontSize: 11, fontWeight: 700,
                              background: statusCfg.bg, color: statusCfg.color,
                              border: 'none', cursor: 'pointer',
                            }}
                          >
                            {statusCfg.icon} {statusCfg.label} <ChevronDown size={10} />
                          </button>
                          {statusDropdownOpen === l.session_id && (
                            <div style={{
                              position: 'absolute', top: '100%', left: 0, marginTop: 4,
                              background: 'var(--panel-bg)', border: '1px solid var(--panel-border)',
                              borderRadius: 10, padding: 4, zIndex: 50, minWidth: 150,
                              boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
                            }}>
                              {['new', 'contacted', 'meeting_booked', 'converted', 'archived'].map(s => {
                                const cfg = getStatusConfig(s);
                                return (
                                  <button
                                    key={s}
                                    onClick={() => updateStatus(l.session_id, s)}
                                    style={{
                                      width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                                      padding: '8px 12px', borderRadius: 6, border: 'none', cursor: 'pointer',
                                      background: l.crm_status === s ? cfg.bg : 'transparent',
                                      color: l.crm_status === s ? cfg.color : 'var(--foreground)',
                                      fontSize: 12, fontWeight: 600, textAlign: 'left',
                                    }}
                                  >
                                    {cfg.icon} {cfg.label}
                                    {l.crm_status === s && <Check size={12} style={{ marginLeft: 'auto' }} />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Outreach */}
                      <td style={{ padding: '14px 16px' }}>
                        {l.outreach_count > 0 ? (
                          <div>
                            <span style={{
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                              padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                              background: 'rgba(34,197,94,0.12)', color: '#22c55e',
                            }}>
                              <MailCheck size={11} /> {l.outreach_count} sent
                            </span>
                            {l.last_outreach_at && (
                              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                                {fmtDateTime(l.last_outreach_at)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>None</span>
                        )}
                      </td>

                      {/* Date */}
                      <td style={{ padding: '14px 16px', fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                        {fmtDate(l.created_at)}
                      </td>

                      {/* Action */}
                      <td style={{ padding: '14px 16px', textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => openDrawer(l)}
                          disabled={!l.email}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                            padding: '6px 14px', borderRadius: 8,
                            fontSize: 11, fontWeight: 700, cursor: l.email ? 'pointer' : 'not-allowed',
                            border: 'none',
                            background: l.email ? 'linear-gradient(135deg, #336B55, #2a5a47)' : 'var(--input-bg)',
                            color: l.email ? '#fff' : 'var(--text-muted)',
                            transition: 'all 0.2s',
                            opacity: l.email ? 1 : 0.5,
                          }}
                        >
                          <Sparkles size={12} /> {l.email ? 'AI Outreach' : 'No Email'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Count & Pagination */}
        {!loading && filteredLeads.length > 0 && (
          <div style={{
            padding: '14px 20px', borderTop: '1px solid var(--panel-border)',
            display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12,
            background: 'var(--input-bg)',
          }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
              Showing <strong style={{ color: 'var(--foreground)' }}>{Math.min((page - 1) * ITEMS_PER_PAGE + 1, filteredLeads.length)}</strong> to <strong style={{ color: 'var(--foreground)' }}>{Math.min(page * ITEMS_PER_PAGE, filteredLeads.length)}</strong> of <strong style={{ color: 'var(--foreground)' }}>{filteredLeads.length}</strong> leads
            </span>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                style={{
                  padding: '6px 12px', borderRadius: 8, border: '1px solid var(--panel-border)',
                  background: 'var(--panel-bg)', color: 'var(--foreground)', fontSize: 12, fontWeight: 700,
                  cursor: page === 1 ? 'not-allowed' : 'pointer', opacity: page === 1 ? 0.4 : 1,
                  display: 'flex', alignItems: 'center', gap: 4, transition: 'all 0.15s',
                }}
              >
                <ChevronLeft size={14} /> Previous
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(p => (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  style={{
                    width: 30, height: 30, borderRadius: 8, border: '1px solid var(--panel-border)',
                    background: page === p ? 'var(--foreground)' : 'var(--panel-bg)',
                    color: page === p ? 'var(--panel-bg)' : 'var(--foreground)',
                    fontSize: 12, fontWeight: 700, cursor: 'pointer', transition: 'all 0.15s',
                  }}
                >
                  {p}
                </button>
              ))}

              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                style={{
                  padding: '6px 12px', borderRadius: 8, border: '1px solid var(--panel-border)',
                  background: 'var(--panel-bg)', color: 'var(--foreground)', fontSize: 12, fontWeight: 700,
                  cursor: page >= totalPages ? 'not-allowed' : 'pointer', opacity: page >= totalPages ? 0.4 : 1,
                  display: 'flex', alignItems: 'center', gap: 4, transition: 'all 0.15s',
                }}
              >
                Next <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Mobile Channel Tabs (Glassmorphism) ── */}
      {isMobileView && typeof document !== 'undefined' && createPortal(
        <nav
          style={{
            position: 'fixed',
            bottom: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'calc(100% - 32px)',
            maxWidth: 400,
            zIndex: 999999,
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
            {([
              { value: 'all', label: 'All', Icon: Users },
              { value: 'website', label: 'Website', Icon: Globe },
              { value: 'whatsapp', label: 'WhatsApp', Icon: MessageCircle },
              { value: 'email_only', label: 'Contacts', Icon: Mail },
            ] as { value: ChannelFilter; label: string; Icon: LucideIcon }[]).map(tab => {
              const isActive = channelFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  onClick={() => { setChannelFilter(tab.value); setPage(1); }}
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
                      boxShadow: isActive
                        ? '0 4px 14px rgba(73,93,68,0.35)'
                        : 'none',
                      transform: isActive ? 'scale(1.06)' : 'scale(1)',
                      transition: 'all 0.2s cubic-bezier(0.34,1.56,0.64,1)',
                    }}
                  >
                    <tab.Icon size={20} style={{ color: isActive ? '#fff' : '#8A837A', transition: 'color 0.2s' }} />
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
        </nav>,
        document.body
      )}

      {/* ── Action Drawer (Slide-in Panel) ── */}
      {drawerOpen && selectedLead && (
        <>
          {/* Overlay */}
          <div
            onClick={() => setDrawerOpen(false)}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
              zIndex: 998, transition: 'opacity 0.3s',
            }}
          />

          {/* Drawer */}
          <div style={{
            position: 'fixed', top: 0, right: 0, width: '520px', maxWidth: '90vw',
            height: '100vh', background: 'var(--panel-bg)',
            borderLeft: '1px solid var(--panel-border)',
            zIndex: 999, display: 'flex', flexDirection: 'column',
            animation: 'slideInRight 0.3s ease',
            boxShadow: '-8px 0 32px rgba(0,0,0,0.15)',
          }}>
            {/* Drawer Header */}
            <div style={{
              padding: '20px 24px', borderBottom: '1px solid var(--panel-border)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <div>
                <h2 style={{ fontSize: 18, fontWeight: 800, color: 'var(--foreground)', margin: 0, fontFamily: "'Outfit', sans-serif" }}>
                  AI Outreach
                </h2>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '2px 0 0' }}>
                  Draft & send follow-up for {selectedLead.name || 'this lead'}
                </p>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                style={{
                  background: 'var(--input-bg)', border: '1px solid var(--panel-border)',
                  borderRadius: 8, width: 32, height: 32, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: 'var(--text-muted)',
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Drawer Body (scrollable) */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>

              {/* Lead Summary Card */}
              <div style={{
                background: 'var(--input-bg)', borderRadius: 12, padding: 16,
                border: '1px solid var(--panel-border)', marginBottom: 20,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                  <div style={{
                    width: 42, height: 42, borderRadius: '50%',
                    background: getCategoryColor(selectedLead.category).bg,
                    color: getCategoryColor(selectedLead.category).text,
                    border: `1px solid ${getCategoryColor(selectedLead.category).border}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 18, fontWeight: 800,
                  }}>
                    {(selectedLead.name || '?')[0].toUpperCase()}
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--foreground)' }}>{selectedLead.name || '—'}</div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                      {(() => {
                        const ch = getChannelBadge(selectedLead.channel);
                        return (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: 3,
                            padding: '2px 8px', borderRadius: 12, fontSize: 9, fontWeight: 800,
                            background: ch.bg, color: ch.color,
                          }}>
                            {ch.icon} {ch.label}
                          </span>
                        );
                      })()}
                      {selectedLead.category && (() => {
                        const cc = getCategoryColor(selectedLead.category);
                        return (
                          <span style={{
                            padding: '2px 8px', borderRadius: 12, fontSize: 9, fontWeight: 800,
                            background: cc.bg, color: cc.text, border: `1px solid ${cc.border}`,
                          }}>
                            {selectedLead.category.toUpperCase()} • {selectedLead.score ?? '—'}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Email:</span>{' '}
                    <span style={{ color: 'var(--foreground)', fontWeight: 600 }}>{selectedLead.email || '—'}</span>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-muted)' }}>Phone:</span>{' '}
                    <span style={{ color: 'var(--foreground)', fontWeight: 600 }}>{selectedLead.phone || '—'}</span>
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Interest:</span>{' '}
                    <span style={{ color: 'var(--foreground)', fontWeight: 600 }}>{selectedLead.summary || selectedLead.interest || '—'}</span>
                  </div>
                </div>
              </div>

              {/* No Email Warning */}
              {!selectedLead.email && (
                <div style={{
                  background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)',
                  borderRadius: 10, padding: '14px 16px', marginBottom: 20,
                  display: 'flex', alignItems: 'center', gap: 10,
                  color: '#ef4444', fontSize: 13,
                }}>
                  <AlertCircle size={16} />
                  <span>No email address captured for this lead. Email outreach is unavailable.</span>
                </div>
              )}

              {/* AI Draft Section */}
              {selectedLead.email && (
                <>
                  <div style={{ marginBottom: 16 }}>
                    <h3 style={{ fontSize: 14, fontWeight: 800, color: 'var(--foreground)', margin: '0 0 10px', fontFamily: "'Outfit', sans-serif" }}>
                      <Sparkles size={14} style={{ display: 'inline', marginRight: 6, verticalAlign: '-2px' }} />
                      AI Email Draft
                    </h3>

                    {/* Tone Selector */}
                    <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap' }}>
                      {toneOptions.map(t => (
                        <button
                          key={t.value}
                          onClick={() => setSelectedTone(t.value)}
                          style={{
                            padding: '6px 12px', borderRadius: 8, border: 'none', cursor: 'pointer',
                            fontSize: 11, fontWeight: 700,
                            background: selectedTone === t.value ? 'var(--foreground)' : 'var(--input-bg)',
                            color: selectedTone === t.value ? 'var(--panel-bg)' : 'var(--text-muted)',
                            transition: 'all 0.2s',
                          }}
                          title={t.desc}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    {/* Generate Button */}
                    <button
                      onClick={() => generateDraft(selectedLead)}
                      disabled={draftLoading}
                      style={{
                        width: '100%', padding: '10px 16px', borderRadius: 10,
                        background: 'linear-gradient(135deg, #336B55, #2a5a47)',
                        color: '#fff', border: 'none', cursor: draftLoading ? 'wait' : 'pointer',
                        fontSize: 13, fontWeight: 700, fontFamily: "'Inter', sans-serif",
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                        opacity: draftLoading ? 0.7 : 1,
                      }}
                    >
                      {draftLoading ? (
                        <><Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> Generating AI Draft...</>
                      ) : (
                        <><Sparkles size={14} /> Generate AI Follow-up</>
                      )}
                    </button>

                    {/* Error Banner when draft generation fails */}
                    {sendResult && !sendResult.ok && (!draftSubject && !draftBody) && (
                      <div style={{
                        marginTop: 10, padding: '10px 14px', borderRadius: 8,
                        background: 'rgba(239,68,68,0.1)',
                        color: '#ef4444',
                        fontSize: 12, fontWeight: 600,
                        display: 'flex', alignItems: 'center', gap: 6,
                      }}>
                        <AlertCircle size={14} />
                        {sendResult.msg}
                      </div>
                    )}
                  </div>

                  {/* Draft Preview / Editor */}
                  {(draftSubject || draftBody) && (
                    <div style={{
                      background: 'var(--input-bg)', borderRadius: 12,
                      border: '1px solid var(--panel-border)', padding: 16, marginBottom: 16,
                    }}>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Subject</label>
                      <input
                        type="text"
                        value={draftSubject}
                        onChange={e => setDraftSubject(e.target.value)}
                        style={{
                          width: '100%', background: 'var(--panel-bg)', border: '1px solid var(--panel-border)',
                          borderRadius: 8, padding: '8px 12px', fontSize: 13, fontWeight: 600,
                          color: 'var(--foreground)', marginBottom: 12,
                        }}
                      />

                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>Email Body</label>
                      <textarea
                        value={draftBody}
                        onChange={e => setDraftBody(e.target.value)}
                        rows={10}
                        style={{
                          width: '100%', background: 'var(--panel-bg)', border: '1px solid var(--panel-border)',
                          borderRadius: 8, padding: '10px 12px', fontSize: 13, lineHeight: 1.6,
                          color: 'var(--foreground)', resize: 'vertical', fontFamily: "'Inter', sans-serif",
                        }}
                      />

                      {/* Send & Result */}
                      <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button
                          onClick={sendEmail}
                          disabled={sendLoading || !draftSubject || !draftBody}
                          style={{
                            padding: '10px 24px', borderRadius: 10,
                            background: sendLoading ? 'var(--input-bg)' : 'linear-gradient(135deg, #3b82f6, #2563eb)',
                            color: '#fff', border: 'none', cursor: sendLoading ? 'wait' : 'pointer',
                            fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8,
                          }}
                        >
                          {sendLoading ? (
                            <><Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> Sending...</>
                          ) : (
                            <><Send size={14} /> Send Email</>
                          )}
                        </button>

                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          To: {selectedLead.email}
                        </span>
                      </div>

                      {sendResult && (
                        <div style={{
                          marginTop: 10, padding: '10px 14px', borderRadius: 8,
                          background: sendResult.ok ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
                          color: sendResult.ok ? '#22c55e' : '#ef4444',
                          fontSize: 12, fontWeight: 600,
                          display: 'flex', alignItems: 'center', gap: 6,
                        }}>
                          {sendResult.ok ? <Check size={14} /> : <AlertCircle size={14} />}
                          {sendResult.msg}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* Outreach History */}
              <div style={{ marginTop: 8 }}>
                <h3 style={{ fontSize: 14, fontWeight: 800, color: 'var(--foreground)', margin: '0 0 10px', fontFamily: "'Outfit', sans-serif" }}>
                  <Clock size={14} style={{ display: 'inline', marginRight: 6, verticalAlign: '-2px' }} />
                  Outreach History
                </h3>

                {historyLoading ? (
                  <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>Loading...</div>
                ) : outreachHistory.length === 0 ? (
                  <div style={{
                    background: 'var(--input-bg)', borderRadius: 10, padding: '24px 16px',
                    textAlign: 'center', color: 'var(--text-muted)', fontSize: 12,
                  }}>
                    No emails sent to this lead yet
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {outreachHistory.map(h => (
                      <div key={h.id} style={{
                        background: 'var(--input-bg)', borderRadius: 10,
                        border: '1px solid var(--panel-border)', padding: '12px 14px',
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--foreground)' }}>{h.subject}</span>
                          <span style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 600 }}>{fmtDateTime(h.sent_at)}</span>
                        </div>
                        <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: 0, lineHeight: 1.5, whiteSpace: 'pre-wrap', maxHeight: 60, overflow: 'hidden' }}>
                          {h.body}
                        </p>
                        <div style={{ marginTop: 6, fontSize: 10, color: 'var(--text-muted)' }}>
                          Sent to {h.to_email} via {h.sent_via}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Animations ── */}
      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
