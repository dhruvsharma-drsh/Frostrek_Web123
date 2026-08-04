'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import {
  MessageSquare,
  RefreshCw,
  Users,
  ExternalLink,
  BellRing,
} from 'lucide-react';
import {
  useAuth,
  DashboardShell,
  LoadingScreen,
  Card,
  API,
  adminHeaders,
} from '../_shared';
import { ConversationsPageSkeleton } from '@/components/DashboardSkeleton';

type ConversationRow = {
  session_id: string;
  user_name?: string | null;
  user_email?: string | null;
  last_message?: string | null;
  last_message_role?: string | null;
  mode?: string | null;
  updated_at?: string | null;
  activity_at?: string | null;
  last_message_at?: string | null;
};

function getChannelPrefix(row: any): 'UNI' | 'WA' | 'WB' {
  const rawId = typeof row === 'string' ? row : (row?.session_id || '');
  const ch = (typeof row === 'object' && (row?.channel || row?._channel)) || '';
  const sLow = String(rawId).toLowerCase();
  const cLow = String(ch).toLowerCase();

  if (cLow.includes('unified') || sLow.includes('--unified--') || sLow.includes('uni_')) {
    return 'UNI';
  }
  if (cLow.includes('wa') || cLow.includes('whatsapp') || sLow.includes('--whatsapp--') || sLow.includes('wa_') || sLow.includes(':whatsapp:')) {
    return 'WA';
  }
  return 'WB';
}

function shortSessionId(sessionId: string, row?: any): string {
  const prefixType = getChannelPrefix(row || sessionId);
  if (row?.visitor_id) {
    let cleanVid = String(row.visitor_id).trim().replace(/^#/, '');
    if (!cleanVid.startsWith('UNI-') && !cleanVid.startsWith('WA-') && !cleanVid.startsWith('WB-')) {
      cleanVid = `${prefixType}-${cleanVid}`;
    }
    return `#${cleanVid}`;
  }
  const rawId = String(sessionId || '');
  let hash = 0;
  for (let i = 0; i < rawId.length; i++) {
    hash = ((hash << 5) - hash) + rawId.charCodeAt(i);
    hash |= 0;
  }
  const alphaNum = Math.abs(hash).toString(36).toUpperCase().padStart(6, 'X').slice(-6);
  return `#${prefixType}-${alphaNum}`;
}

function getConversationDisplayName(row: any): string {
  const name = row?.user_name || row?.name;
  if (name && String(name).trim() && String(name).trim().toLowerCase() !== 'unknown') {
    return String(name).trim();
  }
  const email = row?.user_email || row?.email;
  if (email && String(email).trim()) {
    return String(email).trim();
  }
  const phone = row?.user_phone || row?.phone;
  if (phone && String(phone).trim()) {
    return String(phone).trim();
  }
  return shortSessionId(row?.session_id, row);
}

function truncateMessage(value: string, maxLen = 60): string {
  const text = String(value || '').trim();
  if (!text) return '-';
  return text.length > maxLen ? `${text.slice(0, maxLen)}...` : text;
}

function parseServerDate(value?: string | null): Date | null {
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

  const match = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || '0');

  return new Date(Date.UTC(year, month, day, hour, minute, second));
}

function relativeTime(value?: string | null): string {
  if (!value) return '-';
  const dt = parseServerDate(value);
  if (!dt) return '-';

  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export default function ConversationsPage() {
  const router = useRouter();
  const { tenant, loading, logout } = useAuth();
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const fetchConversations = useCallback(async (isBackground = false) => {
    if (!isBackground) {
      setInitialLoading(true);
    } else {
      setRefreshing(true);
    }

    try {
      const res = await axios.get(`${API}/admin/conversations`, {
        withCredentials: true,
        headers: adminHeaders(),
      });

      const data = Array.isArray(res.data) ? res.data : [];
      setRows(data);
      setError('');
    } catch (err: any) {
      if (!isBackground) {
        setRows([]);
      }
      setError(
        err?.response?.data?.detail?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to load conversations.'
      );
    } finally {
      if (!isBackground) {
        setInitialLoading(false);
      } else {
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!tenant) return;

    fetchConversations(false);
    const intervalId = setInterval(() => {
      fetchConversations(true);
    }, 8000);

    return () => {
      clearInterval(intervalId);
    };
  }, [tenant, fetchConversations]);

  const total = useMemo(() => rows.length, [rows]);
  const liveRows = useMemo(() => {
    return rows
      .filter(row => String(row.mode || '').toLowerCase() === 'human')
      .sort((a, b) => {
        const at = new Date(String(a.activity_at || a.last_message_at || a.updated_at || '')).getTime();
        const bt = new Date(String(b.activity_at || b.last_message_at || b.updated_at || '')).getTime();
        return (Number.isNaN(bt) ? 0 : bt) - (Number.isNaN(at) ? 0 : at);
      });
  }, [rows]);

  if (loading) return (
    <DashboardShell tenant={null} onLogout={logout}>
      <ConversationsPageSkeleton />
    </DashboardShell>
  );

  return (
    <DashboardShell tenant={tenant} onLogout={logout}>
      <div style={{ maxWidth: 1100, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 24 }}>
        <div style={{ marginBottom: 8 }}>
          <h1
            style={{
              fontWeight: 600,
              fontSize: 32,
              margin: 0 }}
          >
            Conversations
          </h1>
          <p
            style={{
              fontSize: 14,
              color: 'var(--text-muted)',
              fontWeight: 400,
              marginTop: 8 }}
          >
            Monitor active chats and handoffs between AI and human support.
          </p>
        </div>

        {liveRows.length > 0 && (
          <div
            style={{
              borderRadius: 14,
              border: '1px solid rgba(245,158,11,0.32)',
              background: 'rgba(245,158,11,0.10)',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                fontWeight: 700,
                color: '#f59e0b' }}
            >
              <BellRing size={15} />
              Live Chat In Progress ({liveRows.length})
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {liveRows.slice(0, 4).map(row => {
                const userLabel =
                  (row.user_name || '').trim() ||
                  (row.user_email || '').trim() ||
                  shortSessionId(row.session_id);

                return (
                  <button
                    key={`live_${row.session_id}`}
                    onClick={() => router.push(`/dashboard/conversations/${encodeURIComponent(row.session_id)}`)}
                    style={{
                      border: '1px solid rgba(245,158,11,0.35)',
                      background: 'rgba(245,158,11,0.16)',
                      color: '#f59e0b',
                      borderRadius: 999,
                      padding: '7px 12px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.02em' }}
                  >
                    {userLabel}
                    <ExternalLink size={12} />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <Card
          title={`Conversations (${total})`}
          action={
            <button
              onClick={() => fetchConversations(false)}
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--border-strong)',
                borderRadius: 10,
                padding: '8px 12px',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                fontWeight: 600 }}
            >
              <RefreshCw size={14} style={{ animation: refreshing ? 'spin 0.8s linear infinite' : 'none' }} />
              Refresh
            </button>
          }
        >
          {error && !initialLoading && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid rgba(239,68,68,0.25)',
                background: 'rgba(239,68,68,0.08)',
                color: '#ef4444',
                fontSize: 12 }}
            >
              {error}
            </div>
          )}

          {initialLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 4 }}>
              {[1, 2, 3, 4, 5].map(i => (
                <div key={i} className="sk" style={{ height: 64, borderRadius: 12 }} />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '56px 20px',
                color: 'var(--text-muted)',
                fontSize: 14,
                opacity: 0.7 }}
            >
              <Users size={36} style={{ margin: '0 auto 14px', opacity: 0.25 }} />
              <p style={{ margin: 0 }}>No conversations yet</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 6px' }}>
                <thead>
                  <tr>
                    {['User', 'Last Message', 'Mode', 'Last Active', 'Actions'].map(head => (
                      <th
                        key={head}
                        style={{
                          padding: '0 16px 12px',
                          textAlign: 'left',
                          fontSize: 11,
                          color: 'var(--text-muted)',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                          textTransform: 'uppercase',
                          letterSpacing: '0.05em' }}
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => {
                    const mode = String(row.mode || 'ai').toLowerCase();
                    const isHuman = mode === 'human';
                    const userLabel = getConversationDisplayName(row);
                    const visitorId = shortSessionId(row.session_id, row);

                    return (
                      <tr
                        key={`${row.session_id}_${idx}`}
                        style={{
                          background: 'var(--panel-bg)',
                          backdropFilter: 'blur(8px)',
                          boxShadow: '0 1px 4px rgba(0,0,0,0.07), 0 0 0 1px var(--border-strong)',
                          transition: 'all 0.2s ease',
                          borderRadius: 12 }}
                        onMouseEnter={e => {
                          (e.currentTarget as HTMLTableRowElement).style.background = 'var(--sidebar-hover)';
                          (e.currentTarget as HTMLTableRowElement).style.boxShadow = '0 4px 16px rgba(37,99,235,0.10), 0 0 0 1px var(--blue-primary)33';
                        }}
                        onMouseLeave={e => {
                          (e.currentTarget as HTMLTableRowElement).style.background = 'var(--panel-bg)';
                          (e.currentTarget as HTMLTableRowElement).style.boxShadow = '0 1px 4px rgba(0,0,0,0.07), 0 0 0 1px var(--border-strong)';
                        }}
                      >
                        <td style={{ padding: '14px 16px', borderRadius: '12px 0 0 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: 10,
                                background: 'var(--blue-glow)',
                                border: '1px solid var(--blue-accent)33',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--blue-accent)',
                                flexShrink: 0 }}
                            >
                              <MessageSquare size={15} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: 14,
                                  color: 'var(--foreground)',
                                  fontWeight: 600,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  maxWidth: 220 }}
                              >
                                {userLabel}
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: 'var(--text-muted-heavy)',
                                  marginTop: 4,
                                  background: 'var(--border-strong)',
                                  padding: '2px 6px',
                                  borderRadius: 4,
                                  display: 'inline-block' }}
                              >
                                {visitorId}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td style={{ padding: '14px 16px', maxWidth: 380 }}>
                          <div
                            style={{
                              fontSize: 13,
                              color: 'var(--foreground)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              maxWidth: 360 }}
                          >
                            {truncateMessage(row.last_message || '', 60)}
                          </div>
                        </td>

                        <td style={{ padding: '14px 16px' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              minWidth: 70,
                              borderRadius: 999,
                              padding: '4px 10px',
                              fontSize: 11,
                              fontWeight: 700,
                              letterSpacing: '0.03em',
                              color: isHuman ? '#f59e0b' : 'var(--blue-accent)',
                              background: isHuman
                                ? 'rgba(245,158,11,0.12)'
                                : 'rgba(var(--blue-rgb),0.12)',
                              border: isHuman
                                ? '1px solid rgba(245,158,11,0.3)'
                                : '1px solid rgba(var(--blue-rgb),0.3)' }}
                          >
                            {isHuman ? 'Human' : 'AI'}
                          </span>
                        </td>

                        <td style={{ padding: '14px 16px', whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              fontSize: 12,
                              color: 'var(--text-muted)',
                              fontWeight: 500 }}
                          >
                            {relativeTime(row.updated_at || '')}
                          </span>
                        </td>

                        <td style={{ padding: '14px 16px', borderRadius: '0 12px 12px 0', whiteSpace: 'nowrap' }}>
                          <button
                            onClick={() => router.push(`/dashboard/conversations/${encodeURIComponent(row.session_id)}`)}
                            style={{
                              background: 'var(--blue-glow)',
                              border: '1px solid var(--blue-accent)33',
                              borderRadius: 8,
                              padding: '6px 12px',
                              cursor: 'pointer',
                              color: 'var(--blue-accent)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              fontSize: 11,
                              fontWeight: 700,
                              transition: 'all 0.15s' }}
                            onMouseEnter={e => {
                              const btn = e.currentTarget as HTMLButtonElement;
                              btn.style.background = 'var(--blue-accent)';
                              btn.style.color = '#fff';
                            }}
                            onMouseLeave={e => {
                              const btn = e.currentTarget as HTMLButtonElement;
                              btn.style.background = 'var(--blue-glow)';
                              btn.style.color = 'var(--blue-accent)';
                            }}
                          >
                            <ExternalLink size={12} />
                            Open Chat
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </DashboardShell>
  );
}

