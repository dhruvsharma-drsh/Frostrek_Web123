'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { KeyRound } from 'lucide-react';

export const API = (process.env.NEXT_PUBLIC_API_URL || '/api').replace(/\/+$/, '');
export const SUPER_KEY_STORAGE = 'frosty_super_admin_key';

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (API === '/api' || API.endsWith('/api')) {
    return `${API}${normalized.replace(/^\/api(?=\/)/, '')}`;
  }
  return `${API}${normalized}`;
}

export function axiosErrorMessage(err: unknown, fallback: string): string {
  const anyErr = err as { response?: { data?: { detail?: unknown } }; message?: string };
  const detail = anyErr?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => (typeof d === 'object' && d && 'msg' in d ? String((d as { msg: unknown }).msg) : String(d)))
      .join(', ');
  }
  if (typeof anyErr?.message === 'string') return anyErr.message;
  return fallback;
}

interface SuperKeyContextValue {
  superKey: string;
  draftKey: string;
  setDraftKey: (value: string) => void;
  unlock: () => void;
  lock: () => void;
  headers: Record<string, string>;
  authError: string;
  setAuthError: (value: string) => void;
}

const SuperKeyContext = createContext<SuperKeyContextValue | null>(null);

export function SuperKeyProvider({ children }: { children: ReactNode }) {
  const [superKey, setSuperKey] = useState('');
  const [draftKey, setDraftKey] = useState('');
  const [authError, setAuthError] = useState('');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const saved = sessionStorage.getItem(SUPER_KEY_STORAGE) || '';
    if (saved) {
      setSuperKey(saved);
      setDraftKey(saved);
    }
    setHydrated(true);
  }, []);

  const unlock = useCallback(() => {
    const trimmed = draftKey.trim();
    if (!trimmed) {
      setAuthError('Enter the super-admin key');
      return;
    }
    sessionStorage.setItem(SUPER_KEY_STORAGE, trimmed);
    setSuperKey(trimmed);
    setAuthError('');
  }, [draftKey]);

  const lock = useCallback(() => {
    sessionStorage.removeItem(SUPER_KEY_STORAGE);
    setSuperKey('');
    setDraftKey('');
    setAuthError('');
  }, []);

  const headers = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'x-super-admin-key': superKey,
    }),
    [superKey],
  );

  const value = useMemo(
    () => ({
      superKey,
      draftKey,
      setDraftKey,
      unlock,
      lock,
      headers,
      authError,
      setAuthError,
    }),
    [superKey, draftKey, unlock, lock, headers, authError],
  );

  if (!hydrated) {
    return (
      <div style={shellStyles.loadingShell}>
        <span style={shellStyles.muted}>Loading…</span>
      </div>
    );
  }

  return <SuperKeyContext.Provider value={value}>{children}</SuperKeyContext.Provider>;
}

export function useSuperKey(): SuperKeyContextValue {
  const ctx = useContext(SuperKeyContext);
  if (!ctx) {
    throw new Error('useSuperKey must be used within SuperKeyProvider');
  }
  return ctx;
}

export function UnlockGate({ title = 'Frostrek Super Admin' }: { title?: string }) {
  const { draftKey, setDraftKey, unlock, authError } = useSuperKey();

  return (
    <main style={shellStyles.unlockPage}>
      <div style={shellStyles.lockCard}>
        <div style={shellStyles.lockIcon}>
          <KeyRound size={22} />
        </div>
        <h1 style={shellStyles.title}>{title}</h1>
        <p style={shellStyles.subtitle}>
          Paste the super-admin key to manage tenants, billing, models, and fleet health.
        </p>
        <input
          type="password"
          value={draftKey}
          onChange={(e) => setDraftKey(e.target.value)}
          placeholder="x-super-admin-key"
          style={shellStyles.input}
          onKeyDown={(e) => {
            if (e.key === 'Enter') unlock();
          }}
        />
        {authError ? <p style={shellStyles.error}>{authError}</p> : null}
        <button type="button" onClick={unlock} style={shellStyles.primaryButton}>
          Unlock dashboard
        </button>
      </div>
    </main>
  );
}

export const opsStyles: Record<string, CSSProperties> = {
  page: {
    color: '#0f172a',
    },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    marginBottom: 20,
  },
  headerActions: {
    display: 'flex',
    gap: 8,
    flexWrap: 'wrap',
  },
  title: {
    margin: 0,
    fontSize: 26,
    fontWeight: 700,
  },
  subtitle: {
    margin: '6px 0 0',
    color: '#64748b',
    fontSize: 14,
  },
  error: {
    color: '#b91c1c',
    background: '#fee2e2',
    borderRadius: 8,
    padding: '8px 12px',
    marginBottom: 12,
  },
  success: {
    color: '#15803d',
    background: '#dcfce7',
    borderRadius: 8,
    padding: '8px 12px',
    marginBottom: 12,
  },
  primaryButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    border: 0,
    borderRadius: 8,
    background: '#0f172a',
    color: '#fff',
    padding: '8px 14px',
    cursor: 'pointer',
    fontWeight: 600,
    fontSize: 13,
  },
  secondaryButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    border: '1px solid #cbd5e1',
    borderRadius: 8,
    background: '#fff',
    padding: '8px 12px',
    cursor: 'pointer',
    fontSize: 13,
  },
  dangerButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    border: '1px solid #fecaca',
    borderRadius: 8,
    background: '#fff',
    color: '#b91c1c',
    padding: '8px 12px',
    cursor: 'pointer',
    fontSize: 13,
  },
  ghostButton: {
    border: 0,
    background: 'transparent',
    color: '#64748b',
    cursor: 'pointer',
    padding: '8px 10px',
    fontSize: 13,
  },
  card: {
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: 12,
    padding: 20,
  },
  tableCard: {
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: 12,
    overflow: 'auto',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse' as const,
    minWidth: 720,
  },
  th: {
    textAlign: 'left' as const,
    fontSize: 12,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
    color: '#64748b',
    padding: '12px 14px',
    borderBottom: '1px solid #e2e8f0',
    background: '#f8fafc',
  },
  td: {
    padding: '12px 14px',
    borderBottom: '1px solid #f1f5f9',
    verticalAlign: 'top' as const,
    fontSize: 14,
  },
  muted: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 2,
  },
  badge: {
    display: 'inline-block',
    borderRadius: 999,
    padding: '3px 10px',
    fontSize: 12,
    fontWeight: 700,
  },
  input: {
    width: '100%',
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid #cbd5e1',
    fontSize: 14,
    boxSizing: 'border-box' as const,
  },
  label: {
    display: 'block',
    fontSize: 12,
    fontWeight: 600,
    color: '#475569',
    marginBottom: 6,
  },
  field: {
    marginBottom: 12,
  },
  searchWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    background: '#fff',
    border: '1px solid #cbd5e1',
    borderRadius: 8,
    padding: '8px 10px',
    minWidth: 240,
    flex: 1,
  },
  searchInput: {
    border: 0,
    outline: 'none',
    width: '100%',
    fontSize: 14,
    background: 'transparent',
  },
  modalOverlay: {
    position: 'fixed' as const,
    inset: 0,
    background: 'rgba(15, 23, 42, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    zIndex: 50,
  },
  modal: {
    background: '#fff',
    borderRadius: 12,
    padding: 24,
    width: '100%',
    maxWidth: 440,
    maxHeight: '90vh',
    overflow: 'auto',
    boxShadow: '0 20px 40px rgba(15, 23, 42, 0.18)',
  },
  drawer: {
    background: '#fff',
    borderRadius: 12,
    padding: 24,
    width: '100%',
    maxWidth: 640,
    maxHeight: '90vh',
    overflow: 'auto',
    boxShadow: '0 20px 40px rgba(15, 23, 42, 0.18)',
  },
  summaryRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    gap: 12,
    marginBottom: 16,
  },
  summaryChip: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    padding: '12px 14px',
  },
  summaryCount: {
    fontSize: 22,
    fontWeight: 700,
    lineHeight: 1.1,
  },
  summaryLabel: {
    fontSize: 12,
    opacity: 0.85,
  },
  linkCard: {
    display: 'block',
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: 12,
    padding: 18,
    textDecoration: 'none',
    color: 'inherit',
  },
  emptyCell: {
    padding: 28,
    textAlign: 'center' as const,
    color: '#64748b',
  },
};

const shellStyles: Record<string, CSSProperties> = {
  loadingShell: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    background: '#f8fafc',
    color: '#64748b',
  },
  muted: { color: '#64748b' },
  unlockPage: {
    minHeight: '100vh',
    background: '#f8fafc',
    color: '#0f172a',
    padding: '28px 24px',
    },
  lockCard: {
    maxWidth: 420,
    margin: '12vh auto 0',
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: 12,
    padding: 28,
  },
  lockIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    background: '#e2e8f0',
    display: 'grid',
    placeItems: 'center',
    marginBottom: 14,
  },
  title: {
    margin: 0,
    fontSize: 28,
    fontWeight: 700,
  },
  subtitle: {
    margin: '6px 0 0',
    color: '#64748b',
    fontSize: 14,
  },
  input: opsStyles.input,
  primaryButton: {
    ...opsStyles.primaryButton,
    width: '100%',
    marginTop: 8,
    justifyContent: 'center',
    padding: '10px 14px',
  },
  error: opsStyles.error,
};
