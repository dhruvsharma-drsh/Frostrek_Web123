'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { 
  Bot, Settings, BarChart2, TrendingUp, TrendingDown, Clock, Activity as ActivityIcon, 
  CheckCircle2, Globe, Search, Filter, Play, Trash2, Calendar, ArrowLeft, RefreshCw,
  Zap, Heart, Sparkles, Upload, X, Undo2, Redo2, Cpu, LayoutDashboard, Eye,
  ChevronLeft, ChevronRight, Lock, MessageSquare, Clipboard as ClipboardIcon, Palette, Code,
  FileText, ShieldCheck, Mail, Smartphone, Key, Phone, Link2, User as UserIcon, Save, MoreVertical, AlertTriangle,
  Video as VideoIcon, PhoneCall, Smile, Paperclip, Mic, Check, Database, Share2, MessageCircle, Send
} from 'lucide-react';
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { adminHeaders, getToken, useAuth } from '../app/dashboard/_shared';
import CreditManager from './CreditManager';
import { buildWidgetEmbedSnippet } from "@/lib/botEmbed";

function toAdminWsUrl(tenantId: string): string {
  const encoded = encodeURIComponent(tenantId);
  const configured = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/$/, '');
  if (/^https?:\/\//i.test(configured)) {
    try {
      const url = new URL(configured);
      const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const basePath = url.pathname.replace(/\/$/, '');
      return `${wsProtocol}//${url.host}${basePath}/ws/admin/${encoded}`;
    } catch {
      // fall through
    }
  }
  if (typeof window !== 'undefined') {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProtocol}//${window.location.host}/api/ws/admin/${encoded}`;
  }
  return '';
}

export default function UnifiedBotDashboard({ 
  tenantId, 
  allocatedCredits = 0, 
  mainBalance = 0,
  isEnabled = true,
  onManageCredits,
  refreshBalances
}: { 
  tenantId: string, 
  allocatedCredits?: number, 
  mainBalance?: number,
  isEnabled?: boolean,
  onManageCredits?: () => void,
  refreshBalances?: () => void
}) {
  const { tenant, refreshTenant } = useAuth();
  const [mainTab, setMainTab] = useState<'conversations' | 'leads' | 'meetings' | 'apikey'>('conversations');
  const [activeTab, setActiveTab] = useState<'website' | 'whatsapp'>('website');
  const [showSettings, setShowSettings] = useState(false);
  const [activeSettingTab, setActiveSettingTab] = useState<'menu' | 'credits' | 'persona' | 'knowledge' | 'whatsapp' | 'aesthetics' | 'apikey'>('menu');
  const [isBotOn, setIsBotOn] = useState(isEnabled);
   const [isSavingToggle, setIsSavingToggle] = useState(false);

  useEffect(() => {
    setIsBotOn(isEnabled);
  }, [isEnabled]);

  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [enabledChannels, setEnabledChannels] = useState<string[]>(['website']);
  const [searchQuery, setSearchQuery] = useState('');

  // ─── CHANNEL HELPERS ───
   const isWhatsAppChannelEnabled = enabledChannels.map(c => c.toLowerCase()).includes('whatsapp');
  const getSessionChannel = (sessionId: string | null | undefined, explicit?: string): 'website' | 'whatsapp' => {
    if (explicit === 'whatsapp' || explicit === 'website') return explicit;
    if (!sessionId) return 'website';
    const id = String(sessionId);
    // Website widget sessions must never appear under WhatsApp
    if (id.includes('--website--') || id.includes(':website:')) return 'website';
    if (id.startsWith('wa_')) return 'whatsapp';
    if (id.includes(':whatsapp:')) return 'whatsapp';
    if (id.includes('--whatsapp--')) return 'whatsapp';
    // Pure E.164-ish phone (WhatsApp log session_id)
    if (/^\+?\d{10,15}$/.test(id.replace(/\s+/g, ''))) return 'whatsapp';
    return 'website';
  };

  const formatSessionLabel = (sessionId: string, channel: 'website' | 'whatsapp') => {
    const id = String(sessionId || '');
    if (channel === 'whatsapp') {
      let phone = id;
      if (phone.includes('--whatsapp--')) phone = phone.split('--whatsapp--').pop() || phone;
      if (phone.includes(':whatsapp:')) phone = phone.split(':whatsapp:').pop() || phone;
      phone = phone.replace(/^wa_/, '').replace(/^\+/, '');
      return phone ? `+${phone}` : 'WhatsApp user';
    }
    const visitor = id.includes('--website--')
      ? (id.split('--website--').pop() || id)
      : id.includes(':')
        ? (id.split(':').pop() || id)
        : id.replace(/^wa_/, '');
    return `User #${String(visitor).slice(-6)}`;
  };
  
  // ─── BOT CONFIG STATE ───
  const [cfg, setCfg] = useState({ 
    bot_name: '', 
    persona: '', 
    tone: 'Professional', 
    language: 'English', 
    fallback_message: "I'm sorry, I didn't understand that.", 
    active_model: 'gemini-3.5-flash' 
  });
  const [isSavingCfg, setIsSavingCfg] = useState(false);

  // ─── WA CONNECTION HANDLERS ───
  const [waStatus, setWaStatus] = useState<{connected: boolean, phone?: string}>({connected: false});
  const [waConnecting, setWaConnecting] = useState(false);

  useEffect(() => {
    // Load Meta SDK
    if (typeof window !== 'undefined' && !(window as any).FB) {
      const script = document.createElement('script');
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        (window as any).FB.init({
          appId: process.env.NEXT_PUBLIC_META_APP_ID,
          autoLogAppEvents: true,
          xfbml: true,
          version: 'v19.0'
        });
      };
      document.body.appendChild(script);
    }
  }, []);

  const fetchWaStatus = async () => {
    if (!tenantId) return;
    try {
      const token = getToken();
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/whatsapp/status`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.connected) {
        setWaStatus({ connected: true, phone: data.phone_number });
            setEnabledChannels(prev => (prev.some(c => c.toLowerCase() === 'whatsapp') ? prev : [...prev, 'whatsapp']));
        setWaCredentials(prev => ({
          ...prev,
          phone_number_id: data.phone_number_id || prev.phone_number_id,
          waba_id: data.waba_id || prev.waba_id,
          // Never hydrate the form with a masked token (would corrupt on re-save)
          token: data.access_token_set
            ? (prev.token?.startsWith('•') ? '' : prev.token) || ''
            : prev.token,
        }));
      }
    } catch (e) {
      console.error(e);
    }
  };

  const connectWhatsApp = () => {
    if (!(window as any).FB) {
      alert("Meta SDK is not loaded yet. Please wait a moment.");
      return;
    }
    
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') {
      alert("Meta Login requires a secure HTTPS connection. Please use ngrok or configure HTTPS for your local dev server.");
      // FB.login will fail on raw HTTP, so we can return early or let the developer see the console error
    } else if (window.location.protocol === 'http:' && window.location.hostname === 'localhost') {
       console.warn("Using Meta SDK on localhost without HTTPS. Meta may block FB.login unless localhost is explicitly allowed in your Meta App settings.");
    }

    (window as any).FB.login(
      (response: any) => {
        if (response.authResponse?.code) {
          exchangeMetaCode(response.authResponse.code);
        }
      },
      {
        config_id: process.env.NEXT_PUBLIC_META_CONFIG_ID,
        response_type: 'code',
        override_default_response_type: true,
        extras: {
          setup: {},
          featureType: '',
          sessionInfoVersion: '3',
        }
      }
    );
  };

  const exchangeMetaCode = async (code: string) => {
    try {
      setWaConnecting(true);
      const token = getToken();
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/whatsapp/auth/whatsapp/callback`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, tenantId })
      });
      const data = await res.json();
      if (data.success) {
        setWaStatus({ connected: true, phone: data.displayPhone });
        await fetchWaStatus();
        alert('WhatsApp connected successfully!');
      } else {
        alert('Failed to connect WhatsApp.');
      }
    } catch (err) {
      alert('Failed to connect WhatsApp. Please try again.');
    } finally {
      setWaConnecting(false);
    }
  };

  const disconnectWhatsAppAction = async () => {
    if (!confirm('Disconnect WhatsApp Business account?')) return;
    const token = getToken();
    await fetch(`${process.env.NEXT_PUBLIC_API_URL}/integrations/whatsapp/disconnect`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
    setWaStatus({ connected: false });
  };

  // ─── WHATSAPP CREDENTIALS STATE (Legacy) ───
  const [waCredentials, setWaCredentials] = useState({
    token: '',
    phone_number_id: '',
    waba_id: '',
    verify_token: 'assistant_whatsapp_' + tenantId.slice(0, 8)
  });
  const [isSavingCreds, setIsSavingCreds] = useState(false);

  const handleSaveManualWaCreds = async () => {
    if (!waCredentials.token || !waCredentials.phone_number_id || !waCredentials.waba_id) {
      alert('Please fill Phone Number ID, WABA ID, and Access Token.');
      return;
    }
    if (waCredentials.token.startsWith('•')) {
      alert('Paste a full Meta access token (masked values cannot be saved).');
      return;
    }
    setIsSavingCreds(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/whatsapp/auth/whatsapp/save`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
          body: JSON.stringify({
            whatsapp_access_token: waCredentials.token,
            whatsapp_phone_number_id: waCredentials.phone_number_id,
            whatsapp_business_account_id: waCredentials.waba_id,
          }),
        }
      );
      const data = await res.json();
      if (data.success) {
        alert('WhatsApp credentials saved securely for this tenant.');
        setWaCredentials(prev => ({ ...prev, token: '' }));
        setWaStatus(prev => ({ ...prev, connected: true }));
        fetchWaStatus();
      } else {
        alert('Save failed: ' + (data.error || 'Unknown error'));
      }
    } catch {
      alert('Failed to save credentials.');
    } finally {
      setIsSavingCreds(false);
    }
  };

  // ─── KNOWLEDGE BASE STATE (Website) ───
  const [docs, setDocs] = useState<any[]>([]);
  const [isFetchingDocs, setIsFetchingDocs] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ─── WIDGET CONFIG STATE (Website) ───
  const [widgetTheme, setWidgetTheme] = useState('#00d4ff');
  const [widgetPosition, setWidgetPosition] = useState('right');

  // ─── ANALYTICS STATE (Combined) ───
  const [analytics, setAnalytics] = useState({
    total_chats: 0,
    total_wa_messages: 0,
    total_leads: 0,
    total_docs: 0,
    meetings_scheduled: 0,
    success_rate: 98.4,
    weekly_activity: [
      { name: 'Mon', count: 0 }, { name: 'Tue', count: 0 }, { name: 'Wed', count: 0 },
      { name: 'Thu', count: 0 }, { name: 'Fri', count: 0 }, { name: 'Sat', count: 0 }, { name: 'Sun', count: 0 }
    ]
  });

   const openWhatsAppSettings = () => {
      setActiveSettingTab('whatsapp');
      setShowSettings(true);
   };

  // ─── SESSIONS & CONVERSATIONS STATE ───
  const [sessions, setSessions] = useState<any[]>([]);
  const [fetchingSessions, setFetchingSessions] = useState(false);
  const [selSession, setSelSession] = useState<string | null>(null);
  const [sessionSearch, setSessionSearch] = useState('');
  const [convoStats, setConvoStats] = useState<Record<string, {tokens: number, credits: number}>>({});
  const [loadingSummary, setLoadingSummary] = useState<Record<string, boolean>>({});
  const [togglingHandoff, setTogglingHandoff] = useState<Record<string, boolean>>({});
  const [websiteHumanMode, setWebsiteHumanMode] = useState<Record<string, boolean>>({});
  const [handoffInput, setHandoffInput] = useState('');
  const [sendingHandoff, setSendingHandoff] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const handoffInputRef = useRef<HTMLInputElement | null>(null);

  const [leads, setLeads] = useState<any[]>([]);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [meetingsConnected, setMeetingsConnected] = useState<boolean | null>(null);
  const [convos, setConvos] = useState<any[]>([]);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [leadSearch, setLeadSearch] = useState('');

  // ─── API HANDLERS ───

  const getNormId = (id: string | null) => {
    if (!id) return '';
    const parts = id.split('--');
    const core = parts[parts.length - 1];
    return core.toLowerCase().replace('sess_', '').replace('wa_', '').split(':whatsapp:')[0].trim();
  };

  const isSessionHuman = (sid: string | null) => {
    if (!sid) return false;
    const selected = sessions.find(s => s.session_id === sid);
    const channel = getSessionChannel(sid, selected?._channel);
    if (channel === 'whatsapp') return Boolean(selected?.bot_paused);
    return Boolean(websiteHumanMode[sid] || selected?.mode === 'human');
  };

  const handleViewLead = (sid: string) => {
    setMainTab('leads');
    setLeadSearch(sid);
  };

  const fetchBotConfig = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/bot-config`, { headers: adminHeaders() });
      const data = await res.json();
      if (data) {
        setCfg(prev => ({ ...prev, ...data }));
        // Read enabled_channels from bot config response
        if (Array.isArray(data.enabled_channels) && data.enabled_channels.length > 0) {
          setEnabledChannels(data.enabled_channels);
        } else {
          setEnabledChannels(['website']); // backward compat default
        }
      }
    } catch (e) { console.error("Failed to fetch bot config", e); }
  };

  const fetchAllData = async () => {
    setIsLoadingAnalytics(true);
    setFetchingSessions(true);
    try {
      const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');

      // Website sessions: conversation_memory only (never mix into WhatsApp tab)
      let convData: any = null;
      let websiteRows: any[] = [];
      try {
        const convRes = await fetch(
          `${apiBase}/tenant/conversations?view=sessions&limit=50`,
          { headers: adminHeaders() }
        );
        if (convRes.ok) {
          convData = await convRes.json();
          websiteRows = (convData?.conversations ?? [])
            .filter((s: any) => getSessionChannel(s.session_id) === 'website')
            .map((s: any) => ({ ...s, _channel: 'website' as const }));
        }
      } catch (convErr) {
        console.error('Failed to fetch website conversations', convErr);
      }

      // Website human-mode map from chat_sessions
      const modeMap: Record<string, boolean> = {};
      try {
        const adminRes = await fetch(`${apiBase}/admin/conversations`, { headers: adminHeaders() });
        if (adminRes.ok) {
          const adminRows = await adminRes.json();
          (Array.isArray(adminRows) ? adminRows : []).forEach((row: any) => {
            const sid = String(row?.session_id || '');
            if (!sid) return;
            modeMap[sid] = String(row?.mode || '').toLowerCase() === 'human';
          });
        }
      } catch (modeErr) {
        console.error('Failed to fetch website session modes', modeErr);
      }
      setWebsiteHumanMode(modeMap);
      websiteRows.forEach((s: any) => {
        if (modeMap[s.session_id]) s.mode = 'human';
      });

      // WhatsApp sessions: whatsapp_log only (source of truth for WA inbox)
      let waRows: any[] = [];
      try {
        const waRes = await fetch(`${apiBase}/tenant/whatsapp/sessions?limit=50`, {
          headers: { ...adminHeaders(), 'X-Tenant-Id': tenantId },
        });
        const waData = await waRes.json();
        waRows = (waData?.sessions ?? []).map((s: any) => ({
          session_id: s.session_id,
          content: s.content || '',
          role: s.role || 'user',
          created_at: s.created_at,
          bot_paused: Boolean(s.bot_paused),
          _channel: 'whatsapp' as const,
        }));
      } catch (waErr) {
        console.error('Failed to fetch WhatsApp sessions', waErr);
      }

      const sessionList = [...websiteRows, ...waRows].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setSessions(sessionList);
      // Keep convos for website message panes; WA messages load per selected session
      setConvos(websiteRows);

      const statsMap: Record<string, any> = {};
      Object.entries(convData?.session_stats || {}).forEach(([k, v]) => {
        statsMap[getNormId(k)] = v;
      });
      setConvoStats(statsMap);

      let lList: any[] = [];
      try {
        const leadsRes = await fetch(`${apiBase}/tenant/leads`, { headers: adminHeaders() });
        if (leadsRes.ok) {
          const leadsData = await leadsRes.json();
          lList = leadsData.leads || [];
        }
      } catch (leadsErr) {
        console.error('Failed to fetch leads data', leadsErr);
      }
      setLeads(lList);

      let meetData: any = { meetings: [], connected: false };
      try {
        const meetRes = await fetch(`${apiBase}/tenant/meetings`, { headers: adminHeaders() });
        if (meetRes.ok) {
          meetData = await meetRes.json();
        }
      } catch (meetErr) {
        console.error('Failed to fetch meetings data', meetErr);
      }
      setMeetings(meetData.meetings || []);
      setMeetingsConnected(Boolean(meetData.connected));

      setAnalytics(prev => ({
        ...prev,
        total_chats: websiteRows.length,
        total_wa_messages: waRows.length,
        total_leads: lList.length,
        meetings_scheduled: meetData.meetings?.filter((m: any) => !!m.session_id).length || 0,
      }));

    } catch (e) { console.error("Failed to fetch dashboard data", e); }
    finally { setIsLoadingAnalytics(false); setFetchingSessions(false); }
  };

  const fetchKnowledge = async () => {
    setIsFetchingDocs(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge`, { headers: adminHeaders() });
      const data = await res.json();
      const dList = data.documents || [];
      setDocs(dList);
      setAnalytics(prev => ({ ...prev, total_docs: dList.length }));
    } catch (e) { console.error("Failed to fetch docs", e); }
    finally { setIsFetchingDocs(false); }
  };



   const toggleBotOn = async (nextValue?: boolean) => {
      const newVal = typeof nextValue === 'boolean' ? nextValue : !isBotOn;
    setIsBotOn(newVal); // Optimistic Update
      setIsSavingToggle(true);
    try {
         const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/tenant/features/unified_bot/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({ enabled: newVal })
      });
         if (!res.ok) {
            throw new Error(`Toggle failed with status ${res.status}`);
         }
    } catch (e) {
      console.error("Failed to toggle bot", e);
      setIsBotOn(!newVal); // Revert on failure
      } finally {
         setIsSavingToggle(false);
    }
  };

  useEffect(() => {
    if (!tenantId) return;
    fetchBotConfig();
    fetchAllData();
    fetchKnowledge();
    fetchWaStatus();
  }, [tenantId, allocatedCredits]);

  // Load transcript for the selected session from the correct source
  useEffect(() => {
    if (!selSession || !tenantId) return;
    const selected = sessions.find(s => s.session_id === selSession);
    const channel = getSessionChannel(selSession, selected?._channel);
    let cancelled = false;
    const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');

    (async () => {
      try {
        if (channel === 'whatsapp') {
          const res = await fetch(
            `${apiBase}/tenant/whatsapp/conversations?session_id=${encodeURIComponent(selSession)}&limit=100`,
            { headers: { ...adminHeaders(), 'X-Tenant-Id': tenantId } }
          );
          const data = await res.json();
          if (cancelled) return;
          const rows = data?.conversations ?? [];
          setConvos(prev => {
            const others = prev.filter(c => c.session_id !== selSession);
            return [...others, ...rows];
          });
        } else {
          const res = await fetch(
            `${apiBase}/tenant/conversations?session_id=${encodeURIComponent(selSession)}&limit=100`,
            { headers: adminHeaders() }
          );
          const data = await res.json();
          if (cancelled) return;
          const rows = data?.conversations ?? [];
          setConvos(prev => {
            const others = prev.filter(c => c.session_id !== selSession);
            return [...others, ...rows];
          });
        }
      } catch (e) {
        console.error('Failed to load session messages', e);
      }
    })();

    return () => { cancelled = true; };
  }, [selSession, tenantId, sessions]);

   const hasWhatsAppSessions = sessions.some(s => getSessionChannel(s.session_id, s._channel) === 'whatsapp');
   const hasWhatsAppCredentials = Boolean(waCredentials.phone_number_id || waCredentials.waba_id || waCredentials.token);
   const isWhatsAppEnabled = isWhatsAppChannelEnabled || waStatus.connected || hasWhatsAppCredentials || hasWhatsAppSessions;

  const handleSaveConfig = async () => {
    setIsSavingCfg(true);
    try {
       const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/bot-config`, {
         method: 'POST',
         headers: { 'Content-Type': 'application/json', ...adminHeaders() },
         body: JSON.stringify(cfg)
       });
       if (res.ok) alert("✅ Settings saved successfully!");
    } catch (e) { alert("❌ Failed to save settings."); }
    finally { setIsSavingCfg(false); }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('category', 'general');
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge/upload`, {
        method: 'POST',
        headers: { 'Authorization': adminHeaders().Authorization }, 
        body: formData
      });
      if (res.ok) { fetchKnowledge(); }
    } catch (e) { console.error("Upload failed", e); }
    finally { setIsUploading(false); if (fileInputRef.current) fileInputRef.current.value = ''; }
  };

  const regenerateApiKey = async () => {
    if (!confirm("Are you sure you want to regenerate your API key? All existing integrations will break.")) return;
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/api-key/regenerate`, {
        method: 'POST',
        headers: adminHeaders()
      });
      const data = await res.json();
      if (data.success) {
        alert("✅ API Key regenerated successfully!");
        refreshTenant?.(); 
      } else {
        alert("❌ Failed to regenerate API key: " + (data.error || "Unknown error"));
      }
    } catch (e) {
      console.error("Failed to regenerate API key", e);
      alert("❌ API regeneration failed.");
    }
  };

  const handleDeleteDoc = async (filename: string) => {
    if (!confirm(`Delete ${filename}?`)) return;
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge/${encodeURIComponent(filename)}`, {
        method: 'DELETE', headers: adminHeaders()
      });
      if (res.ok) { fetchKnowledge(); }
    } catch (e) { console.error("Delete failed", e); }
  };

  const handleSummarize = async (sid: string) => {
    setLoadingSummary(prev => ({ ...prev, [sid]: true }));
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/conversations/${sid}/summarize`, {
        method: 'POST', headers: adminHeaders()
      });
      const data = await res.json();
      if (data.summary) setSummaries(prev => ({ ...prev, [sid]: data.summary }));
    } catch (e) { console.error(e); }
    finally { setLoadingSummary(prev => ({ ...prev, [sid]: false })); }
  };

  const handleToggleHandoff = async () => {
    if (!selSession || togglingHandoff[selSession]) return;
    const selected = sessions.find(s => s.session_id === selSession);
    const channel = getSessionChannel(selSession, selected?._channel);
    const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');

    setTogglingHandoff(prev => ({ ...prev, [selSession]: true }));
    try {
      if (channel === 'whatsapp') {
        const currentPaused = Boolean(selected?.bot_paused);
        const res = await fetch(`${apiBase}/tenant/whatsapp/toggle-bot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
          body: JSON.stringify({ session_id: selSession, bot_paused: !currentPaused }),
        });
        const data = await res.json();
        if (data.success) {
          setSessions(prev =>
            prev.map(s =>
              s.session_id === selSession ? { ...s, bot_paused: !currentPaused } : s
            )
          );
        } else {
          alert(data.error || 'Failed to toggle WhatsApp handoff.');
        }
      } else {
        const currentlyHuman = Boolean(websiteHumanMode[selSession] || selected?.mode === 'human');
        const nextHuman = !currentlyHuman;
        const endpoint = nextHuman
          ? `${apiBase}/admin/sessions/${encodeURIComponent(selSession)}/takeover`
          : `${apiBase}/admin/sessions/${encodeURIComponent(selSession)}/release`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.detail?.error || err?.detail || 'Failed to update mode');
        }
        setWebsiteHumanMode(prev => ({ ...prev, [selSession]: nextHuman }));
        setSessions(prev =>
          prev.map(s =>
            s.session_id === selSession ? { ...s, mode: nextHuman ? 'human' : 'ai' } : s
          )
        );
      }
    } catch (e: any) {
      console.error('Toggle handoff failed', e);
      alert(e?.message || 'Failed to toggle human handoff.');
    } finally {
      setTogglingHandoff(prev => ({ ...prev, [selSession]: false }));
    }
  };

  const handleSendHandoff = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = handoffInput.trim();
    if (!text || !selSession || sendingHandoff || !isSessionHuman(selSession)) return;

    const selected = sessions.find(s => s.session_id === selSession);
    const channel = getSessionChannel(selSession, selected?._channel);
    const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');

    const optimistic = {
      id: `optimistic-${Date.now()}`,
      session_id: selSession,
      content: text,
      role: channel === 'whatsapp' ? 'assistant' : 'admin',
      created_at: new Date().toISOString(),
    };
    setConvos(prev => [...prev, optimistic]);
    setHandoffInput('');
    setSendingHandoff(true);

    try {
      if (channel === 'whatsapp') {
        const res = await fetch(`${apiBase}/tenant/whatsapp/send-message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
          body: JSON.stringify({
            phone_number: selSession,
            session_id: selSession,
            content: text,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          alert('Failed to send message: ' + (data.error || 'Unknown error'));
        }
      } else {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          alert('Live connection is not ready yet. Wait a moment and try again.');
          return;
        }
        ws.send(JSON.stringify({ session_id: selSession, text }));
      }
    } catch (err) {
      console.error('Send handoff failed', err);
      alert('Failed to send message.');
    } finally {
      setSendingHandoff(false);
      handoffInputRef.current?.focus();
    }
  };

  // Admin websocket — website human replies + WhatsApp live pause/message events
  useEffect(() => {
    if (!tenantId) return;
    const wsUrl = toAdminWsUrl(tenantId);
    if (!wsUrl) return;

    let cleanedUp = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (cleanedUp) return;
      socket = new WebSocket(wsUrl);
      wsRef.current = socket;

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data || '{}'));
          if (data.type === 'bot_paused') {
            const sid = String(data.session_id || '');
            const paused = Boolean(data.bot_paused);
            setSessions(prev =>
              prev.map(s => (s.session_id === sid ? { ...s, bot_paused: paused } : s))
            );
            return;
          }
          if (data.type === 'new_message' && data.message) {
            const sid = String(data.session_id || data.message.session_id || '');
            const msg = { ...data.message, session_id: sid };
            setConvos(prev => {
              const exists = prev.some(
                m =>
                  m.session_id === sid &&
                  String(m.content || '') === String(msg.content || '') &&
                  String(m.created_at || '') === String(msg.created_at || '')
              );
              if (exists) return prev;
              return [...prev, msg];
            });
            return;
          }
          // Website live user/admin events: { session_id, role, text }
          const sid = String(data.session_id || '').trim();
          const text = String(data.text || '').trim();
          if (sid && text) {
            setConvos(prev => [
              ...prev,
              {
                session_id: sid,
                content: text,
                role: String(data.role || 'user').toLowerCase(),
                created_at: new Date().toISOString(),
              },
            ]);
            if (String(data.mode || '').toLowerCase() === 'human') {
              setWebsiteHumanMode(prev => ({ ...prev, [sid]: true }));
            }
          }
        } catch {
          // ignore malformed events
        }
      };

      socket.onclose = () => {
        if (cleanedUp) return;
        reconnectTimer = setTimeout(connect, 3000);
      };
    };

    connect();

    return () => {
      cleanedUp = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      if (wsRef.current === socket) wsRef.current = null;
    };
  }, [tenantId]);

  // SSE listener — receives Redis-published events (user messages via HTTP, bot replies, etc.)
  // This is essential because user messages sent via HTTP /chat/stream are published to Redis
  // but never forwarded through the admin WebSocket.
  useEffect(() => {
    if (!tenantId) return;
    const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
    const sseUrl = `${apiBase}/admin/live-stream/${encodeURIComponent(tenantId)}`;

    let es: EventSource | null = null;
    let cleanedUp = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cleanedUp) return;
      es = new EventSource(sseUrl);

      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'new_message' && data.message) {
            const sid = String(data.session_id || data.message.session_id || '');
            const msg = { ...data.message, session_id: sid };
            setConvos(prev => {
              const exists = prev.some(
                m =>
                  m.session_id === sid &&
                  String(m.content || '') === String(msg.content || '') &&
                  String(m.created_at || '') === String(msg.created_at || '')
              );
              if (exists) return prev;
              return [...prev, msg];
            });
          }
          if (data.type === 'human_mode_active') {
            const sid = String(data.session_id || '');
            if (sid) {
              setWebsiteHumanMode(prev => ({ ...prev, [sid]: true }));
            }
          }
        } catch {
          // ignore malformed
        }
      };

      es.onerror = () => {
        if (cleanedUp) return;
        es?.close();
        retryTimer = setTimeout(connect, 5000);
      };
    };

    connect();

    return () => {
      cleanedUp = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [tenantId]);

  useEffect(() => {
    setHandoffInput('');
  }, [selSession]);

  const embedCode = buildWidgetEmbedSnippet(tenant?.api_key || "", {
    theme: widgetTheme,
    channel: "website",
  });

  // ─── RENDERERS ───

  if (showSettings) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-background/80 backdrop-blur-md">
        <div className="bg-panel border border-panel-border rounded-2xl shadow-xl w-full h-[85vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
           {/* Modal Header */}
           <div className="p-6 border-b border-panel-border flex items-center justify-between bg-input-bg shrink-0">
              <div className="flex items-center gap-4">
                 {activeSettingTab !== 'menu' && (
                    <button onClick={() => setActiveSettingTab('menu')} className="w-8 h-8 flex items-center justify-center rounded-xl bg-panel border border-panel-border text-muted hover:text-foreground hover:scale-110 transition-all shadow-sm btn-glow-blue">
                       <ArrowLeft size={16} />
                    </button>
                 )}
                 <div>
                    <h2 className="font-bold text-xl text-foreground">
                       {activeSettingTab === 'credits' ? 'Plan & Usage' : 
                        activeSettingTab === 'persona' ? 'Bot Personality' : 
                        activeSettingTab === 'knowledge' ? 'Knowledge Base' :
                        activeSettingTab === 'whatsapp' ? 'WhatsApp Connectivity' :
                        activeSettingTab === 'apikey' ? 'API Key & Credentials' :
                        activeSettingTab === 'aesthetics' ? 'Widget Design' : 'Unified Bot Settings'}
                    </h2>
                    <p className="text-xs text-muted font-medium">Manage your combined Website and WhatsApp AI state.</p>
                 </div>
              </div>
              <button onClick={() => { setShowSettings(false); setActiveSettingTab('menu'); }} className="w-8 h-8 flex items-center justify-center rounded-xl bg-input-bg text-muted hover:bg-muted/10 hover:scale-110 transition-all btn-glow-red">
                 <X size={18} />
              </button>
           </div>

            {/* Modal Content */}
           <div className="flex-1 overflow-y-auto p-6">
              {activeSettingTab === 'menu' ? (
                 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-w-4xl mx-auto pt-10">
                    {[
                       { id: 'credits', title: 'Plan & Usage', desc: 'Shared monthly conversation pool.', icon: Zap, color: 'text-blue-600', bg: 'bg-blue-500/10' },
                       { id: 'persona', title: 'AI Persona', desc: 'Define shared behavior and tone.', icon: Bot, color: 'text-purple-600', bg: 'bg-purple-500/10' },
                       { id: 'knowledge', title: 'Knowledge Base', desc: 'Manage training data for the bot.', icon: Database, color: 'text-amber-600', bg: 'bg-amber-500/10' },
                       { id: 'whatsapp', title: 'Meta Cloud API', desc: 'WhatsApp Business API keys.', icon: Key, color: 'text-[#075e54]', bg: 'bg-[#075e5410]' },
                       { id: 'apikey', title: 'API Key', desc: 'Private API Key for integrations.', icon: Key, color: 'text-emerald-600', bg: 'bg-emerald-500/10' },
                       { id: 'aesthetics', title: 'Widget Styling', desc: 'Website chat button design.', icon: Palette, color: 'text-pink-600', bg: 'bg-pink-500/10' },
                    ].map(item => (
                       <button key={item.id} onClick={() => setActiveSettingTab(item.id as any)} className="text-left p-6 border border-panel-border rounded-2xl hover:border-blue-500/50 hover:bg-muted/5 transition-all group flex flex-col gap-4 btn-glow-blue">
                          <div className={`w-12 h-12 rounded-xl ${item.bg} ${item.color} flex items-center justify-center shrink-0 shadow-sm border border-panel-border`}>
                             <item.icon size={22} />
                          </div>
                          <div>
                             <h4 className="font-bold text-foreground group-hover:text-blue-600 transition-colors">{item.title}</h4>
                             <p className="text-xs text-muted mt-1">{item.desc}</p>
                          </div>
                       </button>
                    ))}
                 </div>
              ) : activeSettingTab === 'credits' ? (
                   <div className="max-w-2xl mx-auto">
                     <CreditManager 
                       feature={{ id: 'unified_bot', name: 'Unified Bot', allocated_credits: allocatedCredits }}
                       mainBalance={mainBalance}
                       onSuccess={refreshBalances}
                     />
                   </div>
              ) : activeSettingTab === 'persona' ? (
                 <div className="max-w-2xl mx-auto space-y-6">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-muted uppercase tracking-widest">Bot Name</label>
                        <input value={cfg.bot_name} onChange={e => setCfg({...cfg, bot_name: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-sm text-foreground outline-none focus:border-blue-500/50" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-muted uppercase tracking-widest">Tone</label>
                        <select value={cfg.tone} onChange={e => setCfg({...cfg, tone: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-sm text-foreground outline-none focus:border-blue-500/50">
                           {['Professional','Friendly','Casual','Formal'].map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                       <label className="text-[10px] font-bold text-muted uppercase tracking-widest">Persona / Instructions</label>
                       <textarea value={cfg.persona} onChange={e => setCfg({...cfg, persona: e.target.value})} className="w-full p-4 bg-input-bg border border-panel-border rounded-2xl text-sm text-foreground min-h-[150px] outline-none focus:border-blue-500/50" placeholder="Define the shared logic for both Website and WhatsApp..." />
                    </div>
                    <button onClick={handleSaveConfig} className="w-full py-3 bg-blue-600 text-white font-bold rounded-xl text-sm hover:bg-blue-700 hover:scale-[1.02] shadow-lg shadow-blue-500/20 transition-all flex items-center justify-center gap-2 btn-glow-blue">
                       {isSavingCfg ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />} SAVE ALL CHANGES
                    </button>
                 </div>
              ) : activeSettingTab === 'knowledge' ? (
                 <div className="max-w-2xl mx-auto space-y-6">
                    <div className="flex items-center justify-between p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl">
                       <div className="flex items-center gap-3">
                          <Database size={20} className="text-amber-600" />
                          <div className="text-sm font-bold text-amber-600 dark:text-amber-400">Training Documents</div>
                       </div>
                       <button onClick={() => fileInputRef.current?.click()} className="px-4 py-2 bg-panel border border-amber-500/20 text-amber-600 rounded-xl text-xs font-bold hover:bg-amber-500/10 transition-all flex items-center gap-2 shadow-sm relative btn-glow-amber">
                          {isUploading ? <RefreshCw size={14} className="animate-spin" /> : <Upload size={14} />} UPLOAD FILE
                       </button>
                       <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileUpload} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                       {isFetchingDocs ? (
                          <div className="col-span-2 flex justify-center py-10"><RefreshCw className="animate-spin text-muted" /></div>
                       ) : docs.length === 0 ? (
                          <div className="col-span-2 text-center py-20 text-muted text-xs font-medium uppercase tracking-widest">No Documents Found</div>
                       ) : (
                          docs.map((doc, idx) => (
                             <div key={idx} className="p-3 bg-panel border border-panel-border rounded-xl shadow-sm flex items-center justify-between group">
                                <div className="flex items-center gap-2 min-w-0">
                                   <FileText size={14} className="text-muted shrink-0" />
                                   <span className="text-xs font-medium text-foreground truncate">{doc.filename}</span>
                                </div>
                                <button onClick={() => handleDeleteDoc(doc.filename)} className="p-1.5 text-muted hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-all opacity-0 group-hover:opacity-100">
                                   <Trash2 size={12} />
                                </button>
                             </div>
                          ))
                       )}
                    </div>
                 </div>
              ) : activeSettingTab === 'whatsapp' ? (
                 <div className="max-w-2xl mx-auto space-y-6">
                    <div className="flex flex-col items-center p-8 bg-[#075e5410] border border-[#075e5420] rounded-2xl gap-4">
                       <MessageCircle size={48} className="text-[#075e54]" />
                       <div className="text-center">
                          <h3 className="font-bold text-lg text-foreground">WhatsApp Business API</h3>
                          <p className="text-sm text-muted">Connect your WhatsApp Business account via Meta to enable messaging through our platform.</p>
                       </div>
                       
                       {waStatus.connected ? (
                          <div className="w-full flex flex-col items-center gap-4 mt-4">
                             <div className="flex items-center gap-2 text-[#3b82f6] bg-[#3b82f610] border border-[#3b82f630] px-4 py-2 rounded-xl text-sm font-bold">
                                <CheckCircle2 size={18} /> Connected ({waStatus.phone})
                             </div>
                             <button onClick={disconnectWhatsAppAction} className="px-6 py-2 border border-red-500/30 text-red-500 hover:bg-red-500/10 hover:scale-105 rounded-xl font-bold text-xs transition-all uppercase tracking-widest btn-glow-red">Disconnect</button>
                          </div>
                       ) : (
                          <button onClick={connectWhatsApp} disabled={waConnecting} className="mt-4 px-8 py-3 bg-[#075e54] text-white font-bold rounded-xl flex items-center gap-2 hover:bg-[#054d44] transition-all shadow-lg shadow-[#075e5420] btn-glow-green">
                             {waConnecting ? <RefreshCw size={18} className="animate-spin" /> : <Link2 size={18} />}
                             CONNECT VIA META
                          </button>
                       )}
                    </div>
                    
                    <div className="mt-8 border-t border-panel-border pt-6">
                        <h4 className="text-sm font-bold text-foreground mb-4">Manual Configuration (Legacy)</h4>
                        <div className="grid grid-cols-2 gap-4">
                           <div className="space-y-2">
                              <label className="text-[10px] font-bold text-muted uppercase tracking-widest">Phone Number ID</label>
                              <input value={waCredentials.phone_number_id} onChange={e => setWaCredentials({...waCredentials, phone_number_id: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-xs text-foreground outline-none focus:border-[#075e54]" />
                           </div>
                           <div className="space-y-2">
                              <label className="text-[10px] font-bold text-muted uppercase tracking-widest">WABA ID</label>
                              <input value={waCredentials.waba_id} onChange={e => setWaCredentials({...waCredentials, waba_id: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-xs text-foreground outline-none focus:border-[#075e54]" />
                           </div>
                        </div>
                        <div className="space-y-2 mt-4">
                           <label className="text-[10px] font-bold text-muted uppercase tracking-widest">Permanent Access Token</label>
                           <input type="password" value={waCredentials.token} onChange={e => setWaCredentials({...waCredentials, token: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-xs text-foreground outline-none focus:border-[#075e54]" />
                        </div>
                        <button
                          type="button"
                          onClick={handleSaveManualWaCreds}
                          disabled={isSavingCreds}
                          className="w-full mt-4 py-3 bg-panel border-2 border-[#075e5430] text-[#075e54] font-bold rounded-xl text-xs tracking-widest uppercase hover:bg-[#075e5410] hover:scale-[1.02] transition-all btn-glow-green disabled:opacity-50"
                        >
                          {isSavingCreds ? 'Saving…' : 'Save Manual Auth'}
                        </button>
                    </div>
                 </div>
              ) : activeSettingTab === 'apikey' ? (
                  <div className="w-full animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-2xl mx-auto">
                     <div className="bg-panel rounded-2xl border border-panel-border overflow-hidden shadow-sm">
                        <div className="flex border-b border-panel-border px-8 py-5 justify-between items-center bg-input-bg">
                           <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center border border-panel-border shadow-sm">
                                 <Key size={18} />
                              </div>
                              <h3 className="font-bold text-foreground">API Credentials</h3>
                           </div>
                        </div>
                        
                        <div className="p-8 space-y-8">
                           <div className="p-6 bg-blue-500/5 border border-blue-500/10 rounded-2xl flex flex-col md:flex-row md:items-center gap-6">
                              <div className="w-16 h-16 rounded-2xl bg-blue-500/10 flex items-center justify-center text-blue-600 shrink-0">
                                 <ShieldCheck size={32} />
                              </div>
                              <div className="space-y-1">
                                 <h4 className="font-bold text-foreground">Active Token</h4>
                                 <p className="text-sm text-muted">Use this key to authenticate requests from your custom widgets or backend integrations.</p>
                              </div>
                           </div>

                           <div className="space-y-4">
                              <div className="text-[10px] font-bold text-muted uppercase tracking-widest">Your Private API Key</div>
                              <div className="flex items-center gap-3">
                                 <div className="flex-1 bg-input-bg border border-panel-border rounded-xl px-5 py-3 font-mono text-sm text-blue-600 overflow-hidden truncate">
                                    {tenant?.api_key || '••••••••••••••••••••••••••••••••'}
                                 </div>
                                 <button 
                                   onClick={() => {
                                     if (!tenant?.api_key) return;
                                     navigator.clipboard.writeText(tenant.api_key);
                                     alert("Copied to clipboard!");
                                   }}
                                   className="p-3 bg-panel border border-panel-border rounded-xl text-muted hover:text-blue-600 hover:border-blue-500/30 hover:scale-110 transition-all shadow-sm btn-glow-blue"
                                 >
                                    <ClipboardIcon size={20} />
                                 </button>
                              </div>
                           </div>

                           <div className="pt-6 border-t border-panel-border flex flex-col md:flex-row items-center justify-between gap-6">
                              <div className="space-y-1">
                                 <h4 className="font-bold text-foreground text-sm">Regenerate Key</h4>
                                 <p className="text-[11px] text-muted">Instantly invalidate the existing key and create a new one.</p>
                              </div>
                              <button 
                                onClick={regenerateApiKey}
                                className="px-6 py-2.5 border border-red-500/20 text-red-500 hover:bg-red-500/5 hover:scale-105 rounded-xl text-xs font-bold transition-all uppercase tracking-widest btn-glow-red"
                              >
                                 Regenerate
                              </button>
                           </div>
                        </div>
                     </div>
                     
                     <div className="mt-8 p-6 bg-panel rounded-2xl border border-panel-border flex items-center gap-4">
                        <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center border border-amber-500/20">
                           <AlertTriangle size={20} />
                        </div>
                        <div className="text-[11px] text-muted font-medium leading-relaxed">
                           <strong>Important:</strong> Regenerating your API key will immediately stop all active bots using the old key. You must update your integration code manually after regenerating.
                        </div>
                     </div>
                  </div>
               ) : (
                 <div className="max-w-2xl mx-auto space-y-8">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                       <div className="space-y-6">
                          <div className="space-y-2">
                             <label className="text-[10px] font-bold text-muted uppercase tracking-widest">Widget Accent Color</label>
                             <div className="flex items-center gap-4 p-3 bg-input-bg border border-panel-border rounded-xl">
                                <input type="color" value={widgetTheme} onChange={e => setWidgetTheme(e.target.value)} className="w-8 h-8 rounded-lg border-none p-0 cursor-pointer bg-transparent" />
                                <span className="text-xs font-mono font-bold text-muted uppercase">{widgetTheme}</span>
                             </div>
                          </div>
                          <div className="space-y-4">
                             <div className="text-[10px] font-bold text-muted uppercase tracking-widest">Embed Snippet</div>
                             <div className="relative">
                                <code className="block p-4 bg-gray-900 border border-gray-800 text-blue-300 text-[10px] font-mono rounded-xl overflow-x-auto whitespace-pre h-[120px]">
                                   {embedCode}
                                </code>
                                <button onClick={() => { navigator.clipboard.writeText(embedCode); alert("Copied!"); }} className="absolute top-2 right-2 p-2 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-all">
                                   <ClipboardIcon size={14} />
                                </button>
                             </div>
                          </div>
                       </div>
                       <div className="bg-input-bg rounded-2xl border border-panel-border p-6 flex items-end justify-center relative h-[250px] shadow-inner">
                          <div className="absolute top-4 left-4 text-[9px] font-bold text-muted uppercase tracking-widest">Widget Preview</div>
                          <div className="w-14 h-14 rounded-full shadow-2xl animate-bounce flex items-center justify-center text-white" style={{ backgroundColor: widgetTheme }}>
                             <Bot size={24} />
                          </div>
                       </div>
                    </div>
                 </div>
              )}
           </div>
        </div>
      </div>
    );
  }

  return (
    <div className="font-sans">
      <div className="space-y-6">

        {/* 1. Universal Header */}
        <div className="bg-panel rounded-2xl p-6 shadow-sm border border-panel-border flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-blue-500/10 text-blue-600 rounded-xl flex items-center justify-center border border-blue-500/20 shadow-sm">
              <Smartphone size={28} strokeWidth={2.5} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground tracking-tight">Unified Assistant</h1>
              <p className="text-sm text-muted font-medium">Synced AI intelligence across Website & WhatsApp.</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center bg-input-bg px-4 py-2 rounded-xl border border-panel-border gap-3">
               <div className="flex flex-col text-right mr-2">
                 <span className="text-[9px] font-bold text-muted uppercase tracking-wider mb-0.5">BOT BUDGET</span>
                 <div className="flex items-center gap-1 justify-end">
                    <span className="font-extrabold text-foreground text-sm">{allocatedCredits.toLocaleString()}</span>
                    <span className="text-[10px] font-bold text-muted">CR</span>
                 </div>
                         <span className="text-[10px] font-semibold text-muted">conversations left</span>
               </div>
               {onManageCredits && (
                  <button onClick={() => { setActiveSettingTab('credits'); setShowSettings(true); }} className="p-2 bg-blue-500/10 text-blue-600 rounded-lg border border-blue-500/20 hover:bg-blue-500/20 transition-all">
                    <Zap size={16} fill="currentColor" />
                  </button>
               )}
            </div>
            
                  <div className="flex items-center gap-3 bg-panel px-3 py-1.5 rounded-xl border border-panel-border shadow-sm cursor-pointer hover:bg-muted/5 transition-all" onClick={() => !isSavingToggle && toggleBotOn()}>
               <span className={`text-[10px] font-bold transition-colors duration-200 ${isBotOn ? 'text-blue-600' : 'text-muted'}`}>
                 {isBotOn ? 'ONLINE' : 'OFFLINE'}
               </span>
               <button className={`w-10 h-5 rounded-full transition-colors duration-200 flex items-center p-0.5 ${isBotOn ? 'bg-blue-600' : 'bg-muted/30'}`}>
                 <div className={`w-4 h-4 bg-white rounded-full shadow-sm transform transition-transform duration-200 ${isBotOn ? 'translate-x-5' : 'translate-x-0'}`}></div>
               </button>
            </div>

            <button onClick={() => setShowSettings(true)} className="p-2.5 text-muted hover:text-foreground bg-panel border border-panel-border rounded-xl hover:bg-muted/5 transition-all shadow-sm">
               <Settings size={20} />
            </button>
          </div>

        </div>

        <div className="flex items-center gap-1 bg-input-bg p-1 rounded-xl border border-panel-border w-fit mb-6 mt-2">
           {[
             { id: 'conversations', label: 'Conversations', icon: <MessageSquare size={14} /> },
             { id: 'leads', label: 'Leads', icon: <UserIcon size={14} /> },
             { id: 'meetings', label: 'Meetings', icon: <Calendar size={14} /> },
           ].map(t => (
             <button
               key={t.id}
               onClick={() => setMainTab(t.id as any)}
               className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
                 mainTab === t.id 
                   ? 'bg-panel text-blue-600 shadow-sm border border-panel-border' 
                   : 'text-muted hover:text-foreground'
               }`}
             >
               {t.icon}
               {t.label}
             </button>
           ))}
        </div>

        {mainTab === 'conversations' && (
         <>
         {isBotOn ? (
            <>
             {/* 2. Combined Analytics Grid */}
             <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                {[
                  { title: 'Inbound Chats', value: analytics.total_chats, icon: MessageSquare, color: 'text-[#275544]', bg: 'bg-[#336B55]/10' },
                  { title: 'WhatsApp Messages', value: analytics.total_wa_messages, icon: Phone, color: 'text-[#275544]', bg: 'bg-[#336B55]/10' },
                  { title: 'Total Leads', value: analytics.total_leads, icon: UserIcon, color: 'text-[#275544]', bg: 'bg-[#336B55]/10' },
                  { title: 'Knowledge Size', value: analytics.total_docs, icon: Database, color: 'text-[#275544]', bg: 'bg-[#336B55]/10' },
                  { title: 'Meeting Scheduled', value: analytics.meetings_scheduled, icon: Calendar, color: 'text-[#275544]', bg: 'bg-[#336B55]/10' },
                  { title: 'Avg. Response', value: '< 1.5s', icon: Clock, color: 'text-[#275544]', bg: 'bg-[#336B55]/10' },
                ].map((stat, i) => (
                  <div key={i} className="bg-panel p-5 rounded-2xl border border-panel-border shadow-sm flex flex-col justify-between hover:border-blue-500/50 transition-all group">
                     <div className="flex items-center justify-between mb-4">
                       <div className={`w-10 h-10 rounded-xl ${stat.bg} flex items-center justify-center ${stat.color} border border-panel-border`}>
                         <stat.icon size={20} />
                       </div>
                       <TrendingUp size={14} className="text-muted group-hover:text-blue-500 transition-colors" />
                     </div>
                     <div>
                         <div className="text-2xl font-bold text-foreground">{stat.value}</div>
                         <div className="text-[10px] font-bold text-muted uppercase tracking-widest mt-1.5">{stat.title}</div>
                     </div>
                  </div>
                ))}
             </div>
 
             {/* 3. The Central Hub (Conversations) */}
             <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col min-h-[700px]">
                <div className="flex border-b border-panel-border px-8 py-5 justify-between items-center bg-input-bg">
                   <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg ${activeTab === 'website' ? 'bg-blue-500/10 text-blue-600' : 'bg-[#075e5410] text-[#075e54]'} flex items-center justify-center border border-panel-border shadow-sm`}>
                         {activeTab === 'website' ? <Globe size={18} /> : <MessageCircle size={18} />}
                      </div>
                      <h3 className="font-bold text-foreground">{activeTab === 'website' ? 'Website Live Console' : 'WhatsApp Business Stream'}</h3>
                   </div>
                   <div className="flex items-center gap-4">
                      {/* Channel Switcher */}
                      <div className="flex bg-panel border border-panel-border p-1 rounded-xl">
                         <button 
                            onClick={() => { setActiveTab('website'); setSelSession(null); }} 
                            className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${activeTab === 'website' ? 'bg-input-bg text-blue-600 shadow-sm border border-panel-border' : 'text-muted border border-transparent'}`}
                         >
                            <Globe size={14} /> WEBSITE
                         </button>
                         <div className="relative group">
                            <button 
                               onClick={() => {
                                 if (isWhatsAppEnabled) {
                                   setActiveTab('whatsapp');
                                   setSelSession(null);
                                   return;
                                 }
                                 openWhatsAppSettings();
                               }} 
                               className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                 !isWhatsAppEnabled
                                   ? 'text-muted/50 opacity-70 border border-transparent hover:text-muted'
                                   : activeTab === 'whatsapp'
                                     ? 'bg-input-bg text-[#075e54] shadow-sm border border-panel-border'
                                     : 'text-muted border border-transparent'
                               }`}
                            >
                               <MessageCircle size={14} /> WHATSAPP
                               {!isWhatsAppEnabled && <Lock size={12} className="text-muted/40" />}
                            </button>
                            {!isWhatsAppEnabled && (
                               <div className="absolute top-full left-1/2 -translate-x-1/2 mt-2 px-3 py-2 bg-gray-900 text-white text-[10px] font-medium rounded-lg shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap pointer-events-none z-50 border border-white/10">
                                  <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-gray-900 rotate-45 border-l border-t border-white/10" />
                                  Locked. Click to open Settings {'>'} WhatsApp Connectivity.
                               </div>
                            )}
                         </div>
                      </div>
                      <button onClick={fetchAllData} className="p-2 text-muted hover:text-blue-600 transition-colors">
                         <RefreshCw size={18} className={fetchingSessions ? 'animate-spin' : ''} />
                      </button>
                   </div>
                </div>
 
                <div className="flex-1 flex flex-col lg:flex-row h-full overflow-hidden">
                   {/* Left: Session List Sidebar */}
                   <div className="w-full lg:w-[320px] border-r border-panel-border flex flex-col bg-panel overflow-hidden">
                      <div className="p-4 shrink-0">
                         <div className="bg-input-bg rounded-xl flex items-center px-4 py-2 gap-3 border border-panel-border">
                            <Search size={16} className="text-muted" />
                            <input type="text" placeholder={`Filter ${activeTab} sessions...`} value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="bg-transparent text-sm w-full outline-none text-foreground placeholder:text-muted" />
                         </div>
                      </div>
                      
                      <div className="flex-1 overflow-y-auto p-2 space-y-1">
                         {(() => {
                            const tabSessions = sessions
                              .filter(s => getSessionChannel(s.session_id, s._channel) === activeTab)
                              .filter(s => {
                                if (!searchQuery.trim()) return true;
                                const q = searchQuery.toLowerCase();
                                return (
                                  s.session_id.toLowerCase().includes(q) ||
                                  (s.content || '').toLowerCase().includes(q) ||
                                  (s.user_email || '').toLowerCase().includes(q) ||
                                  formatSessionLabel(s.session_id, activeTab).toLowerCase().includes(q)
                                );
                              });
                            if (tabSessions.length === 0) return (
                               <div className="flex flex-col items-center justify-center p-10 text-center space-y-4 opacity-40 h-full">
                                  <Bot size={32} className="text-muted" />
                                  <div className="text-[10px] font-bold uppercase tracking-widest text-muted">
                                    {searchQuery.trim()
                                      ? `No matches for "${searchQuery}"`
                                      : activeTab === 'whatsapp'
                                        ? 'No WhatsApp chats yet — messages appear here from Meta / whatsapp_log'
                                        : `No active ${activeTab} chats`}
                                  </div>
                               </div>
                            );
                            return tabSessions.map((s, i) => {
                               const ch = getSessionChannel(s.session_id, s._channel);
                               const label = formatSessionLabel(s.session_id, ch);
                               const human =
                                 ch === 'whatsapp'
                                   ? Boolean(s.bot_paused)
                                   : Boolean(websiteHumanMode[s.session_id] || s.mode === 'human');
                               return (
                                  <button 
                                     key={`${ch}-${s.session_id}-${i}`} 
                                     onClick={() => setSelSession(s.session_id)} 
                                     className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl transition-all ${selSession === s.session_id ? (ch === 'whatsapp' ? 'bg-[#075e5410] border-[#075e5420]' : 'bg-blue-500/10 border-blue-500/20 shadow-sm') : 'hover:bg-muted/5 border-transparent'} border`}
                                  >
                                     <div className="relative">
                                        <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${ch === 'whatsapp' ? 'bg-green-500/10 text-green-600' : 'bg-blue-500/10 text-blue-600'}`}>
                                           {label.replace(/^\+/, '').slice(-2).toUpperCase()}
                                        </div>
                                        {/* Channel badge */}
                                        <div className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center text-[8px] border-2 border-panel shadow-sm ${
                                          ch === 'whatsapp' ? 'bg-[#25D366] text-white' : 'bg-blue-500 text-white'
                                        }`}>
                                           {ch === 'whatsapp' ? <MessageCircle size={8} /> : <Globe size={8} />}
                                        </div>
                                     </div>
                                     <div className="flex-1 text-left min-w-0">
                                        <div className="flex justify-between items-center mb-0.5">
                                           <span className="font-bold text-xs text-foreground truncate">
                                             {label}
                                           </span>
                                           <div className="flex items-center gap-1.5 shrink-0">
                                              {human && (
                                                <span className="text-[8px] font-bold text-amber-600 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">
                                                  MANUAL
                                                </span>
                                              )}
                                              <span className="text-[9px] font-bold text-muted">
                                                 {new Date(s.created_at).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}
                                              </span>
                                           </div>
                                        </div>
                                        <div className="text-[11px] text-muted truncate italic">&quot;{s.content || '...'}&quot;</div>
                                     </div>
                                  </button>
                               );
                            });
                         })()}
                      </div>
                   </div>
 
                   {/* Right: Active Chat Hub */}
                   <div className="flex-1 flex flex-col bg-panel dark:bg-[#0b141a] relative overflow-hidden">
                      {selSession ? (
                         <div className="flex flex-col h-full bg-cover bg-center" style={activeTab === 'whatsapp' ? { backgroundImage: "url('https://user-images.githubusercontent.com/15075759/28719144-86dc0f70-73b1-11e7-911d-60d70fcded21.png')", backgroundBlendMode: 'overlay', opacity: 0.95 } : {}}>
                            {/* Chat Header */}
                            <div className="bg-input-bg/80 backdrop-blur-md px-6 py-4 flex items-center justify-between shrink-0 shadow-sm border-b border-panel-border z-10">
                               <div className="flex items-center gap-3">
                                  <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shadow-sm ${activeTab === 'whatsapp' ? 'bg-[#075e54] text-white' : 'bg-blue-600 text-white'}`}>
                                     {selSession.replace('wa_', '').slice(-2).toUpperCase()}
                                  </div>
                                  <div>
                                     <div className="text-sm font-bold text-foreground leading-tight">Session Details</div>
                                     <div className="flex items-center gap-3 mt-1">
                                        <div className={`text-[10px] font-bold uppercase tracking-tight ${isSessionHuman(selSession) ? 'text-amber-600' : (activeTab === 'whatsapp' ? 'text-[#075e54]' : 'text-blue-600')}`}>
                                            {isSessionHuman(selSession)
                                              ? 'Manual control — AI paused'
                                              : (activeTab === 'whatsapp' ? 'WhatsApp Direct' : 'Website Widget')}
                                        </div>
                                     </div>
                                  </div>
                               </div>
                               <div className="flex items-center gap-3">
                                  {(() => {
                                     const nid = getNormId(selSession);
                                     const stats = convoStats[nid] || { credits: 0 };
                                     return (
                                        <div className="flex items-center gap-2">
                                           <div className="flex items-center gap-1 text-[9px] font-bold text-blue-500 bg-blue-500/10 px-1.5 py-0.5 rounded border border-blue-500/20">
                                              <Zap size={9} fill="currentColor" /> {stats.credits.toLocaleString()}
                                           </div>
                                           <div className="text-[9px] font-bold text-muted">
                                              
                                           </div>
                                        </div>
                                     );
                                  })()}
                                  <button
                                     type="button"
                                     onClick={handleToggleHandoff}
                                     disabled={Boolean(togglingHandoff[selSession])}
                                     className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[10px] font-bold shadow-sm transition-all hover:scale-105 disabled:opacity-60 ${
                                       isSessionHuman(selSession)
                                         ? 'bg-amber-500/10 text-amber-600 border-amber-500/30'
                                         : 'bg-blue-500/10 text-blue-600 border-blue-500/30'
                                     }`}
                                     title="Toggle human handoff"
                                  >
                                     <span>
                                       {togglingHandoff[selSession]
                                         ? 'SYNCING...'
                                         : isSessionHuman(selSession)
                                           ? 'HUMAN MODE'
                                           : 'AI AUTO-REPLY'}
                                     </span>
                                     <div className={`w-8 h-4 rounded-full relative transition-colors ${isSessionHuman(selSession) ? 'bg-amber-500' : 'bg-blue-600'}`}>
                                       <div className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${isSessionHuman(selSession) ? 'left-0.5' : 'right-0.5'}`} />
                                     </div>
                                  </button>
                                  <button
                                     onClick={() => handleViewLead(selSession)}
                                     className="px-4 py-1.5 bg-pink-500/10 text-pink-500 text-[10px] font-bold rounded-xl border border-pink-500/20 hover:bg-pink-500/20 transition-all flex items-center gap-2"
                                  >
                                     <Heart size={12} fill="currentColor" /> VIEW LEAD
                                  </button>
                                  <button onClick={() => handleSummarize(selSession)} className="px-4 py-1.5 bg-foreground text-panel text-[10px] font-bold rounded-xl hover:opacity-80 transition-all flex items-center gap-2 shadow-lg">
                                     {loadingSummary[selSession] ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} />} AI INSIGHTS
                                  </button>
                               </div>
                            </div>
 
                            {/* Messages Area */}
                            <div className="flex-1 overflow-y-auto p-6 space-y-4">
                               {summaries[selSession] && (
                                  <div className="flex justify-center mb-6">
                                     <div className="bg-panel/90 backdrop-blur-lg text-foreground p-4 rounded-2xl border border-blue-500/20 shadow-xl max-w-md">
                                        <div className="text-[9px] font-bold uppercase tracking-[0.2em] mb-2 text-blue-600 flex items-center gap-2">
                                           <ActivityIcon size={12} /> AI Session Briefing
                                        </div>
                                        <p className="text-[11px] font-medium leading-relaxed italic text-muted">{summaries[selSession]}</p>
                                     </div>
                                  </div>
                               )}
 
                               {convos.filter(c => c.session_id === selSession).sort((a,b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).map((m, i) => (
                                  <div key={i} className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end animate-in fade-in slide-in-from-bottom-2 duration-300'}`}>
                                     <div className={`p-4 rounded-2xl text-[12px] font-medium max-w-[75%] shadow-sm relative ${m.role === 'user' ? 'bg-panel dark:bg-[#202c33] rounded-tl-none border border-panel-border/30 text-foreground' : (activeTab === 'whatsapp' ? 'bg-[#dcf8c6] dark:bg-[#005c4b] rounded-tr-none text-gray-800 dark:text-gray-100' : 'bg-blue-600 rounded-tr-none text-white')}`}>
                                        {m.content}
                                        <div className="flex items-center justify-end gap-1 mt-1">
                                           <span className={`text-[9px] font-bold uppercase opacity-50`}>
                                              {new Date(m.created_at).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}
                                           </span>
                                           {m.role !== 'user' && <Check size={12} className={activeTab === 'whatsapp' ? 'text-blue-500' : 'text-blue-200'} />}
                                        </div>
                                     </div>
                                  </div>
                               ))}
                            </div>
 
                            {/* Interactive Footer — composer only in HUMAN mode */}
                            {isSessionHuman(selSession) ? (
                              <form
                                onSubmit={handleSendHandoff}
                                className="bg-input-bg/80 backdrop-blur-md p-4 shrink-0 flex items-center gap-4 border-t border-amber-500/20"
                              >
                               <div className="flex items-center gap-4 text-muted">
                                  <Smile size={24} className="cursor-pointer hover:text-foreground" />
                                  <Paperclip size={24} className="cursor-pointer hover:text-foreground" />
                               </div>
                               <div className="flex-1">
                                  <input
                                    ref={handoffInputRef}
                                    type="text"
                                    value={handoffInput}
                                    onChange={(e) => setHandoffInput(e.target.value)}
                                    placeholder="Type a reply as human agent..."
                                    className="w-full bg-panel rounded-xl px-5 py-2.5 text-sm text-foreground outline-none border border-amber-500/20 focus:border-amber-500/50 transition-all font-medium"
                                    disabled={sendingHandoff}
                                  />
                               </div>
                               <button
                                 type="submit"
                                 disabled={sendingHandoff || !handoffInput.trim()}
                                 className={`w-10 h-10 rounded-full flex items-center justify-center text-white shadow-lg hover:scale-105 active:scale-95 transition-all disabled:opacity-50 ${activeTab === 'whatsapp' ? 'bg-[#075e54]' : 'bg-amber-500'}`}
                               >
                                  {sendingHandoff ? <RefreshCw size={18} className="animate-spin" /> : <Send size={18} />}
                               </button>
                              </form>
                            ) : (
                            <div className="bg-input-bg/80 backdrop-blur-md p-4 shrink-0 flex items-center gap-4 border-t border-panel-border">
                               <div className="flex items-center gap-4 text-muted">
                                  <Smile size={24} className="opacity-40" />
                                  <Paperclip size={24} className="opacity-40" />
                               </div>
                               <div className="flex-1">
                                  <input type="text" placeholder="Switch to HUMAN MODE to reply manually..." className="w-full bg-panel rounded-xl px-5 py-2.5 text-sm text-muted outline-none border border-transparent font-medium" readOnly />
                               </div>
                               <div className={`w-10 h-10 rounded-full flex items-center justify-center text-white/50 shadow-lg ${activeTab === 'whatsapp' ? 'bg-[#075e54]' : 'bg-blue-600'}`}>
                                  <Mic size={20} />
                               </div>
                            </div>
                            )}
                         </div>
                      ) : (
                         <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-4">
                            <div className="w-20 h-20 bg-panel border border-panel-border rounded-3xl shadow-xl flex items-center justify-center text-muted">
                               <MessageSquare size={40} />
                            </div>
                            <div className="space-y-1">
                               <div className="text-xs font-bold uppercase tracking-[0.3em] text-muted opacity-50">Select a stream</div>
                               <p className="text-[10px] text-muted font-medium">Monitoring real-time interactions across all channels</p>
                            </div>
                         </div>
                      )}
                   </div>
                </div>
             </div>
            </>
         ) : (
            <div className="flex-1 flex flex-col items-center justify-center py-24 bg-panel rounded-3xl shadow-sm border border-panel-border text-center mt-6">
               <div className="w-20 h-20 bg-input-bg rounded-full flex items-center justify-center mb-6 text-muted shadow-inner border border-panel-border">
                  <Bot size={40} />
               </div>
               <h2 className="text-2xl font-bold text-foreground mb-2">Unified AI is Dormant</h2>
               <p className="text-muted text-sm max-w-xs mx-auto mb-8">Reconnect your assistant to start managing website and WhatsApp visitors.</p>
               <button onClick={() => toggleBotOn(true)} className="px-8 py-3 bg-blue-600 text-white font-bold rounded-2xl hover:bg-blue-700 transition-all shadow-xl shadow-blue-500/30">
                  Wake Up Unified Bot
               </button>
            </div>
         )}
         </>
        )}

        {mainTab === 'leads' && (
          <div className="bg-panel rounded-2xl border border-panel-border overflow-hidden flex flex-col min-h-[600px] animate-in fade-in slide-in-from-bottom-4 duration-500">
             <div className="flex border-b border-panel-border px-8 py-5 justify-between items-center bg-input-bg">
                <div className="flex items-center gap-3">
                   <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center border border-panel-border shadow-sm">
                      <UserIcon size={18} />
                   </div>
                   <h3 className="font-bold text-foreground">Captured Leads</h3>
                </div>
                <div className="flex items-center gap-4">
                    <button onClick={fetchAllData} className="p-2 text-muted hover:text-blue-600 transition-colors">
                        <RefreshCw size={18} className={isLoadingAnalytics || fetchingSessions ? 'animate-spin' : ''} />
                    </button>
                </div>
             </div>
             
             <div className="p-8">
                {leads.length === 0 ? (
                   <div className="py-20 text-center opacity-40 flex flex-col items-center gap-4">
                      <UserIcon size={48} />
                      <div className="font-bold uppercase tracking-widest text-xs">No leads captured yet.</div>
                   </div>
                ) : (
                   <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                         <thead>
                            <tr className="text-[10px] font-bold text-muted uppercase tracking-widest border-b border-panel-border">
                               <th className="pb-4 px-2">Visitor</th>
                               <th className="pb-4 px-2">Contact Info</th>
                               <th className="pb-4 px-2">Summary / Goal</th>
                               <th className="pb-4 px-2">Score</th>
                               <th className="pb-4 px-2">Category</th>
                               <th className="pb-4 px-2">Channel</th>
                               <th className="pb-4 px-2">Captured At</th>
                               <th className="pb-4 px-2 text-right">Session</th>
                            </tr>
                         </thead>
                         <tbody className="divide-y divide-panel-border">
                            {leads.filter(l => 
                                !leadSearch || 
                                [l.name, l.email, l.phone, l.summary, l.session_id].some(v => v?.toLowerCase().includes(leadSearch.toLowerCase())) ||
                                getNormId(l.session_id) === getNormId(leadSearch)
                              ).map((l, i) => (
                               <tr key={i} className="group hover:bg-muted/5 transition-colors">
                                  <td className="py-4 px-2">
                                     <div className="flex items-center gap-3">
                                        <div className="w-8 h-8 rounded-full bg-panel border border-panel-border flex items-center justify-center text-[10px] font-bold">
                                           {String(l.name || 'U').slice(0,1).toUpperCase()}
                                        </div>
                                        <span className="text-sm font-bold text-foreground">{l.name || 'Anonymous User'}</span>
                                     </div>
                                  </td>
                                  <td className="py-4 px-2">
                                     <div className="flex flex-col gap-1">
                                        {l.email && <div className="text-xs font-medium text-blue-600 flex items-center gap-1.5"><Mail size={12}/> {l.email}</div>}
                                        {l.phone && <div className="text-[11px] font-medium text-muted flex items-center gap-1.5"><Phone size={11}/> {l.phone}</div>}
                                     </div>
                                  </td>
                                  <td className="py-4 px-2 max-w-sm">
                                     <div className="text-xs text-foreground font-medium line-clamp-2">{l.summary || l.interest || 'Lead captured during chat.'}</div>
                                  </td>
                                  <td className="py-4 px-2">
                                     <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                       (l.score >= 80) ? 'bg-red-500/10 text-red-500 border-red-500/20' :
                                       (l.score >= 50) ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' :
                                       (l.score > 0) ? 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20' :
                                       'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                                     }`}>
                                        {l.score !== undefined && l.score !== null ? l.score : '—'}
                                     </span>
                                  </td>
                                  <td className="py-4 px-2">
                                     {(() => {
                                        const cat = String(l.category || '').toLowerCase();
                                        if (cat === 'hot') {
                                           return <span className="text-[9px] font-extrabold uppercase tracking-wider bg-red-500/10 text-red-500 px-2 py-0.5 rounded border border-red-500/20">HOT</span>;
                                        } else if (cat === 'warm') {
                                           return <span className="text-[9px] font-extrabold uppercase tracking-wider bg-amber-500/10 text-amber-500 px-2 py-0.5 rounded border border-amber-500/20">WARM</span>;
                                        } else if (cat === 'cold') {
                                           return <span className="text-[9px] font-extrabold uppercase tracking-wider bg-blue-500/10 text-[#3b82f6] px-2 py-0.5 rounded border border-blue-500/20">COLD</span>;
                                        } else if (cat === 'not_qualified') {
                                           return <span className="text-[9px] font-extrabold uppercase tracking-wider bg-zinc-500/10 text-zinc-400 px-2 py-0.5 rounded border border-zinc-500/20">UNQUALIFIED</span>;
                                        } else {
                                           return <span className="text-xs text-muted/60">—</span>;
                                        }
                                     })()}
                                  </td>
                                  <td className="py-4 px-2">
                                     <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                       getSessionChannel(l.session_id) === 'whatsapp' 
                                         ? 'bg-[#25D36610] text-[#075e54] border-[#25D36630]' 
                                         : 'bg-blue-500/10 text-blue-600 border-blue-500/20'
                                     }`}>
                                        {getSessionChannel(l.session_id) === 'whatsapp' ? <MessageCircle size={10} /> : <Globe size={10} />}
                                        {getSessionChannel(l.session_id).toUpperCase()}
                                     </div>
                                  </td>
                                  <td className="py-4 px-2">
                                     <div className="text-[10px] font-bold text-muted uppercase">
                                        {new Date(l.created_at).toLocaleDateString()} <br/>
                                        <span className="opacity-60">{new Date(l.created_at).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}</span>
                                     </div>
                                  </td>
                                  <td className="py-4 px-2 text-right">
                                     <div className="flex flex-col items-end gap-2">
                                        <div className="text-[10px] font-mono text-muted/60" title={l.session_id}>
                                           ID: {getNormId(l.session_id)}
                                        </div>
                                        <button 
                                           onClick={() => {
                                              setMainTab('conversations');
                                              setActiveTab(getSessionChannel(l.session_id));
                                              setSelSession(l.session_id);
                                           }} 
                                           className="px-3 py-1 bg-[#3b82f6]/10 text-[#3b82f6] hover:bg-[#3b82f6]/20 transition-all font-bold text-[10px] rounded flex items-center gap-1.5"
                                        >
                                           <MessageSquare size={10} /> GO TO CHAT
                                        </button>
                                     </div>
                                  </td>
                               </tr>
                            ))}
                         </tbody>
                      </table>
                   </div>
                )}
             </div>
          </div>
        )}

        {mainTab === 'meetings' && (
          <div className="bg-panel rounded-2xl border border-panel-border overflow-hidden flex flex-col min-h-[600px] animate-in fade-in slide-in-from-bottom-4 duration-500">
             <div className="flex border-b border-panel-border px-8 py-5 justify-between items-center bg-input-bg">
                <div className="flex items-center gap-3">
                   <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center border border-panel-border shadow-sm">
                      <Calendar size={18} />
                   </div>
                   <h3 className="font-bold text-foreground">Meeting Schedule</h3>
                </div>
                <div className="flex items-center gap-4">
                    <Link
                      href="/dashboard/workspace"
                      className="px-4 py-2 rounded-xl border border-panel-border text-xs font-bold text-foreground hover:bg-muted/10 transition-colors"
                    >
                      Open Google Workspace
                    </Link>
                    <button onClick={fetchAllData} className="p-2 text-muted hover:text-blue-600 transition-colors">
                        <RefreshCw size={18} className={isLoadingAnalytics || fetchingSessions ? 'animate-spin' : ''} />
                    </button>
                </div>
             </div>
             
             <div className="p-8">
                {meetingsConnected === false ? (
                   <div className="py-20 text-center flex flex-col items-center gap-6">
                      <div className="w-20 h-20 bg-panel border-2 border-dashed border-panel-border rounded-full flex items-center justify-center text-muted">
                        <Lock size={32} />
                      </div>
                      <div className="space-y-2">
                         <h3 className="font-bold text-foreground text-lg">Google Calendar Not Connected</h3>
                         <p className="text-sm text-muted max-w-xs mx-auto">Connect your calendar to allow the AI to schedule and manage bookings on your behalf.</p>
                      </div>
                      <button onClick={openWhatsAppSettings} className="px-6 py-2.5 bg-blue-600 text-white font-bold rounded-xl text-xs hover:bg-blue-700 transition-all flex items-center gap-2">
                         <Link2 size={16} /> CONNECT CALENDAR
                      </button>
                   </div>
                ) : meetings.filter((m: any) => !!m.session_id).length === 0 ? (
                   <div className="py-20 text-center opacity-40 flex flex-col items-center gap-4">
                      <Calendar size={48} />
                      <div className="font-bold uppercase tracking-widest text-xs">No upcoming meetings scheduled by bot.</div>
                   </div>
                ) : (
                   <div className="overflow-x-auto pb-48">
                      <table className="w-full text-left border-collapse">
                         <thead>
                            <tr className="text-[10px] font-bold text-muted uppercase tracking-widest border-b border-panel-border">
                               <th className="pb-4 px-2">Event</th>
                               <th className="pb-4 px-2">Scheduled At</th>
                               <th className="pb-4 px-2">Duration</th>
                               <th className="pb-4 px-2">Actions</th>
                               <th className="pb-4 px-2 text-right">Context</th>
                            </tr>
                         </thead>
                         <tbody className="divide-y divide-panel-border">
                            {meetings.filter((m: any) => !!m.session_id).map((m: any, i: number) => (
                               <tr key={i} className="group hover:bg-muted/5 transition-colors">
                                  <td className="py-4 px-2">
                                     <div className="flex items-center gap-3">
                                        <div className="w-8 h-8 rounded-lg bg-panel border border-panel-border flex items-center justify-center text-blue-600 shadow-sm">
                                           <VideoIcon size={14} />
                                        </div>
                                        <div>
                                           <div className="text-sm font-bold text-foreground">{m.title || m.summary || 'Meeting'}</div>
                                           <div className="text-[10px] text-muted font-medium cursor-default relative group/desc">
                                              <div className="flex items-center gap-1 max-w-[150px]"><span className="truncate">{m.description || m.attendees || 'Customer Meeting'}</span></div>
                                              {m.description && (
                                                <div className="absolute left-0 top-full mt-2 w-max max-w-[300px] z-50 opacity-0 invisible group-hover/desc:opacity-100 group-hover/desc:visible transition-all duration-300 transform translate-y-1 group-hover/desc:translate-y-0 pointer-events-none">
                                                   <div className="bg-[#1a1a1a] border border-[#2a2a2a] shadow-xl rounded-xl p-4 text-xs text-white leading-relaxed whitespace-pre-wrap">
                                                      {m.description}
                                                   </div>
                                                </div>
                                              )}
                                           </div>
                                        </div>
                                     </div>
                                  </td>
                                  <td className="py-4 px-2">
                                     <div className="text-[11px] font-bold text-foreground">
                                        {new Date(m.start_time || m.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} <br/>
                                        <span className="text-blue-600 text-[10px]">{new Date(m.start_time || m.start).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}</span>
                                     </div>
                                  </td>
                                  <td className="py-4 px-2">
                                     <div className="text-[10px] font-bold text-muted uppercase">
                                        30 MINS
                                     </div>
                                  </td>
                                  <td className="py-4 px-2">
                                     {(m.join_url || m.meeting_link || m.hangoutLink) && (
                                        <a href={m.join_url || m.meeting_link || m.hangoutLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 px-4 py-2 bg-[#3b82f6] hover:bg-[#2563eb] rounded-xl text-xs font-bold text-white shadow-lg shadow-blue-500/20 transition-all hover:scale-105 btn-glow-blue">
                                           <VideoIcon size={14} /> JOIN
                                        </a>
                                     )}
                                  </td>
                                  <td className="py-4 px-2 text-right">
                                     <div className="flex flex-col items-end gap-2">
                                        {m.session_id && (
                                           <>
                                              <div className="text-[10px] font-mono text-muted/60" title={m.session_id}>
                                                 ID: {getNormId(m.session_id)}
                                              </div>
                                              <button 
                                                 onClick={() => {
                                                    setMainTab('conversations');
                                                    setActiveTab(getSessionChannel(m.session_id));
                                                    setSelSession(m.session_id);
                                                 }} 
                                                 className="px-3 py-1.5 bg-[#3b82f6]/10 text-[#3b82f6] hover:bg-[#3b82f6]/20 transition-all font-bold text-[10px] rounded-xl flex items-center gap-1.5 hover:scale-105 btn-glow-blue"
                                              >
                                                 <MessageSquare size={10} /> GO TO CHAT
                                              </button>
                                           </>
                                        )}
                                     </div>
                                  </td>
                               </tr>
                            ))}
                         </tbody>
                      </table>
                   </div>
                )}
             </div>
          </div>
        )}

        {mainTab === 'apikey' && (
          <div className="w-full animate-in fade-in slide-in-from-bottom-4 duration-500">
             <div className="bg-panel rounded-2xl border border-panel-border overflow-hidden shadow-sm">
                <div className="flex border-b border-panel-border px-8 py-5 justify-between items-center bg-input-bg">
                   <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center border border-panel-border shadow-sm">
                         <Key size={18} />
                      </div>
                      <h3 className="font-bold text-foreground">API Credentials</h3>
                   </div>
                </div>
                
                <div className="p-8 space-y-8">
                   <div className="p-6 bg-blue-500/5 border border-blue-500/10 rounded-2xl flex flex-col md:flex-row md:items-center gap-6">
                      <div className="w-16 h-16 rounded-2xl bg-blue-500/10 flex items-center justify-center text-blue-600 shrink-0">
                         <ShieldCheck size={32} />
                      </div>
                      <div className="space-y-1">
                         <h4 className="font-bold text-foreground">Active Token</h4>
                         <p className="text-sm text-muted">Use this key to authenticate requests from your custom widgets or backend integrations.</p>
                      </div>
                   </div>

                   <div className="space-y-4">
                      <div className="text-[10px] font-bold text-muted uppercase tracking-widest">Your Private API Key</div>
                      <div className="flex items-center gap-3">
                         <div className="flex-1 bg-input-bg border border-panel-border rounded-xl px-5 py-3 font-mono text-sm text-blue-600 overflow-hidden truncate">
                            {tenant?.api_key || '••••••••••••••••••••••••••••••••'}
                         </div>
                         <button 
                           onClick={() => {
                             if (!tenant?.api_key) return;
                             navigator.clipboard.writeText(tenant.api_key);
                             alert("Copied to clipboard!");
                           }}
                           className="p-3 bg-panel border border-panel-border rounded-xl text-muted hover:text-blue-600 hover:border-blue-500/30 hover:scale-110 transition-all shadow-sm btn-glow-blue"
                         >
                            <ClipboardIcon size={20} />
                         </button>
                      </div>
                   </div>

                   <div className="pt-6 border-t border-panel-border flex flex-col md:flex-row items-center justify-between gap-6">
                      <div className="space-y-1">
                         <h4 className="font-bold text-foreground text-sm">Regenerate Key</h4>
                         <p className="text-[11px] text-muted">Instantly invalidate the existing key and create a new one.</p>
                      </div>
                      <button 
                        onClick={regenerateApiKey}
                        className="px-6 py-2.5 border border-red-500/20 text-red-500 hover:bg-red-500/5 hover:scale-105 rounded-xl text-xs font-bold transition-all uppercase tracking-widest btn-glow-red"
                      >
                         Regenerate
                      </button>
                   </div>
                </div>
             </div>
             
             <div className="mt-8 p-6 bg-panel rounded-2xl border border-panel-border flex items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center border border-amber-500/20">
                   <AlertTriangle size={20} />
                </div>
                <div className="text-[11px] text-muted font-medium leading-relaxed">
                   <strong>Important:</strong> Regenerating your API key will immediately stop all active bots using the old key. You must update your integration code manually after regenerating.
                </div>
             </div>
          </div>
        )}

      </div>
    </div>
  );
}
