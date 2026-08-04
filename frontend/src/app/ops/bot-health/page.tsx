'use client';

import { Fragment, useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import axios from 'axios';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  HelpCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  apiUrl,
  axiosErrorMessage,
  opsStyles,
  useSuperKey,
} from '../_shared';

type OverallStatus = 'up' | 'slow' | 'down' | 'unknown';

interface OverviewCounts {
  up: number;
  slow: number;
  down: number;
  unknown: number;
  total: number;
}

interface HealthTenant {
  tenant_id: string;
  company_name: string | null;
  owner_email: string | null;
  overall_status: OverallStatus;
  primary_reason: string | null;
  p95_latency_ms: number | null;
  error_rate: number | null;
  last_ok_at: string | null;
  last_error_at: string | null;
  updated_at: string | null;
}

interface HealthCheckRow {
  id: number;
  source: string;
  status: string;
  latency_ms: number | null;
  error_class: string | null;
  error_detail: string | null;
  http_status: number | null;
  created_at: string | null;
}

interface HealthTenantDetail extends HealthTenant {
  checks: HealthCheckRow[];
}

function formatTime(value: string | null): string {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function formatLatency(ms: number | null): string {
  if (ms == null) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${ms}ms`;
}

function statusMeta(status: OverallStatus): { label: string; color: string; bg: string } {
  switch (status) {
    case 'up':
      return { label: 'Up', color: '#15803d', bg: '#dcfce7' };
    case 'slow':
      return { label: 'Slow', color: '#a16207', bg: '#fef9c3' };
    case 'down':
      return { label: 'Down', color: '#b91c1c', bg: '#fee2e2' };
    default:
      return { label: 'Unknown', color: '#475569', bg: '#e2e8f0' };
  }
}

function reasonLabel(reason: string | null): string {
  if (!reason) return '—';
  return reason.replace(/_/g, ' ');
}

export default function BotHealthOpsPage() {
  const { headers, superKey } = useSuperKey();
  const [statusFilter, setStatusFilter] = useState<'all' | OverallStatus>('all');
  const [search, setSearch] = useState('');
  const [overview, setOverview] = useState<OverviewCounts | null>(null);
  const [tenants, setTenants] = useState<HealthTenant[]>([]);
  const [expandedTenantId, setExpandedTenantId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HealthTenantDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastRefreshAt, setLastRefreshAt] = useState<string | null>(null);

  const loadFleet = useCallback(async () => {
    if (!superKey) return;
    setLoading(true);
    setError('');
    try {
      const [overviewRes, tenantsRes] = await Promise.all([
        axios.get(apiUrl('/super/health/overview'), { headers }),
        axios.get(apiUrl('/super/health/tenants'), {
          headers,
          params: {
            status: statusFilter,
            search: search.trim() || undefined,
          },
        }),
      ]);
      setOverview(overviewRes.data);
      setTenants(tenantsRes.data.tenants || []);
      setLastRefreshAt(new Date().toISOString());
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to load bot health'));
    } finally {
      setLoading(false);
    }
  }, [headers, search, statusFilter, superKey]);

  const loadDetail = useCallback(
    async (tenantId: string) => {
      if (!superKey) return;
      setDetailLoading(true);
      try {
        const res = await axios.get(apiUrl(`/super/health/tenants/${tenantId}`), {
          headers,
          params: { limit: 20 },
        });
        setDetail(res.data);
      } catch (err) {
        setDetail(null);
        setError(axiosErrorMessage(err, 'Failed to load tenant detail'));
      } finally {
        setDetailLoading(false);
      }
    },
    [headers, superKey],
  );

  useEffect(() => {
    if (!superKey) return;
    loadFleet();
    const timer = window.setInterval(loadFleet, 30000);
    return () => window.clearInterval(timer);
  }, [loadFleet, superKey]);

  useEffect(() => {
    if (expandedTenantId) {
      loadDetail(expandedTenantId);
    } else {
      setDetail(null);
    }
  }, [expandedTenantId, loadDetail]);

  const toggleExpand = (tenantId: string) => {
    setExpandedTenantId((current) => (current === tenantId ? null : tenantId));
  };

  return (
    <div style={opsStyles.page}>
      <header style={opsStyles.header}>
        <div>
          <h1 style={opsStyles.title}>Bot Health</h1>
          <p style={opsStyles.subtitle}>
            Fleet status for active tenants. Auto-refreshes every 30s.
            {lastRefreshAt ? ` Last refresh: ${formatTime(lastRefreshAt)}` : ''}
          </p>
        </div>
        <div style={opsStyles.headerActions}>
          <button type="button" onClick={loadFleet} style={opsStyles.secondaryButton} disabled={loading}>
            <RefreshCw size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {error ? <p style={opsStyles.error}>{error}</p> : null}

      <section style={opsStyles.summaryRow}>
        <SummaryChip
          label="Up"
          count={overview?.up ?? 0}
          icon={<CheckCircle2 size={16} />}
          color="#15803d"
          bg="#dcfce7"
        />
        <SummaryChip
          label="Slow"
          count={overview?.slow ?? 0}
          icon={<Clock3 size={16} />}
          color="#a16207"
          bg="#fef9c3"
        />
        <SummaryChip
          label="Down"
          count={overview?.down ?? 0}
          icon={<AlertTriangle size={16} />}
          color="#b91c1c"
          bg="#fee2e2"
        />
        <SummaryChip
          label="Unknown"
          count={overview?.unknown ?? 0}
          icon={<HelpCircle size={16} />}
          color="#475569"
          bg="#e2e8f0"
        />
        <SummaryChip
          label="Total"
          count={overview?.total ?? 0}
          icon={<Activity size={16} />}
          color="#0f172a"
          bg="#f1f5f9"
        />
      </section>

      <section style={styles.filters}>
        <div style={opsStyles.searchWrap}>
          <Search size={14} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company, tenant id, email"
            style={opsStyles.searchInput}
          />
        </div>
        <div style={styles.filterChips}>
          {(['all', 'down', 'slow', 'up', 'unknown'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatusFilter(value)}
              style={{
                ...styles.filterChip,
                ...(statusFilter === value ? styles.filterChipActive : {}) }}
            >
              {value}
            </button>
          ))}
        </div>
      </section>

      <section style={opsStyles.tableCard}>
        <table style={{ ...opsStyles.table, minWidth: 860 }}>
          <thead>
            <tr>
              <th style={opsStyles.th} />
              <th style={opsStyles.th}>Tenant</th>
              <th style={opsStyles.th}>Status</th>
              <th style={opsStyles.th}>Reason</th>
              <th style={opsStyles.th}>P95</th>
              <th style={opsStyles.th}>Last OK</th>
              <th style={opsStyles.th}>Last error</th>
            </tr>
          </thead>
          <tbody>
            {tenants.length === 0 ? (
              <tr>
                <td colSpan={7} style={opsStyles.emptyCell}>
                  {loading ? 'Loading tenants…' : 'No tenants match this filter.'}
                </td>
              </tr>
            ) : (
              tenants.map((tenant) => {
                const meta = statusMeta(tenant.overall_status);
                const isExpanded = expandedTenantId === tenant.tenant_id;
                return (
                  <Fragment key={tenant.tenant_id}>
                    <tr style={styles.tr} onClick={() => toggleExpand(tenant.tenant_id)}>
                      <td style={opsStyles.td}>
                        {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </td>
                      <td style={opsStyles.td}>
                        <div style={{ fontWeight: 600 }}>{tenant.company_name || 'Unnamed'}</div>
                        <div style={opsStyles.muted}>{tenant.tenant_id}</div>
                      </td>
                      <td style={opsStyles.td}>
                        <span
                          style={{
                            ...opsStyles.badge,
                            color: meta.color,
                            background: meta.bg }}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td style={opsStyles.td}>{reasonLabel(tenant.primary_reason)}</td>
                      <td style={opsStyles.td}>{formatLatency(tenant.p95_latency_ms)}</td>
                      <td style={opsStyles.td}>{formatTime(tenant.last_ok_at)}</td>
                      <td style={opsStyles.td}>{formatTime(tenant.last_error_at)}</td>
                    </tr>
                    {isExpanded ? (
                      <tr>
                        <td colSpan={7} style={styles.detailCell}>
                          {detailLoading ? (
                            <div style={opsStyles.muted}>Loading recent checks…</div>
                          ) : detail && detail.tenant_id === tenant.tenant_id ? (
                            <div>
                              <div style={styles.detailHeader}>
                                Recent health events
                                {detail.error_rate != null
                                  ? ` · error rate ${(detail.error_rate * 100).toFixed(0)}%`
                                  : ''}
                              </div>
                              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                <thead>
                                  <tr>
                                    <th style={opsStyles.th}>Time</th>
                                    <th style={opsStyles.th}>Source</th>
                                    <th style={opsStyles.th}>Status</th>
                                    <th style={opsStyles.th}>Latency</th>
                                    <th style={opsStyles.th}>Reason</th>
                                    <th style={opsStyles.th}>HTTP</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {(detail.checks || []).map((check) => (
                                    <tr key={check.id}>
                                      <td style={opsStyles.td}>{formatTime(check.created_at)}</td>
                                      <td style={opsStyles.td}>{check.source}</td>
                                      <td style={opsStyles.td}>{check.status}</td>
                                      <td style={opsStyles.td}>{formatLatency(check.latency_ms)}</td>
                                      <td style={opsStyles.td}>
                                        {reasonLabel(check.error_class)}
                                        {check.error_detail ? (
                                          <div style={opsStyles.muted}>{check.error_detail}</div>
                                        ) : null}
                                      </td>
                                      <td style={opsStyles.td}>{check.http_status ?? '—'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <div style={opsStyles.muted}>No detail available.</div>
                          )}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function SummaryChip({
  label,
  count,
  icon,
  color,
  bg,
}: {
  label: string;
  count: number;
  icon: ReactNode;
  color: string;
  bg: string;
}) {
  return (
    <div style={{ ...opsStyles.summaryChip, background: bg, color }}>
      {icon}
      <div>
        <div style={opsStyles.summaryCount}>{count}</div>
        <div style={opsStyles.summaryLabel}>{label}</div>
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  filters: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 14,
    alignItems: 'center',
  },
  filterChips: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap',
  },
  filterChip: {
    border: '1px solid #cbd5e1',
    background: '#fff',
    borderRadius: 999,
    padding: '6px 12px',
    textTransform: 'capitalize',
    cursor: 'pointer',
    fontSize: 13,
  },
  filterChipActive: {
    background: '#0f172a',
    color: '#fff',
    border: '1px solid #0f172a',
  },
  tr: {
    cursor: 'pointer',
  },
  detailCell: {
    padding: 16,
    background: '#f8fafc',
  },
  detailHeader: {
    fontWeight: 600,
    marginBottom: 10,
  },
};
