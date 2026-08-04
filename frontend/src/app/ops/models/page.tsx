'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import axios from 'axios';
import { RefreshCw, Save } from 'lucide-react';
import {
  apiUrl,
  axiosErrorMessage,
  opsStyles,
  useSuperKey,
} from '../_shared';

interface TenantOption {
  tenant_id: string;
  company_name: string | null;
  owner_email: string | null;
}

const FALLBACK_MODELS = [
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
];

export default function OpsModelsPage() {
  const { headers, superKey } = useSuperKey();
  const [models, setModels] = useState<string[]>(FALLBACK_MODELS);
  const [globalModel, setGlobalModel] = useState('');
  const [globalProvider, setGlobalProvider] = useState('gemini');
  const [selectedGlobal, setSelectedGlobal] = useState(FALLBACK_MODELS[0]);
  const [forceGlobal, setForceGlobal] = useState(false);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [tenantModel, setTenantModel] = useState('');
  const [tenantProvider, setTenantProvider] = useState('gemini');
  const [selectedTenantModel, setSelectedTenantModel] = useState(FALLBACK_MODELS[0]);
  const [loading, setLoading] = useState(false);
  const [tenantLoading, setTenantLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadBase = useCallback(async () => {
    if (!superKey) return;
    setLoading(true);
    setError('');
    const errors: string[] = [];
    try {
      const settled = await Promise.allSettled([
        axios.get(apiUrl('/super/models/gemini'), { headers, timeout: 12000 }),
        axios.get(apiUrl('/super/models/global'), { headers, timeout: 12000 }),
        axios.get(apiUrl('/super/tenants'), { headers, timeout: 12000 }),
      ]);

      const [modelsSettled, globalSettled, tenantsSettled] = settled;

      if (modelsSettled.status === 'fulfilled') {
        const list: string[] = modelsSettled.value.data.models || [];
        setModels(list.length ? list : FALLBACK_MODELS);
      } else {
        setModels(FALLBACK_MODELS);
        errors.push(axiosErrorMessage(modelsSettled.reason, 'Failed to load model list'));
      }

      if (globalSettled.status === 'fulfilled') {
        const data = globalSettled.value.data;
        const list = modelsSettled.status === 'fulfilled'
          ? (modelsSettled.value.data.models || FALLBACK_MODELS)
          : FALLBACK_MODELS;
        const active = data.active_model || list[0] || FALLBACK_MODELS[0];
        setGlobalModel(active);
        setGlobalProvider(data.model_provider || 'gemini');
        setSelectedGlobal(active);
        setForceGlobal(Boolean(data.force_global_model));
      } else {
        errors.push(axiosErrorMessage(globalSettled.reason, 'Failed to load global model'));
      }

      if (tenantsSettled.status === 'fulfilled') {
        const tenantList: TenantOption[] = (tenantsSettled.value.data.tenants || []).map(
          (t: TenantOption) => ({
            tenant_id: t.tenant_id,
            company_name: t.company_name,
            owner_email: t.owner_email,
          }),
        );
        setTenants(tenantList);
        setTenantId((current) => current || tenantList[0]?.tenant_id || '');
      } else {
        errors.push(axiosErrorMessage(tenantsSettled.reason, 'Failed to load tenants'));
      }

      if (errors.length) setError(errors.join(' | '));
    } finally {
      setLoading(false);
    }
  }, [headers, superKey]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  const loadTenantModel = useCallback(async () => {
    if (!tenantId || !superKey) return;
    setTenantLoading(true);
    setError('');
    try {
      const res = await axios.get(apiUrl(`/super/models/tenant/${tenantId}`), {
        headers,
        timeout: 12000,
      });
      const active = res.data.active_model || '';
      setTenantModel(active);
      setTenantProvider(res.data.model_provider || 'gemini');
      setSelectedTenantModel(active || FALLBACK_MODELS[0]);
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to load tenant model'));
    } finally {
      setTenantLoading(false);
    }
  }, [headers, tenantId, superKey]);

  useEffect(() => {
    if (tenantId) loadTenantModel();
  }, [tenantId, loadTenantModel]);

  const saveGlobal = async () => {
    if (!selectedGlobal) {
      setError('Select a model');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await axios.post(
        apiUrl('/super/models/active'),
        {
          provider: 'gemini',
          model_name: selectedGlobal,
          force_global_model: forceGlobal,
        },
        { headers, timeout: 12000 },
      );
      setGlobalModel(res.data.model || selectedGlobal);
      setGlobalProvider(res.data.provider || 'gemini');
      setForceGlobal(Boolean(res.data.force_global_model));
      const forced = Boolean(res.data.force_global_model);
      setSuccess(
        forced
          ? `Global override ON - all tenants use ${res.data.model || selectedGlobal}`
          : `Global default set to ${res.data.model || selectedGlobal}`,
      );
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to set global model'));
    } finally {
      setSaving(false);
    }
  };

  const saveTenant = async () => {
    if (!tenantId || !selectedTenantModel) {
      setError('Select a tenant and model');
      return;
    }
    if (forceGlobal) {
      setError('Disable "Force for all tenants" before saving a per-tenant model');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await axios.post(
        apiUrl(`/super/models/tenant/${tenantId}`),
        { provider: 'gemini', model: selectedTenantModel },
        { headers, timeout: 12000 },
      );
      setTenantModel(res.data.model || selectedTenantModel);
      setTenantProvider(res.data.provider || 'gemini');
      setSuccess(`Tenant model set to ${res.data.model || selectedTenantModel}`);
    } catch (err) {
      setError(axiosErrorMessage(err, 'Failed to set tenant model'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={opsStyles.page}>
      <header style={opsStyles.header}>
        <div>
          <h1 style={opsStyles.title}>Models</h1>
          <p style={opsStyles.subtitle}>
            Global default and per-tenant Gemini model overrides.
          </p>
        </div>
        <div style={opsStyles.headerActions}>
          <button type="button" onClick={loadBase} style={opsStyles.secondaryButton} disabled={loading}>
            <RefreshCw size={14} />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </header>

      {error ? <p style={opsStyles.error}>{error}</p> : null}
      {success ? <p style={opsStyles.success}>{success}</p> : null}

      <section style={{ ...opsStyles.card, marginBottom: 16 }}>
        <h2 style={styles.sectionTitle}>Global default</h2>
        <p style={{ ...opsStyles.muted, marginBottom: 14 }}>
          Current: <strong>{globalModel || '-'}</strong>
          {globalProvider ? ` | ${globalProvider}` : ''}
          {' '}(tenant_id = default)
          {forceGlobal ? ' | FORCE ALL TENANTS' : ''}
        </p>
        <div style={opsStyles.field}>
          <label style={opsStyles.label}>Gemini model</label>
          <select
            style={opsStyles.input}
            value={selectedGlobal}
            onChange={(e) => setSelectedGlobal(e.target.value)}
          >
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            {selectedGlobal && !models.includes(selectedGlobal) ? (
              <option value={selectedGlobal}>{selectedGlobal}</option>
            ) : null}
          </select>
        </div>
        <label style={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={forceGlobal}
            onChange={(e) => setForceGlobal(e.target.checked)}
          />
          <span>
            <strong>Force for all tenants</strong>
            {' - '}
            Ignore every per-tenant model and make all bots use this global model.
          </span>
        </label>
        <button type="button" style={opsStyles.primaryButton} onClick={saveGlobal} disabled={saving}>
          <Save size={14} />
          {saving ? 'Saving...' : 'Save global default'}
        </button>
      </section>

      <section style={{ ...opsStyles.card, opacity: forceGlobal ? 0.55 : 1 }}>
        <h2 style={styles.sectionTitle}>Per-tenant override</h2>
        {forceGlobal ? (
          <p style={{ ...opsStyles.muted, marginBottom: 14 }}>
            Disabled while global force is on. Tenant values are kept but not used at runtime.
          </p>
        ) : null}
        <div style={opsStyles.field}>
          <label style={opsStyles.label}>Tenant</label>
          <select
            style={opsStyles.input}
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
            disabled={forceGlobal}
          >
            {tenants.length === 0 ? <option value="">No tenants</option> : null}
            {tenants.map((t) => (
              <option key={t.tenant_id} value={t.tenant_id}>
                {(t.company_name || 'Unnamed') + ` | ${t.tenant_id.slice(0, 8)}...`}
              </option>
            ))}
          </select>
        </div>
        <p style={{ ...opsStyles.muted, marginBottom: 14 }}>
          {tenantLoading
            ? 'Loading tenant model...'
            : `Current: ${tenantModel || '-'} | ${tenantProvider || 'gemini'}`}
        </p>
        <div style={opsStyles.field}>
          <label style={opsStyles.label}>Gemini model</label>
          <select
            style={opsStyles.input}
            value={selectedTenantModel}
            onChange={(e) => setSelectedTenantModel(e.target.value)}
            disabled={forceGlobal || !tenantId || tenantLoading}
          >
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            {selectedTenantModel && !models.includes(selectedTenantModel) ? (
              <option value={selectedTenantModel}>{selectedTenantModel}</option>
            ) : null}
          </select>
        </div>
        <button
          type="button"
          style={opsStyles.primaryButton}
          onClick={saveTenant}
          disabled={saving || !tenantId || forceGlobal}
        >
          <Save size={14} />
          {saving ? 'Saving...' : 'Save tenant model'}
        </button>
      </section>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  sectionTitle: {
    margin: '0 0 8px',
    fontSize: 18,
    fontWeight: 700,
  },
  checkboxRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 16,
    fontSize: 14,
    lineHeight: 1.45,
    cursor: 'pointer',
  },
};
