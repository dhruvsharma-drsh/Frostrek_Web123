'use client';

/**
 * "Waiting for a human" inbox that lives at the top of the conversations
 * dashboard.  Fetches the current pending queue once, then keeps in sync
 * with the same `/admin/live-stream/{tenant_id}` SSE feed the rest of the
 * dashboard uses (`type: handoff_request`, `handoff_claimed`,
 * `handoff_cancelled`, `handoff_expired`, `handoff_resolved`).
 *
 * The Claim button always hits POST /admin/handoff/{id}/claim and switches
 * on the returned `outcome`:
 *   - `claimed`         → navigate into the conversation (takeover already set)
 *   - `already_claimed` → toast + remove row
 *   - `expired`/`cancelled`/`not_found` → toast + remove row
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { BellRing, CheckCircle2, Timer, X } from 'lucide-react';
import { API, adminHeaders, Card } from '@/app/dashboard/_shared';

export type HandoffRow = {
  id: string;
  tenant_id: string;
  session_id: string;
  channel: string;
  trigger: string;
  status: string;
  claimed_by?: string | null;
  claimed_at?: string | null;
  resolved_at?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  user_name?: string | null;
  user_email?: string | null;
  last_user_message?: string | null;
};

type Toast = { id: string; text: string; kind: 'info' | 'warn' | 'error' };

function toastId(): string {
  return `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function timeRemaining(expiresAt?: string | null): string {
  if (!expiresAt) return '';
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return '';
  const diffSec = Math.max(0, Math.floor((target - Date.now()) / 1000));
  if (diffSec >= 60) return `${Math.floor(diffSec / 60)}m left`;
  return `${diffSec}s left`;
}

function labelFor(row: HandoffRow): string {
  return (
    (row.user_name || '').trim() ||
    (row.user_email || '').trim() ||
    row.session_id ||
    'Anonymous visitor'
  );
}

function channelPretty(ch?: string | null): string {
  const v = String(ch || '').toLowerCase();
  if (v === 'whatsapp') return 'WhatsApp';
  if (v === 'web') return 'Website';
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : 'Website';
}

export default function HandoffsPanel({
  tenantId,
  standalone = false,
}: {
  tenantId: string;
  /** When true, always render (including empty state) for a dedicated page. */
  standalone?: boolean;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<HandoffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [, force] = useState(0);
  const rowsRef = useRef<HandoffRow[]>([]);

  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    const interval = setInterval(() => force(v => v + 1), 15000);
    return () => clearInterval(interval);
  }, []);

  const pushToast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = toastId();
    setToasts(prev => [...prev, { id, text, kind }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  }, []);

  const fetchRows = useCallback(async () => {
    try {
      const res = await axios.get(
        `${API}/admin/handoff/requests?status=pending`,
        { withCredentials: true, headers: adminHeaders() },
      );
      const data: HandoffRow[] = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data?.requests)
          ? res.data.requests
          : [];
      setRows(data);
      setFetchError(null);
    } catch (err: any) {
      const detail =
        err?.response?.data?.detail?.error ||
        err?.response?.data?.detail ||
        err?.message ||
        'Failed to load handoff requests';
      setFetchError(String(detail));
      console.error('[handoffs] list fetch failed', err?.response?.status, detail);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRows();
    // Poll often so claim cards appear even if SSE/Redis is down.
    const poll = setInterval(fetchRows, 8000);
    return () => clearInterval(poll);
  }, [fetchRows]);

  // ── SSE live updates ────────────────────────────────────────────────
  useEffect(() => {
    if (!tenantId) return;

    const encoded = encodeURIComponent(tenantId);
    const url = `${API}/admin/live-stream/${encoded}`;
    let closed = false;
    let es: EventSource | null = null;

    try {
      es = new EventSource(url, { withCredentials: true });
    } catch {
      es = null;
    }

    if (!es) return;

    es.onmessage = evt => {
      if (closed) return;
      let payload: any = null;
      try {
        payload = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (!payload || typeof payload !== 'object') return;

      const type = String(payload.type || '');
      if (type === 'handoff_request') {
        setRows(prev => {
          if (prev.some(r => r.id === payload.request_id)) return prev;
          const created = payload.created_at || new Date().toISOString();
          const inserted: HandoffRow = {
            id: payload.request_id,
            tenant_id: tenantId,
            session_id: payload.session_id,
            channel: payload.channel || 'web',
            trigger: payload.trigger || 'user_request',
            status: 'pending',
            created_at: created,
            expires_at: payload.expires_at || null,
          };
          return [inserted, ...prev];
        });
        pushToast(
          `New handoff request from ${payload.session_id || 'a visitor'}`,
          'info',
        );
      } else if (
        type === 'handoff_claimed' ||
        type === 'handoff_cancelled' ||
        type === 'handoff_expired' ||
        type === 'handoff_resolved'
      ) {
        const rid = payload.request_id;
        if (!rid) return;
        setRows(prev => prev.filter(r => r.id !== rid));
      }
    };

    es.onerror = () => {
      // EventSource auto-reconnects; nothing to do.
    };

    return () => {
      closed = true;
      try {
        es?.close();
      } catch {
        // ignore
      }
    };
  }, [tenantId, pushToast]);

  const handleClaim = useCallback(
    async (row: HandoffRow) => {
      if (claimingId) return;
      setClaimingId(row.id);
      try {
        const res = await axios.post(
          `${API}/admin/handoff/${encodeURIComponent(row.id)}/claim`,
          {},
          { withCredentials: true, headers: adminHeaders() },
        );
        const outcome = String(res.data?.outcome || '').toLowerCase();

        if (outcome === 'claimed') {
          setRows(prev => prev.filter(r => r.id !== row.id));
          router.push(
            `/dashboard/conversations/${encodeURIComponent(row.session_id)}`,
          );
          return;
        }

        setRows(prev => prev.filter(r => r.id !== row.id));

        if (outcome === 'already_claimed') {
          const claimer = res.data?.claimed_by || 'another agent';
          pushToast(`Already claimed by ${claimer}`, 'warn');
        } else if (outcome === 'expired') {
          pushToast('Request expired before you claimed it', 'warn');
        } else if (outcome === 'cancelled') {
          pushToast('Request was cancelled', 'warn');
        } else if (outcome === 'not_found') {
          pushToast('Request no longer available', 'warn');
        } else {
          pushToast(`Claim outcome: ${outcome}`, 'warn');
        }
      } catch (err: any) {
        pushToast(
          err?.response?.data?.detail?.error ||
            err?.message ||
            'Failed to claim conversation.',
          'error',
        );
      } finally {
        setClaimingId(null);
      }
    },
    [claimingId, router, pushToast],
  );

  const handleCancel = useCallback(
    async (row: HandoffRow) => {
      try {
        await axios.post(
          `${API}/admin/handoff/${encodeURIComponent(row.id)}/cancel`,
          {},
          { withCredentials: true, headers: adminHeaders() },
        );
        setRows(prev => prev.filter(r => r.id !== row.id));
        pushToast('Request dismissed', 'info');
      } catch (err: any) {
        pushToast(
          err?.response?.data?.detail?.error ||
            err?.message ||
            'Failed to dismiss request.',
          'error',
        );
      }
    },
    [pushToast],
  );

  const visibleRows = useMemo(() => rows.slice(0, 25), [rows]);

  // Embedded on Conversations: hide when empty. Standalone page always shows.
  if (!standalone && !loading && rows.length === 0) {
    return null;
  }

  return (
    <>
      <Card
        title={standalone ? undefined : `Waiting for a human (${rows.length})`}
        style={{
          borderColor: rows.length > 0 ? 'rgba(245,158,11,0.35)' : undefined,
        }}
      >
        {loading ? (
          <div style={{ padding: '10px 4px' }}>
            <div className="sk" style={{ height: 60, borderRadius: 12 }} />
          </div>
        ) : fetchError ? (
          <div
            style={{
              padding: '16px 12px',
              color: '#b91c1c',
              fontFamily: 'Outfit, sans-serif',
              fontSize: 13,
              textAlign: 'center',
              background: 'rgba(239,68,68,0.08)',
              borderRadius: 12,
              border: '1px solid rgba(239,68,68,0.25)',
            }}
          >
            Could not load handoff requests: {fetchError}
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  fetchRows();
                }}
                style={{
                  border: '1px solid rgba(239,68,68,0.35)',
                  background: 'transparent',
                  color: '#b91c1c',
                  borderRadius: 8,
                  padding: '6px 12px',
                  cursor: 'pointer',
                  fontFamily: 'Outfit, sans-serif',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Retry
              </button>
            </div>
          </div>
        ) : rows.length === 0 ? (
          <div
            style={{
              padding: '20px 8px',
              color: 'var(--text-muted)',
              fontFamily: 'Outfit, sans-serif',
              fontSize: 13,
              textAlign: 'center',
            }}
          >
            No visitors are waiting for a human right now.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {visibleRows.map(row => (
              <div
                key={row.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(245,158,11,0.10)',
                  border: '1px solid rgba(245,158,11,0.28)',
                  fontFamily: 'Outfit, sans-serif',
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    background: 'rgba(245,158,11,0.18)',
                    border: '1px solid rgba(245,158,11,0.35)',
                    color: '#f59e0b',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <BellRing size={15} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 14,
                      fontWeight: 600,
                      color: 'var(--foreground)',
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        maxWidth: 240,
                      }}
                    >
                      {labelFor(row)}
                    </span>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: '0.05em',
                        textTransform: 'uppercase',
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: 'rgba(245,158,11,0.18)',
                        color: '#f59e0b',
                      }}
                    >
                      {channelPretty(row.channel)}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--text-muted)',
                      marginTop: 4,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      maxWidth: 480,
                    }}
                  >
                    {row.last_user_message
                      ? `"${row.last_user_message.slice(0, 140)}"`
                      : `Session ${row.session_id}`}
                  </div>
                  {row.expires_at ? (
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        marginTop: 6,
                        fontSize: 11,
                        color: '#f59e0b',
                        fontWeight: 600,
                      }}
                    >
                      <Timer size={12} />
                      {timeRemaining(row.expires_at) || 'expires soon'}
                    </div>
                  ) : null}
                </div>

                <button
                  onClick={() => handleClaim(row)}
                  disabled={claimingId === row.id}
                  style={{
                    background: '#f59e0b',
                    color: '#0f172a',
                    border: 'none',
                    borderRadius: 10,
                    padding: '9px 16px',
                    fontFamily: 'Outfit, sans-serif',
                    fontWeight: 700,
                    fontSize: 13,
                    letterSpacing: '0.02em',
                    cursor: claimingId === row.id ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                    opacity: claimingId === row.id ? 0.7 : 1,
                  }}
                >
                  <CheckCircle2 size={14} />
                  {claimingId === row.id ? 'Claiming...' : 'Claim'}
                </button>

                <button
                  onClick={() => handleCancel(row)}
                  title="Dismiss request"
                  style={{
                    background: 'transparent',
                    border: '1px solid rgba(148,163,184,0.35)',
                    borderRadius: 10,
                    width: 34,
                    height: 34,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Toast stack */}
      {toasts.length > 0 ? (
        <div
          style={{
            position: 'fixed',
            top: 20,
            right: 20,
            zIndex: 60,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            pointerEvents: 'none',
          }}
        >
          {toasts.map(t => (
            <div
              key={t.id}
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background:
                  t.kind === 'error'
                    ? 'rgba(239,68,68,0.16)'
                    : t.kind === 'warn'
                      ? 'rgba(245,158,11,0.16)'
                      : 'rgba(37,99,235,0.16)',
                border:
                  t.kind === 'error'
                    ? '1px solid rgba(239,68,68,0.35)'
                    : t.kind === 'warn'
                      ? '1px solid rgba(245,158,11,0.35)'
                      : '1px solid rgba(37,99,235,0.35)',
                color:
                  t.kind === 'error'
                    ? '#ef4444'
                    : t.kind === 'warn'
                      ? '#f59e0b'
                      : 'var(--blue-accent)',
                fontFamily: 'Outfit, sans-serif',
                fontSize: 12,
                fontWeight: 600,
                pointerEvents: 'auto',
                maxWidth: 320,
              }}
            >
              {t.text}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
