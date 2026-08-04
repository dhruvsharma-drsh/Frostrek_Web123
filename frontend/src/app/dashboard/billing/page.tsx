'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Script from 'next/script';
import {
  Check,
  CreditCard,
  Globe,
  Loader2,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Zap,
  AlertCircle,
  Calendar,
  Receipt,
  Shield,
  ArrowRight,
} from 'lucide-react';
import { API, DashboardShell, getToken, useAuth } from '../_shared';
import { BillingPageSkeleton } from '@/components/DashboardSkeleton';

const FONT = 'Outfit, sans-serif';

/**
 * Browser billing calls go through the Next.js `/api` rewrite (same-origin).
 * That avoids CORS / mixed-content failures when NEXT_PUBLIC_API_URL points at
 * another host (e.g. localhost API from an ngrok HTTPS frontend).
 */
function billingUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const billingPath = normalized.startsWith('/billing')
    ? normalized
    : `/billing${normalized}`;
  if (typeof window !== 'undefined') {
    return `/api${billingPath}`;
  }
  const base = (API || '/api').replace(/\/+$/, '');
  if (base === '/api' || base.endsWith('/api')) {
    return `${base}${billingPath}`;
  }
  // Direct backend base already serves /billing and /api/billing
  return `${base}${billingPath}`;
}

const T = {
  card: 'var(--lt-card)',
  surface: 'var(--lt-surface)',
  border: 'var(--lt-border)',
  divider: 'var(--lt-divider)',
  primary: 'var(--lt-primary)',
  primaryHover: 'var(--lt-primary-hover)',
  sage: 'var(--lt-sage)',
  lightSage: 'var(--lt-light-sage)',
  gold: 'var(--lt-gold)',
  text: 'var(--lt-text-primary)',
  textSec: 'var(--lt-text-secondary)',
  textMuted: 'var(--lt-text-muted)',
  success: 'var(--lt-success)',
  warning: 'var(--lt-warning)',
  error: 'var(--lt-error)',
  shadow: 'var(--lt-shadow)',
};

const FALLBACK_PLANS: Plan[] = [
  {
    code: 'growth',
    name: 'Growth',
    setup_fee_inr: 30000,
    monthly_retainer_inr: 30000,
    conversation_limit: 1000,
    overage_rate_inr: 35,
    includes_analytics: false,
    addon_price_inr: 15000,
    addon_conversation_bonus: 250,
  },
  {
    code: 'dominance',
    name: 'Dominance',
    setup_fee_inr: 30000,
    monthly_retainer_inr: 50000,
    conversation_limit: 2000,
    overage_rate_inr: 30,
    includes_analytics: true,
    addon_price_inr: 15000,
    addon_conversation_bonus: 250,
  },
];

type Plan = {
  code: string;
  name: string;
  setup_fee_inr: number;
  monthly_retainer_inr: number;
  conversation_limit: number;
  overage_rate_inr: number;
  includes_analytics: boolean;
  addon_price_inr?: number;
  addon_conversation_bonus?: number;
};

type Subscription = {
  status: string;
  plan_code: string;
  plan_name: string;
  setup_paid_at: string | null;
  setup_waived?: boolean;
  period_start: string | null;
  period_end: string | null;
  extra_website_count: number;
  extra_whatsapp_count: number;
  conversation_limit: number;
  overage_rate_inr: number;
  includes_analytics?: boolean;
};

type Usage = {
  used: number;
  limit: number;
  remaining: number;
  overage_count: number;
  overage_estimate_inr: number;
  website_count?: number;
  whatsapp_count?: number;
  period_start?: string;
  period_end?: string;
};

type Charge = {
  id: string;
  charge_type: string;
  amount_inr: number;
  status: string;
  created_at?: string;
  paid_at?: string;
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

function inr(n: number) {
  return `₹${Number(n || 0).toLocaleString('en-IN')}`;
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function statusLabel(status?: string) {
  const s = (status || '').toLowerCase();
  if (s === 'active' || s === 'trialing') return { label: 'Active', color: T.success, bg: 'rgba(51,107,85,0.12)' };
  if (s === 'past_due') return { label: 'Past due', color: T.warning, bg: 'rgba(185,138,69,0.15)' };
  if (s === 'suspended' || s === 'cancelled') return { label: status || 'Inactive', color: T.error, bg: 'rgba(217,100,100,0.12)' };
  if (s === 'pending') return { label: 'Pending', color: T.gold, bg: 'rgba(197,154,85,0.15)' };
  return { label: 'No plan', color: T.textMuted, bg: 'rgba(139,132,123,0.12)' };
}

function chargeTypeLabel(type: string) {
  const map: Record<string, string> = {
    setup: 'Setup fee',
    retainer: 'Monthly retainer',
    addon_website: 'Extra website channel',
    addon_whatsapp: 'Extra WhatsApp channel',
    overage: 'Conversation overage',
  };
  return map[type] || type;
}

function LCard({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        background: T.card,
        border: `1px solid ${T.border}`,
        borderRadius: 16,
        boxShadow: T.shadow,
        fontFamily: FONT,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export default function BillingPage() {
  const { tenant, loading: authLoading, logout } = useAuth();
  const [localSubscription, setLocalSubscription] = useState<Subscription | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [chargePage, setChargePage] = useState(1);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const isLocal = mounted && (typeof window !== 'undefined') && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  const headers = useCallback(() => {
    const token = getToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }, []);

  const { data: billingData, isLoading: loading, refetch: load } = useQuery({
    queryKey: ['billing-data'],
    queryFn: async () => {
      const h = headers();
      const [plansRes, subRes, usageRes, chargesRes] = await Promise.all([
        fetch(billingUrl('/billing/plans')),
        fetch(billingUrl('/billing/subscription'), { headers: h }),
        fetch(billingUrl('/billing/usage'), { headers: h }),
        fetch(billingUrl('/billing/charges'), { headers: h }),
      ]);
      const plansJson = await plansRes.json().catch(() => ({}));
      const subJson = await subRes.json().catch(() => ({}));
      const usageJson = await usageRes.json().catch(() => ({}));
      const chargesJson = await chargesRes.json().catch(() => ({}));
      const loadedPlans = Array.isArray(plansJson.plans) && plansJson.plans.length > 0
        ? plansJson.plans
        : FALLBACK_PLANS;
      return {
        plans: loadedPlans as Plan[],
        subscription: (subJson.subscription || null) as Subscription | null,
        usage: (usageJson.usage || null) as Usage | null,
        charges: (Array.isArray(chargesJson.charges) ? chargesJson.charges : []) as Charge[],
      };
    },
    enabled: !authLoading && Boolean(tenant),
  });

  const plans = billingData?.plans || FALLBACK_PLANS;
  const fetchedSubscription = billingData?.subscription || null;
  const subscription = localSubscription || fetchedSubscription;
  const setSubscription = (action: React.SetStateAction<Subscription | null>) => {
    setLocalSubscription(action);
  };
  const usage = billingData?.usage || null;
  const charges = billingData?.charges || [];
  
  const CHARGES_PER_PAGE = 5;
  const totalChargePages = Math.max(1, Math.ceil(charges.length / CHARGES_PER_PAGE));
  const currentCharges = charges.slice((chargePage - 1) * CHARGES_PER_PAGE, chargePage * CHARGES_PER_PAGE);

  const setupPaid = Boolean(
    subscription?.setup_paid_at
    || subscription?.setup_waived
    || charges.some((c) => c.charge_type === 'setup' && String(c.status).toLowerCase() === 'paid'),
  );
  const isActive = subscription?.status === 'active' || subscription?.status === 'trialing';
  const planRank = (code?: string) => (code === 'dominance' ? 2 : code === 'growth' ? 1 : 0);
  const badge = statusLabel(subscription?.status);
  const usagePct = useMemo(() => {
    if (!usage || !usage.limit) return 0;
    return Math.min(100, Math.round((usage.used / usage.limit) * 100));
  }, [usage]);

  const openRazorpayOrder = async (
    orderEndpoint: string,
    body: Record<string, unknown>,
    onSuccess: () => void,
  ) => {
    const res = await fetch(billingUrl(orderEndpoint), {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = typeof data.detail === 'string' ? data.detail : data.message || data.error;
      throw new Error(detail || 'Checkout failed');
    }
    if (data.already_paid) {
      setSubscription((prev) =>
        prev
          ? { ...prev, setup_paid_at: prev.setup_paid_at || new Date().toISOString() }
          : {
              status: 'pending',
              plan_code: 'growth',
              plan_name: 'Growth',
              setup_paid_at: new Date().toISOString(),
              period_start: null,
              period_end: null,
              extra_website_count: 0,
              extra_whatsapp_count: 0,
              conversation_limit: 1000,
              overage_rate_inr: 35,
            },
      );
      setSuccess('Setup fee already paid.');
      onSuccess();
      return;
    }
    if (!window.Razorpay) throw new Error('Razorpay checkout is still loading. Try again.');

    const rzp = new window.Razorpay({
      key: data.razorpay_key,
      amount: (data.amount_inr || 0) * 100,
      currency: 'INR',
      name: 'Frosty',
      description: 'Frosty Agent billing',
      order_id: data.order_id,
      handler: async (response: Record<string, string>) => {
        const verifyPath = orderEndpoint.includes('addons')
          ? '/billing/addons/verify'
          : '/billing/checkout/setup/verify';
        const verifyBody = orderEndpoint.includes('addons')
          ? { ...response, addon_type: body.addon_type }
          : response;
        const verifyRes = await fetch(billingUrl(verifyPath), {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify(verifyBody),
        });
        const verifyJson = await verifyRes.json().catch(() => ({}));
        if (!verifyRes.ok) throw new Error(verifyJson.detail || 'Payment verification failed');
        if (verifyJson.subscription) {
          setSubscription((prev) => ({
            ...(prev || {
              status: 'pending',
              plan_code: 'growth',
              plan_name: 'Growth',
              period_start: null,
              period_end: null,
              extra_website_count: 0,
              extra_whatsapp_count: 0,
              conversation_limit: 1000,
              overage_rate_inr: 35,
            }),
            ...verifyJson.subscription,
            setup_paid_at: verifyJson.subscription.setup_paid_at || new Date().toISOString(),
          }));
        }
        onSuccess();
      },
    });
    rzp.open();
  };

  const paySetup = async () => {
    setBusy('setup');
    setError(null);
    setSuccess(null);
    try {
      await openRazorpayOrder('/billing/checkout/setup', {}, async () => {
        setSuccess('Setup fee paid successfully.');
        await load();
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Setup payment failed');
    } finally {
      setBusy(null);
    }
  };

  const subscribe = async (planCode: string) => {
    setBusy(planCode);
    setError(null);
    setSuccess(null);
    try {
      if (!setupPaid) {
        throw new Error('Pay the one-time setup fee before subscribing.');
      }
      const res = await fetch(billingUrl('/billing/checkout/subscribe'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ plan_code: planCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = typeof data.detail === 'string' ? data.detail : data.message || 'Subscribe failed';
        throw new Error(detail);
      }
      if (data.already_subscribed) {
        if (data.subscription) {
          setSubscription((prev) => ({ ...(prev || {} as Subscription), ...data.subscription }));
        }
        setSuccess(`${data.plan?.name || planCode} is already active.`);
        await load();
        return;
      }
      if (data.subscription_id && window.Razorpay) {
        const rzp = new window.Razorpay({
          key: data.razorpay_key,
          subscription_id: data.subscription_id,
          name: 'Frosty',
          description: `${data.plan?.name || planCode} monthly retainer`,
          handler: async () => {
            const verifyRes = await fetch(billingUrl('/billing/checkout/subscribe/verify'), {
              method: 'POST',
              headers: headers(),
              body: JSON.stringify({ razorpay_subscription_id: data.subscription_id }),
            });
            const verifyJson = await verifyRes.json().catch(() => ({}));
            if (verifyJson.subscription) {
              setSubscription((prev) => ({
                ...(prev || {
                  status: 'active',
                  plan_code: planCode,
                  plan_name: data.plan?.name || planCode,
                  setup_paid_at: new Date().toISOString(),
                  period_start: null,
                  period_end: null,
                  extra_website_count: 0,
                  extra_whatsapp_count: 0,
                  conversation_limit: data.plan?.conversation_limit || 1000,
                  overage_rate_inr: data.plan?.overage_rate_inr || 35,
                }),
                ...verifyJson.subscription,
                status: verifyJson.subscription.status || 'active',
                plan_code: verifyJson.subscription.plan_code || planCode,
              }));
            }
            setSuccess(`${data.plan?.name || planCode} subscription started.`);
            await load();
          },
        });
        rzp.open();
      } else {
        setSuccess('Subscription created. Complete payment if prompted.');
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Subscription failed');
    } finally {
      setBusy(null);
    }
  };

  const buyAddon = async (addonType: 'website' | 'whatsapp') => {
    setBusy(`addon-${addonType}`);
    setError(null);
    setSuccess(null);
    try {
      await openRazorpayOrder('/billing/addons/order', { addon_type: addonType }, async () => {
        setSuccess(`Extra ${addonType === 'website' ? 'Website' : 'WhatsApp'} channel added (+250 conversations).`);
        await load();
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Add-on purchase failed');
    } finally {
      setBusy(null);
    }
  };

  const mockPaySetup = async () => {
    setBusy('setup');
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(billingUrl('/billing/checkout/setup'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Mock setup order creation failed');

      const verifyRes = await fetch(billingUrl('/billing/checkout/setup/verify'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          razorpay_order_id: data.order_id,
          razorpay_payment_id: 'pay_mock_' + Math.random().toString(36).substring(7),
          razorpay_signature: 'mock_signature',
        }),
      });
      const verifyJson = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok) throw new Error(verifyJson.detail || 'Mock setup verification failed');

      if (verifyJson.subscription) {
        setSubscription((prev) => ({
          ...(prev || {
            status: 'pending',
            plan_code: 'growth',
            plan_name: 'Growth',
            period_start: null,
            period_end: null,
            extra_website_count: 0,
            extra_whatsapp_count: 0,
            conversation_limit: 1000,
            overage_rate_inr: 35,
          }),
          ...verifyJson.subscription,
          setup_paid_at: verifyJson.subscription.setup_paid_at || new Date().toISOString(),
        }));
      }
      setSuccess('Setup fee paid successfully (Dev Simulation Mode).');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Mock setup payment failed');
    } finally {
      setBusy(null);
    }
  };

  const mockSubscribe = async (planCode: string) => {
    setBusy(planCode);
    setError(null);
    setSuccess(null);
    try {
      if (!setupPaid) {
        throw new Error('Pay the one-time setup fee before subscribing.');
      }
      const res = await fetch(billingUrl('/billing/checkout/subscribe'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ plan_code: planCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Mock subscription creation failed');

      if (data.already_subscribed) {
        if (data.subscription) {
          setSubscription((prev) => ({ ...(prev || {} as Subscription), ...data.subscription }));
        }
        setSuccess(`${data.plan?.name || planCode} is already active.`);
        await load();
        return;
      }

      const verifyRes = await fetch(billingUrl('/billing/checkout/subscribe/verify'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ razorpay_subscription_id: data.subscription_id }),
      });
      const verifyJson = await verifyRes.json().catch(() => ({}));
      if (verifyJson.subscription) {
        setSubscription((prev) => ({
          ...(prev || {
            status: 'active',
            plan_code: planCode,
            plan_name: data.plan?.name || planCode,
            setup_paid_at: new Date().toISOString(),
            period_start: null,
            period_end: null,
            extra_website_count: 0,
            extra_whatsapp_count: 0,
            conversation_limit: data.plan?.conversation_limit || 1000,
            overage_rate_inr: data.plan?.overage_rate_inr || 35,
          }),
          ...verifyJson.subscription,
          status: verifyJson.subscription.status || 'active',
          plan_code: verifyJson.subscription.plan_code || planCode,
        }));
      }
      setSuccess(`${data.plan?.name || planCode} subscription started (Dev Simulation Mode).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Mock subscription failed');
    } finally {
      setBusy(null);
    }
  };

  const mockBuyAddon = async (addonType: 'website' | 'whatsapp') => {
    setBusy(`addon-${addonType}`);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(billingUrl('/billing/addons/order'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ addon_type: addonType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Mock addon order failed');

      const verifyRes = await fetch(billingUrl('/billing/addons/verify'), {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          razorpay_order_id: data.order_id,
          razorpay_payment_id: 'pay_mock_' + Math.random().toString(36).substring(7),
          razorpay_signature: 'mock_signature',
          addon_type: addonType,
        }),
      });
      const verifyJson = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok) throw new Error(verifyJson.detail || 'Mock addon verification failed');

      setSuccess(`Extra ${addonType === 'website' ? 'Website' : 'WhatsApp'} channel added (Dev Simulation Mode).`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Mock add-on purchase failed');
    } finally {
      setBusy(null);
    }
  };

  if (authLoading || loading) {
    return (
      <DashboardShell title="Billing" tenant={tenant} onLogout={logout}>
        <BillingPageSkeleton />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell title="Billing" tenant={tenant} onLogout={logout}>
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />

      <div style={{ fontFamily: FONT, maxWidth: 1100, margin: '0 auto', padding: '8px 4px 48px', display: 'grid', gap: 20 }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <h1 style={{ margin: 0, fontSize: 28, fontWeight: 700, color: T.text, letterSpacing: '-0.02em' }}>Billing</h1>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: badge.color,
                  background: badge.bg,
                  borderRadius: 999,
                  padding: '4px 10px',
                }}
              >
                {badge.label}
              </span>
            </div>
            <p style={{ margin: 0, color: T.textSec, fontSize: 14, maxWidth: 560 }}>
              Manage your Frosty Agent plan, conversation usage, channel add-ons, and invoices.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              border: `1px solid ${T.border}`,
              background: T.card,
              color: T.text,
              borderRadius: 10,
              padding: '10px 14px',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {(error || success) && (
          <div
            style={{
              borderRadius: 12,
              border: `1px solid ${error ? 'rgba(217,100,100,0.35)' : 'rgba(51,107,85,0.3)'}`,
              background: error ? 'rgba(217,100,100,0.08)' : 'rgba(51,107,85,0.08)',
              color: error ? T.error : T.success,
              padding: '12px 14px',
              fontSize: 13,
              display: 'flex',
              gap: 8,
              alignItems: 'center',
            }}
          >
            {error ? <AlertCircle size={16} /> : <Check size={16} />}
            {error || success}
          </div>
        )}

        {/* Current plan + setup */}
        <div className="billing-grid-2" style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 16 }}>
          <LCard style={{ padding: 22 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: T.textMuted, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  Current plan
                </div>
                <div style={{ fontSize: 22, fontWeight: 700, color: T.text, marginTop: 4 }}>
                  {subscription?.plan_name || 'No plan selected'}
                </div>
              </div>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 12,
                  background: 'rgba(51,107,85,0.1)',
                  color: T.primary,
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <CreditCard size={20} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-[18px]">
              <div style={{ background: T.surface, borderRadius: 12, padding: 12, border: `1px solid ${T.divider}` }}>
                <div style={{ fontSize: 11, color: T.textMuted }}>Billing period</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginTop: 4 }}>
                  {formatDate(subscription?.period_start || usage?.period_start)} → {formatDate(subscription?.period_end || usage?.period_end)}
                </div>
              </div>
              <div style={{ background: T.surface, borderRadius: 12, padding: 12, border: `1px solid ${T.divider}` }}>
                <div style={{ fontSize: 11, color: T.textMuted }}>Conversation pool</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: T.text, marginTop: 4 }}>
                  {(subscription?.conversation_limit || usage?.limit || 0).toLocaleString('en-IN')} / month
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: T.textSec }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Globe size={14} /> Website +{(subscription?.extra_website_count || 0)}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MessageCircle size={14} /> WhatsApp +{(subscription?.extra_whatsapp_count || 0)}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={14} /> Overage {inr(subscription?.overage_rate_inr || 35)}/conv
              </span>
            </div>
          </LCard>

          <LCard style={{ padding: 22, display: `1.5px solid ${setupPaid ? T.border : T.primary}` }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: T.textMuted, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              One-time setup
            </div>
            <div style={{ fontSize: 28, fontWeight: 800, color: T.text, marginTop: 6 }}>{inr(30000)}</div>
            <p style={{ margin: '8px 0 16px', fontSize: 13, color: T.textSec, lineHeight: 1.5 }}>
              Required once before activating Growth or Dominance. Covers onboarding and live dashboard setup.
            </p>
            {setupPaid ? (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: T.success, fontWeight: 600, fontSize: 13 }}>
                <Shield size={16} /> Setup completed
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void paySetup()}
                disabled={busy === 'setup'}
                style={{
                  width: '100%',
                  border: 'none',
                  borderRadius: 12,
                  background: T.primary,
                  color: '#fff',
                  padding: '12px 16px',
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: busy === 'setup' ? 'wait' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  opacity: busy === 'setup' ? 0.7 : 1,
                }}
              >
                {busy === 'setup' ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
                Pay setup fee
              </button>
            )}
            {!setupPaid && isLocal && (
              <button
                type="button"
                onClick={() => void mockPaySetup()}
                disabled={busy === 'setup'}
                style={{
                  width: '100%',
                  border: `1.5px dashed ${T.warning}`,
                  borderRadius: 12,
                  background: 'transparent',
                  color: T.warning,
                  padding: '10px 16px',
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: busy === 'setup' ? 'wait' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  marginTop: 10,
                }}
              >
                {busy === 'setup' ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={14} />}
                Simulate Setup Payment (Dev)
              </button>
            )}
          </LCard>
        </div>

        {/* Usage */}
        <LCard style={{ padding: 22 }}>
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-4">
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>Conversation usage</div>
              <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>
                Website and WhatsApp share one monthly pool. Unlimited messages inside a counted conversation.
              </div>
            </div>
            <div className="text-left sm:text-right">
              <div style={{ fontSize: 22, fontWeight: 800, color: T.text }}>
                {(usage?.used ?? 0).toLocaleString('en-IN')}
                <span style={{ fontSize: 14, fontWeight: 500, color: T.textMuted }}>
                  {' '}/ {(usage?.limit ?? subscription?.conversation_limit ?? 0).toLocaleString('en-IN')}
                </span>
              </div>
              <div style={{ fontSize: 12, color: T.textMuted }}>{usagePct}% used</div>
            </div>
          </div>

          <div style={{ height: 10, borderRadius: 999, background: T.surface, border: `1px solid ${T.divider}`, overflow: 'hidden' }}>
            <div
              style={{
                width: `${usagePct}%`,
                height: '100%',
                background: usagePct >= 100 ? T.warning : T.primary,
                transition: 'width 0.35s ease',
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
            {[
              { label: 'Remaining', value: (usage?.remaining ?? Math.max(0, (usage?.limit || 0) - (usage?.used || 0))).toLocaleString('en-IN') },
              { label: 'Overage conversations', value: (usage?.overage_count ?? 0).toLocaleString('en-IN') },
              { label: 'Est. overage', value: inr(usage?.overage_estimate_inr ?? 0) },
            ].map((item) => (
              <div key={item.label} style={{ background: T.surface, borderRadius: 12, padding: '12px 14px', border: `1px solid ${T.divider}` }}>
                <div style={{ fontSize: 11, color: T.textMuted }}>{item.label}</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: T.text, marginTop: 4 }}>{item.value}</div>
              </div>
            ))}
          </div>
        </LCard>

        {/* Plans */}
        <div>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>Choose a plan</div>
            <div style={{ fontSize: 13, color: T.textSec }}>Both plans include 1 Website + 1 WhatsApp channel.</div>
          </div>
          <div className="billing-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            {plans.map((plan) => {
              const current = isActive && subscription?.plan_code === plan.code;
              const canUpgrade =
                isActive
                && !current
                && planRank(plan.code) > planRank(subscription?.plan_code);
              const ctaLabel = !setupPaid
                ? 'Pay setup first'
                : current
                  ? 'Current plan'
                  : canUpgrade
                    ? `Upgrade to ${plan.name}`
                    : isActive
                      ? plan.name
                      : `Subscribe to ${plan.name}`;
              const ctaDisabled =
                !setupPaid
                || current
                || busy === plan.code
                || (isActive && !canUpgrade);
              const featured = plan.code === 'dominance';
              return (
                <LCard
                  key={plan.code}
                  style={{
                    padding: 24,
                    position: 'relative',
                    border: featured ? `1.5px solid ${T.primary}` : `1px solid ${T.border}`,
                    overflow: 'hidden',
                  }}
                >
                  {featured && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 14,
                        right: 14,
                        background: T.primary,
                        color: '#fff',
                        fontSize: 11,
                        fontWeight: 700,
                        borderRadius: 999,
                        padding: '4px 10px',
                      }}
                    >
                      Recommended
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 10,
                        background: featured ? 'rgba(51,107,85,0.12)' : T.surface,
                        color: T.primary,
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      {featured ? <Sparkles size={18} /> : <Zap size={18} />}
                    </div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: T.text }}>{plan.name}</div>
                  </div>

                  <div style={{ margin: '10px 0 18px' }}>
                    <span style={{ fontSize: 34, fontWeight: 800, color: T.text }}>{inr(plan.monthly_retainer_inr)}</span>
                    <span style={{ fontSize: 13, color: T.textMuted }}>/month</span>
                  </div>

                  <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 20px', display: 'grid', gap: 10 }}>
                    {[
                      `${plan.conversation_limit.toLocaleString('en-IN')} conversations / month`,
                      `${inr(plan.overage_rate_inr)} per extra conversation`,
                      '1 Website + 1 WhatsApp included',
                      plan.includes_analytics ? 'Advanced AI Analytics included' : 'Core analytics dashboard',
                      'Live admin dashboard & handoff',
                    ].map((f) => (
                      <li key={f} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: T.textSec }}>
                        <Check size={16} style={{ color: T.primary, flexShrink: 0, marginTop: 1 }} />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>

                  <button
                    type="button"
                    disabled={ctaDisabled}
                    onClick={() => void subscribe(plan.code)}
                    style={{
                      width: '100%',
                      border: current || (isActive && !canUpgrade) ? `1px solid ${T.border}` : 'none',
                      borderRadius: 12,
                      background: current || (isActive && !canUpgrade) ? T.surface : featured ? T.primary : T.text,
                      color: current || (isActive && !canUpgrade) ? T.textMuted : '#fff',
                      padding: '12px 16px',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: ctaDisabled ? 'default' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      opacity: busy === plan.code ? 0.7 : 1,
                    }}
                  >
                    {busy === plan.code ? <Loader2 size={16} className="animate-spin" /> : null}
                    {ctaLabel}
                  </button>
                  {!ctaDisabled && isLocal && (
                    <button
                      type="button"
                      disabled={busy === plan.code}
                      onClick={() => void mockSubscribe(plan.code)}
                      style={{
                        width: '100%',
                        border: `1.5px dashed ${T.warning}`,
                        borderRadius: 12,
                        background: 'transparent',
                        color: T.warning,
                        padding: '10px 16px',
                        fontWeight: 700,
                        fontSize: 13,
                        cursor: busy === plan.code ? 'wait' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        marginTop: 10,
                      }}
                    >
                      {busy === plan.code ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={14} />}
                      Simulate Subscribe (Dev)
                    </button>
                  )}
                </LCard>
              );
            })}
          </div>
        </div>

        {/* Add-ons */}
        <LCard style={{ padding: 22 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>Channel add-ons</div>
              <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>
                {inr(15000)} each · adds +250 conversations to your monthly limit
              </div>
            </div>
            {!isActive && (
              <div style={{ fontSize: 12, color: T.warning, fontWeight: 600 }}>Requires an active subscription</div>
            )}
          </div>
          <div className="billing-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {[
              { type: 'website' as const, title: 'Additional Website', icon: <Globe size={18} />, count: subscription?.extra_website_count || 0 },
              { type: 'whatsapp' as const, title: 'Additional WhatsApp', icon: <MessageCircle size={18} />, count: subscription?.extra_whatsapp_count || 0 },
            ].map((addon) => (
              <div
                key={addon.type}
                className="flex flex-col sm:flex-row justify-between sm:items-center gap-3"
                style={{
                  border: `1px solid ${T.border}`,
                  borderRadius: 14,
                  padding: 16,
                  background: T.surface,
                }}
              >
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 12,
                      background: T.card,
                      color: T.primary,
                      display: 'grid',
                      placeItems: 'center',
                      border: `1px solid ${T.border}`,
                    }}
                  >
                    {addon.icon}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, color: T.text, fontSize: 14 }}>{addon.title}</div>
                    <div style={{ fontSize: 12, color: T.textMuted }}>Owned: {addon.count}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch' }}>
                  <button
                    type="button"
                    disabled={!isActive || busy === `addon-${addon.type}`}
                    onClick={() => void buyAddon(addon.type)}
                    style={{
                      border: 'none',
                      borderRadius: 10,
                      background: isActive ? T.primary : T.border,
                      color: isActive ? '#fff' : T.textMuted,
                      padding: '10px 12px',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: isActive ? 'pointer' : 'not-allowed',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {busy === `addon-${addon.type}` ? '…' : `Add ${inr(15000)}`}
                  </button>
                  {isActive && isLocal && (
                    <button
                      type="button"
                      disabled={busy === `addon-${addon.type}`}
                      onClick={() => void mockBuyAddon(addon.type)}
                      style={{
                        border: `1.5px dashed ${T.warning}`,
                        borderRadius: 10,
                        background: 'transparent',
                        color: T.warning,
                        padding: '8px 12px',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {busy === `addon-${addon.type}` ? '…' : `Simulate (Dev)`}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </LCard>

        {/* Charge history */}
        <LCard style={{ padding: 22 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Receipt size={18} style={{ color: T.primary }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: T.text }}>Invoice & charge history</div>
          </div>

          {charges.length === 0 ? (
            <div
              style={{
                border: `1px dashed ${T.border}`,
                borderRadius: 12,
                padding: '28px 16px',
                textAlign: 'center',
                color: T.textMuted,
                fontSize: 13,
              }}
            >
              No charges yet. Setup fee and retainer payments will appear here.
            </div>
          ) : (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: T.textMuted, borderBottom: `1px solid ${T.divider}` }}>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Date</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Description</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Amount</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentCharges.map((c) => {
                      const st = statusLabel(c.status === 'paid' ? 'active' : c.status);
                      return (
                        <tr key={c.id} style={{ borderBottom: `1px solid ${T.divider}` }}>
                          <td style={{ padding: '12px 8px', color: T.textSec }}>{formatDate(c.paid_at || c.created_at)}</td>
                          <td style={{ padding: '12px 8px', color: T.text, fontWeight: 600 }}>{chargeTypeLabel(c.charge_type)}</td>
                          <td style={{ padding: '12px 8px', color: T.text }}>{inr(c.amount_inr)}</td>
                          <td style={{ padding: '12px 8px' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                borderRadius: 999,
                                padding: '3px 9px',
                                fontSize: 11,
                                fontWeight: 700,
                                color: st.color,
                                background: st.bg,
                                textTransform: 'capitalize',
                              }}
                            >
                              {c.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              
              {/* Pagination Controls */}
              {totalChargePages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, paddingTop: 16, borderTop: `1px solid ${T.divider}` }}>
                  <div style={{ fontSize: 12, color: T.textMuted }}>
                    Showing {(chargePage - 1) * CHARGES_PER_PAGE + 1} to {Math.min(chargePage * CHARGES_PER_PAGE, charges.length)} of {charges.length} entries
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      disabled={chargePage === 1}
                      onClick={() => setChargePage(p => Math.max(1, p - 1))}
                      style={{
                        padding: '6px 12px',
                        fontSize: 12,
                        fontWeight: 600,
                        borderRadius: 8,
                        border: `1px solid ${T.border}`,
                        background: chargePage === 1 ? T.surface : T.card,
                        color: chargePage === 1 ? T.textMuted : T.text,
                        cursor: chargePage === 1 ? 'not-allowed' : 'pointer',
                        transition: 'all 0.2s'
                      }}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={chargePage === totalChargePages}
                      onClick={() => setChargePage(p => Math.min(totalChargePages, p + 1))}
                      style={{
                        padding: '6px 12px',
                        fontSize: 12,
                        fontWeight: 600,
                        borderRadius: 8,
                        border: `1px solid ${T.border}`,
                        background: chargePage === totalChargePages ? T.surface : T.card,
                        color: chargePage === totalChargePages ? T.textMuted : T.text,
                        cursor: chargePage === totalChargePages ? 'not-allowed' : 'pointer',
                        transition: 'all 0.2s'
                      }}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </LCard>

        {/* Help */}
        <LCard style={{ padding: 20, background: T.surface }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: T.text, marginBottom: 6 }}>How billing works</div>
          <div style={{ fontSize: 13, color: T.textSec, lineHeight: 1.6 }}>
            1 conversation = 1 full chat session (unlimited messages). Website and WhatsApp count toward the same monthly limit.
            After the limit, soft overage continues at your plan rate. New conversations are blocked only if the subscription is past due or suspended.
          </div>
        </LCard>
      </div>

      <style>{`
        @media (max-width: 900px) {
          .billing-grid-2 { grid-template-columns: 1fr !important; }
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        .animate-spin { animation: spin 0.8s linear infinite; }
      `}</style>
    </DashboardShell>
  );
}
