'use client';

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import axios from 'axios';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock3,
  Coins,
  Cpu,
  HelpCircle,
} from 'lucide-react';
import {
  apiUrl,
  axiosErrorMessage,
  opsStyles,
  useSuperKey,
} from './_shared';

interface OverviewCounts {
  up: number;
  slow: number;
  down: number;
  unknown: number;
  total: number;
}

interface TenantRow {
  tenant_id: string;
  company_name: string | null;
  status: string | null;
  total_available: number;
  conversations_remaining?: number;
  subscription_status?: string | null;
  unallocated_credits: number;
}

export default function OpsOverviewPage() {
  const { headers } = useSuperKey();
  const [health, setHealth] = useState<OverviewCounts | null>(null);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [healthRes, tenantsRes] = await Promise.all([
        axios.get(apiUrl('/super/health/overview'), { headers }),
        axios.get(apiUrl('/super/tenants'), { headers }),
      ]);
      setHealth(healthRes.data);
      setTenants(tenantsRes.data.tenants || []);
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to load overview'));
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => {
    load();
  }, [load]);

  const totalRemaining = tenants.reduce(
    (sum, t) => sum + (Number(t.conversations_remaining ?? t.total_available) || 0),
    0,
  );
  const activeCount = tenants.filter((t) => (t.status || '').toLowerCase() === 'active').length;
  const suspendedCount = tenants.filter((t) => (t.status || '').toLowerCase() === 'suspended').length;
  const billingBlocked = tenants.filter((t) => {
    const s = (t.subscription_status || '').toLowerCase();
    return s === 'past_due' || s === 'suspended' || s === 'cancelled';
  }).length;

  return (
    <div style={opsStyles.page}>
      <header style={opsStyles.header}>
        <div>
          <h1 style={opsStyles.title}>Overview</h1>
          <p style={opsStyles.subtitle}>
            Fleet snapshot for Frostrek operators.
            {loading ? ' Loading…' : ''}
          </p>
        </div>
      </header>

      {error ? <p style={opsStyles.error}>{error}</p> : null}

      <section style={opsStyles.summaryRow}>
        <StatChip
          label="Tenants"
          value={String(tenants.length)}
          icon={<Building2 size={16} />}
          color="#0f172a"
          bg="#f1f5f9"
        />
        <StatChip
          label="Active"
          value={String(activeCount)}
          icon={<CheckCircle2 size={16} />}
          color="#15803d"
          bg="#dcfce7"
        />
        <StatChip
          label="Suspended accounts"
          value={String(suspendedCount)}
          icon={<AlertTriangle size={16} />}
          color="#b91c1c"
          bg="#fee2e2"
        />
        <StatChip
          label="Billing blocked"
          value={String(billingBlocked)}
          icon={<AlertTriangle size={16} />}
          color="#b45309"
          bg="#ffedd5"
        />
        <StatChip
          label="Convos remaining"
          value={Math.round(totalRemaining).toLocaleString()}
          icon={<Coins size={16} />}
          color="#0f172a"
          bg="#e0f2fe"
        />
      </section>

      <section style={{ ...opsStyles.summaryRow, marginTop: 4 }}>
        <StatChip
          label="Bots up"
          value={String(health?.up ?? '—')}
          icon={<CheckCircle2 size={16} />}
          color="#15803d"
          bg="#dcfce7"
        />
        <StatChip
          label="Slow"
          value={String(health?.slow ?? '—')}
          icon={<Clock3 size={16} />}
          color="#a16207"
          bg="#fef9c3"
        />
        <StatChip
          label="Down"
          value={String(health?.down ?? '—')}
          icon={<AlertTriangle size={16} />}
          color="#b91c1c"
          bg="#fee2e2"
        />
        <StatChip
          label="Unknown"
          value={String(health?.unknown ?? '—')}
          icon={<HelpCircle size={16} />}
          color="#475569"
          bg="#e2e8f0"
        />
        <StatChip
          label="Health tracked"
          value={String(health?.total ?? '—')}
          icon={<Activity size={16} />}
          color="#0f172a"
          bg="#f1f5f9"
        />
      </section>

      <section style={styles.links}>
        <Link href="/ops/tenants" style={opsStyles.linkCard}>
          <Building2 size={18} />
          <div style={styles.linkTitle}>Tenants</div>
          <div style={opsStyles.muted}>Create, suspend, top-up credits, view ledger</div>
        </Link>
        <Link href="/ops/models" style={opsStyles.linkCard}>
          <Cpu size={18} />
          <div style={styles.linkTitle}>Models</div>
          <div style={opsStyles.muted}>Global default and per-tenant Gemini models</div>
        </Link>
        <Link href="/ops/bot-health" style={opsStyles.linkCard}>
          <Activity size={18} />
          <div style={styles.linkTitle}>Bot Health</div>
          <div style={opsStyles.muted}>Fleet probe status and recent check history</div>
        </Link>
      </section>
    </div>
  );
}

function StatChip({
  label,
  value,
  icon,
  color,
  bg,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  color: string;
  bg: string;
}) {
  return (
    <div style={{ ...opsStyles.summaryChip, background: bg, color }}>
      {icon}
      <div>
        <div style={opsStyles.summaryCount}>{value}</div>
        <div style={opsStyles.summaryLabel}>{label}</div>
      </div>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  links: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: 12,
    marginTop: 8,
  },
  linkTitle: {
    fontWeight: 700,
    fontSize: 16,
    marginTop: 10,
    marginBottom: 4,
  },
};
