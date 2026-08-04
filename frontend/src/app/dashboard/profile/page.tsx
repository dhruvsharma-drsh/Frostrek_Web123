'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import axios from 'axios';
import {
  UserRound,
  Mail,
  Building2,
  Phone,
  Briefcase,
  Save,
  CheckCircle2,
  Shield,
  Bell,
  Link2,
  LogOut,
  ArrowRight,
  ChevronDown,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  API,
  Card,
  DashboardShell,
  LoadingScreen,
  inputStyle,
  labelStyle,
  useAuth,
  getToken,
} from '../_shared';
import { GenericPageSkeleton } from '@/components/DashboardSkeleton';

type ProfileForm = {
  owner_name: string;
  owner_email: string;
  company_name: string;
  phone: string;
  industry: string;
};

const INDUSTRIES = [
  'Technology',
  'Healthcare',
  'Finance',
  'Education',
  'E-commerce',
  'Real Estate',
  'Legal',
  'Marketing',
  'Hospitality',
  'Other',
];

function getInitials(name: string, email: string): string {
  const source = (name || email || 'User').trim();
  if (!source) return 'U';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0][0]?.toUpperCase() || 'U';
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function ProfilePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { tenant, loading, logout, refreshTenant } = useAuth();
  const [form, setForm] = useState<ProfileForm>({
    owner_name: '',
    owner_email: '',
    company_name: '',
    phone: '',
    industry: '',
  });
  const [avatarUrl, setAvatarUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [savedMessage, setSavedMessage] = useState('Profile saved successfully.');
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpSentTo, setOtpSentTo] = useState('');
  const [otpDebugCode, setOtpDebugCode] = useState('');
  const [phoneOtpRequired, setPhoneOtpRequired] = useState(false);
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [phoneOtpVerifying, setPhoneOtpVerifying] = useState(false);
  const [phoneOtpSentTo, setPhoneOtpSentTo] = useState('');
  const [phoneOtpDebugCode, setPhoneOtpDebugCode] = useState('');
  const [error, setError] = useState('');
  const [isIndustryOpen, setIsIndustryOpen] = useState(false);
  const industryRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tenant) return;
    setForm({
      owner_name: tenant.owner_name || '',
      owner_email: tenant.owner_email || '',
      company_name: tenant.company_name || '',
      phone: tenant.phone || '',
      industry: tenant.industry || '',
    });
  }, [tenant]);

  useEffect(() => {
    const status = searchParams.get('email_change');
    const message = searchParams.get('email_change_message');
    if (!status && !message) return;

    if (status === 'confirmed') {
      setError('');
      setSavedMessage(message || 'Your new email has been confirmed successfully.');
      setSaved(true);
      void refreshTenant();
    } else {
      setSaved(false);
      setError(message || 'Email confirmation failed.');
    }

    const next = new URLSearchParams(searchParams.toString());
    next.delete('email_change');
    next.delete('email_change_message');
    const suffix = next.toString();
    router.replace(`/dashboard/profile${suffix ? `?${suffix}` : ''}`);
  }, [searchParams, router, refreshTenant]);

  useEffect(() => {
    let cancelled = false;

    const fetchAvatar = async () => {
      if (!tenant) return;

      let userEmail = '';
      try {
        const { data, error } = await supabase.auth.getUser();
        if (error) {
          await supabase.auth.signOut().catch(() => {});
        }
        const user = data?.user;
        userEmail = (user?.email || '').trim();
        const metaImage =
          (user?.user_metadata?.avatar_url as string | undefined) ||
          (user?.user_metadata?.picture as string | undefined) ||
          '';
        if (!cancelled && metaImage) {
          setAvatarUrl(metaImage);
          return;
        }
      } catch {
        // Continue to email fallback.
      }

      // Use the signed-in user email/avatar, not the Google Workspace integration account.
      const fallbackEmail = userEmail || (tenant.owner_email || '').trim();
      if (fallbackEmail) {
        const byEmail = `https://www.google.com/s2/photos/profile/${encodeURIComponent(fallbackEmail)}?sz=256`;
        if (!cancelled) {
          setAvatarUrl(byEmail);
          return;
        }
      }

      if (!cancelled) {
        setAvatarUrl('');
      }
    };

    fetchAvatar();

    return () => {
      cancelled = true;
    };
  }, [tenant, tenant?.owner_email]);

  useEffect(() => {
    if (!isIndustryOpen) return;

    const handleOutside = (event: MouseEvent) => {
      if (!industryRef.current) return;
      if (!industryRef.current.contains(event.target as Node)) {
        setIsIndustryOpen(false);
      }
    };

    window.addEventListener('mousedown', handleOutside);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
    };
  }, [isIndustryOpen]);

  const hasChanges = useMemo(() => {
    if (!tenant) return false;
    return (
      form.owner_name !== (tenant.owner_name || '') ||
      form.owner_email !== (tenant.owner_email || '') ||
      form.company_name !== (tenant.company_name || '') ||
      form.phone !== (tenant.phone || '') ||
      form.industry !== (tenant.industry || '')
    );
  }, [form, tenant]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    setSaved(false);
    setSavedMessage('Profile saved successfully.');
    setOtpRequired(false);
    setOtpCode('');
    setOtpSentTo('');
    setOtpDebugCode('');
    setPhoneOtpRequired(false);
    setPhoneOtpCode('');
    setPhoneOtpSentTo('');
    setPhoneOtpDebugCode('');
    setError('');
    setForm(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSave = async () => {
    if (!form.owner_name.trim() || !form.owner_email.trim() || !form.company_name.trim()) {
      setError('Full name, email, and company name are required.');
      return;
    }

    setSaving(true);
    setSaved(false);
    setOtpRequired(false);
    setOtpCode('');
    setOtpSentTo('');
    setOtpDebugCode('');
    setPhoneOtpRequired(false);
    setPhoneOtpCode('');
    setPhoneOtpSentTo('');
    setPhoneOtpDebugCode('');
    setError('');
    try {
      const token = getToken();
      const res = await axios.put(
        `${API}/auth/profile`,
        {
          owner_name: form.owner_name.trim(),
          owner_email: form.owner_email.trim(),
          company_name: form.company_name.trim(),
          phone: form.phone.trim(),
          industry: form.industry,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        }
      );
      await refreshTenant();
      setSavedMessage(
        res?.data?.message || 'Profile saved successfully.'
      );
      setOtpRequired(Boolean(res?.data?.otp_required));
      setOtpSentTo(res?.data?.otp_sent_to || '');
      setOtpDebugCode(res?.data?.otp_debug_code || '');
      setPhoneOtpRequired(Boolean(res?.data?.phone_otp_required));
      setPhoneOtpSentTo(res?.data?.phone_otp_sent_to || '');
      setPhoneOtpDebugCode(res?.data?.phone_otp_debug_code || '');
      setSaved(true);
    } catch (err: any) {
      setError(
        err?.response?.data?.detail?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to save profile. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpCode.trim() || otpCode.trim().length !== 6) {
      setError('Please enter the 6-digit OTP sent to your current email.');
      return;
    }

    setOtpVerifying(true);
    setError('');
    try {
      const token = getToken();
      const res = await axios.post(
        `${API}/auth/profile/confirm-email-otp`,
        {
          otp_code: otpCode.trim(),
        },
        {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        }
      );

      await refreshTenant();
      setSavedMessage(res?.data?.message || 'Your new email has been confirmed successfully.');
      setSaved(true);
      setOtpRequired(false);
      setOtpCode('');
      setOtpSentTo('');
      setOtpDebugCode('');
      setPhoneOtpRequired(false);
      setPhoneOtpCode('');
      setPhoneOtpSentTo('');
      setPhoneOtpDebugCode('');
    } catch (err: any) {
      setError(
        err?.response?.data?.detail?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to verify OTP. Please try again.'
      );
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleVerifyPhoneOtp = async () => {
    if (!phoneOtpCode.trim() || phoneOtpCode.trim().length !== 6) {
      setError('Please enter the 6-digit OTP sent to your new phone number.');
      return;
    }

    setPhoneOtpVerifying(true);
    setError('');
    try {
      const token = getToken();

      const res = await axios.post(
        `${API}/auth/profile/confirm-phone-otp`,
        {
          otp_code: phoneOtpCode.trim(),
        },
        {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        }
      );

      await refreshTenant();
      setSavedMessage(res?.data?.message || 'Your new phone number has been confirmed successfully.');
      setSaved(true);
      setPhoneOtpRequired(false);
      setPhoneOtpCode('');
      setPhoneOtpSentTo('');
      setPhoneOtpDebugCode('');
    } catch (err: any) {
      setError(
        err?.response?.data?.detail?.error ||
          err?.response?.data?.detail ||
          err?.message ||
          'Failed to verify phone OTP. Please try again.'
      );
    } finally {
      setPhoneOtpVerifying(false);
    }
  };

  const handleIndustryPick = (industry: string) => {
    setSaved(false);
    setSavedMessage('Profile saved successfully.');
    setError('');
    setForm(prev => ({ ...prev, industry }));
    setIsIndustryOpen(false);
  };

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // Ignore Supabase sign out errors and continue backend logout flow.
    }
    logout();
  };

  if (loading) return (
    <DashboardShell tenant={null} onLogout={logout} title="Profile">
      <GenericPageSkeleton />
    </DashboardShell>
  );

  return (
    <DashboardShell
      tenant={tenant}
      onLogout={logout}
      title="Profile"
      subtitle="Manage your account details, preferences, and security"
    >
      <style>{`
        .profile-grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(280px, 1fr); gap: 20px; }
        .industry-dropdown-scroll::-webkit-scrollbar { width: 8px; }
        .industry-dropdown-scroll::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.45); border-radius: 999px; }
        .industry-dropdown-scroll::-webkit-scrollbar-track { background: transparent; }
        @media (max-width: 980px) {
          .profile-grid { grid-template-columns: 1fr; }
        }
      `}</style>
      <div
        className="profile-grid"
        style={{
          maxWidth: 1200,
          margin: '0 auto',
          gap: 20 }}
      >
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22 }}>
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt="Profile"
                onError={() => setAvatarUrl('')}
                style={{
                  width: 60,
                  height: 60,
                  borderRadius: '50%',
                  objectFit: 'cover',
                  border: '2px solid var(--panel-border)',
                  boxShadow:
                    '0 14px 28px rgba(15, 23, 42, 0.24), 0 4px 12px rgba(14, 165, 233, 0.22), inset 0 1px 0 rgba(255,255,255,0.55)' }}
              />
            ) : (
              <div
                style={{
                  width: 60,
                  height: 60,
                  borderRadius: '50%',
                  background: 'linear-gradient(135deg, var(--blue-primary), var(--blue-deep))',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: 20,
                  display: 'grid',
                  placeItems: 'center',
                  boxShadow:
                    '0 14px 28px rgba(15, 23, 42, 0.24), 0 4px 12px rgba(14, 165, 233, 0.22), inset 0 1px 0 rgba(255,255,255,0.35)' }}
              >
                {getInitials(form.owner_name, form.owner_email)}
              </div>
            )}

            <div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 600,
                  color: 'var(--foreground)' }}
              >
                {form.owner_name || 'Your Profile'}
              </div>
              <div
                style={{
                  fontSize: 13,
                  color: 'var(--text-muted)' }}
              >
                {form.owner_email || 'No email'}
              </div>
              <div
                style={{
                  marginTop: 8,
                  display: 'inline-flex',
                  gap: 8,
                  alignItems: 'center',
                  padding: '5px 10px',
                  borderRadius: 999,
                  background: 'var(--input-bg)',
                  border: '1px solid var(--border-strong)',
                  fontSize: 11,
                  color: 'var(--text-muted)' }}
              >
                <CheckCircle2 size={12} color="var(--blue-accent)" />
                Account active
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-[14px]">
            <div>
              <label style={labelStyle}>Full Name</label>
              <div style={{ position: 'relative' }}>
                <UserRound
                  size={14}
                  style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }}
                />
                <input
                  name="owner_name"
                  value={form.owner_name}
                  onChange={handleChange}
                  maxLength={50}
                  style={{ ...inputStyle, paddingLeft: 34 }}
                  placeholder="Enter full name"
                />
              </div>
            </div>

            <div>
              <label style={labelStyle}>Email Address</label>
              <div style={{ position: 'relative' }}>
                <Mail
                  size={14}
                  style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }}
                />
                <input
                  name="owner_email"
                  type="email"
                  value={form.owner_email}
                  onChange={handleChange}
                  style={{ ...inputStyle, paddingLeft: 34 }}
                  placeholder="name@company.com"
                />
              </div>
            </div>

            <div>
              <label style={labelStyle}>Company Name</label>
              <div style={{ position: 'relative' }}>
                <Building2
                  size={14}
                  style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }}
                />
                <input
                  name="company_name"
                  value={form.company_name}
                  onChange={handleChange}
                  maxLength={50}
                  style={{ ...inputStyle, paddingLeft: 34 }}
                  placeholder="Your company"
                />
              </div>
            </div>

            <div>
              <label style={labelStyle}>Phone Number</label>
              <div style={{ position: 'relative' }}>
                <Phone
                  size={14}
                  style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }}
                />
                <input
                  name="phone"
                  value={form.phone}
                  onChange={handleChange}
                  maxLength={20}
                  style={{ ...inputStyle, paddingLeft: 34 }}
                  placeholder="+1 555 123 4567"
                />
              </div>
            </div>

            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Industry</label>
              <div ref={industryRef} style={{ position: 'relative' }}>
                <Briefcase
                  size={14}
                  style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-muted)' }}
                />
                <button
                  type="button"
                  onClick={() => setIsIndustryOpen(prev => !prev)}
                  style={{
                    ...inputStyle,
                    width: '100%',
                    paddingLeft: 34,
                    paddingRight: 36,
                    textAlign: 'left',
                    cursor: 'pointer',
                    border: isIndustryOpen
                      ? '1px solid rgba(56, 189, 248, 0.55)'
                      : '1px solid var(--border-strong)',
                    background: 'var(--input-bg)',
                    boxShadow: isIndustryOpen
                      ? 'inset 0 1px 0 rgba(255,255,255,0.12), 0 0 0 2px rgba(56,189,248,0.16), 0 10px 18px rgba(15,23,42,0.12)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.12), 0 7px 14px rgba(15,23,42,0.08), 0 1px 2px rgba(15,23,42,0.08)',
                    transition: 'all 0.2s ease' }}
                >
                  <span style={{ color: form.industry ? 'var(--foreground)' : 'var(--text-muted)' }}>
                    {form.industry || 'Select industry'}
                  </span>
                  <ChevronDown
                    size={16}
                    style={{
                      position: 'absolute',
                      right: 12,
                      top: 11,
                      color: 'var(--text-muted)',
                      transform: isIndustryOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.2s ease' }}
                  />
                </button>

                {isIndustryOpen && (
                  <div
                    className="industry-dropdown-scroll"
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      top: 'calc(100% + 8px)',
                      maxHeight: 250,
                      overflowY: 'auto',
                      background: 'var(--panel-bg)',
                      border: '1px solid var(--panel-border)',
                      borderRadius: 12,
                      boxShadow: '0 20px 34px rgba(15,23,42,0.16), 0 6px 12px rgba(15,23,42,0.12), inset 0 1px 0 rgba(255,255,255,0.12)',
                      zIndex: 30,
                      padding: '6px' }}
                  >
                    <button
                      type="button"
                      onClick={() => handleIndustryPick('')}
                      style={{
                        width: '100%',
                        border: 'none',
                        background: !form.industry ? 'var(--blue-glow)' : 'transparent',
                        color: !form.industry ? 'var(--blue-accent)' : 'var(--text-muted-heavy)',
                        borderRadius: 9,
                        textAlign: 'left',
                        padding: '9px 10px',
                        fontSize: 14,
                        cursor: 'pointer',
                        fontWeight: !form.industry ? 600 : 500 }}
                    >
                      Select industry
                    </button>
                    {INDUSTRIES.map(ind => {
                      const active = form.industry === ind;
                      return (
                        <button
                          key={ind}
                          type="button"
                          onClick={() => handleIndustryPick(ind)}
                          style={{
                            width: '100%',
                            border: 'none',
                            background: active ? 'var(--blue-glow)' : 'transparent',
                            color: active ? 'var(--blue-accent)' : 'var(--foreground)',
                            borderRadius: 9,
                            textAlign: 'left',
                            padding: '9px 10px',
                            fontSize: 14,
                            cursor: 'pointer',
                            fontWeight: active ? 600 : 500,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between' }}
                        >
                          <span>{ind}</span>
                          {active && <CheckCircle2 size={13} color="var(--blue-accent)" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div
              style={{
                marginTop: 14,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid rgba(239,68,68,0.25)',
                background: 'rgba(239,68,68,0.08)',
                fontSize: 12,
                color: '#ef4444' }}
            >
              {error}
            </div>
          )}

          {saved && (
            <div
              style={{
                marginTop: 14,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid rgba(var(--blue-rgb),0.25)',
                background: 'rgba(var(--blue-rgb),0.08)',
                fontSize: 12,
                color: 'var(--blue-accent)',
                display: 'flex',
                alignItems: 'center',
                gap: 8 }}
            >
              <CheckCircle2 size={14} />
              <div>
                <div>{savedMessage}</div>
                {otpRequired && otpSentTo && (
                  <div style={{ marginTop: 4 }}>
                    OTP sent to your current email: <strong>{otpSentTo}</strong>
                  </div>
                )}
                {otpRequired && otpDebugCode && (
                  <div style={{ marginTop: 4 }}>
                    Local debug OTP: <strong>{otpDebugCode}</strong>
                  </div>
                )}
                {phoneOtpRequired && phoneOtpSentTo && (
                  <div style={{ marginTop: 4 }}>
                    OTP sent to your new phone:
                    <strong>{phoneOtpSentTo}</strong>
                  </div>
                )}
                {phoneOtpRequired && phoneOtpDebugCode && (
                  <div style={{ marginTop: 4 }}>
                    Local debug phone OTP: <strong>{phoneOtpDebugCode}</strong>
                  </div>
                )}
              </div>
            </div>
          )}

          {otpRequired && (
            <div
              style={{
                marginTop: 12,
                padding: '12px',
                borderRadius: 10,
                border: '1px solid rgba(var(--blue-rgb),0.25)',
                background: 'rgba(var(--blue-rgb),0.08)' }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--foreground)',
                  marginBottom: 8 }}
              >
                Confirm Email Change with OTP
              </div>
              <div className="flex flex-wrap sm:flex-nowrap gap-2 sm:items-center">
                <input
                  value={otpCode}
                  onChange={e => {
                    const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setOtpCode(next);
                  }}
                  placeholder="Enter 6-digit OTP"
                  inputMode="numeric"
                  style={{
                    ...inputStyle,
                    maxWidth: 180,
                    letterSpacing: 1,
                    fontWeight: 600 }}
                />
                <button
                  type="button"
                  onClick={handleVerifyOtp}
                  disabled={otpVerifying || otpCode.length !== 6}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.24)',
                    background: 'linear-gradient(135deg, var(--blue-primary), var(--blue-deep))',
                    color: '#fff',
                    fontWeight: 600,
                    cursor: otpVerifying || otpCode.length !== 6 ? 'not-allowed' : 'pointer',
                    opacity: otpVerifying || otpCode.length !== 6 ? 0.7 : 1,
                    boxShadow: '0 10px 18px rgba(30, 64, 175, 0.28)' }}
                >
                  {otpVerifying ? 'Verifying...' : 'Verify OTP'}
                </button>
              </div>
            </div>
          )}

          {phoneOtpRequired && (
            <div
              style={{
                marginTop: 12,
                padding: '12px',
                borderRadius: 10,
                border: '1px solid rgba(var(--blue-rgb),0.26)',
                background: 'rgba(var(--blue-rgb),0.08)' }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--foreground)',
                  marginBottom: 8 }}
              >
                Confirm Phone Change with OTP
              </div>
              <div className="flex flex-wrap sm:flex-nowrap gap-2 sm:items-center">
                <input
                  value={phoneOtpCode}
                  onChange={e => {
                    const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setPhoneOtpCode(next);
                  }}
                  placeholder="Enter 6-digit OTP"
                  inputMode="numeric"
                  style={{
                    ...inputStyle,
                    maxWidth: 180,
                    letterSpacing: 1,
                    fontWeight: 600 }}
                />
                <button
                  type="button"
                  onClick={handleVerifyPhoneOtp}
                  disabled={phoneOtpVerifying || phoneOtpCode.length !== 6}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.24)',
                    background: 'linear-gradient(135deg, var(--blue-accent), #047857)',
                    color: '#fff',
                    fontWeight: 600,
                    cursor: phoneOtpVerifying || phoneOtpCode.length !== 6 ? 'not-allowed' : 'pointer',
                    opacity: phoneOtpVerifying || phoneOtpCode.length !== 6 ? 0.7 : 1,
                    boxShadow: '0 10px 18px rgba(4, 120, 87, 0.28)' }}
                >
                  {phoneOtpVerifying ? 'Verifying...' : 'Verify Phone OTP'}
                </button>
              </div>
            </div>
          )}

          <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              onClick={handleSave}
              disabled={!hasChanges || saving}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 7,
                padding: '10px 20px',
                background: 'linear-gradient(135deg, var(--blue-primary), var(--blue-deep))',
                border: '1px solid rgba(255,255,255,0.28)',
                borderRadius: 10,
                cursor: !hasChanges || saving ? 'not-allowed' : 'pointer',
                opacity: !hasChanges || saving ? 0.65 : 1,
                fontWeight: 600,
                fontSize: 13,
                color: '#fff',
                transform: !hasChanges || saving ? 'translateY(0)' : 'translateY(-1px)',
                boxShadow: !hasChanges || saving
                  ? '0 8px 18px rgba(37, 99, 235, 0.16)'
                  : '0 14px 26px rgba(30, 64, 175, 0.34), 0 4px 10px rgba(56, 189, 248, 0.24), inset 0 1px 0 rgba(255,255,255,0.3)',
                transition: 'all 0.2s ease' }}
              onMouseEnter={e => {
                if (!hasChanges || saving) return;
                const b = e.currentTarget;
                b.style.transform = 'translateY(-3px)';
                b.style.boxShadow = '0 18px 30px rgba(30, 64, 175, 0.38), 0 6px 14px rgba(56, 189, 248, 0.26), inset 0 1px 0 rgba(255,255,255,0.36)';
              }}
              onMouseLeave={e => {
                if (!hasChanges || saving) return;
                const b = e.currentTarget;
                b.style.transform = 'translateY(-1px)';
                b.style.boxShadow = '0 14px 26px rgba(30, 64, 175, 0.34), 0 4px 10px rgba(56, 189, 248, 0.24), inset 0 1px 0 rgba(255,255,255,0.3)';
              }}
            >
              <Save size={14} />
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </Card>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card
            title={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Shield size={14} /> Security
              </span>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                onClick={() => router.push('/dashboard/integrations')}
                style={{
                  width: '100%',
                  border: '1px solid var(--border-strong)',
                  background: 'var(--input-bg)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  color: 'var(--foreground)',
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer' }}
              >
                Manage connected apps
                <ArrowRight size={14} />
              </button>

              <button
                onClick={handleLogout}
                style={{
                  width: '100%',
                  border: '1px solid rgba(239,68,68,0.35)',
                  background: 'rgba(239,68,68,0.08)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  color: '#ef4444',
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer' }}
              >
                Logout
                <LogOut size={14} />
              </button>
            </div>
          </Card>

          <Card
            title={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Bell size={14} /> Professional Options
              </span>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--input-bg)',
                  border: '1px solid var(--border-strong)' }}
              >
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--foreground)',
                    fontWeight: 600,
                    marginBottom: 4 }}
                >
                  Weekly performance reports
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Get weekly analytics summaries directly to your email.
                </div>
              </div>

              <button
                onClick={() => router.push('/dashboard/billing')}
                style={{
                  width: '100%',
                  border: '1px solid var(--border-strong)',
                  background: 'transparent',
                  borderRadius: 10,
                  padding: '10px 12px',
                  color: 'var(--text-muted-heavy)',
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer' }}
              >
                Plan and billing
                <ArrowRight size={14} />
              </button>

              <button
                onClick={() => router.push('/dashboard/website?subtab=widget')}
                style={{
                  width: '100%',
                  border: '1px solid var(--border-strong)',
                  background: 'transparent',
                  borderRadius: 10,
                  padding: '10px 12px',
                  color: 'var(--text-muted-heavy)',
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer' }}
              >
                API and developer settings
                <Link2 size={14} />
              </button>
            </div>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <ProfilePageContent />
    </Suspense>
  );
}

