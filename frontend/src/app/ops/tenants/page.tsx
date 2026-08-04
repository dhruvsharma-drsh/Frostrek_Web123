'use client';

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import axios from 'axios';
import {
  BadgeCheck,
  Ban,
  Plus,
  RefreshCw,
  Search,
  ScrollText,
  Pencil,
  Trash2,
  CreditCard,
} from 'lucide-react';
import {
  apiUrl,
  axiosErrorMessage,
  opsStyles,
  useSuperKey,
} from '../_shared';

interface TenantRow {
  tenant_id: string;
  company_name: string | null;
  owner_name: string | null;
  owner_email: string | null;
  status: string | null;
  plan: string | null;
  plan_name: string | null;
  created_at: string | null;
  subscription_status: string | null;
  is_internal: boolean;
  period_start: string | null;
  period_end: string | null;
  conversations_used: number;
  conversation_limit: number;
  conversations_remaining: number;
  overage_count: number;
  total_available: number;
}

interface TransactionRow {
  type: string;
  credits: number;
  tokens_used: number;
  model: string | null;
  amount_inr: number | null;
  bot_id: string | null;
  notes: string | null;
  balance_after: number | null;
  created_at: string | null;
}

type ModalMode =
  | null
  | 'create'
  | 'edit'
  | 'assign-plan'
  | 'delete'
  | 'bulk-delete'
  | 'transactions';

function newTenantId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `tenant_${Date.now()}`;
}

const EST_MS_PER_DELETE = 700;

function formatDuration(ms: number): string {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  if (totalSec < 60) return `~${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `~${mins}m ${secs}s` : `~${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `~${hours}h ${remMins}m` : `~${hours}h`;
}

function accountBadge(status: string | null) {
  const s = (status || 'unknown').toLowerCase();
  if (s === 'active') return { color: '#15803d', bg: '#dcfce7', label: 'Active' };
  if (s === 'suspended') return { color: '#b91c1c', bg: '#fee2e2', label: 'Suspended' };
  return { color: '#475569', bg: '#e2e8f0', label: status || 'Unknown' };
}

function billingBadge(status: string | null) {
  const s = (status || '').toLowerCase();
  if (!s) return { color: '#64748b', bg: '#f1f5f9', label: 'No plan' };
  if (s === 'active' || s === 'trialing')
    return { color: '#15803d', bg: '#dcfce7', label: s };
  if (s === 'past_due') return { color: '#b45309', bg: '#ffedd5', label: 'Past due' };
  if (s === 'suspended') return { color: '#b91c1c', bg: '#fee2e2', label: 'Suspended' };
  if (s === 'cancelled') return { color: '#475569', bg: '#e2e8f0', label: 'Cancelled' };
  if (s === 'pending') return { color: '#1d4ed8', bg: '#dbeafe', label: 'Pending' };
  return { color: '#475569', bg: '#e2e8f0', label: status || 'Unknown' };
}

function planLabel(t: TenantRow) {
  if (t.plan_name) return t.plan_name;
  if (!t.plan) return '—';
  const code = t.plan.toLowerCase();
  if (code === 'growth') return 'Growth';
  if (code === 'dominance') return 'Dominance';
  return t.plan;
}

export default function OpsTenantsPage() {
  const { headers, superKey } = useSuperKey();
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [search, setSearch] = useState('');
  const [billingFilter, setBillingFilter] = useState<'all' | 'active' | 'blocked' | 'none'>(
    'all',
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [modal, setModal] = useState<ModalMode>(null);
  const [selected, setSelected] = useState<TenantRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const [formTenantId, setFormTenantId] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formOwnerName, setFormOwnerName] = useState('');
  const [formOwnerEmail, setFormOwnerEmail] = useState('');
  const [formStatus, setFormStatus] = useState('active');
  const [planCode, setPlanCode] = useState('growth');
  const [waiveSetup, setWaiveSetup] = useState(true);
  const [internalPlan, setInternalPlan] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteKeyConfirm, setDeleteKeyConfirm] = useState('');
  const [bulkProgress, setBulkProgress] = useState({
    done: 0,
    total: 0,
    startedAt: 0,
  });
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [txLoading, setTxLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(apiUrl('/super/tenants'), { headers });
      setTenants(res.data.tenants || []);
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to load tenants'));
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      const sub = (t.subscription_status || '').toLowerCase();
      if (billingFilter === 'active' && !(sub === 'active' || sub === 'trialing')) return false;
      if (
        billingFilter === 'blocked' &&
        !(sub === 'past_due' || sub === 'suspended' || sub === 'cancelled' || sub === 'pending')
      )
        return false;
      if (billingFilter === 'none' && sub) return false;

      if (!q) return true;
      const blob = [
        t.tenant_id,
        t.company_name,
        t.owner_email,
        t.owner_name,
        t.status,
        t.plan,
        t.plan_name,
        t.subscription_status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return blob.includes(q);
    });
  }, [tenants, search, billingFilter]);

  const billingStats = useMemo(() => {
    let activeBilling = 0;
    let blockedBilling = 0;
    let remaining = 0;
    for (const t of tenants) {
      const sub = (t.subscription_status || '').toLowerCase();
      if (sub === 'active' || sub === 'trialing') activeBilling += 1;
      if (sub === 'past_due' || sub === 'suspended' || sub === 'cancelled') blockedBilling += 1;
      remaining += Number(t.conversations_remaining ?? t.total_available) || 0;
    }
    return { activeBilling, blockedBilling, remaining };
  }, [tenants]);

  const deletableFiltered = useMemo(
    () => filtered.filter((t) => t.tenant_id !== 'default'),
    [filtered],
  );

  const allDeletableSelected =
    deletableFiltered.length > 0 &&
    deletableFiltered.every((t) => selectedIds.has(t.tenant_id));

  const selectedTenants = useMemo(
    () => tenants.filter((t) => selectedIds.has(t.tenant_id) && t.tenant_id !== 'default'),
    [tenants, selectedIds],
  );

  const toggleSelect = (tenantId: string) => {
    if (tenantId === 'default') return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tenantId)) next.delete(tenantId);
      else next.add(tenantId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allDeletableSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const t of deletableFiltered) next.delete(t.tenant_id);
        return next;
      });
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const t of deletableFiltered) next.add(t.tenant_id);
      return next;
    });
  };

  const openCreate = () => {
    setSelected(null);
    setFormTenantId('');
    setFormCompany('');
    setFormOwnerName('');
    setFormOwnerEmail('');
    setFormStatus('active');
    setModal('create');
    setError('');
    setSuccess('');
  };

  const openEdit = (t: TenantRow) => {
    setSelected(t);
    setFormCompany(t.company_name || '');
    setFormOwnerName(t.owner_name || '');
    setFormOwnerEmail(t.owner_email || '');
    setFormStatus(t.status || 'active');
    setModal('edit');
    setError('');
    setSuccess('');
  };

  const openAssignPlan = (t: TenantRow) => {
    setSelected(t);
    setPlanCode((t.plan || 'growth').toLowerCase() === 'dominance' ? 'dominance' : 'growth');
    setWaiveSetup(true);
    setInternalPlan(Boolean(t.is_internal));
    setModal('assign-plan');
    setError('');
    setSuccess('');
  };

  const openDelete = (t: TenantRow) => {
    setSelected(t);
    setDeleteConfirm('');
    setDeleteKeyConfirm('');
    setModal('delete');
    setError('');
    setSuccess('');
  };

  const openBulkDelete = () => {
    if (selectedTenants.length === 0) {
      setError('Select at least one tenant to delete');
      return;
    }
    setSelected(null);
    setDeleteKeyConfirm('');
    setBulkProgress({ done: 0, total: 0, startedAt: 0 });
    setModal('bulk-delete');
    setError('');
    setSuccess('');
  };

  const openTransactions = async (t: TenantRow) => {
    setSelected(t);
    setModal('transactions');
    setTransactions([]);
    setTxLoading(true);
    setError('');
    try {
      const res = await axios.get(apiUrl(`/super/tenants/${t.tenant_id}/transactions`), {
        headers,
      });
      setTransactions(res.data.transactions || []);
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to load charges'));
    } finally {
      setTxLoading(false);
    }
  };

  const closeModal = () => {
    if (saving) return;
    setModal(null);
    setSelected(null);
  };

  const submitCreate = async () => {
    if (!formCompany.trim() || !formOwnerEmail.trim()) {
      setError('Company name and owner email are required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await axios.post(
        apiUrl('/super/tenants'),
        {
          tenant_id: formTenantId.trim() || newTenantId(),
          company_name: formCompany.trim(),
          owner_name: formOwnerName.trim(),
          owner_email: formOwnerEmail.trim(),
        },
        { headers },
      );
      setSuccess('Tenant created');
      setModal(null);
      await load();
    } catch (err) {
      setError(axiosErrorMessage(err, 'Create failed'));
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async () => {
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      await axios.patch(
        apiUrl(`/super/tenants/${selected.tenant_id}`),
        {
          company_name: formCompany.trim(),
          owner_name: formOwnerName.trim(),
          owner_email: formOwnerEmail.trim(),
          status: formStatus,
        },
        { headers },
      );
      setSuccess('Tenant updated');
      setModal(null);
      await load();
    } catch (err) {
      setError(axiosErrorMessage(err, 'Update failed'));
    } finally {
      setSaving(false);
    }
  };

  const setAccountStatus = async (t: TenantRow, status: 'active' | 'suspended') => {
    setError('');
    setSuccess('');
    try {
      await axios.patch(apiUrl(`/super/tenants/${t.tenant_id}`), { status }, { headers });
      setSuccess(`Account marked ${status}`);
      await load();
    } catch (err) {
      setError(axiosErrorMessage(err, 'Account status update failed'));
    }
  };

  const setBillingStatus = async (
    t: TenantRow,
    status: 'active' | 'suspended' | 'past_due' | 'cancelled',
    opts?: { alsoAccount?: boolean },
  ) => {
    setError('');
    setSuccess('');
    try {
      await axios.post(
        apiUrl('/api/billing/admin/set-status'),
        {
          tenant_id: t.tenant_id,
          status,
          also_suspend_account: status === 'suspended' && Boolean(opts?.alsoAccount),
          also_activate_account: status === 'active' && Boolean(opts?.alsoAccount),
        },
        { headers },
      );
      setSuccess(`Billing marked ${status}`);
      await load();
    } catch (err) {
      setError(axiosErrorMessage(err, 'Billing status update failed'));
    }
  };

  const submitAssignPlan = async () => {
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      await axios.post(
        apiUrl('/api/billing/admin/assign-plan'),
        {
          tenant_id: selected.tenant_id,
          plan_code: planCode,
          waive_setup: waiveSetup,
          internal: internalPlan,
        },
        { headers },
      );
      setSuccess(`Assigned ${planCode} plan (active)`);
      setModal(null);
      await load();
    } catch (err) {
      setError(axiosErrorMessage(err, 'Assign plan failed'));
    } finally {
      setSaving(false);
    }
  };

  const submitDelete = async () => {
    if (!selected) return;
    const match =
      deleteConfirm === selected.tenant_id ||
      deleteConfirm === (selected.company_name || '');
    if (!match) {
      setError('Type the company name or tenant id to confirm');
      return;
    }
    if (deleteKeyConfirm.trim() !== superKey) {
      setError('Super-admin key does not match');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await axios.delete(apiUrl(`/super/tenants/${selected.tenant_id}`), { headers });
      setSuccess('Tenant deleted');
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(selected.tenant_id);
        return next;
      });
      setModal(null);
      await load();
    } catch (err) {
      setError(axiosErrorMessage(err, 'Delete failed'));
    } finally {
      setSaving(false);
    }
  };

  const submitBulkDelete = async () => {
    if (selectedTenants.length === 0) {
      setError('No tenants selected');
      return;
    }
    if (deleteKeyConfirm.trim() !== superKey) {
      setError('Super-admin key does not match');
      return;
    }
    setSaving(true);
    setError('');
    const ids = selectedTenants.map((t) => t.tenant_id);
    const failures: string[] = [];
    let deleted = 0;
    const startedAt = Date.now();
    setBulkProgress({ done: 0, total: ids.length, startedAt });
    try {
      for (const id of ids) {
        try {
          await axios.delete(apiUrl(`/super/tenants/${id}`), { headers });
          deleted += 1;
        } catch (err) {
          const name =
            selectedTenants.find((t) => t.tenant_id === id)?.company_name || id;
          failures.push(`${name}: ${axiosErrorMessage(err, 'failed')}`);
        }
        setBulkProgress({
          done: deleted + failures.length,
          total: ids.length,
          startedAt,
        });
      }
      const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      setSelectedIds(new Set());
      setModal(null);
      setBulkProgress({ done: 0, total: 0, startedAt: 0 });
      if (failures.length === 0) {
        setSuccess(
          `Deleted ${deleted} tenant${deleted === 1 ? '' : 's'} in ${elapsedSec}s`,
        );
      } else {
        setSuccess(`Deleted ${deleted} of ${ids.length} in ${elapsedSec}s`);
        setError(failures.join(' · '));
      }
      await load();
    } finally {
      setSaving(false);
    }
  };

  const bulkEstimateLabel = useMemo(() => {
    const count = selectedTenants.length;
    if (count === 0) return '';
    if (saving && bulkProgress.total > 0) {
      const remaining = Math.max(0, bulkProgress.total - bulkProgress.done);
      if (bulkProgress.done === 0) {
        return `Estimated time: ${formatDuration(count * EST_MS_PER_DELETE)} · 0/${bulkProgress.total}`;
      }
      const elapsed = Math.max(1, Date.now() - bulkProgress.startedAt);
      const avgMs = elapsed / bulkProgress.done;
      return `Progress ${bulkProgress.done}/${bulkProgress.total} · ~${formatDuration(remaining * avgMs)} left`;
    }
    return `Estimated time: ${formatDuration(count * EST_MS_PER_DELETE)} (~${Math.round(EST_MS_PER_DELETE / 100) / 10}s each)`;
  }, [selectedTenants.length, saving, bulkProgress]);

  return (
    <div style={opsStyles.page}>
      <header style={opsStyles.header}>
        <div>
          <h1 style={opsStyles.title}>Tenants & billing</h1>
          <p style={opsStyles.subtitle}>
            Plan, conversation pool, account suspend, and billing suspend for each tenant.
          </p>
        </div>
        <div style={opsStyles.headerActions}>
          <button type="button" onClick={load} style={opsStyles.secondaryButton} disabled={loading}>
            <RefreshCw size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          {selectedTenants.length > 0 ? (
            <button type="button" onClick={openBulkDelete} style={opsStyles.dangerButton}>
              <Trash2 size={14} />
              Delete selected ({selectedTenants.length})
            </button>
          ) : null}
          <button type="button" onClick={openCreate} style={opsStyles.primaryButton}>
            <Plus size={14} />
            Create tenant
          </button>
        </div>
      </header>

      {error && !modal ? <p style={opsStyles.error}>{error}</p> : null}
      {success ? <p style={opsStyles.success}>{success}</p> : null}

      <section style={styles.statsRow}>
        <div style={styles.statCard}>
          <div style={styles.statLabel}>Tenants</div>
          <div style={styles.statValue}>{tenants.length}</div>
        </div>
        <div style={styles.statCard}>
          <div style={styles.statLabel}>Billing active</div>
          <div style={styles.statValue}>{billingStats.activeBilling}</div>
        </div>
        <div style={styles.statCard}>
          <div style={styles.statLabel}>Billing blocked</div>
          <div style={{ ...styles.statValue, color: billingStats.blockedBilling ? '#b91c1c' : undefined }}>
            {billingStats.blockedBilling}
          </div>
        </div>
        <div style={styles.statCard}>
          <div style={styles.statLabel}>Convos remaining (sum)</div>
          <div style={styles.statValue}>{Math.round(billingStats.remaining).toLocaleString()}</div>
        </div>
      </section>

      <div style={styles.filters}>
        <div style={{ ...opsStyles.searchWrap, marginBottom: 0, maxWidth: 420, flex: 1 }}>
          <Search size={14} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company, email, plan, tenant id…"
            style={opsStyles.searchInput}
          />
        </div>
        <div style={styles.filterChips}>
          {(
            [
              ['all', 'All'],
              ['active', 'Billing active'],
              ['blocked', 'Billing blocked'],
              ['none', 'No subscription'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setBillingFilter(key)}
              style={{
                ...styles.chip,
                ...(billingFilter === key ? styles.chipActive : {}),
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <section style={opsStyles.tableCard}>
        <table style={opsStyles.table}>
          <thead>
            <tr>
              <th style={{ ...opsStyles.th, width: 40 }}>
                <input
                  type="checkbox"
                  checked={allDeletableSelected}
                  onChange={toggleSelectAll}
                  aria-label="Select all tenants"
                  disabled={deletableFiltered.length === 0}
                />
              </th>
              <th style={opsStyles.th}>Tenant</th>
              <th style={opsStyles.th}>Account</th>
              <th style={opsStyles.th}>Billing</th>
              <th style={opsStyles.th}>Plan</th>
              <th style={opsStyles.th}>Conversations</th>
              <th style={opsStyles.th}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} style={opsStyles.emptyCell}>
                  {loading ? 'Loading tenants…' : 'No tenants match.'}
                </td>
              </tr>
            ) : (
              filtered.map((t) => {
                const account = accountBadge(t.status);
                const billing = billingBadge(t.subscription_status);
                const used = Number(t.conversations_used) || 0;
                const limit = Number(t.conversation_limit) || 0;
                const remaining =
                  Number(t.conversations_remaining ?? t.total_available) || 0;
                const sub = (t.subscription_status || '').toLowerCase();
                const billingSuspended = sub === 'suspended';
                const billingActive = sub === 'active' || sub === 'trialing';
                const isDefault = t.tenant_id === 'default';
                return (
                  <tr key={t.tenant_id}>
                    <td style={opsStyles.td}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(t.tenant_id)}
                        onChange={() => toggleSelect(t.tenant_id)}
                        disabled={isDefault}
                        aria-label={`Select ${t.company_name || t.tenant_id}`}
                      />
                    </td>
                    <td style={opsStyles.td}>
                      <div style={{ fontWeight: 600 }}>{t.company_name || 'Unnamed'}</div>
                      <div style={opsStyles.muted}>{t.owner_email || '—'}</div>
                      <div style={opsStyles.muted}>{t.tenant_id}</div>
                    </td>
                    <td style={opsStyles.td}>
                      <span
                        style={{
                          ...opsStyles.badge,
                          color: account.color,
                          background: account.bg,
                        }}
                      >
                        {account.label}
                      </span>
                    </td>
                    <td style={opsStyles.td}>
                      <span
                        style={{
                          ...opsStyles.badge,
                          color: billing.color,
                          background: billing.bg,
                          textTransform: 'capitalize',
                        }}
                      >
                        {billing.label}
                      </span>
                      {t.is_internal ? (
                        <div style={{ ...opsStyles.muted, marginTop: 4 }}>Internal</div>
                      ) : null}
                      {t.period_end ? (
                        <div style={{ ...opsStyles.muted, marginTop: 2 }}>
                          Period ends {new Date(t.period_end).toLocaleDateString()}
                        </div>
                      ) : null}
                    </td>
                    <td style={opsStyles.td}>
                      <div style={{ fontWeight: 600 }}>{planLabel(t)}</div>
                      <div style={opsStyles.muted}>{t.plan || '—'}</div>
                    </td>
                    <td style={opsStyles.td}>
                      <div style={{ fontWeight: 600 }}>
                        {remaining.toLocaleString()} left
                      </div>
                      <div style={opsStyles.muted}>
                        {used.toLocaleString()} / {limit.toLocaleString()} used
                      </div>
                      {t.overage_count > 0 ? (
                        <div style={{ ...opsStyles.muted, color: '#b45309' }}>
                          {t.overage_count} overage
                        </div>
                      ) : null}
                    </td>
                    <td style={opsStyles.td}>
                      <div style={styles.actions}>
                        <button
                          type="button"
                          style={opsStyles.secondaryButton}
                          onClick={() => openEdit(t)}
                        >
                          <Pencil size={13} />
                          Edit
                        </button>
                        <button
                          type="button"
                          style={opsStyles.secondaryButton}
                          onClick={() => openAssignPlan(t)}
                        >
                          <CreditCard size={13} />
                          Assign plan
                        </button>
                        {(t.status || '').toLowerCase() === 'suspended' ? (
                          <button
                            type="button"
                            style={opsStyles.secondaryButton}
                            onClick={() => setAccountStatus(t, 'active')}
                          >
                            <BadgeCheck size={13} />
                            Activate account
                          </button>
                        ) : (
                          <button
                            type="button"
                            style={opsStyles.secondaryButton}
                            onClick={() => setAccountStatus(t, 'suspended')}
                          >
                            <Ban size={13} />
                            Suspend account
                          </button>
                        )}
                        {billingSuspended ? (
                          <button
                            type="button"
                            style={opsStyles.secondaryButton}
                            onClick={() => setBillingStatus(t, 'active', { alsoAccount: true })}
                          >
                            Reactivate billing
                          </button>
                        ) : (
                          <button
                            type="button"
                            style={opsStyles.dangerButton}
                            onClick={() => {
                              if (
                                confirm(
                                  `Suspend billing for ${t.company_name || t.tenant_id}? New conversations will be blocked.`,
                                )
                              ) {
                                setBillingStatus(t, 'suspended');
                              }
                            }}
                            disabled={!sub && !billingActive}
                            title={
                              !sub
                                ? 'Assign a plan first'
                                : 'Blocks new conversations (subscription suspended)'
                            }
                          >
                            Suspend billing
                          </button>
                        )}
                        {billingActive ? (
                          <button
                            type="button"
                            style={opsStyles.secondaryButton}
                            onClick={() => setBillingStatus(t, 'past_due')}
                          >
                            Mark past due
                          </button>
                        ) : null}
                        <button
                          type="button"
                          style={opsStyles.secondaryButton}
                          onClick={() => openTransactions(t)}
                        >
                          <ScrollText size={13} />
                          Charges
                        </button>
                        {!isDefault ? (
                          <button
                            type="button"
                            style={opsStyles.dangerButton}
                            onClick={() => openDelete(t)}
                          >
                            <Trash2 size={13} />
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      {modal === 'create' || modal === 'edit' ? (
        <div style={opsStyles.modalOverlay} onClick={closeModal}>
          <div style={opsStyles.modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.modalTitle}>{modal === 'create' ? 'Create tenant' : 'Edit tenant'}</h2>
            {error ? <p style={opsStyles.error}>{error}</p> : null}
            {modal === 'create' ? (
              <div style={opsStyles.field}>
                <label style={opsStyles.label}>Tenant ID (optional)</label>
                <input
                  style={opsStyles.input}
                  value={formTenantId}
                  onChange={(e) => setFormTenantId(e.target.value)}
                  placeholder="Leave blank to auto-generate UUID"
                />
              </div>
            ) : null}
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Company name</label>
              <input
                style={opsStyles.input}
                value={formCompany}
                onChange={(e) => setFormCompany(e.target.value)}
              />
            </div>
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Owner name</label>
              <input
                style={opsStyles.input}
                value={formOwnerName}
                onChange={(e) => setFormOwnerName(e.target.value)}
              />
            </div>
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Owner email</label>
              <input
                style={opsStyles.input}
                type="email"
                value={formOwnerEmail}
                onChange={(e) => setFormOwnerEmail(e.target.value)}
              />
            </div>
            {modal === 'edit' ? (
              <div style={opsStyles.field}>
                <label style={opsStyles.label}>Account status</label>
                <select
                  style={opsStyles.input}
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value)}
                >
                  <option value="active">active</option>
                  <option value="suspended">suspended</option>
                </select>
              </div>
            ) : null}
            <div style={styles.modalActions}>
              <button type="button" style={opsStyles.ghostButton} onClick={closeModal} disabled={saving}>
                Cancel
              </button>
              <button
                type="button"
                style={opsStyles.primaryButton}
                onClick={modal === 'create' ? submitCreate : submitEdit}
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === 'assign-plan' && selected ? (
        <div style={opsStyles.modalOverlay} onClick={closeModal}>
          <div style={opsStyles.modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.modalTitle}>Assign plan</h2>
            <p style={opsStyles.muted}>
              {selected.company_name || selected.tenant_id} — sets subscription to{' '}
              <strong>active</strong> and refreshes the conversation period limit.
            </p>
            {error ? <p style={opsStyles.error}>{error}</p> : null}
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Plan</label>
              <select
                style={opsStyles.input}
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
              >
                <option value="growth">Growth — 1,000 convos / mo</option>
                <option value="dominance">Dominance — 2,000 convos / mo</option>
              </select>
            </div>
            <label style={styles.checkRow}>
              <input
                type="checkbox"
                checked={waiveSetup}
                onChange={(e) => setWaiveSetup(e.target.checked)}
              />
              Waive ₹30k setup fee
            </label>
            <label style={styles.checkRow}>
              <input
                type="checkbox"
                checked={internalPlan}
                onChange={(e) => setInternalPlan(e.target.checked)}
              />
              Internal / complimentary (billing bypass)
            </label>
            <div style={styles.modalActions}>
              <button type="button" style={opsStyles.ghostButton} onClick={closeModal} disabled={saving}>
                Cancel
              </button>
              <button
                type="button"
                style={opsStyles.primaryButton}
                onClick={submitAssignPlan}
                disabled={saving}
              >
                {saving ? 'Assigning…' : 'Assign & activate'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === 'delete' && selected ? (
        <div style={opsStyles.modalOverlay} onClick={closeModal}>
          <div style={opsStyles.modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.modalTitle}>Delete tenant</h2>
            <p style={{ fontSize: 14, color: '#64748b' }}>
              This cannot be undone. Type{' '}
              <strong>{selected.company_name || selected.tenant_id}</strong> and your super-admin key
              to confirm.
            </p>
            {error ? <p style={opsStyles.error}>{error}</p> : null}
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Company name or tenant id</label>
              <input
                style={opsStyles.input}
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="Company name or tenant id"
              />
            </div>
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Super-admin key</label>
              <input
                style={opsStyles.input}
                type="password"
                value={deleteKeyConfirm}
                onChange={(e) => setDeleteKeyConfirm(e.target.value)}
                placeholder="Same key used to unlock the panel"
                autoComplete="off"
              />
            </div>
            <div style={styles.modalActions}>
              <button type="button" style={opsStyles.ghostButton} onClick={closeModal} disabled={saving}>
                Cancel
              </button>
              <button type="button" style={opsStyles.dangerButton} onClick={submitDelete} disabled={saving}>
                {saving ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === 'bulk-delete' ? (
        <div style={opsStyles.modalOverlay} onClick={closeModal}>
          <div style={opsStyles.modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.modalTitle}>
              Delete {selectedTenants.length} tenant{selectedTenants.length === 1 ? '' : 's'}
            </h2>
            <p style={{ fontSize: 14, color: '#64748b', marginBottom: 10 }}>
              This cannot be undone. Re-enter your super-admin key to confirm.
            </p>
            <p style={styles.estimateBanner}>{bulkEstimateLabel}</p>
            {saving && bulkProgress.total > 0 ? (
              <div style={styles.progressTrack}>
                <div
                  style={{
                    ...styles.progressFill,
                    width: `${Math.min(
                      100,
                      Math.round((bulkProgress.done / bulkProgress.total) * 100),
                    )}%` }}
                />
              </div>
            ) : null}
            <ul style={styles.bulkList}>
              {selectedTenants.map((t) => (
                <li key={t.tenant_id}>
                  <strong>{t.company_name || 'Unnamed'}</strong>
                  <span style={opsStyles.muted}> · {t.tenant_id}</span>
                </li>
              ))}
            </ul>
            {error ? <p style={opsStyles.error}>{error}</p> : null}
            <div style={opsStyles.field}>
              <label style={opsStyles.label}>Super-admin key</label>
              <input
                style={opsStyles.input}
                type="password"
                value={deleteKeyConfirm}
                onChange={(e) => setDeleteKeyConfirm(e.target.value)}
                placeholder="Same key used to unlock the panel"
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitBulkDelete();
                }}
              />
            </div>
            <div style={styles.modalActions}>
              <button type="button" style={opsStyles.ghostButton} onClick={closeModal} disabled={saving}>
                Cancel
              </button>
              <button
                type="button"
                style={opsStyles.dangerButton}
                onClick={submitBulkDelete}
                disabled={saving}
              >
                {saving
                  ? `Deleting… ${bulkProgress.done}/${bulkProgress.total}`
                  : `Delete ${selectedTenants.length} permanently`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {modal === 'transactions' && selected ? (
        <div style={opsStyles.modalOverlay} onClick={closeModal}>
          <div style={opsStyles.drawer} onClick={(e) => e.stopPropagation()}>
            <div style={styles.drawerHeader}>
              <div>
                <h2 style={styles.modalTitle}>Billing charges</h2>
                <p style={opsStyles.muted}>{selected.company_name || selected.tenant_id}</p>
                <p style={opsStyles.muted}>
                  {planLabel(selected)} · {selected.subscription_status || 'no subscription'} ·{' '}
                  {(selected.conversations_remaining ?? selected.total_available ?? 0).toLocaleString()}{' '}
                  convos left
                </p>
              </div>
              <button type="button" style={opsStyles.ghostButton} onClick={closeModal}>
                Close
              </button>
            </div>
            {error ? <p style={opsStyles.error}>{error}</p> : null}
            {txLoading ? (
              <p style={opsStyles.muted}>Loading…</p>
            ) : transactions.length === 0 ? (
              <p style={opsStyles.muted}>No billing charges yet.</p>
            ) : (
              <table style={{ ...opsStyles.table, minWidth: 0 }}>
                <thead>
                  <tr>
                    <th style={opsStyles.th}>When</th>
                    <th style={opsStyles.th}>Type</th>
                    <th style={opsStyles.th}>Amount (₹)</th>
                    <th style={opsStyles.th}>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx, i) => (
                    <tr key={`${tx.created_at}-${i}`}>
                      <td style={opsStyles.td}>
                        {tx.created_at ? new Date(tx.created_at).toLocaleString() : '—'}
                      </td>
                      <td style={opsStyles.td}>{tx.type}</td>
                      <td style={opsStyles.td}>
                        {tx.amount_inr != null ? Number(tx.amount_inr).toLocaleString() : '—'}
                      </td>
                      <td style={opsStyles.td}>{tx.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
  },
  statsRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    gap: 10,
    marginBottom: 14,
  },
  statCard: {
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: 12,
    padding: '12px 14px',
  },
  statLabel: {
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: '#64748b',
  },
  statValue: {
    marginTop: 4,
    fontSize: 22,
    fontWeight: 700,
    color: '#0f172a',
  },
  filters: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
    alignItems: 'center',
    marginBottom: 14,
  },
  filterChips: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
    background: '#fff',
    color: '#475569',
    borderRadius: 999,
    padding: '6px 12px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  chipActive: {
    background: '#0f172a',
    borderColor: '#0f172a',
    color: '#fff',
  },
  checkRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 13,
    color: '#334155',
    marginBottom: 10,
  },
  modalTitle: {
    margin: '0 0 12px',
    fontSize: 20,
    fontWeight: 700,
  },
  modalActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 16,
  },
  drawerHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  bulkList: {
    margin: '0 0 14px',
    padding: '10px 14px',
    maxHeight: 160,
    overflow: 'auto',
    background: '#f8fafc',
    borderRadius: 8,
    border: '1px solid #e2e8f0',
    fontSize: 13,
    listStyle: 'disc',
    paddingLeft: 28,
  },
  estimateBanner: {
    margin: '0 0 12px',
    padding: '8px 12px',
    borderRadius: 8,
    background: '#eff6ff',
    color: '#1e40af',
    fontSize: 13,
    fontWeight: 600,
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    background: '#e2e8f0',
    marginBottom: 12,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    background: '#0f172a',
    borderRadius: 999,
    transition: 'width 0.2s ease',
  },
};
