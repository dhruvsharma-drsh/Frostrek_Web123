"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Check, CheckCheck, Copy, KeyRound, Lock } from "lucide-react";
import WebsiteBotDashboard from "@/components/WebsiteBotDashboard";
import { DashboardShell, LoadingScreen, API, getToken, useAuth } from "../_shared";

type StepKey = "bot_config" | "knowledge_base" | "billing" | "api_key";
type ServiceType = "website_bot" | "website_whatsapp_bot";

type OnboardingStatus = {
  onboarding_started?: boolean;
  service?: ServiceType;
  step_bot_config?: boolean;
  step_knowledge_base?: boolean;
  step_billing?: boolean;
  step_api_key_unlocked?: boolean;
  onboarding_completed?: boolean;
};

type FeatureRecord = {
  feature?: string;
  allocated_credits?: number;
  is_enabled?: boolean;
};

const STEP_ORDER: Array<{ key: StepKey; label: string }> = [
  { key: "bot_config", label: "Bot Config" },
  { key: "knowledge_base", label: "Knowledge Base" },
  { key: "billing", label: "Billing" },
  { key: "api_key", label: "Get API Key" },
];

function getCurrentStep(status: OnboardingStatus | null): StepKey {
  if (!status) return "bot_config";
  if (!status.step_bot_config) return "bot_config";
  if (!status.step_knowledge_base) return "knowledge_base";
  if (!status.step_billing) return "billing";
  return "api_key";
}

function DashboardOnboardingContent() {
  const { tenant, loading, logout, refreshTenant } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const tenantLike = tenant as unknown as { id?: string; tenant_id?: string; credits_remaining?: number };
  const tenantId = tenantLike?.tenant_id ?? tenantLike?.id ?? "";

  const requestedService = (searchParams.get("service") as ServiceType | null) || "website_bot";
  const requestedStep = searchParams.get("step") as StepKey | null;

  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [activeStep, setActiveStep] = useState<StepKey>("bot_config");
  const [mainBalance, setMainBalance] = useState(0);
  const [allocatedCredits, setAllocatedCredits] = useState(0);
  const [apiKey, setApiKey] = useState("");
  const [apiKeyLoading, setApiKeyLoading] = useState(false);
  const [stepUpdating, setStepUpdating] = useState<StepKey | null>(null);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);

  const service = (status?.service || requestedService) as ServiceType;
  const successSeenKey = tenantId ? `frosty_onboarding_success_seen_${tenantId}` : "";

  const fetchFeatureBalances = useCallback(async () => {
    const token = getToken();
    if (!token || !tenantId) return;

    try {
      const res = await fetch(`${API}/tenant/features`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      const features: FeatureRecord[] = Array.isArray(data?.features) ? data.features : [];

      const preferredFeature = service === "website_whatsapp_bot" ? "unified_bot" : "website_bot";
      const fallbackFeature = service === "website_whatsapp_bot" ? "website_bot" : "unified_bot";

      const feature =
        features.find((f) => f.feature === preferredFeature) ||
        features.find((f) => f.feature === fallbackFeature);

      setMainBalance(Number(data?.balance ?? tenantLike?.credits_remaining ?? 0));
      setAllocatedCredits(Number(feature?.allocated_credits ?? 0));
    } catch (err) {
      console.error("Failed to fetch feature balances", err);
    }
  }, [service, tenantId, tenantLike?.credits_remaining]);

  const fetchStatus = useCallback(async (): Promise<OnboardingStatus | null> => {
    const token = getToken();
    if (!token) {
      setStatusLoading(false);
      return null;
    }

    try {
      const res = await fetch(`${API}/onboarding/status`, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      if (!res.ok) {
        throw new Error(`Status request failed (${res.status})`);
      }

      const data = (await res.json()) as OnboardingStatus;
      setStatus(data);

      const current = getCurrentStep(data);
      const target = requestedStep && STEP_ORDER.some((s) => s.key === requestedStep) ? requestedStep : current;

      setActiveStep((prev) => {
        const prevIndex = STEP_ORDER.findIndex((s) => s.key === prev);
        const currentIndex = STEP_ORDER.findIndex((s) => s.key === current);
        const targetIndex = STEP_ORDER.findIndex((s) => s.key === target);

        if (prevIndex >= 0 && prevIndex <= currentIndex) {
          return prev;
        }
        if (targetIndex >= 0 && targetIndex <= currentIndex) {
          return target;
        }
        return current;
      });

      return data;
    } catch (err) {
      console.error("Failed to fetch onboarding status", err);
      setError("Could not load onboarding status. Please refresh.");
      return null;
    } finally {
      setStatusLoading(false);
    }
  }, [requestedStep]);

  useEffect(() => {
    if (loading) return;
    void fetchStatus();
  }, [fetchStatus, loading]);

  useEffect(() => {
    if (!tenantId) return;
    void fetchFeatureBalances();
  }, [fetchFeatureBalances, tenantId]);

  const fetchApiKey = useCallback(async () => {
    const token = getToken();
    if (!token) return;

    setApiKeyLoading(true);
    try {
      const res = await fetch(`${API}/onboarding/api-key`, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `API key request failed (${res.status})`);
      }

      const body = await res.json();
      setApiKey(String(body?.api_key || ""));
    } catch (err) {
      console.error("Failed to fetch onboarding API key", err);
      setError("API key is still locked. Complete previous steps first.");
    } finally {
      setApiKeyLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeStep !== "api_key") return;
    if (!status?.step_api_key_unlocked) return;
    void fetchApiKey();
  }, [activeStep, fetchApiKey, status?.step_api_key_unlocked]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 2400);
    return () => clearTimeout(timer);
  }, [toast]);

  const completion = useMemo(
    () => ({
      bot_config: Boolean(status?.step_bot_config),
      knowledge_base: Boolean(status?.step_knowledge_base),
      billing: Boolean(status?.step_billing),
      api_key: Boolean(status?.step_api_key_unlocked),
    }),
    [status]
  );

  const currentStep = getCurrentStep(status);
  const currentIndex = STEP_ORDER.findIndex((s) => s.key === currentStep);

  const lockMessageFor = useCallback(
    (step: StepKey): string => {
      const stepIndex = STEP_ORDER.findIndex((s) => s.key === step);
      if (stepIndex <= currentIndex) return "";
      const previous = STEP_ORDER[stepIndex - 1];
      return previous ? `Complete ${previous.label} first` : "Complete previous step first";
    },
    [currentIndex]
  );

  const completeStep = useCallback(
    async (step: Extract<StepKey, "bot_config" | "knowledge_base" | "billing">) => {
      const token = getToken();
      if (!token) return;

      setStepUpdating(step);
      setError("");

      try {
        const res = await fetch(`${API}/onboarding/complete-step`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          credentials: "include",
          body: JSON.stringify({ step }),
        });

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (body?.required_step) {
            const previous = STEP_ORDER.find((s) => s.key === body.required_step)?.label || "previous step";
            setToast(`Complete ${previous} first`);
            return;
          }
          throw new Error(body?.error || `Step completion failed (${res.status})`);
        }

        const latestStatus = await fetchStatus();
        await fetchFeatureBalances();
        await refreshTenant();

        const next = getCurrentStep(latestStatus);
        setActiveStep(next);
      } catch (err) {
        console.error("Failed to complete onboarding step", err);
        setError("Could not update onboarding progress. Please try again.");
      } finally {
        setStepUpdating(null);
      }
    },
    [fetchFeatureBalances, fetchStatus, refreshTenant]
  );

  const handleStepClick = useCallback(
    (step: StepKey) => {
      const message = lockMessageFor(step);
      if (message) {
        setToast(message);
        return;
      }
      setActiveStep(step);
      setError("");
    },
    [lockMessageFor]
  );

  const handleCopyApiKey = useCallback(async () => {
    if (!apiKey) return;
    await navigator.clipboard.writeText(apiKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [apiKey]);

  const handleFinishFlow = useCallback(async () => {
    if (!completion.billing) {
      await completeStep("billing");
    }
    setShowSuccess(true);
  }, [completeStep, completion.billing]);

  const handleGoToDashboard = useCallback(() => {
    if (successSeenKey) {
      localStorage.setItem(successSeenKey, "1");
    }
    // Redirect to the bot the user actually set up, not generic home
    if (service === "website_whatsapp_bot") {
      router.push("/dashboard/combined");
    } else {
      // website_bot (and any unknown fallback)
      router.push("/dashboard/website");
    }
  }, [router, service, successSeenKey]);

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

  const allDone = completion.bot_config && completion.knowledge_base && completion.billing && completion.api_key;
  const completedCount = STEP_ORDER.filter((step) => completion[step.key]).length;
  const progressPercent = (completedCount / STEP_ORDER.length) * 100;

  return (
    <DashboardShell
      tenant={tenant}
      onLogout={logout}
      title="Onboarding"
      subtitle="Complete setup and unlock your production API key."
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
              border: "1px solid rgba(245,158,11,0.35)",
              background: "rgba(245,158,11,0.12)",
              color: "#f59e0b",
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
              fontWeight: 600 }}
          >
            {error}
          </div>
        )}

        {!status?.onboarding_started ? (
          <div
            style={{
              borderRadius: 16,
              border: "1px solid var(--panel-border)",
              background: "var(--panel-bg)",
              padding: 24,
              display: "flex",
              flexDirection: "column",
              gap: 10 }}
          >
            <h3 style={{ margin: 0, fontSize: 22, color: "var(--foreground)", fontWeight: 700 }}>
              Start Onboarding First
            </h3>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 14 }}>
              Choose your service from the services page to initialize onboarding.
            </p>
            <div>
              <button
                onClick={() => router.push("/dashboard/services")}
                style={{
                  borderRadius: 10,
                  border: "1px solid var(--blue-accent)",
                  background: "rgba(var(--blue-rgb),0.14)",
                  color: "var(--foreground)",
                  padding: "10px 14px",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer" }}
              >
                Go to Services
              </button>
            </div>
          </div>
        ) : showSuccess && allDone ? (
          <div
            style={{
              borderRadius: 18,
              border: "1px solid rgba(34,197,94,0.35)",
              background: "linear-gradient(180deg, rgba(34,197,94,0.1), rgba(34,197,94,0.04))",
              padding: 28,
              display: "flex",
              flexDirection: "column",
              gap: 18,
              alignItems: "center",
              textAlign: "center" }}
          >
            <h2 style={{ margin: 0, color: "#22c55e", fontSize: 32, fontWeight: 800 }}>🎉 Your bot is ready!</h2>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 14 }}>
              Onboarding is complete. Your API key is active and ready for production.
            </p>

            <div
              style={{
                width: "100%",
                maxWidth: 720,
                borderRadius: 14,
                border: "1px solid var(--border-strong)",
                background: "var(--input-bg)",
                padding: "12px 14px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap" }}
            >
              <code style={{ fontSize: 13, color: "var(--foreground)", wordBreak: "break-all", textAlign: "left" }}>
                {apiKey || "(API key not loaded)"}
              </code>
              <button
                onClick={handleCopyApiKey}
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
                  opacity: apiKey ? 1 : 0.5,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6 }}
              >
                {copied ? <CheckCheck size={14} /> : <Copy size={14} />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            <button
              onClick={handleGoToDashboard}
              style={{
                borderRadius: 12,
                border: "1px solid rgba(34,197,94,0.4)",
                background: "rgba(34,197,94,0.18)",
                color: "var(--foreground)",
                padding: "12px 16px",
                fontSize: 14,
                fontWeight: 800,
                cursor: "pointer" }}
            >
              Go to Dashboard
            </button>
          </div>
        ) : (
          <>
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
                  height: 8,
                  borderRadius: 999,
                  border: "1px solid var(--border-strong)",
                  background: "var(--input-bg)",
                  overflow: "hidden" }}
              >
                <div
                  style={{
                    width: `${progressPercent}%`,
                    height: "100%",
                    background: "linear-gradient(90deg, #22c55e, #16a34a)",
                    transition: "width 0.25s ease" }}
                />
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: 10 }}
              >
              {STEP_ORDER.map((step, idx) => {
                const stepIndex = idx;
                const isCurrent = activeStep === step.key;
                const isCompleted = completion[step.key];
                const isLocked = !isCompleted && stepIndex > currentIndex;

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
                    title={isLocked ? lockMessageFor(step.key) : step.label}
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
                      {isCompleted ? <Check size={14} /> : isLocked ? <Lock size={12} /> : stepIndex + 1}
                    </span>
                  </button>
                );
              })}
              </div>
            </div>

            {activeStep === "bot_config" && (
              <WebsiteBotDashboard
                tenantId={tenantId}
                allocatedCredits={allocatedCredits}
                mainBalance={mainBalance}
                embeddedSettingsTab="config"
                onBotConfigSaved={async () => {
                  await completeStep("bot_config");
                }}
              />
            )}

            {activeStep === "knowledge_base" && (
              <WebsiteBotDashboard
                tenantId={tenantId}
                allocatedCredits={allocatedCredits}
                mainBalance={mainBalance}
                embeddedSettingsTab="knowledge"
                onKnowledgeUploaded={async () => {
                  await completeStep("knowledge_base");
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
                  await completeStep("billing");
                }}
              />
            )}

            {activeStep === "api_key" && (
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
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      background: "var(--input-bg)",
                      color: "var(--blue-accent)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center" }}
                  >
                    <KeyRound size={18} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, color: "var(--foreground)", fontSize: 20, fontWeight: 700 }}>
                      Get API Key
                    </h3>
                    <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 13 }}>
                      Copy your live API key and finish setup.
                    </p>
                  </div>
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
                    gap: 12,
                    flexWrap: "wrap" }}
                >
                  <code style={{ fontSize: 13, color: "var(--foreground)", wordBreak: "break-all" }}>
                    {apiKeyLoading ? "Loading API key..." : apiKey || "API key not available yet"}
                  </code>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      onClick={() => {
                        void fetchApiKey();
                      }}
                      disabled={apiKeyLoading || !status?.step_api_key_unlocked}
                      style={{
                        borderRadius: 10,
                        border: "1px solid var(--border-strong)",
                        background: "var(--panel-bg)",
                        color: "var(--foreground)",
                        padding: "8px 10px",
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: status?.step_api_key_unlocked ? "pointer" : "not-allowed",
                        opacity: status?.step_api_key_unlocked ? 1 : 0.55 }}
                    >
                      Refresh
                    </button>
                    <button
                      onClick={handleCopyApiKey}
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
                </div>

                <div>
                  <button
                    onClick={() => {
                      void handleFinishFlow();
                    }}
                    disabled={!status?.step_api_key_unlocked || !apiKey || stepUpdating !== null}
                    style={{
                      borderRadius: 12,
                      border: "1px solid rgba(34,197,94,0.35)",
                      background: "rgba(34,197,94,0.14)",
                      color: "var(--foreground)",
                      padding: "11px 14px",
                      fontSize: 14,
                      fontWeight: 800,
                      cursor: !status?.step_api_key_unlocked || !apiKey ? "not-allowed" : "pointer",
                      opacity: !status?.step_api_key_unlocked || !apiKey ? 0.55 : 1,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8 }}
                  >
                    Complete Setup
                    <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            )}

            {stepUpdating && (
              <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 12, fontWeight: 600 }}>
                Updating {STEP_ORDER.find((s) => s.key === stepUpdating)?.label}...
              </p>
            )}
          </>
        )}
      </div>
    </DashboardShell>
  );
}

export default function DashboardOnboardingPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <DashboardOnboardingContent />
    </Suspense>
  );
}
