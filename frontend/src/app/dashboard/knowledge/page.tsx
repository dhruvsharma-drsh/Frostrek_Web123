'use client';
import { useAuth, DashboardShell } from '../_shared';
import { Brain } from 'lucide-react';
import { KnowledgeBaseContent } from '../../../components/KnowledgeBaseContent';

export default function KnowledgePage() {
  const { tenant, loading, logout } = useAuth();
  if (loading) return <div style={{ minHeight: '100vh', background: 'var(--background)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted-heavy)', fontFamily: 'Outfit, sans-serif', fontSize: 14 }}>Loading knowledge base...</div>;
  return (
    <DashboardShell tenant={tenant} onLogout={logout} customTitleNode={<div><h1 style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: 32, color: 'var(--foreground)', marginBottom: 2, letterSpacing: '-0.02em' }}>Knowledge Base</h1></div>}>
      <KnowledgeBaseContent />
    </DashboardShell>
  );
}
