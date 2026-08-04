"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckCheck,
  Copy,
  Link2,
  Loader2,
  Lock,
  Plus,
  ArrowRight,
  Rocket,
} from "lucide-react";
import WebsiteBotDashboard from "@/components/WebsiteBotDashboard";
import { API, DashboardShell, LoadingScreen, getToken, useAuth } from "../../_shared";

type UnifiedConnectType = "existing" | "fresh";

type UnifiedStatus = {
  started?: boolean;
  tenant_id?: string;
  whatsapp_connect_type?: UnifiedConnectType;
  credentials_imported?: boolean;
  kb_merge_status?: "in_progress" | "completed" | "failed" | string;
  kb_chunks_merged?: number;
  completed?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

type StepKey = "connect" | "import_kb" | "bot_config" | "billing" | "activate";

type FeatureRecord = {
  feature?: string;
  allocated_credits?: number;
  is_enabled?: boolean;
};

const STEPS: Array<{ key: StepKey; label: string }> = [
  { key: "connect", label: "Connect WhatsApp" },
  { key: "import_kb", label: "Import KB" },
  { key: "bot_config", label: "Bot Config" },
  { key: "billing", label: "Billing" },
  { key: "activate", label: "Activate" },
];

function getCurrentStep(args: {
  connectType: UnifiedConnectType | null;
  kbStatus: UnifiedStatus["kb_merge_status"];
  botConfigDone: boolean;
  billingDone: boolean;
  activated: boolean;
}): StepKey {
  if (!args.connectType) return "connect";

  if (args.connectType === "existing" && args.kbStatus !== "completed") {
    return "import_kb";
  }

  if (!args.botConfigDone) return "bot_config";
  if (!args.billingDone) return "billing";
  if (!args.activated) return "activate";
  return "activate";
}

function UnifiedOnboardingContent() {
  const { tenant, loading, logout, refreshTenant } = useAuth();
  const router = useRouter();

  const tenantLike = tenant as unknown as { id?: string; tenant_id?: string; credits_remaining?: number };
  const tenantId = tenantLike?.tenant_id ?? tenantLike?.id ?? "";

  const [statusLoading, setStatusLoading] = useState(true);
  const [activeStep, setActiveStep] = useState<StepKey>("connect");
  const [connectType, setConnectType] = useState<UnifiedConnectType | null>(null);
  const [unifiedStatus, setUnifiedStatus] = useState<UnifiedStatus | null>(null);

  const [mainBalance, setMainBalance] = useState(0);
  const [allocatedCredits, setAllocatedCredits] = useState(0);

  const [connectBusy, setConnectBusy] = useState<UnifiedConnectType | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [activateBusy, setActivateBusy] = useState(false);

  const [botConfigDone, setBotConfigDone] = useState(false);
  const [billingDone, setBillingDone] = useState(false);
  const [activated, setActivated] = useState(false);

  const [apiKey, setApiKey] = useState("");
  const [copied, setCopied] = useState(false);

  const [successNotice, setSuccessNotice] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const pollingRef = useRef<number | null>(null);

  const fetchUnifiedStatus = useCallback(async (): Promise<UnifiedStatus | null> => {
    const token = getToken();
    if (!token) return null;

    try {
      const res = await fetch(`${API}/onboarding/unified/status`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      if (!res.ok) {
        throw new Error(`Unified status failed (${res.status})`);
      }

      const data = (await res.json()) as UnifiedStatus;
      setUnifiedStatus(data);

      if (data?.started) {
        const dbConnectType = (data.whatsapp_connect_type as UnifiedConnectType | undefined) || null;
        if (dbConnectType) {
          setConnectType(dbConnectType);
        }
        if (data.completed) {
          setActivated(true);
        }
      }

      return data;
    } catch (err) {
      console.error("Failed to fetch unified status", err);
      return null;
    }
  }, []);

  const fetchFeatureBalances = useCallback(async () => {
    const token = getToken();
    if (!token || !tenantId) return;

    try {
      const res = await fetch(`${API}/tenant/features`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      const features: FeatureRecord[] = Array.isArray(data?.features) ? data.features : [];

      const feature = features.find((f) => f.feature === "unified_bot") || features.find((f) => f.feature === "website_bot");
      setMainBalance(Number(data?.balance ?? tenantLike?.credits_remaining ?? 0));
      setAllocatedCredits(Number(feature?.allocated_credits ?? 0));
    } catch (err) {
      console.error("Failed to fetch unified feature balances", err);
    }
  }, [tenantId, tenantLike?.credits_remaining]);

  const fetchApiKey = useCallback(async () => {
    const token = getToken();
    if (!token) return;

    try {
      const res = await fetch(`${API}/auth/me`, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      if (!res.ok) return;
      const body = await res.json();
      const key = String(body?.tenant?.api_key || body?.api_key || "");
      setApiKey(key);
    } catch (err) {
      console.error("Failed to fetch API key", err);
    }
  }, []);

  const stopPolling = useCallback(() => {
    if (pollingRef.current !== null) {
      window.clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  const startMergePolling = useCallback(() => {
    stopPolling();
    pollingRef.current = window.setInterval(async () => {
      const latest = await fetchUnifiedStatus();
      const status = latest?.kb_merge_status;
      if (status === "completed") {
        stopPolling();
        setMergeBusy(false);
        setSuccessNotice(`✅ ${latest?.kb_chunks_merged ?? 0} chunks imported`);
        setActiveStep("bot_config");
      } else if (status === "failed") {
        stopPolling();
        setMergeBusy(false);
        setError("Knowledge base import failed. Please retry.");
      }
    }, 2000);
  }, [fetchUnifiedStatus, stopPolling]);

  useEffect(() => {
    if (loading) return;

    const init = async () => {
      setStatusLoading(true);
      const data = await fetchUnifiedStatus();
      await fetchFeatureBalances();

      const dbConnectType = (data?.whatsapp_connect_type as UnifiedConnectType | undefined) || null;
      const step = getCurrentStep({
        connectType: dbConnectType,
        kbStatus: data?.kb_merge_status,
        botConfigDone,
        billingDone,
        activated: Boolean(data?.completed),
      });
      setActiveStep(step);
      setStatusLoading(false);
    };

    void init();
  }, [activated, billingDone, botConfigDone, fetchFeatureBalances, fetchUnifiedStatus, loading]);

  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!successNotice) return;
    const t = window.setTimeout(() => setSuccessNotice(""), 3000);
    return () => window.clearTimeout(t);
  }, [successNotice]);

  useEffect(() => {
    const status = unifiedStatus?.kb_merge_status;
    if (status === "in_progress" && connectType === "existing") {
      setMergeBusy(true);
      startMergePolling();
    }
  }, [connectType, startMergePolling, unifiedStatus?.kb_merge_status]);

  useEffect(() => {
    if (!activated) return;
    void fetchApiKey();
  }, [activated, fetchApiKey]);

  const completion = useMemo(() => {
    const connectDone = Boolean(connectType);
    const importDone = connectType === "fresh" || unifiedStatus?.kb_merge_status === "completed";

    return {
      connect: connectDone,
      import_kb: importDone,
      bot_config: botConfigDone,
      billing: billingDone,
      activate: activated || Boolean(unifiedStatus?.completed),
    } as Record<StepKey, boolean>;
  }, [activated, billingDone, botConfigDone, connectType, unifiedStatus?.completed, unifiedStatus?.kb_merge_status]);

  const currentStep = getCurrentStep({
    connectType,
    kbStatus: unifiedStatus?.kb_merge_status,
    botConfigDone,
    billingDone,
    activated: completion.activate,
  });
  const currentIndex = STEPS.findIndex((step) => step.key === currentStep);

  const lockedMessageFor = useCallback(
    (step: StepKey): string => {
      const idx = STEPS.findIndex((s) => s.key === step);
      if (idx <= currentIndex) return "";
      const previous = STEPS[idx - 1];
      return previous ? `Complete ${previous.label} first` : "Complete previous step first";
    },
    [currentIndex]
  );

  const handleStepClick = useCallback(
    (step: StepKey) => {
      const msg = lockedMessageFor(step);
      if (msg) {
        setToast(msg);
        return;
      }
      setActiveStep(step);
      setError("");
    },
    [lockedMessageFor]
  );

  const connectWhatsapp = useCallback(
    async (type: UnifiedConnectType) => {
      const token = getToken();
      if (!token) return;

      setConnectBusy(type);
      setError("");
      setSuccessNotice("");

      try {
        const res = await fetch(`${API}/onboarding/unified/connect-whatsapp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          credentials: "include",
          body: JSON.stringify({ connect_type: type }),
        });

        const body = await res.json().catch(() => ({} as any));

        if (!res.ok) {
          if (res.status === 404 && body?.error === "no_whatsapp_credentials_found") {
            setError("No existing WhatsApp agent found. Please choose fresh setup.");
            return;
          }
          throw new Error(body?.error || `Connect failed (${res.status})`);
        }

        setConnectType(type);
        await fetchUnifiedStatus();

        if (type === "existing") {
          const phone = String(body?.phone_number || "").trim();
          setSuccessNotice(`✅ Found your WhatsApp: ${phone || "connected"}`);
          setActiveStep("import_kb");
          return;
        }

        setSuccessNotice("WhatsApp setup will be completed once Meta approves your app");
        setActiveStep("bot_config");
      } catch (err) {
        console.error("Failed to connect WhatsApp type", err);
        setError("Could not connect WhatsApp. Please try again.");
      } finally {
        setConnectBusy(null);
      }
    },
    [fetchUnifiedStatus]
  );

  const startKbMerge = useCallback(async () => {
    const token = getToken();
    if (!token) return;

    setError("");
    setMergeBusy(true);

    try {
      const res = await fetch(`${API}/onboarding/unified/merge-kb`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) {
        if (body?.error === "not_applicable") {
          setError("Knowledge import is not required for this setup.");
          setMergeBusy(false);
          return;
        }
        throw new Error(body?.error || `Merge failed (${res.status})`);
      }

      await fetchUnifiedStatus();
      startMergePolling();
    } catch (err) {
      console.error("Failed to start KB merge", err);
      setMergeBusy(false);
      setError("Could not start knowledge import. Please retry.");
    }
  }, [fetchUnifiedStatus, startMergePolling]);

  const activateUnified = useCallback(async () => {
    const token = getToken();
    if (!token) return;

    setActivateBusy(true);
    setError("");

    try {
      const res = await fetch(`${API}/onboarding/unified/activate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) {
        throw new Error(body?.error || `Activation failed (${res.status})`);
      }

      setActivated(true);
      setSuccessNotice("🎉 Your unified bot is ready!");
      await fetchUnifiedStatus();
      await fetchApiKey();
      await refreshTenant();
    } catch (err) {
      console.error("Failed to activate unified bot", err);
      setError("Could not activate unified bot. Please complete all required steps.");
    } finally {
      setActivateBusy(false);
    }
  }, [fetchApiKey, fetchUnifiedStatus, refreshTenant]);

  const copyApiKey = useCallback(async () => {
    if (!apiKey) return;
    await navigator.clipboard.writeText(apiKey);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1700);
  }, [apiKey]);

  const handleGoToDashboard = useCallback(() => {
    // After unified bot setup, go directly to the unified/combined bot dashboard
    router.push("/dashboard/combined");
  }, [router]);

  if (loading || statusLoading) {
    return (
      <DashboardShell tenant={null} onLogout={logout}>
        <LoadingScreen />
      </DashboardShell>
    );
  }

  if (!tenant) {
    return (
      <DashboardShell tenant={null} onLogout={logout}>
        <LoadingScreen />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell
      tenant={tenant}
      onLogout={logout}
      title="Unified Onboarding"
      subtitle="Connect WhatsApp, bring your knowledge, and launch your unified bot."
    >
      <div style={{ maxWidth: 1120, margin: "0 auto", display: "flex", flexDirection: "column", gap: 18 }}>
        {toast && (
          <div
            style={{
              position: "fixed",
              top: 18,
              right: 18,
              zIndex: 130,
              borderRadius: 12,
              border: "1px solid rgba(var(--blue-rgb),0.35)",
              background: "rgba(var(--blue-rgb),0.12)",
              color: "var(--foreground)",
              padding: "10px 12px",
              fontSize: 13,
              fontWeight: 700 }}
          >
            {toast}
          </div>
        )}

        {error && (
          <div
            style={{
              borderRadius: 12,
              border: "1px solid rgba(239,68,68,0.28)",
              background: "rgba(239,68,68,0.08)",
              color: "#ef4444",
              padding: "10px 12px",
              fontSize: 13,
              fontWeight: 700 }}
          >
            {error}
          </div>
        )}

        {successNotice && (
          <div
            style={{
              borderRadius: 12,
              border: "1px solid rgba(34,197,94,0.3)",
              background: "rgba(34,197,94,0.08)",
              color: "#22c55e",
              padding: "10px 12px",
              fontSize: 13,
              fontWeight: 700 }}
          >
            {successNotice}
          </div>
        )}

        <div
          style={{
            borderRadius: 16,
            border: "1px solid var(--panel-border)",
            background: "var(--panel-bg)",
            padding: "14px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 12 }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
              gap: 10 }}
          >
            {STEPS.map((step, idx) => {
              const isCurrent = activeStep === step.key;
              const isCompleted = completion[step.key];
              const isLocked = !isCompleted && idx > currentIndex;

              return (
                <button
                  key={step.key}
                  onClick={() => handleStepClick(step.key)}
                  style={{
                    borderRadius: 12,
                    border: isCurrent
                      ? "1px solid var(--blue-accent)"
                      : isCompleted
                        ? "1px solid rgba(34,197,94,0.45)"
                        : "1px solid var(--border-strong)",
                    background: isCompleted
                      ? "rgba(34,197,94,0.12)"
                      : isCurrent
                        ? "rgba(var(--blue-rgb),0.12)"
                        : "var(--input-bg)",
                    color: isLocked ? "var(--text-muted)" : "var(--foreground)",
                    minHeight: 60,
                    padding: "10px 12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    transition: "all 0.15s ease" }}
                  title={isLocked ? lockedMessageFor(step.key) : step.label}
                >
                  <span style={{ fontSize: 12, fontWeight: 700, textAlign: "left" }}>{step.label}</span>
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      border: "1px solid var(--border-strong)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: isCompleted ? "rgba(34,197,94,0.2)" : "transparent",
                      color: isCompleted ? "#22c55e" : isCurrent ? "var(--blue-accent)" : "var(--text-muted)",
                      flexShrink: 0 }}
                  >
                    {isCompleted ? <Check size={14} /> : isLocked ? <Lock size={12} /> : idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {activeStep === "connect" && (
          <div
            style={{
              borderRadius: 16,
              border: "1px solid var(--panel-border)",
              background: "var(--panel-bg)",
              padding: 20,
              display: "flex",
              flexDirection: "column",
              gap: 16 }}
          >
            <div>
              <h3 style={{ margin: 0, color: "var(--foreground)", fontSize: 22, fontWeight: 800 }}>
                Connect WhatsApp
              </h3>
              <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
                Choose how you want to connect your WhatsApp channel.
              </p>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                gap: 14 }}
            >
              <button
                disabled={connectBusy !== null}
                onClick={() => {
                  void connectWhatsapp("existing");
                }}
                style={{
                  borderRadius: 14,
                  border: "1px solid var(--border-strong)",
                  background: "var(--input-bg)",
                  padding: 16,
                  textAlign: "left",
                  cursor: connectBusy ? "not-allowed" : "pointer",
                  opacity: connectBusy === "fresh" ? 0.7 : 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10 }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      background: "var(--panel-bg)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center" }}
                  >
                    {connectBusy === "existing" ? <Loader2 size={17} className="animate-spin" /> : <Link2 size={17} />}
                  </span>
                </div>
                <div>
                  <h4 style={{ margin: 0, color: "var(--foreground)", fontSize: 16, fontWeight: 800 }}>
                    Use my existing WhatsApp Agent
                  </h4>
                  <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
                    We&apos;ll automatically import your credentials and knowledge base
                  </p>
                </div>
              </button>

              <button
                disabled={connectBusy !== null}
                onClick={() => {
                  void connectWhatsapp("fresh");
                }}
                style={{
                  borderRadius: 14,
                  border: "1px solid var(--border-strong)",
                  background: "var(--input-bg)",
                  padding: 16,
                  textAlign: "left",
                  cursor: connectBusy ? "not-allowed" : "pointer",
                  opacity: connectBusy === "existing" ? 0.7 : 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10 }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      background: "var(--panel-bg)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center" }}
                  >
                    {connectBusy === "fresh" ? <Loader2 size={17} className="animate-spin" /> : <Plus size={17} />}
                  </span>
                  <span
                    style={{
                      borderRadius: 999,
                      border: "1px solid rgba(245,158,11,0.45)",
                      background: "rgba(245,158,11,0.14)",
                      color: "#f59e0b",
                      fontSize: 11,
                      fontWeight: 800,
                      padding: "4px 8px" }}
                  >
                    Requires Meta approval
                  </span>
                </div>
                <div>
                  <h4 style={{ margin: 0, color: "var(--foreground)", fontSize: 16, fontWeight: 800 }}>
                    Set up fresh WhatsApp
                  </h4>
                  <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
                    Connect a new WhatsApp number to Meta
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {activeStep === "import_kb" && (
          <div
            style={{
              borderRadius: 16,
              border: "1px solid var(--panel-border)",
              background: "var(--panel-bg)",
              padding: 22,
              display: "flex",
              flexDirection: "column",
              gap: 14 }}
          >
            <h3 style={{ margin: 0, color: "var(--foreground)", fontSize: 22, fontWeight: 800 }}>
              Import Knowledge Base
            </h3>

            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>
              We found your WhatsApp agent&apos;s knowledge base. Import it into your unified bot?
            </p>

            {connectType === "fresh" ? (
              <div
                style={{
                  borderRadius: 12,
                  border: "1px solid rgba(var(--blue-rgb),0.28)",
                  background: "rgba(var(--blue-rgb),0.08)",
                  color: "var(--foreground)",
                  padding: "10px 12px",
                  fontSize: 13,
                  fontWeight: 700 }}
              >
                KB import is skipped for fresh setup.
              </div>
            ) : (
              <>
                <div
                  style={{
                    borderRadius: 12,
                    border: "1px solid var(--border-strong)",
                    background: "var(--input-bg)",
                    padding: "12px 14px",
                    color: "var(--foreground)",
                    fontSize: 13,
                    fontWeight: 700 }}
                >
                  {mergeBusy
                    ? `Importing... ${unifiedStatus?.kb_chunks_merged ?? 0} chunks merged`
                    : `Chunks merged so far: ${unifiedStatus?.kb_chunks_merged ?? 0}`}
                </div>

                <div>
                  <button
                    onClick={() => {
                      void startKbMerge();
                    }}
                    disabled={mergeBusy || unifiedStatus?.kb_merge_status === "completed"}
                    style={{
                      borderRadius: 12,
                      border: "1px solid var(--blue-accent)",
                      background: "rgba(var(--blue-rgb),0.14)",
                      color: "var(--foreground)",
                      padding: "11px 14px",
                      fontSize: 14,
                      fontWeight: 800,
                      cursor: mergeBusy || unifiedStatus?.kb_merge_status === "completed" ? "not-allowed" : "pointer",
                      opacity: mergeBusy || unifiedStatus?.kb_merge_status === "completed" ? 0.65 : 1,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8 }}
                  >
                    {mergeBusy ? <Loader2 size={15} className="animate-spin" /> : null}
                    Import Knowledge Base
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {activeStep === "bot_config" && (
          <WebsiteBotDashboard
            tenantId={tenantId}
            allocatedCredits={allocatedCredits}
            mainBalance={mainBalance}
            embeddedSettingsTab="config"
            onBotConfigSaved={async () => {
              setBotConfigDone(true);
              setActiveStep("billing");
            }}
          />
        )}

        {activeStep === "billing" && (
          <WebsiteBotDashboard
            tenantId={tenantId}
            allocatedCredits={allocatedCredits}
            mainBalance={mainBalance}
            embeddedSettingsTab="credits"
            refreshBalances={() => {
              void fetchFeatureBalances();
            }}
            onCreditsSuccess={async () => {
              setBillingDone(true);
              setActiveStep("activate");
            }}
          />
        )}

        {activeStep === "activate" && (
          <div
            style={{
              borderRadius: 16,
              border: "1px solid var(--panel-border)",
              background: "var(--panel-bg)",
              padding: 22,
              display: "flex",
              flexDirection: "column",
              gap: 16 }}
          >
            <div>
              <h3 style={{ margin: 0, color: "var(--foreground)", fontSize: 22, fontWeight: 800 }}>
                Activate & Get API Key
              </h3>
              <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 13 }}>
                Finalize your setup and enable the unified website + WhatsApp agent.
              </p>
            </div>

            {!completion.activate ? (
              <div>
                <button
                  onClick={() => {
                    void activateUnified();
                  }}
                  disabled={activateBusy}
                  style={{
                    borderRadius: 12,
                    border: "1px solid rgba(34,197,94,0.4)",
                    background: "rgba(34,197,94,0.14)",
                    color: "var(--foreground)",
                    padding: "11px 14px",
                    fontSize: 14,
                    fontWeight: 800,
                    cursor: activateBusy ? "not-allowed" : "pointer",
                    opacity: activateBusy ? 0.75 : 1,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8 }}
                >
                  {activateBusy ? <Loader2 size={15} className="animate-spin" /> : <Rocket size={15} />}
                  Activate Unified Bot
                </button>
              </div>
            ) : (
              <>
                <div
                  style={{
                    borderRadius: 12,
                    border: "1px solid rgba(34,197,94,0.35)",
                    background: "rgba(34,197,94,0.08)",
                    color: "#22c55e",
                    padding: "10px 12px",
                    fontSize: 13,
                    fontWeight: 800 }}
                >
                  🎉 Your unified bot is ready!
                </div>

                <div
                  style={{
                    borderRadius: 12,
                    border: "1px solid var(--border-strong)",
                    background: "var(--input-bg)",
                    padding: "12px 14px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap" }}
                >
                  <code style={{ fontSize: 13, color: "var(--foreground)", wordBreak: "break-all" }}>
                    {apiKey || "API key not available"}
                  </code>
                  <button
                    onClick={copyApiKey}
                    disabled={!apiKey}
                    style={{
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      background: "var(--panel-bg)",
                      color: "var(--foreground)",
                      padding: "8px 10px",
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: apiKey ? "pointer" : "not-allowed",
                      opacity: apiKey ? 1 : 0.55,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6 }}
                  >
                    {copied ? <CheckCheck size={14} /> : <Copy size={14} />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>

                <div>
                  <button
                    onClick={handleGoToDashboard}
                    style={{
                      borderRadius: 12,
                      border: "1px solid var(--blue-accent)",
                      background: "rgba(var(--blue-rgb),0.14)",
                      color: "var(--foreground)",
                      padding: "11px 14px",
                      fontSize: 14,
                      fontWeight: 800,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8 }}
                  >
                    Go to Dashboard
                    <ArrowRight size={15} />
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}

export default function UnifiedOnboardingPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <UnifiedOnboardingContent />
    </Suspense>
  );
}
