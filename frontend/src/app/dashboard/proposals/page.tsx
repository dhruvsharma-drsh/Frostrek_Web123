'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, FileText, RefreshCw, User } from 'lucide-react';
import {
  useAuth,
  DashboardShell,
  LoadingScreen,
  getToken,
} from '../_shared';

interface ProposalRow {
  id: number;
  session_id: string | null;
  recipient_name: string | null;
  display_name: string;
  recipient_email: string;
  subject: string | null;
  filename: string | null;
  has_document: boolean;
  created_at: string | null;
}

function formatWhen(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function ProposalsPage() {
  const { tenant, loading, logout } = useAuth();
  const [proposals, setProposals] = useState<ProposalRow[]>([]);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const loadProposals = useCallback(async () => {
    setFetching(true);
    setError(null);
    try {
      const token = getToken();
      const res = await fetch('/api/tenant/proposals', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      setProposals(Array.isArray(data?.proposals) ? data.proposals : []);
    } catch (e) {
      console.error(e);
      setError('Could not load proposals. Please try again.');
      setProposals([]);
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    if (!loading && tenant) loadProposals();
  }, [loading, tenant, loadProposals]);

  const downloadDoc = async (p: ProposalRow) => {
    if (!p.has_document) return;
    setDownloadingId(p.id);
    try {
      const token = getToken();
      const res = await fetch(`/api/tenant/proposals/${p.id}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = p.filename || `Proposal_${p.id}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
      setError('Could not download that proposal document.');
    } finally {
      setDownloadingId(null);
    }
  };

  if (loading) {
    return (
      <DashboardShell tenant={null} onLogout={logout}>
        <LoadingScreen />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell tenant={tenant} onLogout={logout}>
      <div
        style={{
          maxWidth: 960,
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
        }}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 sm:gap-4">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  background: 'rgba(61,122,98,0.12)',
                  border: '1px solid rgba(61,122,98,0.28)',
                  color: '#3D7A62',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <FileText size={20} />
              </div>
              <h1
                style={{
                  fontFamily: 'Outfit, sans-serif',
                  fontWeight: 600,
                  fontSize: 32,
                  margin: 0,
                  color: 'var(--foreground)',
                }}
              >
                Proposals
              </h1>
            </div>
            <p
              style={{
                fontSize: 14,
                color: 'var(--text-muted)',
                fontFamily: 'Outfit, sans-serif',
                margin: 0,
                maxWidth: 560,
                lineHeight: 1.5,
              }}
            >
              Quotations your bot has emailed to visitors — with their name (or chat ID),
              email, and the document that was sent.
            </p>
          </div>
          <button
            type="button"
            onClick={loadProposals}
            disabled={fetching}
            className="self-end sm:self-auto"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 14px',
              borderRadius: 12,
              border: '1px solid var(--border-strong, var(--panel-border))',
              background: 'var(--panel, var(--lt-card))',
              color: 'var(--foreground)',
              fontFamily: 'Outfit, sans-serif',
              fontSize: 13,
              fontWeight: 600,
              cursor: fetching ? 'wait' : 'pointer',
            }}
          >
            <RefreshCw size={15} className={fetching ? 'animate-spin' : undefined} />
            Refresh
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: 12,
              border: '1px solid rgba(239,68,68,0.35)',
              background: 'rgba(239,68,68,0.08)',
              color: '#b91c1c',
              fontFamily: 'Outfit, sans-serif',
              fontSize: 13,
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            borderRadius: 16,
            border: '1px solid var(--border-strong, var(--panel-border))',
            background: 'var(--panel, var(--lt-card))',
            overflow: 'hidden',
          }}
        >
          {fetching && proposals.length === 0 ? (
            <div
              style={{
                padding: 40,
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontFamily: 'Outfit, sans-serif',
                fontSize: 14,
              }}
            >
              Loading proposals…
            </div>
          ) : proposals.length === 0 ? (
            <div
              style={{
                padding: 48,
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontFamily: 'Outfit, sans-serif',
              }}
            >
              <FileText size={28} style={{ marginBottom: 12, opacity: 0.5 }} />
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--foreground)', marginBottom: 6 }}>
                No proposals yet
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.5, maxWidth: 360, margin: '0 auto' }}>
                When a visitor asks the bot for a proposal or quotation and it is emailed,
                it will show up here.
              </div>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontFamily: 'Outfit, sans-serif',
                  fontSize: 13,
                }}
              >
                <thead>
                  <tr
                    style={{
                      textAlign: 'left',
                      color: 'var(--text-muted)',
                      fontSize: 11,
                      letterSpacing: '0.06em',
                      textTransform: 'uppercase',
                      borderBottom: '1px solid var(--border-strong, var(--panel-border))',
                    }}
                  >
                    <th style={{ padding: '14px 18px', fontWeight: 700 }}>Visitor</th>
                    <th style={{ padding: '14px 18px', fontWeight: 700 }}>Email</th>
                    <th style={{ padding: '14px 18px', fontWeight: 700 }}>Subject</th>
                    <th style={{ padding: '14px 18px', fontWeight: 700 }}>Sent</th>
                    <th style={{ padding: '14px 18px', fontWeight: 700 }}>Document</th>
                  </tr>
                </thead>
                <tbody>
                  {proposals.map((p) => {
                    const hasName = Boolean(p.recipient_name);
                    return (
                      <tr
                        key={p.id}
                        style={{
                          borderBottom: '1px solid var(--border-strong, var(--panel-border))',
                        }}
                      >
                        <td style={{ padding: '16px 18px', verticalAlign: 'middle' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: 10,
                                background: 'rgba(61,122,98,0.1)',
                                color: '#3D7A62',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <User size={15} />
                            </div>
                            <div>
                              <div style={{ fontWeight: 600, color: 'var(--foreground)' }}>
                                {p.display_name}
                              </div>
                              {!hasName && p.session_id && (
                                <div
                                  style={{
                                    fontSize: 11,
                                    color: 'var(--text-muted)',
                                    marginTop: 2,
                                    fontFamily: 'ui-monospace, monospace',
                                  }}
                                  title={p.session_id}
                                >
                                  ID: {p.session_id.length > 18
                                    ? `${p.session_id.slice(0, 8)}…${p.session_id.slice(-6)}`
                                    : p.session_id}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '16px 18px', color: 'var(--foreground)' }}>
                          {p.recipient_email || '—'}
                        </td>
                        <td style={{ padding: '16px 18px', color: 'var(--text-muted)', maxWidth: 220 }}>
                          <div
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={p.subject || undefined}
                          >
                            {p.subject || 'Quotation'}
                          </div>
                        </td>
                        <td style={{ padding: '16px 18px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {formatWhen(p.created_at)}
                        </td>
                        <td style={{ padding: '16px 18px' }}>
                          {p.has_document ? (
                            <button
                              type="button"
                              onClick={() => downloadDoc(p)}
                              disabled={downloadingId === p.id}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '8px 12px',
                                borderRadius: 10,
                                border: '1px solid rgba(61,122,98,0.35)',
                                background: 'rgba(61,122,98,0.1)',
                                color: '#2f5f4c',
                                fontFamily: 'Outfit, sans-serif',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: downloadingId === p.id ? 'wait' : 'pointer',
                              }}
                            >
                              <Download size={14} />
                              {downloadingId === p.id ? 'Downloading…' : 'Download .docx'}
                            </button>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>No file</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </DashboardShell>
  );
}
