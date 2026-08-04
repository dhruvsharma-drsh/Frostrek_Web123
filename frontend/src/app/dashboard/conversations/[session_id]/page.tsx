'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import axios from 'axios';
import {
  ArrowLeft,
  MessageSquare,
  Send,
  RefreshCw,
  MapPin,
} from 'lucide-react';
import {
  API,
  Card,
  DashboardShell,
  LoadingScreen,
  adminHeaders,
  getToken,
  useAuth,
} from '../../_shared';

type ConversationInfo = {
  session_id: string;
  user_name?: string | null;
  user_email?: string | null;
  mode?: 'ai' | 'human' | string | null;
  updated_at?: string | null;
};

type UiMessage = {
  id: string;
  role: string;
  text: string;
  created_at: string;
  metadata?: MessageMetadata | null;
  optimistic?: boolean;
};

type LocationMetadata = {
  label?: string;
  city?: string;
  region?: string;
  country?: string;
  country_code?: string;
  ip?: string;
  source?: string;
};

type MessageMetadata = {
  ip?: string;
  location?: LocationMetadata | null;
};

type SocketStatus = 'connecting' | 'open' | 'closed' | 'error';

function parseTenantIdFromToken(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return '';
    const payload = JSON.parse(atob(parts[1]));
    return String(payload?.tenant_id || '').trim();
  } catch {
    return '';
  }
}

function ensureMode(value: unknown): 'ai' | 'human' {
  return String(value || '').toLowerCase() === 'human' ? 'human' : 'ai';
}

function toWsUrl(tenantId: string): string {
  const encodedTenantId = encodeURIComponent(tenantId);

  if (typeof window !== 'undefined') {
    const isLocal = window.location.hostname === 'localhost';
    if (isLocal) {
        return `ws://127.0.0.1:8000/ws/admin/${encodedTenantId}`;
    }
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${window.location.host}/ws/admin/${encodedTenantId}`;
  }

  // Browser-only page: keep this as a safe fallback for tests/non-browser execution.
  const configured = (process.env.NEXT_PUBLIC_API_URL || '').trim();
  if (/^https?:\/\//i.test(configured)) {
    try {
      const url = new URL(configured);
      const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const basePath = url.pathname.replace(/\/$/, '');
      return `${wsProtocol}//${url.host}${basePath}/ws/admin/${encodedTenantId}`;
    } catch {
      return '';
    }
  }

  return '';
}

function parseServerDate(value?: string | null): Date | null {
  const raw = String(value || '').trim();
  if (!raw) return null;

  let normalized = raw.replace(' ', 'T');

  // When backend sends a timestamp without timezone, treat it as UTC.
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

function formatTime(value: string): string {
  const dt = parseServerDate(value);
  if (!dt) return '-';
  return dt.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function roleLabel(role: string): string {
  const normalized = String(role || '').toLowerCase();
  if (normalized === 'assistant') return 'AI';
  if (normalized === 'admin') return 'Admin';
  if (normalized === 'user') return 'User';
  if (normalized === 'system') return 'System';
  return normalized || 'Message';
}

function locationLabel(metadata?: MessageMetadata | null): string {
  if (!metadata) return '';
  const location = metadata.location || {};
  const parts = [
    String(location.city || '').trim(),
    String(location.region || '').trim(),
    String(location.country || '').trim(),
  ].filter(Boolean);

  if (parts.length > 0) return parts.join(', ');
  const explicit = String(location.label || '').trim();
  if (explicit && explicit.toLowerCase() !== 'unknown') return explicit;
  return '';
}

function locationIp(metadata?: MessageMetadata | null): string {
  if (!metadata) return '';
  const loc = metadata.location || {};
  return String(loc.ip || metadata.ip || '').trim();
}

function socketStatusMeta(status: SocketStatus): { label: string; color: string; bg: string } {
  if (status === 'open') {
    return { label: 'Socket Online', color: 'var(--blue-accent)', bg: 'rgba(var(--blue-rgb),0.14)' };
  }
  if (status === 'connecting') {
    return { label: 'Socket Connecting', color: '#f59e0b', bg: 'rgba(245,158,11,0.14)' };
  }
  if (status === 'error') {
    return { label: 'Socket Error', color: '#ef4444', bg: 'rgba(239,68,68,0.14)' };
  }
  return { label: 'Socket Offline', color: '#94a3b8', bg: 'rgba(148,163,184,0.16)' };
}

export default function ConversationLivePage() {
  const router = useRouter();
  const params = useParams<{ session_id: string }>();
  const searchParams = useSearchParams();
  const sessionId = decodeURIComponent(String(params?.session_id || '').trim());
  const claimRequestId = String(searchParams?.get('claim') || '').trim();
  const [claimBanner, setClaimBanner] = useState<{
    kind: 'info' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const autoClaimFiredRef = useRef(false);

  const { tenant, loading, logout } = useAuth();

  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [mode, setMode] = useState<'ai' | 'human'>('ai');
  const [inputText, setInputText] = useState('');
  const [sessionInfo, setSessionInfo] = useState<ConversationInfo | null>(null);
  const [tenantId, setTenantId] = useState('');
  const [initialLoading, setInitialLoading] = useState(true);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [socketStatus, setSocketStatus] = useState<SocketStatus>('closed');
  const [socketReconnectKey, setSocketReconnectKey] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);

  // Deep-link auto-claim: /dashboard/conversations/:sid?claim=<request_id>
  // Fires exactly once per page mount so email + toast paths converge on
  // the same atomic claim endpoint.
  useEffect(() => {
    if (!claimRequestId || autoClaimFiredRef.current) return;
    autoClaimFiredRef.current = true;

    (async () => {
      try {
        setClaimBanner({ kind: 'info', text: 'Claiming conversation...' });
        const res = await axios.post(
          `${API}/admin/handoff/${encodeURIComponent(claimRequestId)}/claim`,
          {},
          { withCredentials: true, headers: adminHeaders() },
        );
        const outcome = String(res.data?.outcome || '').toLowerCase();
        if (outcome === 'claimed') {
          setMode('human');
          setClaimBanner({
            kind: 'info',
            text: 'You claimed this conversation. Takeover mode is on.',
          });
          setTimeout(() => setClaimBanner(null), 4000);
        } else if (outcome === 'already_claimed') {
          setClaimBanner({
            kind: 'warn',
            text: `Already claimed by ${res.data?.claimed_by || 'another agent'}.`,
          });
        } else if (outcome === 'expired') {
          setClaimBanner({
            kind: 'warn',
            text: 'This handoff request has expired.',
          });
        } else if (outcome === 'cancelled') {
          setClaimBanner({
            kind: 'warn',
            text: 'This handoff request was cancelled.',
          });
        } else if (outcome === 'not_found') {
          setClaimBanner({
            kind: 'error',
            text: 'Handoff request not found.',
          });
        }
      } catch (err: any) {
        setClaimBanner({
          kind: 'error',
          text:
            err?.response?.data?.detail?.error ||
            err?.message ||
            'Failed to claim conversation.',
        });
      }
    })();
  }, [claimRequestId]);

  const loadMessages = useCallback(async () => {
    if (!sessionId) return;
    const res = await axios.get(`${API}/admin/conversations/${encodeURIComponent(sessionId)}/messages`, {
      withCredentials: true,
      headers: adminHeaders(),
    });
    const messageRows = Array.isArray(res.data) ? res.data : [];
    setMessages(
      messageRows.map((m: any, idx: number) => ({
        id: String(m?.id ?? `${idx}_${m?.created_at ?? Date.now()}`),
        role: String(m?.role || 'system').toLowerCase(),
        text: String(m?.content || ''),
        created_at: String(m?.created_at || new Date().toISOString()),
        metadata: m?.metadata && typeof m.metadata === 'object' ? m.metadata : null,
      }))
    );
  }, [sessionId]);

  const canSend = useMemo(() => {
    if (mode !== 'human') return false;
    if (!inputText.trim()) return false;
    if (!wsRef.current) return false;
    return wsRef.current.readyState === WebSocket.OPEN;
  }, [mode, inputText]);
  const latestUserMetadata = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (String(m.role || '').toLowerCase() !== 'user') continue;
      if (m.metadata) return m.metadata;
    }
    return null;
  }, [messages]);
  const latestUserLocation = useMemo(() => locationLabel(latestUserMetadata), [latestUserMetadata]);
  const latestUserIp = useMemo(() => locationIp(latestUserMetadata), [latestUserMetadata]);

  const appendMessage = useCallback((next: UiMessage) => {
    setMessages(prev => [...prev, next]);
  }, []);

  const reconnectSocket = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectAttemptRef.current = 0;
    setError('');
    setSocketStatus('connecting');
    const existing = wsRef.current;
    if (existing) {
      try {
        existing.close(1000, 'manual reconnect');
      } catch {
        // Ignore close failures.
      }
    }
    setSocketReconnectKey(prev => prev + 1);
    loadMessages().catch(() => {
      // Ignore transient fetch errors during reconnect.
    });
  }, [loadMessages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  useEffect(() => {
    if (!tenant) return;

    const token = getToken();
    const fromTenantObj = String((tenant as any)?.tenant_id || tenant?.id || '').trim();
    const fromToken = parseTenantIdFromToken(token);
    setTenantId(fromTenantObj || fromToken);
  }, [tenant]);

  useEffect(() => {
    if (!tenant || !sessionId) return;

    let cancelled = false;

    const bootstrap = async () => {
      setInitialLoading(true);
      setError('');

      try {
        const [, conversationsRes] = await Promise.all([
          loadMessages(),
          axios.get(`${API}/admin/conversations`, {
            withCredentials: true,
            headers: adminHeaders(),
          }),
        ]);

        if (cancelled) return;

        const allConversations = Array.isArray(conversationsRes.data) ? conversationsRes.data : [];
        const info = allConversations.find((row: any) => String(row?.session_id) === sessionId) || null;
        setSessionInfo(info);
        setMode(ensureMode(info?.mode));
      } catch (err: any) {
        if (cancelled) return;
        setError(
          err?.response?.data?.detail?.error ||
            err?.response?.data?.detail ||
            err?.message ||
            'Failed to load conversation.'
        );
      } finally {
        if (!cancelled) {
          setInitialLoading(false);
        }
      }
    };

    bootstrap();

    return () => {
      cancelled = true;
    };
  }, [tenant, sessionId, loadMessages]);

  useEffect(() => {
    if (!tenant || !sessionId) return;
    const id = setInterval(() => {
      loadMessages().catch(() => {
        // Silent: polling should never spam UI errors.
      });
    }, 2500);
    return () => clearInterval(id);
  }, [tenant, sessionId, loadMessages]);

  useEffect(() => {
    if (!tenantId) {
      setSocketStatus('closed');
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      return;
    }

    const wsUrl = toWsUrl(tenantId);
    if (!wsUrl) {
      setSocketStatus('error');
      return;
    }

    setSocketStatus('connecting');

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    let cleanedUp = false;
    let reconnectQueued = false;

    const scheduleAutoReconnect = () => {
      if (cleanedUp || reconnectQueued) return;

      const delays = [2000, 5000, 10000];
      const attempt = reconnectAttemptRef.current;
      if (attempt >= delays.length) {
        setError(prev => prev || 'Socket offline. Auto-retry limit reached, click Reconnect.');
        return;
      }

      reconnectQueued = true;
      const delay = delays[attempt];
      reconnectAttemptRef.current = attempt + 1;
      setSocketStatus('connecting');
      setError(`Live chat socket disconnected. Retrying in ${Math.round(delay / 1000)}s...`);

      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }

      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (cleanedUp) return;
        setSocketReconnectKey(prev => prev + 1);
      }, delay);
    };

    ws.onopen = () => {
      reconnectQueued = false;
      reconnectAttemptRef.current = 0;
      setSocketStatus('open');
      setError(prev => (prev.includes('socket') || prev.includes('Socket') ? '' : prev));
    };

    ws.onmessage = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(String(event.data || '{}'));
        const inboundSessionId = String(payload?.session_id || '').trim();
        if (!inboundSessionId || inboundSessionId !== sessionId) return;

        const text = String(payload?.text || '').trim();
        if (!text) return;

        loadMessages().catch(() => {
          // Silent: websocket-triggered refresh fallback.
        });
      } catch {
        // Ignore malformed websocket events.
      }
    };

    ws.onerror = () => {
      setSocketStatus('error');
      scheduleAutoReconnect();
    };

    ws.onclose = () => {
      setSocketStatus(prev => (prev === 'error' ? 'error' : 'closed'));
      scheduleAutoReconnect();
    };

    return () => {
      cleanedUp = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [tenantId, sessionId, loadMessages, socketReconnectKey]);

  const toggleMode = useCallback(
    async (nextMode: 'ai' | 'human') => {
      if (!sessionId || switchingMode || mode === nextMode) return;

      setSwitchingMode(true);
      setError('');
      try {
        const endpoint =
          nextMode === 'human'
            ? `${API}/admin/sessions/${encodeURIComponent(sessionId)}/takeover`
            : `${API}/admin/sessions/${encodeURIComponent(sessionId)}/release`;

        await axios.post(
          endpoint,
          {},
          {
            withCredentials: true,
            headers: adminHeaders(),
          }
        );

        setMode(nextMode);
        setSessionInfo(prev => ({
          ...(prev || { session_id: sessionId }),
          mode: nextMode,
          updated_at: new Date().toISOString(),
        }));
      } catch (err: any) {
        setError(
          err?.response?.data?.detail?.error ||
            err?.response?.data?.detail ||
            err?.message ||
            'Failed to update mode.'
        );
      } finally {
        setSwitchingMode(false);
      }
    },
    [sessionId, switchingMode, mode]
  );

  const handleSend = useCallback(async () => {
    const text = inputText.trim();
    if (!text || mode !== 'human') return;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('Socket is not connected yet. Please wait and try again.');
      return;
    }

    setSending(true);
    setError('');
    const optimistic: UiMessage = {
      id: `optimistic_${Date.now()}`,
      role: 'admin',
      text,
      created_at: new Date().toISOString(),
      optimistic: true,
    };

    appendMessage(optimistic);
    setInputText('');

    try {
      ws.send(JSON.stringify({ session_id: sessionId, text }));
    } catch {
      setError('Failed to send message over live socket.');
    } finally {
      setSending(false);
    }
  }, [inputText, mode, sessionId, appendMessage]);

  if (loading) return <LoadingScreen />;

  if (!sessionId) {
    return (
      <DashboardShell tenant={tenant} onLogout={logout}>
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>
          <Card>
            <div style={{ padding: 10, color: '#ef4444' }}>Invalid session id.</div>
          </Card>
        </div>
      </DashboardShell>
    );
  }

  const displayName =
    (sessionInfo?.user_email || '').trim() ||
    (sessionInfo?.user_name || '').trim() ||
    sessionId;
  const socketMeta = socketStatusMeta(socketStatus);

  return (
    <DashboardShell tenant={tenant} onLogout={logout}>
      <div style={{ maxWidth: 1100, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <button
                onClick={() => router.push('/dashboard/conversations')}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 9,
                  border: '1px solid var(--border-strong)',
                  background: 'var(--input-bg)',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center' }}
              >
                <ArrowLeft size={16} />
              </button>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 16,
                    fontWeight: 600,
                    color: 'var(--foreground)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 360 }}
                >
                  {displayName}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{sessionId}</div>
                {(latestUserLocation || latestUserIp) && (
                  <div
                    style={{
                      marginTop: 6,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      borderRadius: 999,
                      border: '1px solid var(--border-strong)',
                      background: 'var(--input-bg)',
                      color: 'var(--text-muted-heavy)',
                      fontSize: 10,
                      fontWeight: 600,
                      padding: '4px 8px',
                      maxWidth: 420 }}
                  >
                    <MapPin size={11} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {latestUserLocation || 'Unknown location'}
                      {latestUserIp ? ` (${latestUserIp})` : ''}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  borderRadius: 999,
                  padding: '6px 10px',
                  border: `1px solid ${socketMeta.color}44`,
                  background: socketMeta.bg,
                  color: socketMeta.color,
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.03em' }}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: socketMeta.color }}
                />
                {socketMeta.label}
              </div>
              <button
                onClick={reconnectSocket}
                style={{
                  border: '1px solid var(--border-strong)',
                  background: 'var(--input-bg)',
                  color: 'var(--text-muted)',
                  borderRadius: 999,
                  padding: '6px 10px',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.03em',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  opacity: 1 }}
              >
                <RefreshCw size={12} />
                Reconnect
              </button>
              <button
                onClick={() => toggleMode('ai')}
                disabled={switchingMode}
                style={{
                  border: mode === 'ai' ? '1px solid rgba(var(--blue-rgb),0.35)' : '1px solid var(--border-strong)',
                  background: mode === 'ai' ? 'rgba(var(--blue-rgb),0.12)' : 'var(--input-bg)',
                  color: mode === 'ai' ? 'var(--blue-accent)' : 'var(--text-muted)',
                  borderRadius: 999,
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: '0.03em',
                  cursor: switchingMode ? 'not-allowed' : 'pointer' }}
              >
                AI Mode
              </button>
              <button
                onClick={() => toggleMode('human')}
                disabled={switchingMode}
                style={{
                  border: mode === 'human' ? '1px solid rgba(245,158,11,0.35)' : '1px solid var(--border-strong)',
                  background: mode === 'human' ? 'rgba(245,158,11,0.14)' : 'var(--input-bg)',
                  color: mode === 'human' ? '#f59e0b' : 'var(--text-muted)',
                  borderRadius: 999,
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: '0.03em',
                  cursor: switchingMode ? 'not-allowed' : 'pointer' }}
              >
                Human Mode
              </button>
            </div>
          </div>
        </Card>

        {error && (
          <div
            style={{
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

        {claimBanner && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              border:
                claimBanner.kind === 'error'
                  ? '1px solid rgba(239,68,68,0.32)'
                  : claimBanner.kind === 'warn'
                    ? '1px solid rgba(245,158,11,0.32)'
                    : '1px solid rgba(37,99,235,0.32)',
              background:
                claimBanner.kind === 'error'
                  ? 'rgba(239,68,68,0.08)'
                  : claimBanner.kind === 'warn'
                    ? 'rgba(245,158,11,0.08)'
                    : 'rgba(37,99,235,0.08)',
              color:
                claimBanner.kind === 'error'
                  ? '#ef4444'
                  : claimBanner.kind === 'warn'
                    ? '#f59e0b'
                    : 'var(--blue-accent)',
              fontSize: 12,
              fontFamily: 'Outfit, sans-serif',
              fontWeight: 600,
            }}
          >
            {claimBanner.text}
          </div>
        )}

        <Card>
          {initialLoading ? (
            <div style={{ padding: 4 }}>
              {[1, 2, 3, 4, 5, 6].map(i => (
                <div key={i} className="shimmer" style={{ height: 50, borderRadius: 10, marginBottom: 10 }} />
              ))}
            </div>
          ) : (
            <>
              <div
                style={{
                  height: '56vh',
                  overflowY: 'auto',
                  padding: 4,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10 }}
              >
                {messages.length === 0 ? (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: '56px 20px',
                      color: 'var(--text-muted)',
                      opacity: 0.75 }}
                  >
                    <MessageSquare size={34} style={{ margin: '0 auto 10px', opacity: 0.3 }} />
                    <p style={{ margin: 0 }}>No messages yet</p>
                  </div>
                ) : (
                  messages.map(m => {
                    const role = String(m.role || '').toLowerCase();
                    const isUser = role === 'user';
                    const isSystem = role === 'system';
                    const isAgent = role === 'assistant' || role === 'admin';

                    if (isSystem) {
                      return (
                        <div
                          key={m.id}
                          style={{
                            alignSelf: 'center',
                            maxWidth: '78%',
                            fontSize: 12,
                            fontStyle: 'italic',
                            color: 'var(--text-muted)',
                            textAlign: 'center' }}
                        >
                          {m.text}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m.id}
                        style={{
                          alignSelf: isUser ? 'flex-start' : 'flex-end',
                          maxWidth: '78%',
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: isUser
                            ? 'rgba(100,116,139,0.16)'
                            : isAgent
                              ? 'var(--blue-glow)'
                              : 'var(--input-bg)',
                          border: isUser
                            ? '1px solid rgba(100,116,139,0.3)'
                            : '1px solid rgba(56,189,248,0.35)' }}
                      >
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: isUser ? 'var(--text-muted-heavy)' : 'var(--blue-accent)',
                            marginBottom: 3,
                            textTransform: 'uppercase',
                            letterSpacing: '0.04em' }}
                        >
                          {roleLabel(role)}
                        </div>
                        <div style={{ fontSize: 14, color: 'var(--foreground)', lineHeight: 1.5 }}>{m.text}</div>
                        {isUser && (locationLabel(m.metadata) || locationIp(m.metadata)) && (
                          <div
                            style={{
                              marginTop: 5,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontSize: 10,
                              color: 'var(--text-muted)' }}
                          >
                            <MapPin size={10} />
                            {locationLabel(m.metadata) || 'Unknown location'}
                            {locationIp(m.metadata) ? ` (${locationIp(m.metadata)})` : ''}
                          </div>
                        )}
                        <div
                          style={{
                            marginTop: 6,
                            textAlign: isUser ? 'left' : 'right',
                            fontSize: 10,
                            color: 'var(--text-muted)',
                            opacity: m.optimistic ? 0.7 : 1 }}
                        >
                          {formatTime(m.created_at)}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              <div
                style={{
                  marginTop: 10,
                  borderTop: '1px solid var(--border-strong)',
                  paddingTop: 12 }}
              >
                {mode === 'human' ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      value={inputText}
                      onChange={e => setInputText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder='Type a message...'
                      disabled={sending}
                      style={{
                        flex: 1,
                        background: 'var(--input-bg)',
                        border: '1px solid var(--border-strong)',
                        borderRadius: 10,
                        padding: '10px 12px',
                        color: 'var(--foreground)',
                        fontSize: 14,
                        outline: 'none' }}
                    />
                    <button
                      onClick={() => void handleSend()}
                      disabled={!canSend || sending}
                      style={{
                        border: '1px solid rgba(255,255,255,0.25)',
                        background: 'linear-gradient(135deg, var(--blue-primary), var(--blue-deep))',
                        color: '#fff',
                        borderRadius: 10,
                        padding: '10px 14px',
                        fontSize: 13,
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                        cursor: !canSend || sending ? 'not-allowed' : 'pointer',
                        opacity: !canSend || sending ? 0.6 : 1 }}
                    >
                      <Send size={14} />
                      Send
                    </button>
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      border: '1px solid rgba(245,158,11,0.28)',
                      background: 'rgba(245,158,11,0.08)',
                      borderRadius: 10,
                      padding: '10px 12px' }}
                  >
                    <div style={{ color: 'var(--text-muted-heavy)', fontSize: 12 }}>
                      AI is replying automatically. Switch to Human Mode to start typing.
                    </div>
                    <button
                      onClick={() => void toggleMode('human')}
                      disabled={switchingMode}
                      style={{
                        border: '1px solid rgba(245,158,11,0.35)',
                        background: 'rgba(245,158,11,0.16)',
                        color: '#f59e0b',
                        borderRadius: 999,
                        padding: '7px 11px',
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: '0.03em',
                        cursor: switchingMode ? 'not-allowed' : 'pointer' }}
                    >
                      Take Over
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </DashboardShell>
  );
}
