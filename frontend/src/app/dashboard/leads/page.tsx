"use client";

import { useAuth, DashboardShell, LoadingScreen } from "../_shared";
import LeadManagementHub from "@/components/LeadManagementHub";

export default function LeadsCRMPage() {
  const { tenant, loading, logout } = useAuth();
  const tenantLike = tenant as unknown as { id?: string; tenant_id?: string };
  const resolvedTenantId = tenantLike?.tenant_id ?? tenantLike?.id ?? "";

  if (loading) return <LoadingScreen />;
  if (!tenant) return <LoadingScreen />;

  return (
    <DashboardShell
      tenant={tenant}
      onLogout={logout}
      customTitleNode={
        <h1 style={{ fontFamily: "'Cormorant Garamond', serif", fontWeight: 700, fontSize: 28, color: 'var(--foreground)', marginBottom: 2, letterSpacing: '-0.02em' }}>
          Lead Management
        </h1>
      }
    >
      <LeadManagementHub tenantId={resolvedTenantId} />
    </DashboardShell>
  );
}
