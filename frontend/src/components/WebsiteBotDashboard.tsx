"use client";

import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  Settings,
  BarChart2,
  TrendingUp,
  TrendingDown,
  Clock,
  Activity as ActivityIcon,
  CheckCircle2,
  Globe,
  Search,
  Filter,
  Play,
  Trash2,
  Calendar,
  ArrowLeft,
  RefreshCw,
  Zap,
  Heart,
  Sparkles,
  Upload,
  X,
  Undo2,
  Redo2,
  Cpu,
  LayoutDashboard,
  Eye,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Palette,
  Code,
  Clipboard as ClipboardIcon,
  FileText,
  ShieldCheck,
  Mail,
  User as UserIcon,
  Database,
  Share2,
  Save,
  Users,
  Download,
  Phone,
  CheckCircle,
  Video,
  Key,
  EyeOff,
  AlertTriangle,
  Copy,
  Check,
  Moon,
  Bell,
} from "lucide-react";
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  RadialBarChart,
  RadialBar,
  PolarAngleAxis,
  Cell,
  PieChart,
  Pie,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { adminHeaders } from "../app/dashboard/_shared";
import { buildWidgetEmbedSnippet } from "@/lib/botEmbed";
import CreditManager from "./CreditManager";
import { KnowledgeBaseContent } from "./KnowledgeBaseContent";
import { formatCreditsAsRupees } from "@/lib/creditsMoney";
import Chatbot from "../../Chatbot";

const API = process.env.NEXT_PUBLIC_API_URL || "";

const WORKING_HOURS_OPTIONS = [
  "Always Available (24/7)",
  "Mon-Fri 09:00-17:00",
  "Mon-Fri 10:00-18:00",
  "Mon-Sat 09:00-18:00",
  "Weekends Only 10:00-16:00",
  "Custom (Use Scheduler Window)",
];

const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "India Standard Time (IST)" },
  { value: "America/New_York", label: "Eastern Time (ET)" },
  { value: "America/Los_Angeles", label: "Pacific Time (PT)" },
  { value: "Europe/London", label: "Greenwich Mean Time (GMT)" },
  { value: "Australia/Sydney", label: "Australian Eastern Time (AET)" },
  { value: "Asia/Dubai", label: "Gulf Standard Time (GST)" },
];

const calcTrend = (items: any[], periodDays: number = 30) => {
  const now = Date.now();
  const onePeriod = periodDays * 24 * 60 * 60 * 1000;
  let currentPeriodCount = 0;
  let prevPeriodCount = 0;
  items.forEach((item) => {
    const tsStr = item.created_at || item.createdAt || item.date || "";
    const ts = new Date(tsStr).getTime();
    if (isNaN(ts)) return;
    if (now - ts <= onePeriod) currentPeriodCount++;
    else if (now - ts <= 2 * onePeriod) prevPeriodCount++;
  });
  if (prevPeriodCount === 0) return currentPeriodCount > 0 ? 100 : 0;
  return Math.round(
    ((currentPeriodCount - prevPeriodCount) / prevPeriodCount) * 100,
  );
};

function getChannelPrefix(session: any, fallbackChannel = 'website'): 'UNI' | 'WA' | 'WB' {
  const rawId = typeof session === 'string' ? session : (session?.session_id || '');
  const ch = (typeof session === 'object' && (session?.channel || session?._channel)) || fallbackChannel;
  const sLow = String(rawId).toLowerCase();
  const cLow = String(ch).toLowerCase();

  if (cLow.includes('unified') || sLow.includes('--unified--') || sLow.includes('uni_')) {
     return 'UNI';
  }
  if (cLow.includes('wa') || cLow.includes('whatsapp') || sLow.includes('--whatsapp--') || sLow.includes('wa_') || sLow.includes(':whatsapp:')) {
     return 'WA';
  }
  return 'WB';
}

function getFormattedVisitorId(session: any, fallbackChannel = 'website'): string {
  const vid = typeof session === 'object' ? session?.visitor_id : null;
  const prefixType = getChannelPrefix(session, fallbackChannel);

  if (vid && String(vid).trim()) {
     let cleanVid = String(vid).trim().replace(/^#/, '');
     if (!cleanVid.startsWith('UNI-') && !cleanVid.startsWith('WA-') && !cleanVid.startsWith('WB-')) {
        cleanVid = `${prefixType}-${cleanVid}`;
     }
     return `#${cleanVid}`;
  }

  const rawId = typeof session === 'string' ? session : (session?.session_id || '');
  let hash = 0;
  for (let i = 0; i < rawId.length; i++) {
     hash = ((hash << 5) - hash) + rawId.charCodeAt(i);
     hash |= 0;
  }
  const alphaNum = Math.abs(hash).toString(36).toUpperCase().padStart(6, 'X').slice(-6);
  return `#${prefixType}-${alphaNum}`;
}

function getSessionDisplayName(session: any, fallbackChannel = 'website'): string {
  if (typeof session !== 'object' || !session) {
     return getFormattedVisitorId(session, fallbackChannel);
  }
  const name = session.user_name || session.name;
  if (name && String(name).trim() && String(name).trim().toLowerCase() !== 'unknown') {
     return String(name).trim();
  }
  const email = session.user_email || session.email;
  if (email && String(email).trim()) {
     return String(email).trim();
  }
  const phone = session.user_phone || session.phone;
  if (phone && String(phone).trim()) {
     return String(phone).trim();
  }
  return getFormattedVisitorId(session, fallbackChannel);
}

export default function WebsiteBotDashboard({
  tenantId,
  allocatedCredits = 0,
  mainBalance = 0,
  isEnabled = true,
  onManageCredits,
  refreshBalances,
  embeddedSettingsTab,
  onBotConfigSaved,
  onKnowledgeUploaded,
  onCreditsSuccess,
  onToggleBot,
  hubTab: propHubTab,
  setHubTab: propSetHubTab,
}: {
  tenantId: string;
  allocatedCredits?: number;
  mainBalance?: number;
  isEnabled?: boolean;
  onManageCredits?: () => void;
  refreshBalances?: () => void;
  embeddedSettingsTab?: "credits" | "config" | "knowledge" | "apikey";
  onBotConfigSaved?: () => void | Promise<void>;
  onKnowledgeUploaded?: () => void | Promise<void>;
  onCreditsSuccess?: () => void | Promise<void>;
  onToggleBot?: (enabled: boolean) => void;
  hubTab?: any;
  setHubTab?: (t: any) => void;
}) {
  const [showSettings, setShowSettings] = useState(false);
  const [activeSettingTab, setActiveSettingTab] = useState<
    "menu" | "credits" | "config" | "aesthetics" | "knowledge" | "apikey"
  >("menu");
  const [isBotOn, setIsBotOn] = useState(isEnabled);
  const [period, setPeriod] = useState<7 | 14 | 30>(30);
  const [hoveredInbox, setHoveredInbox] = useState<{
    name: string;
    value: number;
  } | null>(null);
  const isEmbeddedSettings = Boolean(embeddedSettingsTab);

  const [isMobileView, setIsMobileView] = useState(false);
  useEffect(() => {
    const handleResize = () => setIsMobileView(window.innerWidth < 768);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    setIsBotOn(isEnabled);
    setIsBotOnLoaded(true);
  }, [isEnabled]);

  useEffect(() => {
    if (!embeddedSettingsTab) return;
    setShowSettings(true);
    setActiveSettingTab(embeddedSettingsTab);
  }, [embeddedSettingsTab]);

  const [isBotOnLoaded, setIsBotOnLoaded] = useState(false);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [detailsPanelOpen, setDetailsPanelOpen] = useState(true);
  const [sessionListOpen, setSessionListOpen] = useState(true);

  // ─── BOT CONFIG STATE ───
  const [cfg, setCfg] = useState<any>({
    bot_name: "",
    persona: "",
    tone: "Professional",
    language: "English",
    fallback_message: "I'm sorry, I didn't understand that.",
    working_hours: "Mon-Fri 09:00-17:00",
    meeting_start_time: "09:00",
    meeting_end_time: "17:00",
    meeting_timezone: "Asia/Kolkata",
  });
  const [isSavingCfg, setIsSavingCfg] = useState(false);

  // ─── KNOWLEDGE BASE STATE ───
  const [docs, setDocs] = useState<any[]>([]);
  const [isFetchingDocs, setIsFetchingDocs] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ─── WIDGET CONFIG STATE ───
  const [widgetTheme, setWidgetTheme] = useState("#000000");
  const [widgetPosition, setWidgetPosition] = useState("right");

  // ─── ANALYTICS & HISTORY STATE ───
  const [analytics, setAnalytics] = useState({
    total_chats: 0,
    unread_messages: 0,
    total_leads: 0,
    meetings_scheduled: 0,
    total_docs: 0,
    avg_response_time: "--",
    trends: {
      total_chats: 0,
      total_leads: 0,
      meetings_scheduled: 0,
    },
    weekly_activity: [
      { name: "Mon", count: 0 },
      { name: "Tue", count: 0 },
      { name: "Wed", count: 0 },
      { name: "Thu", count: 0 },
      { name: "Fri", count: 0 },
      { name: "Sat", count: 0 },
      { name: "Sun", count: 0 },
    ],
  });
  const [convoStats, setConvoStats] = useState<
    Record<string, { tokens: number; credits: number }>
  >({});
  const [sessions, setSessions] = useState<any[]>([]);
  const [fetchingSessions, setFetchingSessions] = useState(false);
  const [selSession, setSelSession] = useState<string | null>(null);
  const [convos, setConvos] = useState<any[]>([]);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [loadingSummary, setLoadingSummary] = useState<Record<string, boolean>>(
    {},
  );
  const [localHubTab, setLocalHubTab] = useState<
    "analytics" | "chats" | "leads" | "meetings" | "apikey" | "settings"
  >("analytics");
  const hubTab = propHubTab || localHubTab;
  const setHubTab = propSetHubTab || setLocalHubTab;

  // ─── API KEY STATE ───
  const [apiKey, setApiKey] = useState("");
  const [keyVisible, setKeyVisible] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [isRegeneratingKey, setIsRegeneratingKey] = useState(false);
  const [regenConfirm, setRegenConfirm] = useState(false);
  const [tenantIdCopied, setTenantIdCopied] = useState(false);

  // ─── USER PROFILE STATE ───
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileData, setProfileData] = useState<any>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [editProfileForm, setEditProfileForm] = useState({ name: '', email: '', phone: '' });
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // ─── WIDGET CUSTOMIZER STATE ───
  const [wTheme, setWTheme] = useState<"dark" | "light">("dark");
  const [wAccent, setWAccent] = useState("#000000");
  const [wGold, setWGold] = useState("#D4BB75");
  const [wBubbleBg, setWBubbleBg] = useState("#1e1e24");
  const [wRadius, setWRadius] = useState<"rounded" | "pill" | "square">(
    "rounded",
  );
  const [wPreviewOpen, setWPreviewOpen] = useState(true);
  // derived
  const wIsDark = wTheme === "dark";
  const wBgPrimary = wIsDark ? "#18181b" : "#ffffff";
  const wBgSecondary = wIsDark ? "#232329" : "#f4f4f5";
  const wBorder = wIsDark ? "#2e2e38" : "#e4e4e7";
  const wText = wIsDark ? "#f4f4f5" : "#18181b";
  const wTextMuted = wIsDark ? "#a1a1aa" : "#71717a";
  const wBubbleRadius =
    wRadius === "pill" ? "9999px" : wRadius === "square" ? "6px" : "16px";
  const wFabRadius =
    wRadius === "pill" ? "9999px" : wRadius === "square" ? "12px" : "9999px";

  const [leads, setLeads] = useState<any[]>([]);
  const [leadSearch, setLeadSearch] = useState("");
  const [expandedLeads, setExpandedLeads] = useState<Record<string, boolean>>({});
  const [leadPage, setLeadPage] = useState<number>(1);
  const [showLowQualityLeads, setShowLowQualityLeads] = useState(false);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [isCalendarConnected, setIsCalendarConnected] = useState<boolean>(true);
  const [fetchingMeetings, setFetchingMeetings] = useState(false);

  const handleViewProfile = async (sessionId: string) => {
    const current = sessions.find(s => s.session_id === sessionId);
    setProfileData(current || { session_id: sessionId });
    setEditProfileForm({
      name: current?.user_name || current?.name || '',
      email: current?.user_email || current?.email || '',
      phone: current?.user_phone || current?.phone || '',
    });
    setShowProfileModal(true);
    setLoadingProfile(true);
    try {
      const res = await fetch(`${(process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '')}/admin/conversations/${encodeURIComponent(sessionId)}/profile`, {
        headers: adminHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setProfileData((prev: any) => ({ ...(prev || {}), ...data }));
        setEditProfileForm({
          name: data.name || '',
          email: data.email || '',
          phone: data.phone || '',
        });
      }
    } catch (err) {
      console.error('Failed to load profile', err);
    } finally {
      setLoadingProfile(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!profileData?.session_id) return;
    setIsSavingProfile(true);
    try {
      const res = await fetch(`${(process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '')}/admin/conversations/${encodeURIComponent(profileData.session_id)}/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...adminHeaders(),
        },
        body: JSON.stringify(editProfileForm),
      });
      if (res.ok) {
        setProfileData((prev: any) => ({
          ...prev,
          user_name: editProfileForm.name,
          user_email: editProfileForm.email,
          user_phone: editProfileForm.phone,
          name: editProfileForm.name,
          email: editProfileForm.email,
          phone: editProfileForm.phone,
        }));
        if (typeof fetchSessions === 'function') fetchSessions();
        setShowProfileModal(false);
      }
    } catch (err) {
      console.error('Failed to save profile', err);
    } finally {
      setIsSavingProfile(false);
    }
  };

  const getNormId = (id: string | null) => {
    if (!id) return "";
    const parts = id.split("--");
    const core = parts[parts.length - 1];
    return core
      .toLowerCase()
      .replace("sess_", "")
      .replace("wa_", "")
      .split(":whatsapp:")[0]
      .trim();
  };

  const filteredLeads = leads.filter((l) => {
    const matchesSearch =
      !leadSearch ||
      [l.name, l.email, l.phone, l.summary, l.session_id].some((v) =>
        v?.toLowerCase().includes(leadSearch.toLowerCase()),
      ) ||
      getNormId(l.session_id) === getNormId(leadSearch);

    if (!matchesSearch) return false;

    if (
      !showLowQualityLeads &&
      l.category &&
      (l.category === "cold" || l.category === "not_qualified")
    ) {
      return false;
    }
    return true;
  });

  useEffect(() => {
    setLeadPage(1);
  }, [leadSearch, showLowQualityLeads]);

  const totalLeadPages = Math.ceil(filteredLeads.length / 10) || 1;
  const paginatedLeads = filteredLeads.slice(
    (leadPage - 1) * 10,
    leadPage * 10
  );

  const fmtDate = (ts: string) =>
    ts
      ? new Date(ts).toLocaleDateString("en-US", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : "";
  const handleViewLead = (sid: string) => {
    setHubTab("leads");
    setLeadSearch(sid);
  };
  const exportLeadsCSV = () => {
    const rows = [
      ["Name", "Email", "Phone", "Summary", "Score", "Category", "Date"],
      ...leads.map((l) => [
        l.name ?? "",
        l.email ?? "",
        l.phone ?? "",
        l.summary ?? "",
        l.score ?? "—",
        l.category ?? "—",
        l.created_at ?? "",
      ]),
    ];
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "website_leads.csv";
    a.click();
  };

  // ─── API HANDLERS ───

  const fetchBotConfig = async () => {
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/bot-config`,
        { headers: adminHeaders() },
      );
      const data = await res.json();
      if (data) setCfg((prev: any) => ({ ...prev, ...data }));
    } catch (e) {
      console.error("Failed to fetch bot config", e);
    }
  };

  const fetchAnalytics = async () => {
    setIsLoadingAnalytics(true);
    try {
      const leadsRes = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/leads`,
        { headers: adminHeaders() },
      );
      const leadsData = await leadsRes.json();
      const allLeads = leadsData.leads || [];
      // Website leads have non-numeric session_ids (UUIDs or other generated strings)
      const webLeads = allLeads.filter(
        (l: any) => !l.session_id || !/^\+?\d+$/.test(l.session_id),
      );
      setLeads(webLeads);

      const docsRes = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge`,
        { headers: adminHeaders() },
      );
      const docsData = await docsRes.json();
      setDocs(docsData.documents || []);
    } catch (e) {
      console.error("Failed to fetch analytics", e);
    } finally {
      setIsLoadingAnalytics(false);
    }
  };

  const fetchMeetings = async () => {
    setFetchingMeetings(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/meetings`,
        { headers: adminHeaders() },
      );
      const data = await res.json();
      setIsCalendarConnected(!!data.connected);
      setMeetings(data.meetings || []);
    } catch (e) {
      console.error("Failed to fetch meetings", e);
    } finally {
      setFetchingMeetings(false);
    }
  };

  useEffect(() => {
    if (hubTab === "meetings") {
      fetchMeetings();
    }
  }, [hubTab]);

  const fetchApiKey = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/me`, {
        headers: adminHeaders(),
      });
      const data = await res.json();
      const key = data?.tenant?.api_key ?? data?.api_key ?? "";
      if (key) setApiKey(key);
    } catch (e) {
      console.error("Failed to fetch API key", e);
    }
  };

  const handleRegenerateKey = async () => {
    if (!regenConfirm) {
      setRegenConfirm(true);
      return;
    }
    setIsRegeneratingKey(true);
    setRegenConfirm(false);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/api-key/regenerate`,
        {
          method: "POST",
          headers: adminHeaders(),
        },
      );
      const data = await res.json();
      if (data.api_key) {
        setApiKey(data.api_key);
        setKeyVisible(true);
      }
    } catch (e) {
      console.error("Failed to regenerate API key", e);
    } finally {
      setIsRegeneratingKey(false);
    }
  };

  const copyApiKey = async () => {
    if (!apiKey) return;
    await navigator.clipboard.writeText(apiKey);
    setKeyCopied(true);
    setTimeout(() => setKeyCopied(false), 2000);
  };

  const copyTenantId = async () => {
    await navigator.clipboard.writeText(tenantId);
    setTenantIdCopied(true);
    setTimeout(() => setTenantIdCopied(false), 2000);
  };

  const fetchKnowledge = async () => {
    setIsFetchingDocs(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge`,
        { headers: adminHeaders() },
      );
      const data = await res.json();
      setDocs(data.documents || []);
    } catch (e) {
      console.error("Failed to fetch docs", e);
    } finally {
      setIsFetchingDocs(false);
    }
  };

  const fetchSessions = async () => {
    setFetchingSessions(true);
    try {
      const convRes = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/conversations`,
        { headers: adminHeaders() },
      );
      const convData = await convRes.json();
      const c = convData?.conversations ?? [];
      setConvos(c);

      const statsMap: Record<string, any> = {};
      Object.entries(convData?.session_stats || {}).forEach(([k, v]) => {
        statsMap[getNormId(k)] = v;
      });
      setConvoStats(statsMap);

      const map = new Map<string, any>();
      c.forEach((msg: any) => {
        const existing = map.get(msg.session_id);
        if (
          !existing ||
          new Date((msg.created_at || "").replace(" ", "T")) >
            new Date((existing.created_at || "").replace(" ", "T"))
        ) {
          map.set(msg.session_id, msg);
        }
      });
      const sessionList = [...map.values()].sort(
        (a, b) =>
          new Date((b.created_at || "").replace(" ", "T")).getTime() -
          new Date((a.created_at || "").replace(" ", "T")).getTime(),
      );
      setSessions(sessionList);
    } catch (e) {
      console.error("Failed to fetch conversations", e);
    } finally {
      setFetchingSessions(false);
    }
  };

  // ── Avg Response Time helper (derived from fetched convos — UI metric) ────
  const calcAvgResponseTime = (convosArr: any[]) => {
    const sorted = [...convosArr].sort(
      (a, b) =>
        new Date((a.created_at || "").replace(" ", "T")).getTime() -
        new Date((b.created_at || "").replace(" ", "T")).getTime(),
    );
    const sessionMsgs: Record<string, any[]> = {};
    sorted.forEach((m) => {
      if (!sessionMsgs[m.session_id]) sessionMsgs[m.session_id] = [];
      sessionMsgs[m.session_id].push(m);
    });
    let totalMs = 0;
    let cnt = 0;
    Object.values(sessionMsgs).forEach((msgs) => {
      let lastUserTs = 0;
      msgs.forEach((m) => {
        const ts = new Date((m.created_at || "").replace(" ", "T")).getTime();
        if (m.role === "user") {
          lastUserTs = ts;
        } else if (m.role === "assistant" && lastUserTs > 0) {
          totalMs += ts - lastUserTs;
          cnt++;
          lastUserTs = 0;
        }
      });
    });
    if (cnt === 0) return "--";
    const secs = Math.floor(totalMs / cnt / 1000);
    return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
  };

  // ── Analytics API fetch — replaces broken manual count from page-limited arrays ──
  useEffect(() => {
    if (!tenantId) return;
    const apiBase = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
    const headers = adminHeaders();

    setIsLoadingAnalytics(true);

    Promise.allSettled([
      fetch(
        `${apiBase}/tenant/analytics/overview?days=${period}&channel=website`,
        { headers },
      ),
      fetch(
        `${apiBase}/tenant/analytics/conversations-over-time?days=${period}&channel=website`,
        { headers },
      ),
    ])
      .then(async ([ovRes, conRes]) => {
        // ── Overview stats ──────────────────────────────────────────────────
        if (ovRes.status === "fulfilled" && ovRes.value.ok) {
          const d = await ovRes.value.json();
          const unread = sessions.filter((s) => s.role === "user").length;
          const cutoff = Date.now() - period * 24 * 60 * 60 * 1000;
          const meetingsInPeriod = meetings.filter(
            (m) =>
              new Date(
                m.start_time || m.start || m.created_at || "",
              ).getTime() >= cutoff,
          ).length;
          setAnalytics((prev) => ({
            ...prev,
            total_chats: d.total_conversations ?? prev.total_chats,
            total_leads: d.total_leads ?? prev.total_leads,
            meetings_scheduled: meetingsInPeriod,
            unread_messages: unread,
            total_docs: docs.length,
            avg_response_time: calcAvgResponseTime(convos),
            trends: {
              total_chats: d.trends?.conversations ?? 0,
              total_leads: d.trends?.leads ?? 0,
              meetings_scheduled: prev.trends?.meetings_scheduled ?? 0,
            },
          }));
        }

        // ── Conversations over time → area chart ───────────────────────────
        if (conRes.status === "fulfilled" && conRes.value.ok) {
          const d = await conRes.value.json();
          const now = Date.now();
          const dayMap = new Map<string, { name: string; count: number }>();
          for (let i = period - 1; i >= 0; i--) {
            const dt = new Date(now - i * 24 * 60 * 60 * 1000);
            const iso = dt.toISOString().slice(0, 10);
            const label =
              period === 7
                ? dt.toLocaleDateString("en-US", { weekday: "short" })
                : dt.toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                  });
            dayMap.set(iso, { name: label, count: 0 });
          }
          (d.data || []).forEach((r: any) => {
            const dayKey = String(r.day).slice(0, 10);
            if (dayMap.has(dayKey))
              dayMap.get(dayKey)!.count = r.conversations || 0;
          });
          setAnalytics((prev) => ({
            ...prev,
            weekly_activity: Array.from(dayMap.values()),
          }));
        }
      })
      .catch((e) => console.error("Website analytics API fetch failed", e))
      .finally(() => setIsLoadingAnalytics(false));
  }, [
    period,
    tenantId,
    sessions.length,
    convos.length,
    docs.length,
    meetings.length,
  ]);

  const toggleBotOn = async (next: boolean) => {
    setIsBotOn(next);
    if (onToggleBot) onToggleBot(next);
    try {
      await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/api/tenant/features/website_bot/toggle`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...adminHeaders() },
          body: JSON.stringify({ enabled: next }),
        },
      );
    } catch (e) {
      console.error("Failed to save bot status", e);
    }
  };

  useEffect(() => {
    if (!tenantId) return;
    if (embeddedSettingsTab === "config") {
      fetchBotConfig();
      return;
    }
    if (embeddedSettingsTab === "knowledge") {
      fetchKnowledge();
      return;
    }
    if (embeddedSettingsTab === "credits") {
      return;
    }

    fetchBotConfig();
    fetchAnalytics();
    fetchKnowledge();
    fetchSessions();
    fetchApiKey();
    fetchMeetings();
  }, [tenantId, allocatedCredits, embeddedSettingsTab]);

  // Meetings analytics sync is now handled in the main useEffect

  const handleSaveConfig = async () => {
    setIsSavingCfg(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/bot-config`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...adminHeaders() },
          body: JSON.stringify(cfg),
        },
      );
      if (res.ok) {
        if (onBotConfigSaved) await onBotConfigSaved();
        // Auto-clear cache so changes reflect immediately
        try {
          await fetch(`${process.env.NEXT_PUBLIC_API_URL}/tenant/clear-cache`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...adminHeaders() },
          });
        } catch {}
        if (!isEmbeddedSettings)
          alert("✅ Settings saved & cache cleared — changes are live!");
      } else if (!isEmbeddedSettings) {
        alert("❌ Failed to save settings.");
      }
    } catch (e) {
      if (!isEmbeddedSettings) alert("❌ Failed to save settings.");
    } finally {
      setIsSavingCfg(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("category", "general");
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge/upload`,
        {
          method: "POST",
          headers: { Authorization: adminHeaders().Authorization },
          body: formData,
        },
      );
      if (res.ok) {
        fetchKnowledge();
        if (!isEmbeddedSettings) fetchAnalytics();
        if (onKnowledgeUploaded) await onKnowledgeUploaded();
      }
    } catch (e) {
      console.error("Upload failed", e);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDeleteDoc = async (filename: string) => {
    if (!confirm(`Delete ${filename}?`)) return;
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/knowledge/${encodeURIComponent(filename)}`,
        {
          method: "DELETE",
          headers: adminHeaders(),
        },
      );
      if (res.ok) {
        fetchKnowledge();
        fetchAnalytics();
      }
    } catch (e) {
      console.error("Delete failed", e);
    }
  };

  const handleSummarize = async (sid: string) => {
    setLoadingSummary((prev) => ({ ...prev, [sid]: true }));
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/tenant/conversations/${sid}/summarize`,
        {
          method: "POST",
          headers: adminHeaders(),
        },
      );
      const data = await res.json();
      if (data.summary)
        setSummaries((prev) => ({ ...prev, [sid]: data.summary }));
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingSummary((prev) => ({ ...prev, [sid]: false }));
    }
  };

  const embedCode = buildWidgetEmbedSnippet(apiKey, {
    theme: widgetTheme,
    channel: "website",
  });

  // ─── RENDERERS ───

  const renderSettingsTab = () => (
    <div className="flex flex-col gap-8 w-full animate-in fade-in duration-300">
      {/* Premium Horizontal Tabs for Settings */}
      <div className="flex items-center md:justify-center overflow-x-auto no-scrollbar w-full px-2">
        <div className="flex items-center gap-2 p-2 rounded-full border bg-panel/40 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.02)] w-max border-panel-border">
          {[
            { id: "credits", label: "Credits & Budget", icon: Zap },
            { id: "config", label: "Agent Personality", icon: Bot },
            { id: "knowledge", label: "Knowledge Base", icon: Database },
            { id: "apikey", label: "API Keys", icon: Key },
            { id: "aesthetics", label: "Widget Styling", icon: Palette },
          ].map((t) => {
            const isActive =
              activeSettingTab === t.id ||
              (activeSettingTab === "menu" && t.id === "credits");
            return (
              <button
                key={t.id}
                onClick={() => setActiveSettingTab(t.id as any)}
                className={`flex items-center gap-2.5 px-6 py-3 rounded-full transition-all duration-300 whitespace-nowrap group relative ${isActive ? "text-foreground font-bold" : "text-muted hover:text-foreground font-semibold"}`}
              >
                {isActive && (
                  <div
                    className="absolute inset-0 rounded-full bg-panel shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-panel-border"
                    style={{ zIndex: 0 }}
                  />
                )}
                <t.icon
                  size={16}
                  className={`relative z-10 transition-transform duration-300 ${isActive ? "scale-110 text-foreground font-black" : "group-hover:scale-110"}`}
                />
                <span className="relative z-10 text-sm tracking-tight">
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Settings Content Area */}
      <div className="rounded-[32px] border border-panel-border bg-panel/50 backdrop-blur-xl p-8 relative z-10 shadow-[0_8px_32px_rgba(0,0,0,0.02)] min-h-[550px]">
        {(activeSettingTab === "credits" || activeSettingTab === "menu") && (
          <div className="max-w-3xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-3 duration-300">
            <CreditManager
              feature={{
                id: "website_bot",
                name: "Web Agent",
                allocated_credits: allocatedCredits,
              }}
              mainBalance={mainBalance}
              onSuccess={() => {
                if (refreshBalances) refreshBalances();
                if (onCreditsSuccess) void onCreditsSuccess();
              }}
            />
          </div>
        )}

        {activeSettingTab === "config" && (
          <div className="w-full flex flex-col lg:flex-row gap-12 lg:gap-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* ── LEFT: Visual Identity Preview Card ── */}
            <div className="flex-1 flex flex-col justify-center relative">
              <h2 className="text-4xl lg:text-5xl font-bold text-foreground leading-tight mb-4 tracking-tight">
                Define Your <br />
                <span className="text-foreground font-black">
                  Website AI Identity.
                </span>
              </h2>
              <p className="text-sm text-muted leading-relaxed mb-8 max-w-sm">
                Shape the personality, tone, and foundational persona of your
                Website Assistant.
              </p>

              {/* Glassmorphic ID Card Preview */}
              <div className="relative w-full max-w-[380px] aspect-[1.586/1] rounded-[28px] p-6 overflow-hidden group shadow-xl border border-panel-border bg-gradient-to-br from-panel/80 via-panel/40 to-panel/20 backdrop-blur-xl transition-all duration-500 hover:-translate-y-1 hover:shadow-2xl">
                <div className="absolute -bottom-20 -right-20 w-56 h-56 rounded-full blur-3xl opacity-20 bg-foreground pointer-events-none" />

                <div className="relative z-10 h-full flex flex-col justify-between">
                  <div className="flex justify-between items-start">
                    <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-background shadow-lg bg-foreground border border-panel-border">
                      <Bot size={24} />
                    </div>
                    <div className="px-3.5 py-1 rounded-full border border-panel-border bg-panel/60 backdrop-blur-md shadow-sm">
                      <span className="text-[10px] font-extrabold uppercase tracking-widest text-foreground font-black">
                        {cfg.tone || "Professional"}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-widest text-muted mb-1">
                      Website Assistant
                    </div>
                    <div className="text-2xl font-bold text-foreground tracking-tight truncate">
                      {cfg.bot_name || "Web Agent"}
                    </div>
                    <div className="text-xs font-semibold text-muted tracking-wider font-mono mt-3 opacity-70">
                      CHANNEL: WEBSITE
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* ── RIGHT: Configuration Form ── */}
            <div className="flex-[1.2] flex flex-col gap-6 relative">
              <div className="space-y-2">
                <label className="text-xs font-bold text-muted uppercase tracking-widest">
                  Agent Name
                </label>
                <input
                  value={cfg.bot_name}
                  onChange={(e) => setCfg({ ...cfg, bot_name: e.target.value })}
                  className="w-full px-5 py-3.5 bg-input-bg border border-panel-border rounded-2xl text-base text-foreground focus:outline-none focus:border-foreground font-semibold transition-all"
                  placeholder="e.g. Frosty Web Assistant"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-muted uppercase tracking-widest">
                  Conversational Tone
                </label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {["Professional", "Friendly", "Casual", "Formal"].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setCfg({ ...cfg, tone: t })}
                      className={`py-3 px-3 rounded-2xl border text-center transition-all duration-300 relative overflow-hidden text-xs font-bold uppercase tracking-wider ${
                        cfg.tone === t
                          ? "border-foreground bg-foreground/10 text-foreground font-black shadow-sm"
                          : "border-panel-border bg-input-bg/50 text-muted hover:border-foreground/30"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 flex-1 flex flex-col">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-muted uppercase tracking-widest">
                    Core Instructions & Persona
                  </label>
                  <span className="text-[10px] font-mono font-bold text-muted/60 uppercase">
                    System Prompt
                  </span>
                </div>
                <textarea
                  value={cfg.persona}
                  onChange={(e) => setCfg({ ...cfg, persona: e.target.value })}
                  className="w-full flex-1 p-5 rounded-2xl border border-panel-border bg-input-bg/60 text-sm text-foreground min-h-[140px] focus:outline-none focus:border-foreground leading-relaxed"
                  placeholder="Instructions for how the website agent should behave..."
                />
              </div>

              <div className="p-4 rounded-2xl border border-panel-border bg-input-bg/40 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[10px] font-bold text-muted uppercase tracking-widest mb-1">
                    Meeting & Calendar Scheduling
                  </div>
                  <p className="text-xs text-muted leading-relaxed">
                    Booking hours and timezone sync via{" "}
                    <a
                      href="/dashboard/workspace"
                      className="text-foreground underline font-bold"
                    >
                      Google Workspace
                    </a>
                    .
                  </p>
                </div>
                <a
                  href="/dashboard/workspace"
                  className="shrink-0 px-3 py-1.5 rounded-xl border border-panel-border text-xs font-bold text-foreground hover:bg-muted/10 transition-colors"
                >
                  Open Workspace
                </a>
              </div>

              <button
                onClick={handleSaveConfig}
                disabled={isSavingCfg}
                className="w-full py-4 bg-foreground hover:opacity-90 text-background font-bold rounded-2xl text-xs uppercase tracking-widest shadow-xl shadow-foreground/10 flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50"
              >
                {isSavingCfg ? (
                  <RefreshCw size={16} className="animate-spin" />
                ) : (
                  <Save size={16} />
                )}{" "}
                SAVE AI IDENTITY
              </button>
            </div>
          </div>
        )}

        {activeSettingTab === "knowledge" && (
          <div className="w-full animate-in fade-in slide-in-from-bottom-3 duration-300">
            <KnowledgeBaseContent />
          </div>
        )}

        {activeSettingTab === "aesthetics" && (
          <div className="max-w-3xl mx-auto space-y-8 animate-in fade-in slide-in-from-bottom-3 duration-300">
            <div>
              <h3 className="text-xl font-bold text-foreground mb-1">
                Widget Styling & Embed
              </h3>
              <p className="text-xs text-muted font-medium">
                Customize your chat widget appearance and download integration
                kits.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-6">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-muted uppercase tracking-widest">
                    Widget Color
                  </label>
                  <div className="flex items-center gap-4 p-3 bg-input-bg border border-panel-border rounded-xl">
                    <input
                      type="color"
                      value={widgetTheme}
                      onChange={(e) => setWidgetTheme(e.target.value)}
                      className="w-8 h-8 rounded-lg border-none p-0 cursor-pointer bg-transparent"
                    />
                    <span className="text-xs font-mono font-bold text-muted uppercase">
                      {widgetTheme}
                    </span>
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="text-xs font-bold text-muted uppercase tracking-widest">
                    React Component Download
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-panel-border/50">
                    <div className="text-xs text-muted max-w-[60%] leading-relaxed">
                      Want more control? Integrate our open-source React
                      component directly into your Next.js application.
                    </div>
                    <a
                      href={`/api/download-widget?key=${encodeURIComponent(apiKey)}&accent=${encodeURIComponent(wAccent)}&gold=${encodeURIComponent(wGold)}&bg=${encodeURIComponent(wBubbleBg)}`}
                      download
                      className="px-4 py-2 bg-foreground text-panel text-xs font-bold tracking-tight rounded-xl flex items-center gap-2 hover:scale-105 shadow-sm transition-all whitespace-nowrap"
                    >
                      <Download size={14} /> Download Kit
                    </a>
                  </div>
                </div>
              </div>
              <div className="bg-input-bg rounded-2xl border border-panel-border flex items-end justify-center relative h-[320px] overflow-hidden shadow-inner">
                <div className="absolute top-3 left-3 z-10 px-2 py-1 bg-panel/90 backdrop-blur rounded text-[10px] font-bold text-muted uppercase tracking-widest border border-panel-border">
                  Live Preview
                </div>
                <iframe
                  src={`/demo?key=${apiKey}`}
                  className="w-full h-full border-none pointer-events-auto"
                />
              </div>
            </div>
          </div>
        )}

        {activeSettingTab === "apikey" && (
          <div className="w-full flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div>
              <h3 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Key size={20} className="text-foreground font-black" /> API Key &
                Integration
              </h3>
              <p className="text-sm text-muted mt-1">
                Use this key to authenticate the Frosty widget on your website.
                Keep it secret — do not expose it in public repositories.
              </p>
            </div>

            {/* ── Secret API Key ── */}
            <div className="p-6 bg-panel border border-panel-border rounded-2xl shadow-sm flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-foreground/5 border border-foreground/20 text-foreground flex items-center justify-center">
                    <Key size={16} />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-foreground">
                      Secret API Key
                    </div>
                    <div className="text-sm text-muted uppercase tracking-widest">
                      Used by the widget to identify your account
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setKeyVisible((v) => !v)}
                  className="p-2 text-muted hover:text-foreground bg-input-bg border border-panel-border rounded-lg transition-all"
                >
                  {keyVisible ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <div className="flex items-center gap-3 bg-input-bg border border-panel-border rounded-xl px-4 py-3">
                <code className="flex-1 font-mono text-sm text-foreground select-all tracking-wide overflow-hidden text-ellipsis whitespace-nowrap">
                  {apiKey
                    ? keyVisible
                      ? apiKey
                      : apiKey.slice(0, 14) +
                        "••••••••••••••••" +
                        apiKey.slice(-4)
                    : "Loading…"}
                </code>
                <button
                  onClick={copyApiKey}
                  className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${keyCopied ? "bg-green-500/10 border-green-500/30 text-green-500" : "bg-foreground/10 border-foreground/20 text-foreground hover:bg-foreground/20"}`}
                >
                  {keyCopied ? <Check size={13} /> : <Copy size={13} />}{" "}
                  {keyCopied ? "Copied!" : "Copy"}
                </button>
              </div>
              <div className="flex items-center justify-between pt-1">
                {regenConfirm ? (
                  <div className="flex items-center gap-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl w-full">
                    <AlertTriangle
                      size={15}
                      className="text-amber-500 shrink-0"
                    />
                    <span className="text-xs text-amber-600 font-medium flex-1">
                      This will invalidate your current key. All existing
                      integrations will break until updated.
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setRegenConfirm(false)}
                        className="px-3 py-1.5 text-xs font-bold text-muted bg-panel border border-panel-border rounded-lg"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleRegenerateKey}
                        disabled={isRegeneratingKey}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg flex items-center gap-1.5"
                      >
                        {isRegeneratingKey ? (
                          <RefreshCw size={12} className="animate-spin" />
                        ) : (
                          <RefreshCw size={12} />
                        )}{" "}
                        Confirm Regen
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={handleRegenerateKey}
                    disabled={isRegeneratingKey}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-muted bg-panel border border-panel-border rounded-xl hover:border-amber-500/40 hover:text-amber-500 transition-all"
                  >
                    <RefreshCw
                      size={13}
                      className={isRegeneratingKey ? "animate-spin" : ""}
                    />{" "}
                    Regenerate Key
                  </button>
                )}
              </div>
            </div>

            {/* ── React Component Download ── */}
            <div className="p-6 bg-panel border border-panel-border rounded-2xl shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2 mb-1">
                <div className="w-9 h-9 rounded-xl bg-pink-500/10 border border-pink-500/20 text-pink-500 flex items-center justify-center">
                  <Code size={16} />
                </div>
                <div>
                  <div className="text-sm font-bold text-foreground">
                    React Component
                  </div>
                  <div className="text-sm text-muted uppercase tracking-widest">
                    For Next.js / React Applications
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between pt-2">
                <div className="text-sm text-muted max-w-[60%] leading-relaxed">
                  Your API key and custom colors are pre-configured — download
                  and drop straight into your project.
                </div>
                <a
                  href={`/api/download-widget?key=${encodeURIComponent(apiKey)}&accent=${encodeURIComponent(wAccent)}&gold=${encodeURIComponent(wGold)}&bg=${encodeURIComponent(wBubbleBg)}`}
                  download
                  className="px-4 py-2 bg-foreground text-panel text-sm font-bold tracking-tight rounded-xl flex items-center gap-2 hover:scale-105 shadow-sm transition-all whitespace-nowrap"
                >
                  <Download size={14} /> Download Kit
                </a>
              </div>
            </div>

            {/* ══════════════════════════════════════════════════════
                       WIDGET CUSTOMIZER + LIVE PREVIEW
                  ══════════════════════════════════════════════════════ */}
            <div className="bg-panel border border-panel-border rounded-2xl shadow-sm overflow-hidden">
              {/* Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-panel-border">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-500 flex items-center justify-center">
                    <Palette size={14} />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-foreground">
                      Widget Customizer
                    </div>
                    <div className="text-xs text-muted uppercase tracking-widest">
                      Live preview · No reload needed
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setWPreviewOpen((o) => !o)}
                  className="text-sm text-muted hover:text-foreground font-bold flex items-center gap-1 transition-colors"
                >
                  {wPreviewOpen ? (
                    <ChevronLeft size={14} />
                  ) : (
                    <ChevronRight size={14} />
                  )}{" "}
                  {wPreviewOpen ? "Hide" : "Show"} Preview
                </button>
              </div>

              <div
                className={`grid transition-all duration-300 ${wPreviewOpen ? "grid-cols-1 md:grid-cols-[340px_1fr]" : "grid-cols-1"}`}
              >
                {/* ── Left: Controls ── */}
                <div className="flex flex-col gap-5 p-5 border-r border-panel-border">
                  {/* Theme */}
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-muted uppercase tracking-widest">
                      Theme
                    </div>
                    <div className="flex gap-2">
                      {(["dark", "light"] as const).map((t) => (
                        <button
                          key={t}
                          onClick={() => setWTheme(t)}
                          className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all capitalize ${
                            wTheme === t
                              ? "bg-foreground text-panel border-foreground shadow-sm"
                              : "bg-input-bg text-muted border-panel-border hover:border-foreground/30"
                          }`}
                        >
                          {t === "dark" ? "🌙 Dark" : "☀️ Light"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Border Radius */}
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-muted uppercase tracking-widest">
                      Corner Style
                    </div>
                    <div className="flex gap-2">
                      {(
                        [
                          ["rounded", "Rounded"],
                          ["pill", "Pill"],
                          ["square", "Sharp"],
                        ] as const
                      ).map(([v, label]) => (
                        <button
                          key={v}
                          onClick={() => setWRadius(v)}
                          className={`flex-1 py-2 text-xs font-bold border rounded-xl transition-all ${
                            wRadius === v
                              ? "bg-foreground text-panel border-foreground"
                              : "bg-input-bg text-muted border-panel-border hover:border-foreground/30"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Accent colour palette */}
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-muted uppercase tracking-widest">
                      Primary Accent{" "}
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-input-bg text-muted/60 font-mono normal-case">
                        FAB &middot; User bubbles
                      </span>
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {[
                        "#000000",
                        "#020617",
                        "#09090b",
                        "#18181b",
                        "#ec4899",
                        "#ef4444",
                        "#f97316",
                        "#f59e0b",
                        "#eab308",
                        "#84cc16",
                        "#22c55e",
                        "#10b981",
                        "#14b8a6",
                        "#06b6d4",
                        "#0ea5e9",
                        "#3b82f6",
                      ].map((c) => (
                        <button
                          key={c}
                          onClick={() => setWAccent(c)}
                          title={c}
                          className="w-7 h-7 rounded-lg transition-all hover:scale-110 flex items-center justify-center"
                          style={{
                            background: c,
                            outline: wAccent === c ? `3px solid white` : "none",
                            outlineOffset: "1px",
                          }}
                        >
                          {wAccent === c && (
                            <Check
                              size={12}
                              className="text-white drop-shadow"
                            />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Secondary colour palette */}
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-muted uppercase tracking-widest">
                      Secondary Highlight{" "}
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-input-bg text-muted/60 font-mono normal-case">
                        Online dot &middot; Gradient
                      </span>
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {[
                        "#fbbf24",
                        "#facc15",
                        "#fb923c",
                        "#f472b6",
                        "#a78bfa",
                        "#34d399",
                        "#60a5fa",
                        "#38bdf8",
                        "#e879f9",
                        "#4ade80",
                        "#f87171",
                        "#a3e635",
                        "#D4BB75",
                        "#c084fc",
                        "#67e8f9",
                        "#fed7aa",
                      ].map((c) => (
                        <button
                          key={c}
                          onClick={() => setWGold(c)}
                          title={c}
                          className="w-7 h-7 rounded-lg transition-all hover:scale-110 flex items-center justify-center"
                          style={{
                            background: c,
                            outline: wGold === c ? `3px solid white` : "none",
                            outlineOffset: "1px",
                          }}
                        >
                          {wGold === c && (
                            <Check
                              size={12}
                              className="text-white drop-shadow"
                            />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Chat background palette */}
                  <div className="space-y-2">
                    <div className="text-sm font-bold text-muted uppercase tracking-widest">
                      Chat Background{" "}
                      <span className="ml-1 px-1.5 py-0.5 rounded bg-input-bg text-muted/60 font-mono normal-case">
                        Window BG
                      </span>
                    </div>
                    <div className="grid grid-cols-8 gap-1.5">
                      {[
                        "#18181b",
                        "#1e1e2e",
                        "#0f172a",
                        "#1a1a2e",
                        "#231f20",
                        "#1c1917",
                        "#14141f",
                        "#2D241E",
                        "#f8fafc",
                        "#f1f5f9",
                        "#fafafa",
                        "#ffffff",
                        "#fdf6ec",
                        "#f0fdf4",
                        "#fdf2f8",
                        "#e0f2fe",
                      ].map((c) => (
                        <button
                          key={c}
                          onClick={() => setWBubbleBg(c)}
                          title={c}
                          className="w-7 h-7 rounded-lg transition-all hover:scale-110 flex items-center justify-center"
                          style={{
                            background: c,
                            outline:
                              wBubbleBg === c
                                ? `3px solid ${c === "#ffffff" || c.startsWith("#f") ? "#333" : "white"}`
                                : `1px solid #333`,
                            outlineOffset: "1px",
                          }}
                        >
                          {wBubbleBg === c && (
                            <Check
                              size={12}
                              style={{
                                color:
                                  c === "#ffffff" || c.startsWith("#f")
                                    ? "#333"
                                    : "#fff",
                              }}
                              className="drop-shadow"
                            />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* ── Right: Live Preview ── */}
                {wPreviewOpen && (
                  <div className="flex items-center justify-center p-8 bg-input-bg/30">
                    {/* Chat Window Mockup */}
                    <div className="relative w-[280px] select-none font-sans">
                      {/* Chat panel */}
                      <div
                        className="rounded-2xl overflow-hidden shadow-2xl"
                        style={{
                          background: wBubbleBg,
                          border: `1px solid ${wBorder}`,
                          borderRadius:
                            wBubbleRadius === "9999px"
                              ? "24px"
                              : wBubbleRadius === "6px"
                                ? "10px"
                                : "18px",
                        }}
                      >
                        {/* Header */}
                        <div
                          className="px-4 py-3 flex items-center gap-2.5"
                          style={{
                            background: `linear-gradient(135deg, ${wAccent}22, ${wGold}11)`,
                            borderBottom: `1px solid ${wBorder}`,
                          }}
                        >
                          <div
                            className="w-8 h-8 rounded-full flex items-center justify-center"
                            style={{
                              background: `linear-gradient(135deg, ${wAccent}, ${wGold})`,
                            }}
                          >
                            <Bot size={14} className="text-white" />
                          </div>
                          <div className="flex-1">
                            <div
                              className="text-sm font-bold flex items-center gap-1.5"
                              style={{ color: wText }}
                            >
                              {cfg.bot_name || "AI Assistant"}
                              <span
                                className="w-1.5 h-1.5 rounded-full animate-pulse"
                                style={{ background: wGold }}
                              ></span>
                            </div>
                            <div
                              className="text-xs"
                              style={{ color: wTextMuted }}
                            >
                              Online & Ready
                            </div>
                          </div>
                          <X size={14} style={{ color: wTextMuted }} />
                        </div>

                        {/* Messages */}
                        <div className="px-3 py-3 space-y-2.5 h-[200px] overflow-hidden">
                          {/* Bot message */}
                          <div className="flex gap-2 items-end">
                            <div
                              className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center"
                              style={{
                                background: `linear-gradient(135deg, ${wAccent}33, ${wGold}33)`,
                                border: `1px solid ${wBorder}`,
                              }}
                            >
                              <Sparkles size={10} style={{ color: wAccent }} />
                            </div>
                          </div>

                          {/* User message */}
                          <div className="flex justify-end">
                            <div
                              className="text-sm px-3 py-2 max-w-[75%] text-white leading-relaxed"
                              style={{
                                background: `linear-gradient(135deg, ${wAccent}, ${wAccent}cc)`,
                                borderRadius:
                                  wBubbleRadius === "9999px"
                                    ? "14px 14px 4px 14px"
                                    : wBubbleRadius === "6px"
                                      ? "6px"
                                      : "14px 14px 4px 14px",
                              }}
                            >
                              What are your pricing plans?
                            </div>
                          </div>

                          {/* Bot response */}
                          <div className="flex gap-2 items-end">
                            <div
                              className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center"
                              style={{
                                background: `linear-gradient(135deg, ${wAccent}33, ${wGold}33)`,
                                border: `1px solid ${wBorder}`,
                              }}
                            >
                              <Sparkles size={10} style={{ color: wAccent }} />
                            </div>
                            <div
                              className="text-sm px-3 py-2 max-w-[75%] leading-relaxed"
                              style={{
                                background: wBgSecondary,
                                color: wText,
                                border: `1px solid ${wBorder}`,
                                borderRadius:
                                  wBubbleRadius === "9999px"
                                    ? "14px 14px 14px 4px"
                                    : wBubbleRadius === "6px"
                                      ? "6px"
                                      : "14px 14px 14px 4px",
                              }}
                            >
                              We offer Starter, Pro, and Enterprise plans. Would
                              you like details?
                            </div>
                          </div>
                        </div>

                        {/* Input bar */}
                        <div className="px-3 pb-3">
                          <div
                            className="flex items-center gap-2 px-3 py-2"
                            style={{
                              background: wBgSecondary,
                              border: `1px solid ${wBorder}`,
                              borderRadius:
                                wBubbleRadius === "9999px"
                                  ? "9999px"
                                  : wBubbleRadius === "6px"
                                    ? "8px"
                                    : "14px",
                            }}
                          >
                            <div
                              className="text-sm flex-1"
                              style={{ color: wTextMuted }}
                            >
                              Type a message...
                            </div>
                            <div
                              className="w-6 h-6 rounded-full flex items-center justify-center"
                              style={{
                                background: `linear-gradient(135deg, ${wAccent}, ${wGold})`,
                              }}
                            >
                              <Zap size={10} className="text-white" />
                            </div>
                          </div>
                          <div
                            className="text-center mt-1.5 text-[8px]"
                            style={{ color: wTextMuted }}
                          >
                            Powered by{" "}
                            <span
                              className="font-bold"
                              style={{ color: wAccent }}
                            >
                              FROSTREK
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* FAB */}
                      <div
                        className="absolute -bottom-4 -right-2 w-11 h-11 rounded-full flex items-center justify-center shadow-2xl"
                        style={{
                          background: `linear-gradient(135deg, ${wAccent}, ${wGold})`,
                          borderRadius: wFabRadius,
                          boxShadow: `0 8px 32px ${wAccent}66`,
                        }}
                      >
                        <MessageSquare size={18} className="text-white" />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="font-sans">
      <div className="space-y-6">
        {isBotOn ? (
          <div className="space-y-6 animate-in fade-in duration-300">
            {/* Tabbed Navigation */}
            {!propHubTab && (
              <div className="flex md:border-b md:border-panel-border md:gap-8 overflow-x-auto no-scrollbar max-md:gap-2 max-md:bg-white/30 max-md:backdrop-blur-md max-md:border max-md:border-white/40 max-md:shadow-sm max-md:rounded-[24px] max-md:p-2 max-md:mb-4">
                {[
                  { id: "analytics", label: "Analytics", icon: BarChart2 },
                  { id: "chats", label: "Conversations", icon: MessageSquare },
                  { id: "leads", label: "Leads", icon: ClipboardIcon },
                  { id: "meetings", label: "Meetings", icon: Calendar },
                  { id: "settings", label: "Settings", icon: Settings },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setHubTab(tab.id as any)}
                    className={`relative md:py-3 transition-all flex items-center gap-2 text-sm font-bold tracking-tight whitespace-nowrap max-md:px-4 max-md:py-2.5 max-md:rounded-full ${hubTab === tab.id ? "text-foreground font-black" : "text-muted hover:text-foreground"}`}
                  >
                    {hubTab === tab.id && (
                      <span className="absolute inset-0 rounded-full md:hidden" style={{ background: "rgba(0,0,0,0.05)" }} />
                    )}
                    <tab.icon size={18} className="relative z-10" /> 
                    <span className="relative z-10">{tab.label}</span>
                    {hubTab === tab.id && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-foreground hidden md:block" />
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* Dynamic Content Area */}
            <div className="min-h-[500px]">
              {hubTab === "analytics" && (
                <div className="space-y-6 animate-in fade-in duration-300">
                  {/* PERIOD TOGGLES */}
                  <div className="flex justify-end">
                    <div
                      className="flex items-center p-1 rounded-full"
                      style={{ background: "rgba(0,0,0,0.03)" }}
                    >
                      {([7, 14, 30] as const).map((p) => (
                        <button
                          key={p}
                          onClick={() => setPeriod(p)}
                          className="px-4 py-2 rounded-full text-xs font-bold"
                          style={{
                            background: period === p ? "#fff" : "transparent",
                            color: period === p ? "#1F1C19" : "#8A837A",
                            boxShadow:
                              period === p
                                ? "0 2px 8px rgba(0,0,0,0.06)"
                                : "none",
                            letterSpacing: 0.5,
                            border: "none",
                            cursor: "pointer",
                            outline: "none",
                          }}
                        >
                          {p}D
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* ROW 1: Conversion Funnel & Inbox Status */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Conversion Funnel (Vertical) */}
                    <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm">
                      <div className="text-sm font-bold text-foreground mb-6 flex items-center justify-between">
                        <span>Conversion Funnel</span>
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-1 rounded-md bg-black/5 text-muted">
                          LAST {period} DAYS
                        </span>
                      </div>
                      <div className="h-[200px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={[
                              {
                                name: "Chats",
                                value: analytics.total_chats || 0,
                                fill: "var(--foreground)",
                              },
                              {
                                name: "Leads",
                                value: analytics.total_leads || 0,
                                fill: "#52525b",
                              },
                              {
                                name: "Meetings",
                                value: analytics.meetings_scheduled || 0,
                                fill: "#a1a1aa",
                              },
                            ]}
                            margin={{ top: 20, right: 0, left: 0, bottom: 0 }}
                          >
                            <XAxis
                              dataKey="name"
                              axisLine={false}
                              tickLine={false}
                              tick={{
                                fill: "var(--muted)",
                                fontSize: 12,
                                fontWeight: 600,
                              }}
                              dy={10}
                            />
                            <YAxis hide />
                            <Tooltip
                              cursor={{ fill: "transparent" }}
                              contentStyle={{
                                backgroundColor: "var(--panel-bg)",
                                borderRadius: "12px",
                                border: "1px solid var(--panel-border)",
                                fontSize: "12px",
                              }}
                              itemStyle={{ color: "var(--chart-primary)", fontWeight: 600 }}
                              labelStyle={{
                                fontWeight: 600,
                                color: "var(--foreground)",
                              }}
                              formatter={(val) => [val, "count"]}
                            />
                            <Bar
                              dataKey="value"
                              fill="var(--chart-primary)"
                              radius={[4, 4, 0, 0]}
                              barSize={40}
                            >
                              {[
                                {
                                  name: "Chats",
                                  value: analytics.total_chats,
                                  fill: "var(--chart-primary)",
                                },
                                {
                                  name: "Leads",
                                  value: analytics.total_leads,
                                  fill: "var(--chart-leads)",
                                },
                                {
                                  name: "Meetings",
                                  value: analytics.meetings_scheduled,
                                  fill: "var(--chart-meetings)",
                                },
                              ].map((entry, index) => (
                                <Cell key={`cell-${index}`} fill={entry.fill} />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* Inbox Status (Pie Chart) */}
                    <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm flex flex-col justify-between">
                      <div className="text-sm font-bold text-foreground mb-4 flex items-center justify-between">
                        <span>Inbox Status</span>
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-1 rounded-md bg-black/5 text-muted">
                          LAST {period} DAYS
                        </span>
                      </div>
                      <div className="flex-1 w-full relative flex flex-col items-center justify-center min-h-[180px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={[
                                {
                                  name: "Read",
                                  realValue: Math.max(
                                    0,
                                    (analytics.total_chats || 0) -
                                      (analytics.unread_messages || 0),
                                  ),
                                  value: Math.max(
                                    0.1,
                                    (analytics.total_chats || 0) -
                                      (analytics.unread_messages || 0),
                                  ),
                                },
                                {
                                  name: "Unread",
                                  realValue: analytics.unread_messages || 0,
                                  value: Math.max(
                                    0.1,
                                    analytics.unread_messages || 0,
                                  ),
                                },
                              ]}
                              cx="50%"
                              cy="50%"
                              innerRadius="65%"
                              outerRadius="85%"
                              paddingAngle={5}
                              dataKey="value"
                              stroke="none"
                              cornerRadius={4}
                              onMouseEnter={(data: any) =>
                                setHoveredInbox({
                                  name: data.name || "",
                                  value:
                                    data.realValue ??
                                    data.payload?.realValue ??
                                    0,
                                })
                              }
                              onMouseLeave={() => setHoveredInbox(null)}
                            >
                              <Cell key="cell-0" fill="var(--chart-pie-read)" />
                              <Cell key="cell-1" fill="var(--chart-pie-unread)" />
                            </Pie>
                            <Tooltip
                              contentStyle={{
                                backgroundColor: "var(--panel-bg)",
                                borderRadius: "12px",
                                border: "1px solid var(--panel-border)",
                                fontSize: "12px",
                              }}
                              itemStyle={{ color: "var(--chart-pie-read)", fontWeight: 600 }}
                              labelStyle={{
                                fontWeight: 600,
                                color: "var(--foreground)",
                              }}
                              formatter={(val, name, props) => [
                                props.payload.realValue,
                                name,
                              ]}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none transition-all duration-300">
                          <span className="text-3xl font-bold text-foreground leading-none">
                            {hoveredInbox
                              ? hoveredInbox.value
                              : analytics.total_chats || 0}
                          </span>
                          <span className="text-[10px] uppercase font-bold text-muted tracking-widest mt-2">
                            {hoveredInbox ? hoveredInbox.name : "Total Chats"}
                          </span>
                        </div>
                      </div>
                      <div className="flex justify-center gap-6 mt-4 relative z-10">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-[var(--chart-pie-read)]" />
                          <span className="text-[13px] font-semibold text-muted">
                            Read{" "}
                            <span className="text-foreground">
                              (
                              {Math.max(
                                0,
                                (analytics.total_chats || 0) -
                                  (analytics.unread_messages || 0),
                              )}
                              )
                            </span>
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full bg-[var(--chart-pie-unread)]" />
                          <span className="text-[13px] font-semibold text-muted">
                            Unread{" "}
                            <span className="text-foreground">
                              ({analytics.unread_messages || 0})
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ROW 2: Conversations Over Time */}
                  <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm">
                    <div className="text-sm font-bold text-foreground mb-6 flex items-center justify-between">
                      <span>Conversations Over Time</span>
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-panel-border bg-black/5">
                          <Calendar size={13} className="text-muted" />
                          <span className="text-[11px] font-bold text-muted">
                            Last {isMobileView && period > 7 ? 7 : period} Days
                          </span>
                        </div>
                        {isLoadingAnalytics && (
                          <RefreshCw
                            size={14}
                            className="animate-spin text-muted ml-2"
                          />
                        )}
                      </div>
                    </div>
                    {isMobileView && period !== 7 && (
                      <div className="md:hidden mt-2 mb-4 p-3 rounded-lg bg-[var(--warning)]/10 border border-[var(--warning)]/20">
                        <p className="text-xs font-medium text-[var(--warning)]">
                          Showing 7-day view. 14D and 30D views are best experienced on desktop.
                        </p>
                      </div>
                    )}
                    <div className="h-[250px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={isMobileView && period > 7 ? analytics.weekly_activity.slice(-7) : analytics.weekly_activity}>
                          <defs>
                            <linearGradient
                              id="colorCount"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="5%"
                                stopColor="var(--chart-primary)"
                                stopOpacity={0.3}
                              />
                              <stop
                                offset="95%"
                                stopColor="var(--chart-primary)"
                                stopOpacity={0}
                              />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            vertical={false}
                            stroke="var(--panel-border)"
                          />
                          <XAxis
                            dataKey="name"
                            axisLine={false}
                            tickLine={false}
                            tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                            dy={10}
                          />
                          <YAxis
                            axisLine={false}
                            tickLine={false}
                            tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                            dx={-10}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "var(--panel-bg)",
                              borderRadius: "12px",
                              border: "1px solid var(--panel-border)",
                              fontSize: "12px",
                            }}
                            itemStyle={{ color: "var(--chart-primary)", fontWeight: 600 }}
                            labelStyle={{
                              fontWeight: 600,
                              color: "var(--foreground)",
                            }}
                          />
                          <Area
                            type="linear"
                            dataKey="count"
                            stroke="var(--chart-primary)"
                            strokeWidth={3}
                            fillOpacity={1}
                            fill="url(#colorCount)"
                            dot={{ r: 4, fill: "var(--chart-primary)" }}
                            activeDot={{ r: 6 }}
                            animationDuration={1500}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* ROW 3: Response Time & Knowledge Utilization */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Response Time (Half Gauge Pie) */}
                    <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm flex flex-col h-[280px]">
                      <div className="text-sm font-bold text-foreground mb-2 flex items-center justify-between">
                        <span>Avg. Response Time</span>
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-1 rounded-md bg-black/5 text-muted">
                          LAST {period} DAYS
                        </span>
                      </div>
                      <div className="flex-1 w-full relative flex flex-col items-center justify-end pb-2">
                        <div className="absolute inset-0 top-6">
                          <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                              <Pie
                                data={[
                                  {
                                    name: "Time",
                                    value:
                                      parseFloat(
                                        analytics.avg_response_time as string,
                                      ) || 0,
                                    fill: "var(--chart-primary)",
                                  },
                                  {
                                    name: "Remaining",
                                    value: Math.max(
                                      0.1,
                                      60 -
                                        (parseFloat(
                                          analytics.avg_response_time as string,
                                        ) || 0),
                                    ),
                                    fill: "var(--chart-pie-remaining)",
                                  },
                                ]}
                                cx="50%"
                                cy="75%"
                                startAngle={180}
                                endAngle={0}
                                innerRadius="70%"
                                outerRadius="90%"
                                dataKey="value"
                                stroke="none"
                                cornerRadius={4}
                              >
                                {[
                                  { name: "Time", fill: "var(--chart-primary)" },
                                  {
                                    name: "Remaining",
                                    fill: "var(--chart-pie-remaining)",
                                  },
                                ].map((entry, index) => (
                                  <Cell
                                    key={`cell-${index}`}
                                    fill={entry.fill}
                                  />
                                ))}
                              </Pie>
                            </PieChart>
                          </ResponsiveContainer>
                        </div>
                        <div className="flex flex-col items-center z-10">
                          <span className="text-3xl font-bold text-foreground">
                            {analytics.avg_response_time || "--"}
                          </span>
                          <span className="text-[10px] uppercase font-bold text-muted tracking-widest mt-1">
                            Seconds
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ROW 4: Latest Conversations */}
                  <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm flex flex-col min-h-[120px]">
                    <div className="text-sm font-bold text-foreground mb-4 flex justify-between items-center">
                      <span>Latest Conversations</span>
                      <div className="flex items-center gap-3">
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-1 rounded-md bg-black/5 text-muted">
                          LAST {period} DAYS
                        </span>
                        {sessions.filter(
                          (s) =>
                            new Date(
                              (s.created_at || "").replace(" ", "T"),
                            ).getTime() >=
                            Date.now() - period * 24 * 60 * 60 * 1000,
                        ).length > 5 && (
                          <button
                            onClick={() => setHubTab("chats")}
                            className="text-xs text-muted border border-panel-border rounded px-2 py-1 hover:bg-input-bg transition-all"
                          >
                            View All
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 space-y-3">
                      {sessions
                        .filter(
                          (s) =>
                            new Date(
                              (s.created_at || "").replace(" ", "T"),
                            ).getTime() >=
                            Date.now() - period * 24 * 60 * 60 * 1000,
                        )
                        .slice(0, 5)
                        .map((s, i) => (
                          <div
                            key={i}
                            onClick={() => {
                              setHubTab("chats");
                              setSelSession(s.session_id);
                            }}
                            className="p-3 rounded-xl border border-panel-border bg-input-bg hover:bg-muted/5 cursor-pointer transition-all group flex flex-col md:flex-row md:items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1 pr-4">
                              <div className="w-8 h-8 rounded-full bg-foreground/10 flex items-center justify-center text-sm font-bold text-foreground shrink-0">
                                {s.session_id
                                  .replace("sess_", "")
                                  .slice(0, 2)
                                  .toUpperCase() || "U"}
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-foreground truncate">
                                  User #{getNormId(s.session_id)}
                                </div>
                                <div className="text-sm text-muted line-clamp-1 max-w-[400px]">
                                  "{s.content || "Start of conversion"}"
                                </div>
                              </div>
                            </div>
                            <div className="flex flex-col md:flex-row items-end md:items-center gap-1.5 md:gap-3 shrink-0 whitespace-nowrap">
                              <span className="text-xs md:text-sm text-muted font-medium">
                                {new Date(
                                  (s.created_at || "").replace(" ", "T"),
                                ).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              <span className="px-2.5 py-1 rounded-md text-[10px] md:text-xs font-bold shrink-0 bg-foreground/10 text-foreground">
                                Open
                              </span>
                            </div>
                          </div>
                        ))}
                      {sessions.filter(
                        (s) =>
                          new Date(
                            (s.created_at || "").replace(" ", "T"),
                          ).getTime() >=
                          Date.now() - period * 24 * 60 * 60 * 1000,
                      ).length === 0 && (
                        <div className="text-center text-xs text-muted py-6">
                          No recent conversations
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {hubTab === "chats" && (
                <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col lg:flex-row h-[calc(100vh-130px)] min-h-[600px] animate-in fade-in duration-300">
                  {/* LEFT: Session List (Hidden on mobile when chat selected) */}
                  <AnimatePresence>
                    {sessionListOpen && (!selSession || (typeof window !== 'undefined' && window.innerWidth >= 1024)) && (
                      <motion.div
                        initial={{ width: 0, opacity: 0 }}
                        animate={{ width: typeof window !== 'undefined' && window.innerWidth < 1024 ? "100%" : 320, opacity: 1 }}
                        exit={{ width: 0, opacity: 0 }}
                        transition={{
                          type: "spring",
                          bounce: 0,
                          duration: 0.35,
                        }}
                        className={`border-r border-panel-border flex flex-col bg-input-bg/30 shrink-0 ${selSession ? "hidden lg:flex w-full lg:w-[320px]" : "w-full lg:w-[320px]"}`}
                      >
                        <div className="p-3 md:p-4 border-b border-panel-border flex items-center justify-between shrink-0">
                          <h3 className="font-bold text-foreground text-sm md:text-base">
                            Conversations
                          </h3>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={fetchSessions}
                              className="p-1 text-muted hover:text-foreground transition-all"
                              title="Refresh conversations"
                            >
                              <RefreshCw
                                size={14}
                                className={
                                  fetchingSessions ? "animate-spin" : ""
                                }
                              />
                            </button>
                            <button
                              onClick={() => setSessionListOpen(false)}
                              className="w-7 h-7 rounded-lg flex items-center justify-center border border-panel-border text-muted hover:bg-black/5 transition-all"
                              title="Close sidebar"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                        <div className="p-3">
                          <div className="relative">
                            <Search
                              size={14}
                              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                            />
                            <input
                              type="text"
                              placeholder="Search chats..."
                              className="w-full bg-panel border border-panel-border text-foreground text-xs rounded-lg py-2 pl-8 pr-3 focus:outline-none focus:border-foreground"
                            />
                          </div>
                        </div>
                        <div className="flex-1 overflow-y-auto p-2 space-y-1">
                          {sessions.length === 0 ? (
                            <div className="text-center py-10 text-muted text-sm font-bold uppercase tracking-widest px-4">
                              Waiting for messages...
                            </div>
                          ) : (
                            sessions.map((s, i) => {
                              const displayName = getSessionDisplayName(s, 'website');
                              const visitorId = getFormattedVisitorId(s, 'website');
                              return (
                                <button
                                  key={i}
                                  onClick={() => setSelSession(s.session_id)}
                                  className={`w-full text-left p-3 rounded-xl border transition-all flex flex-col gap-1.5 ${selSession === s.session_id ? "bg-foreground/10 border-foreground/30 shadow-sm" : "border-transparent hover:bg-muted/5"}`}
                                >
                                  <div className="flex justify-between items-center">
                                    <div className="flex items-center gap-2">
                                      <div className="w-6 h-6 rounded-full bg-foreground/10 flex items-center justify-center text-[10px] font-bold text-foreground">
                                        {displayName.slice(0, 2).toUpperCase()}
                                      </div>
                                      <div className="flex flex-col min-w-0">
                                        <span className="text-xs font-bold text-foreground truncate max-w-[120px]">{displayName}</span>
                                        {displayName !== visitorId && (
                                          <span className="text-[10px] text-muted font-mono">{visitorId}</span>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                      <span className="text-xs text-muted">
                                        {new Date(
                                          (s.created_at || "").replace(" ", "T"),
                                        ).toLocaleTimeString([], {
                                          hour: "2-digit",
                                          minute: "2-digit",
                                        })}
                                      </span>
                                      <div className="w-1.5 h-1.5 rounded-full bg-foreground"></div>
                                    </div>
                                  </div>
                                  <div className="text-sm text-muted line-clamp-1 italic">
                                    "{s.content || "Start of conversion"}"
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>


                  {/* CENTER: Active Conversation (100% width on mobile when chat selected) */}
                  <div className={`flex-1 min-w-0 border-r border-panel-border flex flex-col bg-panel relative ${!selSession ? "hidden lg:flex" : "w-full flex"}`}>
                    {selSession ? (
                      <>
                        <div className="p-3 md:p-4 border-b border-panel-border flex items-center justify-between bg-input-bg/50 gap-2">
                          <div className="flex items-center gap-2 md:gap-3 min-w-0">
                            <button
                              onClick={() => setSelSession("")}
                              className="lg:hidden p-2 text-foreground hover:bg-muted/10 rounded-xl transition-all shrink-0 flex items-center justify-center border border-panel-border"
                              title="Back to chat list"
                            >
                              <ArrowLeft size={16} />
                            </button>
                            <div className="w-8 h-8 rounded-full bg-foreground/10 flex items-center justify-center text-foreground shrink-0">
                              <UserIcon size={16} />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs md:text-sm font-bold text-foreground truncate">
                                {getSessionDisplayName(sessions.find(s => s.session_id === selSession) || { session_id: selSession }, 'website')}
                              </div>
                              <div className="text-[10px] text-muted flex items-center gap-1 font-mono truncate">
                                <span className="w-1.5 h-1.5 rounded-full bg-green-500 shrink-0"></span> {getFormattedVisitorId(sessions.find(s => s.session_id === selSession) || { session_id: selSession }, 'website')}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
                            <button
                              onClick={() => setSessionListOpen(!sessionListOpen)}
                              className={`p-2 border border-panel-border rounded-lg transition-all hidden lg:flex items-center gap-2 ${sessionListOpen ? 'bg-foreground/10 text-foreground border-foreground/30' : 'bg-panel text-muted hover:text-foreground hover:bg-input-bg'}`}
                              title={sessionListOpen ? 'Hide conversations' : 'Show conversations'}
                            >
                              <MessageSquare size={14} />
                            </button>
                            <button
                              onClick={() => setDetailsPanelOpen(!detailsPanelOpen)}
                              className={`p-2 border border-panel-border rounded-lg transition-all flex items-center gap-1.5 ${detailsPanelOpen ? 'bg-foreground/10 text-foreground border-foreground/30' : 'bg-panel text-muted hover:text-foreground hover:bg-input-bg'}`}
                              title={detailsPanelOpen ? 'Hide session details' : 'Show session details'}
                            >
                              <UserIcon size={14} />
                              <span className="text-xs font-bold hidden sm:inline">Profile</span>
                            </button>
                          </div>
                        </div>
                        <div className="flex-1 overflow-y-auto p-6 space-y-4">
                          {convos
                            .filter((c) => c.session_id === selSession)
                            .sort(
                              (a, b) =>
                                new Date(
                                  (a.created_at || "").replace(" ", "T"),
                                ).getTime() -
                                new Date(
                                  (b.created_at || "").replace(" ", "T"),
                                ).getTime(),
                            )
                            .map((m, i) => (
                              <div
                                key={i}
                                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                              >
                                <div
                                  className={`p-3.5 rounded-2xl text-[12px] font-medium max-w-[75%] shadow-sm ${m.role === "user" ? "bg-foreground text-background rounded-br-sm" : "bg-input-bg border border-panel-border text-foreground rounded-bl-sm"}`}
                                >
                                  {m.content}
                                </div>
                              </div>
                            ))}
                        </div>
                      </>
                    ) : (
                      <div className="flex-1 flex flex-col items-center justify-center p-10 text-center opacity-30">
                        <MessageSquare size={48} className="mb-4 text-muted" />
                        <div className="text-xs font-bold uppercase tracking-widest text-muted">
                          Select a conversation
                        </div>
                      </div>
                    )}
                  </div>

                  {/* RIGHT: Session Panel */}
                  <AnimatePresence>
                    {detailsPanelOpen && (
                      <motion.div
                        initial={{ width: 0, opacity: 0 }}
                        animate={{ width: 320, opacity: 1 }}
                        exit={{ width: 0, opacity: 0 }}
                        transition={{
                          type: "spring",
                          bounce: 0,
                          duration: 0.35,
                        }}
                        className="flex flex-col bg-input-bg/30 overflow-y-auto shrink-0 border-l border-panel-border"
                      >
                        {selSession ? (
                          {...(() => {
                            const sObj = sessions.find(s => s.session_id === selSession) || { session_id: selSession };
                            const lObj = leads.find(l => l.session_id === selSession || l.user_id === selSession);
                            const userName = sObj?.user_name || sObj?.name || lObj?.name || lObj?.user_name || "";
                            const userEmail = sObj?.user_email || sObj?.email || lObj?.email || lObj?.user_email || "";
                            const userPhone = sObj?.user_phone || sObj?.phone || lObj?.phone || lObj?.user_phone || "";
                            const isLead = Boolean(lObj);

                            return (
                              <div className="p-6 space-y-6">
                                <div className="flex items-center justify-between mb-2">
                                  <div className="text-sm font-bold text-foreground">
                                    Session Details
                                  </div>
                                  <button
                                    onClick={() => setDetailsPanelOpen(false)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center border border-panel-border text-muted hover:bg-black/5 transition-all"
                                    title="Close panel"
                                  >
                                    <X size={14} />
                                  </button>
                                </div>

                                {/* User Profile Header Card */}
                                <div className="flex flex-col items-center p-5 rounded-2xl border border-panel-border bg-panel text-center shadow-sm">
                                  <div className="w-14 h-14 rounded-full bg-[#3b82f6]/10 border border-[#3b82f6]/20 flex items-center justify-center text-[#3b82f6] font-bold text-xl mb-2 shadow-sm">
                                    {(userName || getFormattedVisitorId(sObj, 'website')).slice(-2).toUpperCase()}
                                  </div>
                                  <div className="text-base font-bold text-foreground">
                                    {userName || getSessionDisplayName(sObj, 'website')}
                                  </div>
                                  <div className="text-xs text-muted font-mono mt-0.5">
                                    {getFormattedVisitorId(sObj, 'website')}
                                  </div>
                                  <div className="flex items-center gap-2 mt-3">
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-600 border border-blue-500/20">
                                      Website Widget
                                    </span>
                                    {isLead ? (
                                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-pink-500/10 text-pink-600 border border-pink-500/20">
                                        Captured Lead
                                      </span>
                                    ) : (
                                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-gray-500/10 text-gray-500 border border-gray-500/20">
                                        Visitor
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="space-y-4">
                                  {/* User Information Card */}
                                  <div className="p-4 rounded-xl border border-panel-border bg-panel space-y-3">
                                    <div className="text-xs font-bold text-muted uppercase tracking-widest">
                                      User Information
                                    </div>
                                    <div className="space-y-2">
                                      <div className="flex justify-between items-center text-xs">
                                        <span className="text-muted font-medium">Name:</span>
                                        <span className="font-bold text-foreground">{userName || "Anonymous Visitor"}</span>
                                      </div>
                                      <div className="flex justify-between items-center text-xs">
                                        <span className="text-muted font-medium">Email:</span>
                                        <span className="font-bold text-foreground truncate max-w-[170px]">{userEmail || "Not captured"}</span>
                                      </div>
                                      <div className="flex justify-between items-center text-xs">
                                        <span className="text-muted font-medium">Phone:</span>
                                        <span className="font-bold text-foreground">{userPhone || "Not captured"}</span>
                                      </div>
                                      <div className="flex justify-between items-center text-xs">
                                        <span className="text-muted font-medium">Channel:</span>
                                        <span className="font-bold text-foreground">Website Widget</span>
                                      </div>
                                    </div>
                                    {isLead && (
                                      <button
                                        onClick={() => handleViewLead(selSession)}
                                        className="mt-2 w-full py-2 bg-pink-500/10 text-pink-600 text-xs font-bold rounded-lg border border-pink-500/20 hover:bg-pink-500/20 transition-all text-center flex items-center justify-center gap-1.5"
                                      >
                                        <Heart size={12} /> View Lead Profile
                                      </button>
                                    )}
                                  </div>

                                  {/* Cost Metrics */}
                                  <div className="p-4 rounded-xl border border-panel-border bg-panel">
                                    <div className="text-xs font-bold text-muted uppercase tracking-widest mb-2">
                                      Cost Metrics
                                    </div>
                                    {(() => {
                                      const nid = getNormId(selSession);
                                      const stats = convoStats[nid] || {
                                        credits: 0,
                                      };
                                      return (
                                        <div className="flex items-center justify-between">
                                          <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                                            <Zap size={12} fill="currentColor" />{" "}
                                            {stats.credits.toLocaleString()} CR
                                          </div>
                                          <div className="text-xs font-bold text-muted">
                                            ~{formatCreditsAsRupees(stats.credits)}
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </div>

                                  {/* AI Briefing Button & Display */}
                                  <button
                                    onClick={() => handleSummarize(selSession)}
                                    className="w-full p-4 rounded-xl border border-foreground/20 bg-foreground/5 hover:bg-foreground/10 transition-all text-left group"
                                  >
                                    <div className="flex items-center gap-2 text-xs font-bold text-foreground uppercase tracking-widest mb-1">
                                      {loadingSummary[selSession] ? (
                                        <RefreshCw
                                          size={12}
                                          className="animate-spin"
                                        />
                                      ) : (
                                        <Sparkles size={12} />
                                      )}
                                      Generate Insights
                                    </div>
                                    <p className="text-xs text-muted group-hover:text-foreground transition-colors">
                                      AI will summarize this conversation
                                    </p>
                                  </button>

                                  {summaries[selSession] && (
                                    <div className="p-4 rounded-xl border border-foreground/20 bg-panel shadow-sm animate-in fade-in">
                                      <div className="text-xs font-bold text-foreground uppercase tracking-widest mb-2 flex items-center gap-1.5">
                                        <ActivityIcon size={10} /> Summary
                                      </div>
                                      <p className="text-xs text-foreground leading-relaxed italic">
                                        "{summaries[selSession]}"
                                      </p>
                                    </div>
                                  )}

                                  {/* Metadata */}
                                  <div className="pt-4 border-t border-panel-border">
                                    <div className="text-xs font-bold text-muted uppercase tracking-widest mb-2">
                                      Technical Metadata
                                    </div>
                                    <div className="text-xs font-mono text-foreground font-bold bg-input-bg p-2 rounded-lg border border-panel-border mb-2">
                                      Visitor ID: {getFormattedVisitorId(sObj, 'website')}
                                    </div>
                                    <div className="text-[10px] text-muted font-mono break-all bg-input-bg p-2 rounded-lg border border-panel-border">
                                      Session ID: {selSession}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })()}
                        ) : (
                          <div className="flex-1 flex items-center justify-center text-sm font-bold uppercase tracking-widest text-muted/30 p-10 text-center">
                            No session selected
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>

                </div>
              )}

              {hubTab === "leads" && (
                <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col min-h-[650px] animate-in fade-in duration-300">
                  <div className="flex-1 flex flex-col p-6">
                    <div className="flex flex-wrap items-center justify-between mb-6 gap-2 md:gap-4">
                      <div>
                        <h3 className="text-xl font-bold text-foreground">
                          Leads Management
                        </h3>
                        <p className="text-sm text-muted mt-1">
                          Contact information captured by your assistant on your
                          website.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 md:gap-4">
                        <label className="flex items-center gap-2 text-xs font-bold text-muted cursor-pointer hover:text-foreground select-none">
                          <input
                            type="checkbox"
                            checked={showLowQualityLeads}
                            onChange={(e) =>
                              setShowLowQualityLeads(e.target.checked)
                            }
                            className="rounded border-panel-border bg-panel text-[#3b82f6] focus:ring-0 cursor-pointer"
                          />
                          Show Cold &amp; Disqualified
                        </label>
                        <div className="relative">
                          <Search
                            size={14}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                          />
                          <input
                            type="text"
                            value={leadSearch}
                            onChange={(e) => setLeadSearch(e.target.value)}
                            placeholder="Search leads..."
                            className="w-[200px] bg-panel border border-panel-border text-foreground text-sm rounded-xl py-2 pl-9 pr-4 focus:outline-none focus:border-foreground transition-colors"
                          />
                        </div>
                        <button
                          onClick={fetchAnalytics}
                          className="w-[38px] h-[38px] flex items-center justify-center bg-panel border border-panel-border hover:bg-input-bg rounded-xl transition-colors text-foreground"
                        >
                          <RefreshCw
                            size={15}
                            className={`${isLoadingAnalytics ? "animate-spin" : ""}`}
                          />
                        </button>
                        <button
                          onClick={exportLeadsCSV}
                          disabled={leads.length === 0}
                          className="px-4 py-2 bg-foreground hover:opacity-90 text-background flex items-center gap-2 rounded-xl text-sm font-bold shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Download size={15} /> Export CSV
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 bg-panel border border-panel-border rounded-2xl overflow-hidden flex flex-col shadow-sm">
                      {isLoadingAnalytics && leads.length === 0 ? (
                        <div className="flex-1 flex items-center justify-center opacity-50">
                          <RefreshCw
                            size={24}
                            className="animate-spin text-muted"
                          />
                        </div>
                      ) : filteredLeads.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center p-10 opacity-30">
                          <Users size={48} className="mb-4" />
                          <p className="text-sm font-bold uppercase tracking-widest">
                            {leadSearch
                              ? "No matching leads found"
                              : "No leads captured yet"}
                          </p>
                        </div>
                      ) : (
                        <div className="flex-1 overflow-x-auto">
                          <table className="w-full text-left border-collapse table-fixed min-w-[920px]">
                            <thead>
                              <tr className="bg-input-bg/60 border-b border-panel-border text-xs uppercase font-bold text-muted tracking-wider">
                                <th className="px-5 py-4 font-semibold w-[15%]">Name</th>
                                <th className="px-5 py-4 font-semibold w-[22%]">Email</th>
                                <th className="px-5 py-4 font-semibold w-[13%]">Phone</th>
                                <th className="px-5 py-4 font-semibold w-[18%]">Summary</th>
                                <th className="px-5 py-4 font-semibold w-[8%] text-center">Score</th>
                                <th className="px-5 py-4 font-semibold w-[9%] text-center">Category</th>
                                <th className="px-5 py-4 font-semibold w-[10%]">Date</th>
                                <th className="px-5 py-4 font-semibold text-right w-[15%]">Session</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-panel-border/60 text-sm">
                              {paginatedLeads.map((l, i) => (
                                <React.Fragment key={i}>
                                  <tr className="hover:bg-input-bg/40 transition-colors duration-150 group">
                                  <td className="px-5 py-4">
                                    <div className="flex items-center gap-3 overflow-hidden">
                                      <div className="w-8 h-8 shrink-0 rounded-full bg-foreground/10 text-foreground flex items-center justify-center font-bold text-xs shadow-inner">
                                        <UserIcon size={14} />
                                      </div>
                                      <span className="text-sm font-semibold text-foreground truncate block">
                                        {l.name || "—"}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-4">
                                    <div className="flex items-center gap-2 text-sm text-foreground/80 overflow-hidden">
                                      <Mail
                                        size={13}
                                        className="text-muted shrink-0"
                                      />
                                      <span className="truncate block w-full text-xs font-mono" title={l.email}>
                                        {l.email || "—"}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-4">
                                    <div className="flex items-center gap-2 text-sm text-foreground/80 overflow-hidden">
                                      <Phone
                                        size={13}
                                        className="text-muted shrink-0"
                                      />
                                      <span className="truncate block w-full text-xs font-mono">
                                        {l.phone || "—"}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-4">
                                    <div className="flex items-center gap-2 text-xs text-foreground/80 cursor-default overflow-hidden">
                                      <MessageSquare
                                        size={13}
                                        className="text-muted shrink-0 mt-0.5 self-start"
                                      />
                                      <span className="truncate block w-full text-xs leading-tight">
                                        {l.summary || "—"}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-4 text-center">
                                    <div className="flex items-center justify-center">
                                      <span
                                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full inline-block ${
                                          (l.score ?? 50) >= 80
                                            ? "bg-red-500/10 text-red-500 border border-red-500/20"
                                            : (l.score ?? 50) >= 50
                                              ? "bg-amber-500/10 text-amber-600 border border-amber-500/20"
                                              : "bg-indigo-500/10 text-indigo-500 border border-indigo-500/20"
                                        }`}
                                      >
                                        {l.score !== undefined && l.score !== null ? l.score : 50}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-4 text-center">
                                    {(() => {
                                      const cat = String(
                                        l.category || "",
                                      ).toLowerCase();
                                      if (cat === "hot") {
                                        return (
                                          <span className="text-[10px] font-extrabold uppercase tracking-wider bg-red-500/10 text-red-500 px-2.5 py-1 rounded-md border border-red-500/20 shadow-xs">
                                            HOT
                                          </span>
                                        );
                                      } else if (cat === "warm") {
                                        return (
                                          <span className="text-[10px] font-extrabold uppercase tracking-wider bg-amber-500/10 text-amber-600 px-2.5 py-1 rounded-md border border-amber-500/20 shadow-xs">
                                            WARM
                                          </span>
                                        );
                                      } else if (cat === "cold") {
                                        return (
                                          <span className="text-[10px] font-extrabold uppercase tracking-wider bg-blue-500/10 text-blue-500 px-2.5 py-1 rounded-md border border-blue-500/20 shadow-xs">
                                            COLD
                                          </span>
                                        );
                                      } else if (cat === "not_qualified") {
                                        return (
                                          <span className="text-[10px] font-extrabold uppercase tracking-wider bg-zinc-500/10 text-zinc-400 px-2.5 py-1 rounded-md border border-zinc-500/20 shadow-xs">
                                            UNQUALIFIED
                                          </span>
                                        );
                                      } else {
                                        return (
                                          <span className="text-xs text-muted/50">
                                            —
                                          </span>
                                        );
                                      }
                                    })()}
                                  </td>
                                  <td className="px-5 py-4 whitespace-nowrap">
                                    <span className="text-xs font-medium text-muted bg-input-bg/60 px-2.5 py-1 rounded-md border border-panel-border/40 inline-block">
                                      {fmtDate(l.created_at)}
                                    </span>
                                  </td>
                                  <td className="px-5 py-4 text-right whitespace-nowrap">
                                    <div className="flex items-center justify-end gap-2">
                                      <div className="flex flex-col items-end justify-center gap-1">
                                        <span
                                          className="text-[10px] font-mono text-muted/60 leading-none"
                                          title={l.session_id}
                                        >
                                          #{getNormId(l.session_id)}
                                        </span>
                                        <button
                                          onClick={() => {
                                            setHubTab("chats");
                                            setSelSession(l.session_id);
                                          }}
                                          className="px-3 py-1 bg-foreground/10 hover:bg-foreground text-foreground hover:text-background transition-all duration-200 font-bold text-xs rounded-lg flex items-center gap-1.5 shadow-xs whitespace-nowrap"
                                        >
                                          <MessageSquare size={11} />
                                          <span>View Chat</span>
                                        </button>
                                      </div>
                                      <button
                                        onClick={() => {
                                          const key = l.session_id || String(i);
                                          setExpandedLeads((prev) => ({
                                            ...prev,
                                            [key]: !prev[key],
                                          }));
                                        }}
                                        className={`p-1.5 rounded-lg border transition-all flex items-center justify-center ${
                                          expandedLeads[l.session_id || String(i)]
                                            ? "bg-foreground text-background border-foreground shadow-sm"
                                            : "bg-input-bg border-panel-border text-muted hover:text-foreground hover:bg-muted/10"
                                        }`}
                                        title={
                                          expandedLeads[l.session_id || String(i)]
                                            ? "Collapse Details"
                                            : "Expand Details & Summary"
                                        }
                                      >
                                        {expandedLeads[l.session_id || String(i)] ? (
                                          <ChevronUp size={14} />
                                        ) : (
                                          <ChevronDown size={14} />
                                        )}
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                                {expandedLeads[l.session_id || String(i)] && (
                                  <tr className="bg-input-bg/40 border-y border-panel-border">
                                    <td colSpan={8} className="p-6">
                                      <div className="space-y-4 animate-in fade-in duration-200">
                                        <div className="flex items-center justify-between border-b border-panel-border/60 pb-3">
                                          <div className="flex items-center gap-2">
                                            <Sparkles size={16} className="text-foreground" />
                                            <h4 className="text-sm font-bold text-foreground">
                                              Complete Lead Summary &amp; Insights
                                            </h4>
                                          </div>
                                          <span className="text-xs font-mono text-muted bg-panel px-2.5 py-1 rounded-md border border-panel-border shadow-xs">
                                            ID: {l.session_id || "N/A"}
                                          </span>
                                        </div>
                                        <div className="bg-panel p-4 rounded-xl border border-panel-border shadow-sm text-xs text-foreground leading-relaxed whitespace-pre-wrap font-sans">
                                          {l.summary || "No summary recorded for this lead."}
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pt-2">
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <UserIcon size={12} className="text-foreground" /> Full Name
                                            </span>
                                            <span className="text-xs font-semibold text-foreground truncate">
                                              {l.name || "Anonymous User"}
                                            </span>
                                          </div>
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <Mail size={12} className="text-foreground" /> Email Address
                                            </span>
                                            <span className="text-xs font-mono text-foreground truncate">
                                              {l.email || "Not provided"}
                                            </span>
                                          </div>
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <Phone size={12} className="text-foreground" /> Phone Number
                                            </span>
                                            <span className="text-xs font-mono text-foreground truncate">
                                              {l.phone || "Not provided"}
                                            </span>
                                          </div>
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <Sparkles size={12} className="text-foreground" /> Score &amp; Category
                                            </span>
                                            <span className="text-xs font-bold text-foreground truncate">
                                              Score: {l.score !== undefined && l.score !== null ? l.score : 50} ({String(l.category || "UNCLASSIFIED").toUpperCase()})
                                            </span>
                                          </div>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                        {filteredLeads.length > 0 && (
                          <div className="px-5 py-3.5 border-t border-panel-border bg-input-bg/40 flex flex-wrap items-center justify-between gap-4 text-xs">
                            <div className="text-muted font-medium">
                              Showing{" "}
                              <span className="font-bold text-foreground">
                                {Math.min((leadPage - 1) * 10 + 1, filteredLeads.length)}
                              </span>{" "}
                              to{" "}
                              <span className="font-bold text-foreground">
                                {Math.min(leadPage * 10, filteredLeads.length)}
                              </span>{" "}
                              of{" "}
                              <span className="font-bold text-foreground">
                                {filteredLeads.length}
                              </span>{" "}
                              leads
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => setLeadPage((p) => Math.max(1, p - 1))}
                                disabled={leadPage === 1}
                                className="px-3 py-1.5 rounded-lg border border-panel-border bg-panel hover:bg-input-bg text-foreground font-bold text-xs flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs"
                              >
                                <ChevronLeft size={14} /> Previous
                              </button>

                              <span className="px-3 py-1.5 rounded-lg bg-panel border border-panel-border text-muted font-semibold text-xs">
                                Page <strong className="text-foreground">{leadPage}</strong> of{" "}
                                <strong className="text-foreground">{totalLeadPages}</strong>
                              </span>

                              <button
                                onClick={() => setLeadPage((p) => Math.min(totalLeadPages, p + 1))}
                                disabled={leadPage >= totalLeadPages}
                                className="px-3 py-1.5 rounded-lg border border-panel-border bg-panel hover:bg-input-bg text-foreground font-bold text-xs flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs"
                              >
                                Next <ChevronRight size={14} />
                              </button>
                            </div>
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              )}

              {hubTab === "meetings" && (
                <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col min-h-[650px] animate-in fade-in duration-300">
                  <div className="flex-1 flex flex-col overflow-y-auto w-full p-4 md:p-10 pb-20 min-h-0">
                    {!isCalendarConnected ? (
                      <div className="flex flex-col items-center justify-center p-20 text-center min-h-[400px] border border-panel-border bg-panel rounded-[2rem] shadow-sm max-w-2xl w-full">
                        <div className="w-20 h-20 bg-input-bg rounded-[2rem] flex items-center justify-center mb-6 shadow-inner border border-panel-border relative">
                          <Calendar size={36} className="text-muted" />
                          <div className="absolute -bottom-1 -right-1 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center border-4 border-panel shadow-sm">
                            <span className="text-white text-xs font-bold leading-none">
                              !
                            </span>
                          </div>
                        </div>
                        <h3 className="text-2xl font-bold text-foreground mb-3">
                          Calendar Disconnected
                        </h3>
                        <p className="text-sm text-muted max-w-sm mx-auto mb-8 leading-relaxed">
                          Connect your Google Calendar in the Integrations tab
                          to automatically sync and display your live upcoming
                          appointments here. Your assistant will also use this
                          to intelligently schedule leads!
                        </p>
                        <a
                          href="/dashboard/integrations"
                          className="px-8 py-3 bg-foreground text-panel border border-transparent font-bold tracking-tight rounded-2xl hover:scale-105 transition-all shadow-xl shadow-foreground/10 flex items-center gap-2"
                        >
                          <RefreshCw size={16} /> Go to Integrations
                        </a>
                      </div>
                    ) : (
                      <div className="w-full flex-1 flex flex-col">
                        <div className="flex items-center justify-between mb-8 pb-6 border-b border-panel-border">
                          <div>
                            <h3 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-3">
                              <Calendar size={24} className="text-foreground" />
                              Upcoming Schedule
                            </h3>
                            <p className="text-sm text-muted font-medium mt-1">
                              Live data synced from your primary Google
                              Calendar.
                            </p>
                          </div>
                          <button
                            onClick={fetchMeetings}
                            className="p-3 bg-panel border border-panel-border rounded-xl text-muted hover:text-foreground hover:border-foreground/30 transition-all shadow-sm"
                          >
                            <RefreshCw
                              size={18}
                              className={
                                fetchingMeetings
                                  ? "animate-spin text-foreground"
                                  : ""
                              }
                            />
                          </button>
                        </div>

                        {fetchingMeetings && meetings.length === 0 ? (
                          <div className="flex flex-col items-center justify-center py-32 space-y-4">
                            <RefreshCw
                              size={32}
                              className="animate-spin text-muted/30"
                            />
                            <div className="text-sm font-bold text-muted uppercase tracking-widest">
                              Syncing Calendar...
                            </div>
                          </div>
                        ) : meetings.filter((m) => !!m.session_id).length ===
                          0 ? (
                          <div className="flex flex-col items-center justify-center py-20 text-center border border-dashed border-panel-border rounded-[2rem] bg-input-bg/10">
                            <div className="w-16 h-16 bg-panel rounded-[1.5rem] flex items-center justify-center mb-4 shadow-sm border border-panel-border">
                              <CheckCircle size={28} className="text-muted" />
                            </div>
                            <h4 className="text-lg font-bold text-foreground">
                              You&apos;re all caught up
                            </h4>
                            <p className="text-sm text-muted">
                              No upcoming meetings scheduled by your assistant
                              right now.
                            </p>
                          </div>
                        ) : (
                          <div className="flex-1 bg-panel border border-panel-border rounded-2xl flex flex-col shadow-sm">
                            <div className="flex-1 overflow-x-auto pb-48">
                              <table className="w-full text-left border-collapse">
                                <thead>
                                  <tr className="bg-input-bg border-b border-panel-border text-sm uppercase font-bold text-muted tracking-wider">
                                    <th className="px-5 py-4 font-medium">
                                      Event
                                    </th>
                                    <th className="px-5 py-4 font-medium">
                                      Message Context
                                    </th>
                                    <th className="px-5 py-4 font-medium text-right">
                                      Schedule
                                    </th>
                                    <th className="px-5 py-4 font-medium text-right">
                                      Actions / Session
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-panel-border">
                                  {meetings
                                    .filter((m) => !!m.session_id)
                                    .map((m, idx) => {
                                      const isBotBooked = !!m.session_id;
                                      const st = m.start_time
                                        ? new Date(m.start_time)
                                        : null;
                                      const et = m.end_time
                                        ? new Date(m.end_time)
                                        : null;
                                      return (
                                        <tr
                                          key={m.id || idx}
                                          className="hover:bg-input-bg/30 transition-colors"
                                        >
                                          <td className="px-5 py-4">
                                            <div className="flex items-center gap-3">
                                              <div className="w-8 h-8 rounded-full bg-foreground/10 text-foreground flex items-center justify-center">
                                                <Calendar size={14} />
                                              </div>
                                              <div>
                                                <span className="text-sm font-bold text-foreground block">
                                                  {m.title}
                                                </span>
                                                {m.is_meet && (
                                                  <div className="flex items-center gap-1.5 text-sm font-bold text-foreground mt-0.5">
                                                    <Video size={10} /> GOOGLE
                                                    MEET
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          </td>
                                          <td className="px-5 py-4 max-w-[200px]">
                                            <div className="flex items-center gap-2 text-sm text-foreground/80 relative group cursor-default">
                                              <MessageSquare
                                                size={13}
                                                className="text-muted shrink-0 mt-0.5 self-start"
                                              />
                                              <span className="truncate block w-full">
                                                {m.description || "—"}
                                              </span>
                                              {m.description && (
                                                <div className="absolute left-0 top-full mt-2 w-max max-w-[300px] z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-300 transform translate-y-1 group-hover:translate-y-0 pointer-events-none">
                                                  <div className="bg-[#1a1a1a] border border-[#2a2a2a] shadow-xl rounded-xl p-4 text-xs text-white leading-relaxed whitespace-pre-wrap">
                                                    {m.description}
                                                  </div>
                                                </div>
                                              )}
                                            </div>
                                          </td>
                                          <td className="px-5 py-4 text-right">
                                            <div className="flex flex-col items-end gap-1">
                                              <span className="text-xs font-semibold text-foreground">
                                                {st
                                                  ? st.toLocaleDateString(
                                                      "en-US",
                                                      {
                                                        day: "numeric",
                                                        month: "short",
                                                        year: "numeric",
                                                      },
                                                    )
                                                  : "—"}
                                              </span>
                                              <span className="text-sm font-bold text-muted bg-input-bg px-2.5 py-0.5 rounded-full">
                                                {st && et
                                                  ? `${st.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} - ${et.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                                                  : "All Day"}
                                              </span>
                                            </div>
                                          </td>
                                          <td className="px-5 py-4 text-right">
                                            <div className="flex flex-col items-end gap-2">
                                              <div className="flex gap-2 flex-wrap justify-end">
                                                {isBotBooked && (
                                                  <span className="px-2.5 py-1 bg-foreground/10 text-foreground text-xs font-bold rounded-full border border-foreground/20 flex items-center gap-1">
                                                    <Bot size={9} /> Agent Booked
                                                  </span>
                                                )}
                                                {isBotBooked && (
                                                  <button
                                                    onClick={() => {
                                                      setHubTab("chats");
                                                      setSelSession(
                                                        m.session_id,
                                                      );
                                                    }}
                                                    className="px-3 py-1.5 bg-foreground/10 hover:bg-foreground/20 transition-all font-bold text-sm text-foreground rounded-xl flex items-center gap-1.5 hover:scale-105"
                                                    title={`Session: ${getNormId(m.session_id)}`}
                                                  >
                                                    <MessageSquare size={10} />{" "}
                                                    GO TO CHAT
                                                  </button>
                                                )}
                                                {m.join_url ? (
                                                  <a
                                                    href={m.join_url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="px-4 py-1.5 bg-foreground hover:opacity-90 text-background text-sm font-bold rounded-xl flex items-center gap-1.5 transition-all hover:scale-105"
                                                  >
                                                    <Video size={10} /> JOIN
                                                  </a>
                                                ) : (
                                                  <div className="px-4 py-1.5 inline-flex bg-input-bg text-muted text-sm font-bold border border-panel-border rounded">
                                                    In-Person
                                                  </div>
                                                )}
                                              </div>
                                              <div
                                                className="text-sm font-mono text-muted/60"
                                                title={m.session_id}
                                              >
                                                ID: {getNormId(m.session_id)}
                                              </div>
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {hubTab === "settings" && (
                <div className="animate-in fade-in duration-300">
                  {renderSettingsTab()}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center py-20 px-4 bg-panel rounded-3xl shadow-sm border border-panel-border text-center mt-6 h-[500px]">
            <div className="w-24 h-24 bg-input-bg rounded-full flex items-center justify-center mb-8 border border-panel-border shadow-inner">
              <Bot size={48} className="text-muted" />
            </div>
            <h2 className="text-3xl font-bold text-foreground mb-3 tracking-tight">
              System is Resting
            </h2>
            <p className="text-muted max-w-sm mx-auto mb-10 text-sm leading-relaxed">
              The website AI assistant is currently dormant. You can wake it up
              instantly using the toggle above or the button below.
            </p>
            <button
              onClick={() => onToggleBot?.(true)}
              className="px-10 py-3 bg-foreground hover:opacity-90 text-background font-bold tracking-tight rounded-2xl transition-all shadow-xl shadow-foreground/10 scale-105 active:scale-100"
            >
              Activate Assistant
            </button>
          </div>
        )}
        {/* ── USER PROFILE MODAL ── */}
        {showProfileModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in">
            <div className="bg-panel border border-panel-border rounded-2xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col">
              <div className="p-5 border-b border-panel-border flex items-center justify-between bg-input-bg/50">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-foreground/10 flex items-center justify-center text-foreground">
                    <UserIcon size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-foreground text-base">User Profile</h3>
                    <div className="text-xs font-mono text-muted">{getFormattedVisitorId(profileData, 'website')}</div>
                  </div>
                </div>
                <button onClick={() => setShowProfileModal(false)} className="p-2 text-muted hover:text-foreground rounded-lg hover:bg-muted/10 transition-all">
                  <X size={18} />
                </button>
              </div>

              <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
                {loadingProfile ? (
                  <div className="py-12 flex justify-center items-center gap-2 text-sm text-muted">
                    <RefreshCw size={16} className="animate-spin text-foreground" /> Loading profile data...
                  </div>
                ) : (
                  <>
                    <div className="p-3.5 bg-input-bg rounded-xl border border-panel-border flex items-center justify-between">
                      <span className="text-xs font-bold text-muted uppercase">Lead Status</span>
                      <span className="text-xs font-bold text-pink-600 bg-pink-500/10 px-2.5 py-1 rounded-full border border-pink-500/20 flex items-center gap-1">
                        <Heart size={12} /> {profileData?.lead_status || 'Captured Lead'}
                      </span>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-bold text-muted uppercase block mb-1">Full Name</label>
                        <input
                          type="text"
                          value={editProfileForm.name}
                          onChange={e => setEditProfileForm({ ...editProfileForm, name: e.target.value })}
                          placeholder="e.g. John Doe (Not captured)"
                          className="w-full bg-input-bg border border-panel-border text-foreground text-sm rounded-lg p-2.5 focus:outline-none focus:border-foreground"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-bold text-muted uppercase block mb-1">Email Address</label>
                        <input
                          type="email"
                          value={editProfileForm.email}
                          onChange={e => setEditProfileForm({ ...editProfileForm, email: e.target.value })}
                          placeholder="e.g. john@example.com (Not captured)"
                          className="w-full bg-input-bg border border-panel-border text-foreground text-sm rounded-lg p-2.5 focus:outline-none focus:border-foreground"
                        />
                      </div>

                      <div>
                        <label className="text-xs font-bold text-muted uppercase block mb-1">Phone Number</label>
                        <input
                          type="text"
                          value={editProfileForm.phone}
                          onChange={e => setEditProfileForm({ ...editProfileForm, phone: e.target.value })}
                          placeholder="e.g. +1 234 567 8900 (Not captured)"
                          className="w-full bg-input-bg border border-panel-border text-foreground text-sm rounded-lg p-2.5 focus:outline-none focus:border-foreground"
                        />
                      </div>
                    </div>

                    <div className="pt-3 border-t border-panel-border space-y-2">
                      <div className="text-xs font-bold text-muted uppercase">Session Technical Meta</div>
                      <div className="text-xs font-mono bg-input-bg p-2.5 rounded-lg border border-panel-border text-muted space-y-1">
                        <div>Visitor ID: <span className="text-foreground font-bold">{getFormattedVisitorId(profileData, 'website')}</span></div>
                        <div className="break-all">Session ID: {profileData?.session_id}</div>
                        <div>Channel: {profileData?.channel || 'website'}</div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="p-4 border-t border-panel-border bg-input-bg/30 flex justify-end gap-2">
                <button onClick={() => setShowProfileModal(false)} className="px-4 py-2 text-xs font-bold text-muted hover:text-foreground transition-all">
                  Cancel
                </button>
                <button
                  onClick={handleSaveProfile}
                  disabled={isSavingProfile}
                  className="px-5 py-2 bg-foreground hover:opacity-90 text-background text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isSavingProfile ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />} Save Profile
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
