'use client';
import { useEffect } from 'react';

import { TenantProvider, useAuth } from './_shared';
import Chatbot from '../../../Chatbot';

function DashboardChatbot() {
  const { tenant, loading } = useAuth();
  const apiKey = String(tenant?.api_key || '').trim();
  if (loading || !apiKey) return null;
  return <Chatbot apiKey={apiKey} channel="website" />;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const handlePopState = () => {
      if (!window.location.pathname.startsWith('/dashboard')) {
        localStorage.removeItem('frosty_token');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  return (
    <TenantProvider>
      <style>{`body > footer { display: none !important; }`}</style>
      {children}
      <DashboardChatbot />
    </TenantProvider>
  );
}
