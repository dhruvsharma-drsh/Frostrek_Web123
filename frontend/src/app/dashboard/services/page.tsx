"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Globe, MessageCircle, Zap } from "lucide-react";
import { API, getToken, useAuth, DashboardShell, LoadingScreen } from "../_shared";
import { ServicePageSkeleton } from "@/components/DashboardSkeleton";

type ServiceType = "website_bot" | "website_whatsapp_bot" | "unified_bot";

type OnboardingStatus = {
  onboarding_started?: boolean;
  service?: ServiceType;
  step_bot_config?: boolean;
  step_knowledge_base?: boolean;
  step_billing?: boolean;
  step_api_key_unlocked?: boolean;
  onboarding_completed?: boolean;
};

const SERVICES: Array<{
  id: ServiceType;
  title: string;
  description: string;
  icon: React.ReactNode;
  badge?: string;
  subNote?: string;
  tone: "starter" | "recommended" | "standard";
}> = [
  {
    id: "website_bot",
    title: "Web Agent",
    description: "Deploy an AI chatbot on your website",
    icon: <Globe size={22} />,
    tone: "starter",
  },
  {
    id: "unified_bot",
    title: "Unified Bot (Web + WhatsApp)",
    description: "One bot brain for both your website and WhatsApp channel",
    icon: <Zap size={22} />,
    badge: "Most Popular",
    subNote: "Already have a WhatsApp agent? We'll connect it automatically",
    tone: "recommended",
  },
  {
    id: "website_whatsapp_bot",
    title: "Web Agent + Fresh WhatsApp",
    description: "Set up a new WhatsApp number with your website agent",
    icon: <MessageCircle size={22} />,
    tone: "standard",
  },
];

function ServicesContent() {
  const { tenant, loading, logout } = useAuth();
  const router = useRouter();

  const tenantLike = tenant as unknown as { id?: string; tenant_id?: string; credits_remaining?: number };
  const tenantId = tenantLike?.tenant_id ?? tenantLike?.id ?? "";
  const [statusLoading, setStatusLoading] = useState(true);
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [startingService, setStartingService] = useState<ServiceType | null>(null);
  const [error, setError] = useState("");

  const fetchOnboardingStatus = useCallback(async () => {
    const token = getToken();
    if (!token || !tenantId) {
      setStatusLoading(false);
      return;
    }
    try {
      const res = await fetch(`${API}/onboarding/status`, {
        method: "GET",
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
    } catch (err) {
      console.error("Failed to fetch onboarding status", err);
      setStatus({ onboarding_started: false });
    } finally {
      setStatusLoading(false);
    }
  }, [router, tenantId]);

  useEffect(() => {
    if (loading) return;
    void fetchOnboardingStatus();
  }, [fetchOnboardingStatus, loading]);

  const nextPendingStep = useMemo(() => {
    if (!status) return "bot_config";
    if (!status.step_bot_config) return "bot_config";
    if (!status.step_knowledge_base) return "knowledge_base";
    if (!status.step_billing) return "billing";
    return "billing";
  }, [status]);

  const handleStart = useCallback(async (service: ServiceType) => {
    const token = getToken();
    if (!token) return;

    setStartingService(service);
    setError("");
    try {
      const res = await fetch(`${API}/onboarding/start`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        credentials: "include",
        body: JSON.stringify({ service }),
      });

      if (!res.ok) {
        throw new Error(`Start request failed (${res.status})`);
      }

      const data = await res.json();
      const pickedService = (data?.service as ServiceType) || service;
      if (pickedService === "unified_bot") {
        router.push("/dashboard/onboarding/unified");
      } else {
        router.push(`/dashboard/onboarding?service=${encodeURIComponent(pickedService)}`);
      }
    } catch (err) {
      console.error("Failed to start onboarding", err);
      setError("Could not start setup right now. Please try again.");
    } finally {
      setStartingService(null);
    }
  }, [router]);

  const handleContinue = useCallback(() => {
    const service = status?.service || "website_bot";
    if (service === "unified_bot") {
      router.push("/dashboard/onboarding/unified");
      return;
    }
    router.push(
      `/dashboard/onboarding?service=${encodeURIComponent(service)}&step=${encodeURIComponent(nextPendingStep)}`
    );
  }, [nextPendingStep, router, status?.service]);

  if (loading || statusLoading) return (
    <DashboardShell tenant={null} onLogout={logout}>
      <ServicePageSkeleton />
    </DashboardShell>
  );
  if (!tenant) return (
    <DashboardShell tenant={null} onLogout={logout}>
      <ServicePageSkeleton />
    </DashboardShell>
  );

  const showContinue = Boolean(status?.onboarding_started && !status?.onboarding_completed);

  return (
    <DashboardShell
      tenant={tenant}
      onLogout={logout}
      title="Choose Your Service"
      subtitle="Pick a service to start guided setup."
    >
      <div style={{ maxWidth: 920, margin: "0 auto", display: "flex", flexDirection: "column", gap: 18 }}>
        {error && (
          <div
            style={{
              borderRadius: 12,
              border: "1px solid rgba(239,68,68,0.3)",
              background: "rgba(239,68,68,0.08)",
              color: "#ef4444",
              padding: "10px 12px",
              fontSize: 13,
              fontWeight: 600 }}
          >
            {error}
          </div>
        )}

        {showContinue ? (
          <div
            style={{
              borderRadius: 18,
              border: "1px solid var(--panel-border)",
              background: "var(--panel-bg)",
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: 16 }}
          >
            <h3 style={{ margin: 0, fontSize: 22, color: "var(--foreground)", fontWeight: 700 }}>
              Continue Setup
            </h3>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 14 }}>
              You already started onboarding. Resume from your next pending step.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                  color: "var(--text-muted)" }}
              >
                Next Step
              </span>
              <span
                style={{
                  borderRadius: 999,
                  border: "1px solid var(--border-strong)",
                  padding: "6px 10px",
                  fontSize: 12,
                  fontWeight: 700,
                  color: "var(--foreground)",
                  background: "var(--input-bg)" }}
              >
                {nextPendingStep === "bot_config"
                  ? "Bot Config"
                  : nextPendingStep === "knowledge_base"
                    ? "Knowledge Base"
                    : "Billing"}
              </span>
            </div>

            <div>
              <button
                onClick={handleContinue}
                style={{
                  border: "1px solid var(--blue-accent)",
                  background: "rgba(var(--blue-rgb),0.14)",
                  color: "var(--foreground)",
                  borderRadius: 12,
                  padding: "12px 16px",
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: "pointer" }}
              >
                Continue Setup
              </button>
            </div>
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: 16 }}
          >
            {SERVICES.map((service) => {
              const isBusy = startingService !== null;
              const isThisStarting = startingService === service.id;

              const cardStyles =
                service.tone === "recommended"
                  ? {
                      border: "1px solid rgba(245,158,11,0.45)",
                      background:
                        "linear-gradient(180deg, rgba(245,158,11,0.14), rgba(245,158,11,0.05))",
                      iconBg: "rgba(245,158,11,0.14)",
                      iconBorder: "rgba(245,158,11,0.35)",
                      buttonBg: "rgba(245,158,11,0.14)",
                      buttonBorder: "rgba(245,158,11,0.4)",
                      badgeBg: "rgba(245,158,11,0.16)",
                      badgeBorder: "rgba(245,158,11,0.42)",
                      badgeColor: "#d97706",
                    }
                  : service.tone === "starter"
                    ? {
                        border: "1px solid rgba(var(--blue-rgb),0.32)",
                        background:
                          "linear-gradient(180deg, rgba(var(--blue-rgb),0.08), rgba(var(--blue-rgb),0.03))",
                        iconBg: "rgba(var(--blue-rgb),0.12)",
                        iconBorder: "rgba(var(--blue-rgb),0.3)",
                        buttonBg: "rgba(var(--blue-rgb),0.12)",
                        buttonBorder: "rgba(var(--blue-rgb),0.28)",
                        badgeBg: "rgba(34,197,94,0.12)",
                        badgeBorder: "rgba(34,197,94,0.28)",
                        badgeColor: "#16a34a",
                      }
                    : {
                        border: "1px solid var(--panel-border)",
                        background: "var(--panel-bg)",
                        iconBg: "var(--input-bg)",
                        iconBorder: "var(--border-strong)",
                        buttonBg: "var(--input-bg)",
                        buttonBorder: "var(--border-strong)",
                        badgeBg: "rgba(34,197,94,0.12)",
                        badgeBorder: "rgba(34,197,94,0.28)",
                        badgeColor: "#16a34a",
                      };

              return (
                <button
                  key={service.id}
                  disabled={isBusy}
                  onClick={() => void handleStart(service.id)}
                  style={{
                    textAlign: "left",
                    borderRadius: 18,
                    border: cardStyles.border,
                    background: cardStyles.background,
                    padding: "18px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                    cursor: isBusy ? "not-allowed" : "pointer",
                    transition: "all 0.2s ease",
                    opacity: isBusy && !isThisStarting ? 0.6 : 1 }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 12,
                        border: `1px solid ${cardStyles.iconBorder}`,
                        background: cardStyles.iconBg,
                        color: "var(--foreground)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center" }}
                    >
                      {service.icon}
                    </div>
                    {service.badge && (
                      <span
                        style={{
                          borderRadius: 999,
                          border: `1px solid ${cardStyles.badgeBorder}`,
                          background: cardStyles.badgeBg,
                          color: cardStyles.badgeColor,
                          padding: "4px 10px",
                          fontSize: 10,
                          fontWeight: 800,
                          letterSpacing: "0.05em",
                          textTransform: "uppercase" }}
                      >
                        {service.badge}
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: 18, color: "var(--foreground)", fontWeight: 700 }}>
                    {service.title}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
                    {service.description}
                  </div>

                  {service.subNote && (
                    <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.4, fontWeight: 600 }}>
                      {service.subNote}
                    </div>
                  )}

                  <div style={{ marginTop: 2 }}>
                    <span
                      style={{
                        display: "inline-block",
                        borderRadius: 10,
                        border: `1px solid ${cardStyles.buttonBorder}`,
                        background: cardStyles.buttonBg,
                        padding: "8px 12px",
                        fontSize: 12,
                        fontWeight: 700,
                        color: "var(--foreground)" }}
                    >
                      {isThisStarting ? "Starting..." : "Start Setup"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}

export default function ServicesPage() {
  return (
    <ServicesContent />
  );
}
