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
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Lock,
  MessageSquare,
  Clipboard as ClipboardIcon,
  Palette,
  Code,
  FileText,
  ShieldCheck,
  Mail,
  Smartphone,
  Key,
  Phone,
  Link2,
  User as UserIcon,
  Save,
  MoreVertical,
  Video as VideoIcon,
  PhoneCall,
  Smile,
  Paperclip,
  Mic,
  Check,
  Send,
  Paperclip as Attachment,
  Send as SendIcon,
  Trash,
  Download,
  Users,
  CheckCircle,
  MessageCircle,
} from "lucide-react";
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { adminHeaders, toAdminWsUrl } from "../app/dashboard/_shared";
import CreditManager from "./CreditManager";
import ConnectWhatsAppButton from "./ConnectWhatsAppButton";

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

export default function WhatsAppBotDashboard({
  tenantId,
  allocatedCredits = 0,
  mainBalance = 0,
  isEnabled = true,
  onManageCredits,
  refreshBalances,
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
  onToggleBot?: (enabled: boolean) => void;
  hubTab?: any;
  setHubTab?: (t: any) => void;
}) {
  const [showSettings, setShowSettings] = useState(false);
  const [activeSettingTab, setActiveSettingTab] = useState<
    "menu" | "credits" | "persona" | "messaging" | "connection"
  >("menu");
  const [isBotOn, setIsBotOn] = useState(isEnabled);
  const [period, setPeriod] = useState<7 | 14 | 30>(30);

  useEffect(() => {
    setIsBotOn(isEnabled);
  }, [isEnabled]);

  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [hoveredInbox, setHoveredInbox] = useState<{
    name: string;
    value: number;
  } | null>(null);

  // ─── BOT CONFIG STATE ───
  const [cfg, setCfg] = useState({
    bot_name: "",
    persona: "",
    tone: "Professional",
    language: "English",
    fallback_message: "I'm sorry, I didn't understand that.",
  });
  const [isSavingCfg, setIsSavingCfg] = useState(false);

  // ─── WHATSAPP CREDENTIALS STATE ───
  const [credentials, setCredentials] = useState({
    token: "",
    phone_number_id: "",
    waba_id: "",
    verify_token: "assistant_whatsapp_" + tenantId.slice(0, 8),
  });
  const [isSavingCreds, setIsSavingCreds] = useState(false);
  const [waConnected, setWaConnected] = useState(false);
  const [waPhone, setWaPhone] = useState("");

  // Auto-fill credentials from the connected WhatsApp account (set via integrations page)
  const fetchWaStatus = async () => {
    try {
      const res = await fetch(`/api/whatsapp/status`, {
        headers: adminHeaders(),
      });
      const data = await res.json();
      if (data.connected) {
        setWaConnected(true);
        setWaPhone(data.phone_number || "");
        setCredentials((prev) => ({
          ...prev,
          phone_number_id: data.phone_number_id || prev.phone_number_id,
          waba_id: data.waba_id || prev.waba_id,
          token: data.access_token_set
            ? (prev.token?.startsWith("•") ? "" : prev.token) || ""
            : prev.token,
        }));
      }
    } catch (e) {
      console.error("Failed to fetch WA status", e);
    }
  };

  // ─── ANALYTICS & HISTORY STATE ───
  const [analytics, setAnalytics] = useState({
    total_messages: 0,
    unique_users: 0,
    active_sessions: 0,
    unread_messages: 0,
    total_leads: 0,
    meetings_scheduled: 0,
    response_rate: "0%",
    trends: {
      total_messages: 0,
      unique_users: 0,
      total_leads: 0,
      meetings_scheduled: 0,
    },
    weekly_activity: [
      { name: "Mon", count: 0, users: 0 },
      { name: "Tue", count: 0, users: 0 },
      { name: "Wed", count: 0, users: 0 },
      { name: "Thu", count: 0, users: 0 },
      { name: "Fri", count: 0, users: 0 },
      { name: "Sat", count: 0, users: 0 },
      { name: "Sun", count: 0, users: 0 },
    ],
  });
  const [sessions, setSessions] = useState<any[]>([]);
  const [fetchingSessions, setFetchingSessions] = useState(false);
  const [selSession, setSelSession] = useState<string | null>(null);
  const [convos, setConvos] = useState<any[]>([]);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const [loadingSummary, setLoadingSummary] = useState<Record<string, boolean>>(
    {},
  );

  // --- Cutstruct Integration State ---
  const [activeContactId, setActiveContactId] = useState<string | null>(null);
  const [showInfoPanel, setShowInfoPanel] = useState(false);
  const [sessionListOpen, setSessionListOpen] = useState(true);
  const [inputText, setInputText] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [micError, setMicError] = useState("");
  const [togglingBot, setTogglingBot] = useState<Record<string, boolean>>({});

  // New Chat Modal State
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newPhone, setNewPhone] = useState("");
  const [newMessage, setNewMessage] = useState("");
  const [sendingNewChat, setSendingNewChat] = useState(false);

  // Refs for audio
  const mediaRecorderRef = React.useRef<any>(null);
  const audioChunksRef = React.useRef<any[]>([]);
  const timerRef = React.useRef<any>(null);
  const cancelRecordingRef = React.useRef(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const [localHubTab, setLocalHubTab] = useState<
    "analytics" | "chats" | "leads" | "meetings" | "apikey" | "settings"
  >("analytics");
  const hubTab = propHubTab || localHubTab;
  const setHubTab = propSetHubTab || setLocalHubTab;
  const [leads, setLeads] = useState<any[]>([]);
  const [leadSearch, setLeadSearch] = useState("");
  const [expandedLeads, setExpandedLeads] = useState<Record<string, boolean>>({});
  const [meetings, setMeetings] = useState<any[]>([]);
  const [isCalendarConnected, setIsCalendarConnected] = useState<boolean>(true);
  const [fetchingMeetings, setFetchingMeetings] = useState(false);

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

  const filteredLeads = leads.filter(
    (l) =>
      !leadSearch ||
      [l.name, l.email, l.phone, l.summary, l.session_id].some((v) =>
        v?.toLowerCase().includes(leadSearch.toLowerCase()),
      ) ||
      getNormId(l.session_id) === getNormId(leadSearch),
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
      ["Name", "Email", "Phone", "Summary", "Date"],
      ...leads.map((l) => [
        l.name ?? "",
        l.email ?? "",
        l.phone ?? "",
        l.summary ?? "",
        l.created_at ?? "",
      ]),
    ];
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "whatsapp_leads.csv";
    a.click();
  };

  // ─── API HANDLERS ───

  const fetchBotConfig = async () => {
    try {
      const res = await fetch(`/api/tenant/bot-config`, {
        headers: adminHeaders(),
      });
      const data = await res.json();
      if (data) setCfg((prev) => ({ ...prev, ...data }));
    } catch (e) {
      console.error("Failed to fetch bot config", e);
    }
  };

  const fetchLeads = async () => {
    try {
      const res = await fetch(`/api/tenant/leads`, { headers: adminHeaders() });
      const data = await res.json();
      if (data.success) {
        const allLeads = data.leads || [];
        // WhatsApp leads have purely numeric session_ids (phone numbers)
        const waLeads = allLeads.filter(
          (l: any) => l.session_id && /^\+?\d+$/.test(l.session_id),
        );
        setLeads(waLeads);
      }
    } catch (e) {
      console.error("Failed to fetch leads", e);
    }
  };

  const fetchMeetings = async () => {
    setFetchingMeetings(true);
    try {
      const res = await fetch(`/api/tenant/meetings`, {
        headers: adminHeaders(),
      });
      const data = await res.json();
      if (data.success) {
        setMeetings(data.meetings || []);
      }
    } catch (e) {
      console.error("Failed to fetch meetings", e);
    } finally {
      setFetchingMeetings(false);
    }
  };

  const fetchSessions = async () => {
    setFetchingSessions(true);
    setIsLoadingAnalytics(true);
    try {
      // ── Fetch sessions from WhatsApp-specific endpoint (whatsapp_log → chat_logs)
      const sessRes = await fetch(`/api/tenant/whatsapp/sessions`, {
        headers: { ...adminHeaders(), "X-Tenant-Id": tenantId },
      });
      const sessData = await sessRes.json();
      const sessionList: any[] = sessData.sessions ?? [];
      setSessions(sessionList);

      // ── Fetch all messages for the WhatsApp sessions
      const convRes = await fetch(`/api/tenant/whatsapp/conversations`, {
        headers: { ...adminHeaders(), "X-Tenant-Id": tenantId },
      });
      const convData = await convRes.json();
      const c: any[] = convData.conversations ?? [];
      setConvos(c);
    } catch (e) {
      console.error("Failed to fetch WhatsApp conversations", e);
    } finally {
      setFetchingSessions(false);
      setIsLoadingAnalytics(false);
    }
  };

  // -- Analytics API fetch -- replaces broken manual count from page-limited arrays --
  useEffect(() => {
    if (!tenantId) return;
    const headers = { ...adminHeaders(), "X-Tenant-Id": tenantId };

    setIsLoadingAnalytics(true);

    Promise.allSettled([
      fetch(`/api/tenant/analytics/overview?days=${period}&channel=whatsapp`, {
        headers,
      }),
      fetch(
        `/api/tenant/analytics/conversations-over-time?days=${period}&channel=whatsapp`,
        { headers },
      ),
    ])
      .then(async ([ovRes, conRes]) => {
        // -- Overview stats --
        if (ovRes.status === "fulfilled" && ovRes.value.ok) {
          const d = await ovRes.value.json();
          const now = Date.now();
          const unread = sessions.filter((s) => s.role === "user").length;
          const active = sessions.filter(
            (s) =>
              now - new Date((s.created_at || "").replace(" ", "T")).getTime() <
              24 * 60 * 60 * 1000,
          ).length;
          const userMsgs = convos.filter((m) => m.role === "user").length;
          const botMsgs = convos.filter((m) => m.role !== "user").length;
          const responseRateStr =
            userMsgs > 0
              ? Math.min(100, (botMsgs / userMsgs) * 100).toFixed(1) + "%"
              : "100%";
          setAnalytics((prev) => ({
            ...prev,
            total_messages: d.total_messages ?? prev.total_messages,
            unique_users: d.total_conversations ?? prev.unique_users,
            total_leads: d.total_leads ?? prev.total_leads,
            unread_messages: unread,
            active_sessions: active,
            response_rate: responseRateStr,
            trends: {
              total_messages: d.trends?.conversations ?? 0,
              unique_users: d.trends?.conversations ?? 0,
              total_leads: d.trends?.leads ?? 0,
              meetings_scheduled: prev.trends?.meetings_scheduled ?? 0,
            },
          }));
        }

        // -- Conversations over time -> area chart --
        if (conRes.status === "fulfilled" && conRes.value.ok) {
          const d = await conRes.value.json();
          const now = Date.now();
          const dayMap = new Map();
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
            dayMap.set(iso, { name: label, count: 0, users: 0 });
          }
          (d.data || []).forEach((r: any) => {
            const key = String(r.day).slice(0, 10);
            if (dayMap.has(key)) {
              dayMap.get(key).count = r.messages || 0;
              dayMap.get(key).users = r.conversations || 0;
            }
          });
          setAnalytics((prev) => ({
            ...prev,
            weekly_activity: Array.from(dayMap.values()),
          }));
        }
      })
      .catch((e) => console.error("WA analytics API fetch failed", e))
      .finally(() => setIsLoadingAnalytics(false));

    // meetings_scheduled -- from local meetings list
    const cutoff = Date.now() - period * 24 * 60 * 60 * 1000;
    const meetingsInPeriod = meetings.filter(
      (m) =>
        new Date(m.start_time || m.start || m.created_at || "").getTime() >=
        cutoff,
    ).length;
    setAnalytics((prev) => ({ ...prev, meetings_scheduled: meetingsInPeriod }));
  }, [
    period,
    tenantId,
    sessions.length,
    convos.length,
    leads.length,
    meetings.length,
  ]);

  const [isMobileView, setIsMobileView] = useState(false);
  useEffect(() => {
    const handleResize = () => setIsMobileView(window.innerWidth < 768);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!tenantId) return;

    const wsUrl = toAdminWsUrl(tenantId);
    if (!wsUrl) return;

    let cleanedUp = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cleanedUp) return;
      console.log("[WhatsAppWS] Connecting to", wsUrl);
      socket = new WebSocket(wsUrl);

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "bot_paused") {
            const sid = String(data.session_id || "");
            const paused = Boolean(data.bot_paused);
            setSessions((prev) =>
              prev.map((s) =>
                s.session_id === sid ? { ...s, bot_paused: paused } : s,
              ),
            );
            return;
          }
          if (data.type === "new_message") {
            const newMsg = data.message;
            const sid = data.session_id;
            const createdAt = String(newMsg?.created_at || "");
            const content = String(newMsg?.content || "");

            setConvos((prev) => {
              const exists = prev.some(
                (m) =>
                  m.session_id === sid &&
                  String(m.content || "") === content &&
                  String(m.created_at || "") === createdAt,
              );
              if (exists) return prev;
              return [...prev, { ...newMsg, session_id: sid }];
            });

            setSessions((prev) => {
              const idx = prev.findIndex((s) => s.session_id === sid);
              const updatedSession = {
                session_id: sid,
                content: newMsg.content,
                role: newMsg.role,
                created_at: newMsg.created_at,
                bot_paused: idx >= 0 ? prev[idx].bot_paused : false,
              };

              if (idx >= 0) {
                const filtered = prev.filter((_, i) => i !== idx);
                return [updatedSession, ...filtered];
              } else {
                return [updatedSession, ...prev];
              }
            });
          }
        } catch (e) {
          console.error("[WhatsAppWS] Message error:", e);
        }
      };

      socket.onclose = () => {
        if (cleanedUp) return;
        console.log("[WhatsAppWS] Disconnected. Reconnecting in 2s...");
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      cleanedUp = true;
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) return;
    fetchBotConfig();
    fetchSessions();
    fetchLeads();
    fetchWaStatus(); // auto-fill credentials if already connected via integrations page
  }, [tenantId, allocatedCredits]);

  // Poll backup (~8s) when WS drops messages
  useEffect(() => {
    if (!tenantId) return;
    const id = window.setInterval(() => {
      fetchSessions().catch(() => {});
    }, 8000);
    return () => window.clearInterval(id);
  }, [tenantId]);

  // Fast poll (3s) for the active WhatsApp conversation — guarantees
  // near-real-time message delivery even when WebSocket is down.
  useEffect(() => {
    if (!tenantId || !activeContactId) return;
    const poll = async () => {
      try {
        const res = await fetch(
          `/api/tenant/whatsapp/conversations?session_id=${encodeURIComponent(activeContactId)}&limit=100`,
          { headers: { ...adminHeaders(), "X-Tenant-Id": tenantId } },
        );
        const data = await res.json();
        const fresh: any[] = data?.conversations ?? [];
        if (fresh.length === 0) return;
        setConvos((prev) => {
          const others = prev.filter((c) => c.session_id !== activeContactId);
          const merged = [...others, ...fresh];
          return merged;
        });
      } catch {
        // silent — next tick will retry
      }
    };
    poll();
    const id = window.setInterval(poll, 3000);
    return () => window.clearInterval(id);
  }, [tenantId, activeContactId]);

  const handleSaveConfig = async () => {
    setIsSavingCfg(true);
    try {
      const res = await fetch(`/api/tenant/bot-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify(cfg),
      });
      if (res.ok) alert("✅ Settings saved successfully!");
    } catch (e) {
      alert("❌ Failed to save settings.");
    } finally {
      setIsSavingCfg(false);
    }
  };

  const handleSaveCredentials = async () => {
    setIsSavingCreds(true);
    try {
      if (
        !credentials.token ||
        !credentials.phone_number_id ||
        !credentials.waba_id
      ) {
        alert("Please fill Phone Number ID, WABA ID, and Access Token.");
        return;
      }
      if (credentials.token.startsWith("•")) {
        alert(
          "Paste a full Meta access token (masked values cannot be saved).",
        );
        return;
      }
      const res = await fetch(`/api/tenant/whatsapp/auth/whatsapp/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...adminHeaders(),
          "X-Tenant-Id": tenantId,
        },
        body: JSON.stringify({
          whatsapp_access_token: credentials.token,
          whatsapp_phone_number_id: credentials.phone_number_id,
          whatsapp_business_account_id: credentials.waba_id,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert("WhatsApp credentials saved securely for this tenant.");
        setWaConnected(true);
        setCredentials((prev) => ({ ...prev, token: "" }));
        fetchWaStatus();
      } else {
        alert("Save failed: " + (data.error || "Unknown error"));
      }
    } catch (e) {
      alert("Failed to save credentials.");
    } finally {
      setIsSavingCreds(false);
    }
  };

  // --- Cutstruct Integration Handlers ---

  const handleToggleBotPause = async (sid: string, currentPaused: boolean) => {
    setTogglingBot((prev) => ({ ...prev, [sid]: true }));
    try {
      const res = await fetch(`/api/tenant/whatsapp/toggle-bot`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...adminHeaders(),
          "X-Tenant-Id": tenantId,
        },
        body: JSON.stringify({ session_id: sid, bot_paused: !currentPaused }),
      });
      const data = await res.json();
      if (data.success) {
        setSessions((prev) =>
          prev.map((s) =>
            s.session_id === sid ? { ...s, bot_paused: !currentPaused } : s,
          ),
        );
      }
    } catch (e) {
      console.error("Toggle bot failed", e);
    } finally {
      setTogglingBot((prev) => ({ ...prev, [sid]: false }));
    }
  };

  const handleSendManual = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = inputText.trim();
    if (!text || !activeContactId) return;

    const session = sessions.find((s) => s.session_id === activeContactId);
    if (!session) return;

    const optimisticMsg = {
      id: "optimistic-" + Date.now(),
      session_id: activeContactId,
      content: text,
      role: "assistant",
      created_at: new Date().toISOString(),
      status: "sending",
    };

    setConvos((prev) => [...prev, optimisticMsg]);
    setInputText("");
    if (inputRef.current) inputRef.current.focus();

    try {
      const res = await fetch(`/api/tenant/whatsapp/send-message`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...adminHeaders(),
          "X-Tenant-Id": tenantId,
        },
        body: JSON.stringify({
          phone_number: session.session_id, // assuming session_id is phone if no better ID
          session_id: activeContactId,
          content: text,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert("Failed to send message: " + data.error);
      }
    } catch (e) {
      console.error("Send failed", e);
    }
  };

  const handleNewChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhone.trim() || !newMessage.trim() || sendingNewChat) return;

    setSendingNewChat(true);
    try {
      const res = await fetch(`/api/tenant/whatsapp/send-message`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...adminHeaders(),
          "X-Tenant-Id": tenantId,
        },
        body: JSON.stringify({
          phone_number: newPhone.trim(),
          content: newMessage.trim(),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setShowNewChatModal(false);
        setNewPhone("");
        setNewMessage("");
        fetchSessions(); // Refresh list to show new contact
      } else {
        alert("Failed to start chat: " + data.error);
      }
    } catch (e) {
      console.error("New chat failed", e);
    } finally {
      setSendingNewChat(false);
    }
  };

  // --- Audio Recording Handlers ---
  const startRecording = async () => {
    setMicError("");
    setIsRecording(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(timerRef.current);
        setRecordingTime(0);

        if (cancelRecordingRef.current) {
          setIsRecording(false);
          return;
        }

        const audioBlob = new Blob(audioChunksRef.current, {
          type: "audio/webm",
        });
        if (audioBlob.size < 500) {
          setIsRecording(false);
          return;
        }

        const formData = new FormData();
        const session = sessions.find((s) => s.session_id === activeContactId);
        formData.append("file", audioBlob, "recording.webm");
        formData.append("phone_number", session?.session_id || "");
        if (activeContactId) formData.append("session_id", activeContactId);

        try {
          const res = await fetch(`/api/tenant/whatsapp/send-audio`, {
            method: "POST",
            headers: { ...adminHeaders(), "X-Tenant-Id": tenantId }, // adminHeaders usually handles bearer, fetch handles formdata multi-part
            body: formData,
          });
          const data = await res.json();
          if (!data.success) {
            setMicError("Failed to send audio");
          } else {
            fetchSessions();
          }
        } catch (err) {
          setMicError("Failed to send audio. Please try again.");
        }
      };

      mediaRecorder.start(250);
      mediaRecorderRef.current = mediaRecorder;

      let seconds = 0;
      timerRef.current = setInterval(() => {
        seconds++;
        setRecordingTime(seconds);
      }, 1000);
    } catch (err: any) {
      setMicError("Microphone access denied.");
      setIsRecording(false);
    }
  };

  const stopRecordingAndSend = () => {
    cancelRecordingRef.current = false;
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const cancelRecording = () => {
    cancelRecordingRef.current = true;
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [convos]);

  useEffect(() => {
    if (!isRecording && inputRef.current) {
      inputRef.current.focus();
    }
  }, [activeContactId, isRecording]);

  const handleSummarize = async (sid: string) => {
    setLoadingSummary((prev) => ({ ...prev, [sid]: true }));
    try {
      const res = await fetch(`/api/tenant/conversations/${sid}/summarize`, {
        method: "POST",
        headers: adminHeaders(),
      });
      const data = await res.json();
      if (data.summary)
        setSummaries((prev) => ({ ...prev, [sid]: data.summary }));
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingSummary((prev) => ({ ...prev, [sid]: false }));
    }
  };

  // ─── RENDERERS ───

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
                    className={`relative md:py-3 transition-all flex items-center gap-2 text-sm font-bold tracking-tight whitespace-nowrap max-md:px-4 max-md:py-2.5 max-md:rounded-full ${hubTab === tab.id ? "text-[#336B55]" : "text-muted hover:text-foreground"}`}
                  >
                    {hubTab === tab.id && (
                      <span className="absolute inset-0 rounded-full md:hidden" style={{ background: "rgba(51, 107, 85, 0.1)" }} />
                    )}
                    <tab.icon size={18} className="relative z-10" /> 
                    <span className="relative z-10">{tab.label}</span>
                    {hubTab === tab.id && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#336B55] hidden md:block" />
                    )}
                  </button>
                ))}
              </div>
            )}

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
                                name: "Messages",
                                value: analytics.total_messages || 0,
                                fill: "#336B55",
                              },
                              {
                                name: "Leads",
                                value: analytics.total_leads || 0,
                                fill: "var(--chart-leads)",
                              },
                              {
                                name: "Meetings",
                                value: analytics.meetings_scheduled || 0,
                                fill: "var(--chart-meetings)",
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
                              itemStyle={{ color: "#336B55", fontWeight: 600 }}
                              labelStyle={{
                                fontWeight: 600,
                                color: "var(--foreground)",
                              }}
                              formatter={(val) => [val, "count"]}
                            />
                            <Bar
                              dataKey="value"
                              fill="#336B55"
                              radius={[4, 4, 0, 0]}
                              barSize={40}
                            >
                              {[
                                {
                                  name: "Messages",
                                  value: analytics.total_messages,
                                  fill: "#336B55",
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
                                    (analytics.total_messages || 0) -
                                      (analytics.unread_messages || 0),
                                  ),
                                  value: Math.max(
                                    0.1,
                                    (analytics.total_messages || 0) -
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
                              : analytics.total_messages || 0}
                          </span>
                          <span className="text-[10px] uppercase font-bold text-muted tracking-widest mt-2">
                            {hoveredInbox
                              ? hoveredInbox.name
                              : "Total Messages"}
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
                                (analytics.total_messages || 0) -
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
                      <span>Messages Over Time</span>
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
                      <div className="md:hidden mt-2 mb-4 p-3 rounded-lg bg-[var(--chart-primary)]/10 border border-[var(--chart-primary)]/20">
                        <p className="text-xs font-medium text-[var(--chart-primary)]">
                          Showing 7-day view. 14D and 30D views are best experienced on desktop.
                        </p>
                      </div>
                    )}
                    <div className="h-[250px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={isMobileView && period > 7 ? analytics.weekly_activity.slice(-7) : analytics.weekly_activity}>
                          <defs>
                            <linearGradient
                              id="colorCountWa"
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
                            fill="url(#colorCountWa)"
                            dot={{ r: 4, fill: "var(--chart-primary)" }}
                            activeDot={{ r: 6 }}
                            animationDuration={1500}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* ROW 3: Response Rate & Unique Contacts */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Response Rate (Half Gauge Pie) */}
                    <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm flex flex-col h-[280px]">
                      <div className="text-sm font-bold text-foreground mb-2 flex items-center justify-between">
                        <span>Avg. Response Rate</span>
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
                                    name: "Rate",
                                    value:
                                      parseFloat(
                                        analytics.response_rate as string,
                                      ) || 0,
                                    fill: "var(--chart-primary)",
                                  },
                                  {
                                    name: "Remaining",
                                    value: Math.max(
                                      0.1,
                                      100 -
                                        (parseFloat(
                                          analytics.response_rate as string,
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
                                  { name: "Rate", fill: "var(--chart-primary)" },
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
                            {analytics.response_rate || "0%"}
                          </span>
                          <span className="text-[10px] uppercase font-bold text-muted tracking-widest mt-1">
                            Completion
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Unique Contacts (Area Sparkline) */}
                    <div className="p-6 rounded-[32px] border border-panel-border bg-panel shadow-sm flex flex-col h-[280px]">
                      <div className="text-sm font-bold text-foreground mb-2 flex items-center justify-between">
                        <span>Unique Contacts</span>
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-1 rounded-md bg-black/5 text-muted">
                          LAST {period} DAYS
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2 mb-2">
                        <span className="text-3xl font-bold text-foreground">
                          {analytics.unique_users || 0}
                        </span>
                        <span className="text-xs font-semibold text-muted">
                          Engaged
                        </span>
                      </div>
                      <div className="flex-1 w-full mt-auto -ml-4 -mb-5">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={analytics.weekly_activity}>
                            <defs>
                              <linearGradient
                                id="kbHitsGradWa"
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="5%"
                                  stopColor="var(--chart-primary)"
                                  stopOpacity={0.4}
                                />
                                <stop
                                  offset="95%"
                                  stopColor="var(--chart-primary)"
                                  stopOpacity={0}
                                />
                              </linearGradient>
                            </defs>
                            <Tooltip
                              cursor={{ stroke: "transparent" }}
                              contentStyle={{
                                backgroundColor: "var(--panel-bg)",
                                borderRadius: "12px",
                                border: "1px solid var(--panel-border)",
                                fontSize: "12px",
                              }}
                              itemStyle={{ color: "var(--chart-primary)", fontWeight: 600 }}
                              formatter={(val) => [val, "users"]}
                              labelStyle={{ display: "none" }}
                            />
                            <Area
                              type="monotone"
                              dataKey="users"
                              stroke="var(--chart-primary)"
                              strokeWidth={3}
                              fillOpacity={1}
                              fill="url(#kbHitsGradWa)"
                            />
                          </AreaChart>
                        </ResponsiveContainer>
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
                              setActiveContactId(s.session_id);
                            }}
                            className="p-3 rounded-xl border border-panel-border bg-input-bg hover:bg-muted/5 cursor-pointer transition-all group flex flex-col md:flex-row md:items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1 pr-4">
                              <div className="w-8 h-8 rounded-full bg-[var(--chart-primary)]/10 flex items-center justify-center text-sm font-bold text-[var(--chart-primary)] shrink-0">
                                {s.session_id.slice(-2).toUpperCase() || "U"}
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-foreground truncate">
                                  User +{s.session_id}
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
                              <span className="px-2.5 py-1 bg-[var(--chart-primary)]/10 text-[var(--chart-primary)] rounded-md text-[10px] md:text-xs font-bold shrink-0">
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
                <div className="space-y-6 animate-in fade-in duration-300">
                  {/* 3. High Fidelity WhatsApp Interface with Cutstruct Logic */}
                  <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-130px)] min-h-[650px]">
                    <div className="flex flex-1 overflow-hidden">
                      {/* Left: Sidebar (Contact List) */}
                      <AnimatePresence>
                        {sessionListOpen && (!activeContactId || (typeof window !== 'undefined' && window.innerWidth >= 1024)) && (
                          <motion.div
                            initial={{ width: 0, opacity: 0 }}
                            animate={{ width: typeof window !== 'undefined' && window.innerWidth < 1024 ? "100%" : 320, opacity: 1 }}
                            exit={{ width: 0, opacity: 0 }}
                            transition={{
                              type: "spring",
                              bounce: 0,
                              duration: 0.35,
                            }}
                            className={`border-r border-panel-border flex flex-col bg-panel shrink-0 ${activeContactId ? "hidden lg:flex w-full lg:w-[320px]" : "w-full lg:w-[320px]"}`}
                          >
                            <div className="p-4 shrink-0 flex items-center justify-between border-b border-panel-border bg-input-bg">
                              <div className="text-xs font-bold text-muted uppercase tracking-widest flex items-center gap-2">
                                <MessageSquare size={14} /> ACTIVE SESSIONS
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setShowNewChatModal(true)}
                                  className="p-2 bg-[var(--chart-primary)]/10 text-[var(--chart-primary)] rounded-lg hover:bg-[var(--chart-primary)]/20 transition-all btn-glow-green"
                                  title="Start New Chat"
                                >
                                  <Send size={16} />
                                </button>
                                <button
                                  onClick={() => setSessionListOpen(false)}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center border border-panel-border text-muted hover:bg-black/5 transition-all"
                                  title="Close sidebar"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            </div>

                            <div className="p-3 shrink-0">
                              <div className="bg-input-bg rounded-xl flex items-center px-4 py-2 gap-3 border border-panel-border">
                                <Search size={16} className="text-muted" />
                                <input
                                  type="text"
                                  placeholder="Filter contacts"
                                  className="bg-transparent text-sm w-full outline-none text-foreground placeholder:text-muted"
                                />
                              </div>
                            </div>

                            <div className="flex-1 overflow-y-auto overflow-x-hidden">
                              {sessions.length === 0 ? (
                                <div className="flex flex-col items-center justify-center p-10 text-center space-y-4 opacity-40 h-full">
                                  <Smartphone
                                    size={32}
                                    className="text-muted"
                                  />
                                  <div className="text-sm font-bold uppercase tracking-widest text-muted">
                                    No active streams
                                  </div>
                                </div>
                              ) : (
                                sessions.map((s, i) => (
                                  <button
                                    key={i}
                                    onClick={() => setActiveContactId(s.session_id)}
                                    className={`w-full text-left p-4 border-b border-panel-border transition-all flex items-center gap-3 ${activeContactId === s.session_id ? "bg-[var(--chart-primary)]/10 border-l-4 border-l-[var(--chart-primary)]" : "hover:bg-muted/5"}`}
                                  >
                                    <div className="w-10 h-10 rounded-full bg-[var(--chart-primary)]/10 text-[var(--chart-primary)] flex items-center justify-center font-bold text-sm shrink-0 border border-[var(--chart-primary)]/20">
                                      {s.session_id.slice(-2).toUpperCase()}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <div className="flex justify-between items-baseline mb-1">
                                        <span className="text-sm font-bold text-foreground truncate">
                                          +{s.session_id}
                                        </span>
                                        <span className="text-[10px] text-muted font-semibold">
                                          {new Date(
                                            (s.created_at || "").replace(" ", "T"),
                                          ).toLocaleTimeString([], {
                                            hour: "2-digit",
                                            minute: "2-digit",
                                          })}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-sm text-muted truncate max-w-[120px]">
                                          {s.content ||
                                            "Start of conversion..."}
                                        </span>
                                        {s.bot_paused ? (
                                          <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100 uppercase">
                                            Manual
                                          </span>
                                        ) : (
                                          <span className="text-[10px] font-bold text-[var(--chart-primary)] bg-[var(--chart-primary)]/5 px-1.5 py-0.5 rounded border border-[var(--chart-primary)]/20 uppercase">
                                            Agent
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </button>
                                ))
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      {!sessionListOpen && (
                        <button
                          onClick={() => setSessionListOpen(true)}
                          className="w-10 shrink-0 flex flex-col items-center justify-center border-r border-panel-border bg-input-bg/30 hover:bg-muted/10 transition-all cursor-pointer gap-2 hidden lg:flex"
                          title="Show active sessions"
                        >
                          <ChevronRight size={16} className="text-muted" />
                        </button>
                      )}

                      {/* Middle: Active Chat View */}
                      <div className={`flex-1 flex flex-col bg-panel relative overflow-hidden ${!activeContactId ? "hidden lg:flex" : "w-full flex"}`}>
                        {activeContactId ? (
                          <div className="flex flex-col h-full">
                            {/* Chat Header */}
                            <div className="bg-input-bg px-4 md:px-6 py-3 flex items-center justify-between shrink-0 shadow-sm border-b border-panel-border z-10 gap-2">
                              <div className="flex items-center gap-2 md:gap-4 min-w-0">
                                <button
                                  onClick={() => setActiveContactId("")}
                                  className="lg:hidden p-2 text-foreground hover:bg-muted/10 rounded-xl transition-all shrink-0 flex items-center justify-center border border-panel-border"
                                  title="Back to chat list"
                                >
                                  <ArrowLeft size={16} />
                                </button>
                                <div
                                  className="w-8 md:w-10 h-8 md:h-10 rounded-full bg-panel flex items-center justify-center text-[#336B55] border border-panel-border font-bold shadow-sm cursor-pointer shrink-0"
                                  onClick={() =>
                                    setShowInfoPanel(!showInfoPanel)
                                  }
                                >
                                  {activeContactId.slice(-2).toUpperCase()}
                                </div>
                                <div
                                  className="cursor-pointer"
                                  onClick={() =>
                                    setShowInfoPanel(!showInfoPanel)
                                  }
                                >
                                  <div className="text-[15px] font-bold text-foreground leading-tight">
                                    +{activeContactId}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <div
                                      className={`w-2 h-2 rounded-full ${isBotOn ? "bg-green-500" : "bg-muted"}`}
                                    ></div>
                                    <div className="text-sm font-bold text-muted uppercase tracking-tight">
                                      {sessions.find(
                                        (s) => s.session_id === activeContactId,
                                      )?.bot_paused
                                        ? "Paused AI - Manual Control"
                                        : "AI Assistant Live Stream"}
                                    </div>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-4">
                                <button
                                  className={`flex items-center bg-panel border border-panel-border rounded-xl px-3 py-1.5 gap-3 shadow-sm cursor-pointer hover:bg-muted/5 hover:scale-105 transition-all ${
                                    sessions.find(
                                      (s) => s.session_id === activeContactId,
                                    )?.bot_paused
                                      ? "btn-glow-amber"
                                      : "btn-glow-green"
                                  }`}
                                  onClick={() =>
                                    handleToggleBotPause(
                                      activeContactId,
                                      !!sessions.find(
                                        (s) => s.session_id === activeContactId,
                                      )?.bot_paused,
                                    )
                                  }
                                >
                                  <span
                                    className={`text-sm font-bold ${sessions.find((s) => s.session_id === activeContactId)?.bot_paused ? "text-amber-600" : "text-[#336B55]"}`}
                                  >
                                    {togglingBot[activeContactId]
                                      ? "SYNCING..."
                                      : sessions.find(
                                            (s) =>
                                              s.session_id === activeContactId,
                                          )?.bot_paused
                                        ? "MANUAL MODE"
                                        : "AI AUTO-REPLY"}
                                  </span>
                                  <div
                                    className={`w-8 h-4 rounded-full relative transition-colors ${sessions.find((s) => s.session_id === activeContactId)?.bot_paused ? "bg-amber-500" : "bg-[#336B55]"}`}
                                  >
                                    <div
                                      className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${sessions.find((s) => s.session_id === activeContactId)?.bot_paused ? "left-0.5" : "right-0.5"}`}
                                    ></div>
                                  </div>
                                </button>
                                <button
                                  onClick={() =>
                                    setShowInfoPanel(!showInfoPanel)
                                  }
                                  className={`p-2 transition-colors ${showInfoPanel ? "text-[#336B55]" : "text-muted hover:text-foreground"}`}
                                >
                                  <UserIcon size={20} />
                                </button>
                                <MoreVertical
                                  size={20}
                                  className="text-muted cursor-pointer"
                                />
                              </div>
                            </div>

                            {/* Messages List */}
                            <div
                              className="flex-1 overflow-y-auto p-6 space-y-4"
                              ref={scrollRef}
                            >
                              {convos.filter(
                                (c) => c.session_id === activeContactId,
                              ).length === 0 ? (
                                <div className="flex justify-center flex-col items-center py-20 opacity-30 italic">
                                  <MessageSquare size={40} className="mb-2" />
                                  <span className="text-sm">
                                    No message history found for this session
                                  </span>
                                </div>
                              ) : (
                                convos
                                  .filter(
                                    (c) => c.session_id === activeContactId,
                                  )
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
                                      className={`flex ${m.role === "user" ? "justify-start" : "justify-end"}`}
                                    >
                                      <div
                                        className={`p-3.5 rounded-2xl text-[12px] font-medium max-w-[75%] shadow-sm relative ${m.role === "user" ? "bg-input-bg border border-panel-border text-foreground rounded-bl-sm" : "bg-[#336B55] text-white rounded-br-sm"}`}
                                      >
                                        <div className="leading-relaxed break-words">
                                          {m.content}
                                        </div>
                                        <div className="flex items-center justify-end gap-1.5 mt-1.5">
                                          <span className="text-xs font-bold opacity-50 uppercase">
                                            {new Date(
                                              (m.created_at || "").replace(
                                                " ",
                                                "T",
                                              ),
                                            ).toLocaleTimeString([], {
                                              hour: "2-digit",
                                              minute: "2-digit",
                                            })}
                                          </span>
                                          {m.role !== "user" && (
                                            <div className="flex -space-x-1">
                                              <Check
                                                size={12}
                                                className={
                                                  m.status === "read"
                                                    ? "text-white"
                                                    : "text-white/60"
                                                }
                                              />
                                              <Check
                                                size={12}
                                                className={
                                                  m.status === "read"
                                                    ? "text-white"
                                                    : "text-white/60"
                                                }
                                              />
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  ))
                              )}
                            </div>

                            {/* Message Input Bar */}
                            <div className="bg-input-bg px-4 py-3 shrink-0 flex items-center gap-3 border-t border-panel-border z-10">
                              {isRecording ? (
                                <div className="flex-1 flex items-center justify-between bg-white rounded-2xl px-4 py-2 border border-red-100">
                                  <div className="flex items-center gap-3">
                                    <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>
                                    <span className="text-sm font-bold text-red-600 tracking-tighter w-12">
                                      {Math.floor(recordingTime / 60)}:
                                      {(recordingTime % 60)
                                        .toString()
                                        .padStart(2, "0")}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-4">
                                    <button
                                      onClick={cancelRecording}
                                      className="text-gray-500 hover:text-red-600 hover:scale-110 transition-all btn-glow-red p-1 rounded-lg"
                                    >
                                      <Trash size={20} />
                                    </button>
                                    <button
                                      onClick={stopRecordingAndSend}
                                      className="w-8 h-8 bg-green-500 text-white rounded-full flex items-center justify-center shadow-lg transform hover:scale-125 transition-all btn-glow-green"
                                    >
                                      <Check size={16} />
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="flex items-center gap-3 text-gray-500">
                                    <Smile
                                      size={24}
                                      className="hover:text-gray-600 cursor-pointer"
                                    />
                                    <Attachment
                                      size={24}
                                      className="hover:text-gray-600 cursor-pointer rotate-45"
                                    />
                                  </div>
                                  <form
                                    onSubmit={handleSendManual}
                                    className="flex-1 flex items-center gap-3"
                                  >
                                    <input
                                      ref={inputRef}
                                      type="text"
                                      value={inputText}
                                      onChange={(e) =>
                                        setInputText(e.target.value)
                                      }
                                      placeholder="Type a manual message..."
                                      className="w-full bg-white rounded-xl px-5 py-2.5 text-[14px] outline-none shadow-sm focus:ring-1 focus:ring-[#336B55]/20 transition-all border border-transparent focus:border-[#336B55]/30"
                                    />
                                    {inputText.trim() ? (
                                      <button
                                        type="submit"
                                        className="w-[44px] h-[44px] bg-[#336B55] text-white rounded-full flex items-center justify-center shadow-md hover:scale-110 active:scale-95 transition-all btn-glow-green"
                                      >
                                        <SendIcon size={20} />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={startRecording}
                                        className="w-[44px] h-[44px] bg-[#336B55] text-white rounded-full flex items-center justify-center shadow-md hover:scale-110 active:scale-95 transition-all btn-glow-green"
                                      >
                                        <Mic size={20} />
                                      </button>
                                    )}
                                  </form>
                                </>
                              )}
                            </div>
                            {micError && (
                              <div className="absolute bottom-20 left-1/2 -translate-x-1/2 bg-red-600 text-white text-sm px-4 py-1.5 rounded-full font-bold shadow-xl animate-bounce">
                                {micError}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-4 opacity-30">
                            <MessageSquare size={48} className="text-muted" />
                            <h3 className="text-[12px] font-bold text-muted uppercase tracking-widest">
                              Select a Conversation
                            </h3>
                          </div>
                        )}
                      </div>

                      {/* Right: Info / Lead Panel */}
                      <AnimatePresence>
                        {showInfoPanel && activeContactId && (
                          <motion.div
                            initial={{ width: 0, opacity: 0 }}
                            animate={{ width: 300, opacity: 1 }}
                            exit={{ width: 0, opacity: 0 }}
                            transition={{
                              type: "spring",
                              bounce: 0,
                              duration: 0.35,
                            }}
                            className="border-l border-gray-100 bg-gray-50/50 flex flex-col overflow-y-auto shrink-0"
                          >
                            <div className="p-4 border-b border-gray-100 bg-white flex items-center justify-between shrink-0">
                              <span className="text-xs font-bold text-gray-900">
                                Contact Details
                              </span>
                              <button
                                onClick={() => setShowInfoPanel(false)}
                                className="text-gray-400 hover:text-gray-600"
                              >
                                <X size={18} />
                              </button>
                            </div>

                            <div className="p-6 flex flex-col items-center border-b border-gray-100 bg-white">
                              <div className="w-24 h-24 rounded-full bg-[#336B55]/5 border border-[#336B55]/20 flex items-center justify-center text-[#336B55] font-bold text-2xl mb-4 shadow-sm">
                                {activeContactId.slice(-2).toUpperCase()}
                              </div>
                              <h3 className="font-bold text-gray-900">
                                +{activeContactId}
                              </h3>
                              <p className="text-sm font-bold text-green-600 uppercase tracking-widest mt-1">
                                Lead Captured
                              </p>
                            </div>

                            <div className="p-4 space-y-6">
                              <div className="space-y-3">
                                <div className="text-sm font-bold text-gray-600 uppercase tracking-widest">
                                  AI Conversation Discovery
                                </div>
                                <div className="p-4 bg-white rounded-xl border border-gray-100 shadow-sm">
                                  {loadingSummary[activeContactId] ? (
                                    <div className="flex items-center gap-2 text-sm text-gray-400">
                                      <RefreshCw
                                        size={12}
                                        className="animate-spin"
                                      />{" "}
                                      Analyzing chat...
                                    </div>
                                  ) : summaries[activeContactId] ? (
                                    <p className="text-xs text-gray-700 leading-relaxed italic">
                                      &quot;{summaries[activeContactId]}&quot;
                                    </p>
                                  ) : (
                                    <button
                                      onClick={() =>
                                        handleSummarize(activeContactId)
                                      }
                                      className="w-full py-2 bg-[#336B55]/5 text-[#336B55] text-sm font-bold rounded-lg border border-[#336B55]/20 hover:bg-[#336B55]/10 transition-all"
                                    >
                                      GENERATE AI PROFILE
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="space-y-3">
                                <div className="text-sm font-bold text-gray-600 uppercase tracking-widest">
                                  Metadata
                                </div>
                                <div className="space-y-2">
                                  {[
                                    {
                                      label: "Status",
                                      value: sessions.find(
                                        (s) => s.session_id === activeContactId,
                                      )?.bot_paused
                                        ? "Manual"
                                        : "Automated",
                                      color: "text-[#336B55]",
                                    },
                                    {
                                      label: "Platform",
                                      value: "WhatsApp API",
                                      color: "text-gray-600",
                                    },
                                    {
                                      label: "Language",
                                      value: "English (Inferred)",
                                      color: "text-gray-600",
                                    },
                                  ].map((item, i) => (
                                    <div
                                      key={i}
                                      className="flex justify-between items-center bg-white p-3 rounded-lg border border-gray-50"
                                    >
                                      <span className="text-sm font-medium text-gray-500">
                                        {item.label}
                                      </span>
                                      <span
                                        className={`text-sm font-bold ${item.color}`}
                                      >
                                        {item.value}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              <button className="w-full py-3 bg-gray-900 text-white text-sm font-bold uppercase tracking-widest rounded-xl shadow-lg hover:bg-black transition-all">
                                Convert to Lead
                              </button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* New Chat Modal */}
                    {showNewChatModal && (
                      <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                        <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl transform animate-in slide-in-from-bottom-4 duration-300">
                          <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                            <div>
                              <h2 className="text-lg font-bold text-gray-900 tracking-tight">
                                Launch New Conversation
                              </h2>
                              <p className="text-sm text-gray-600 font-bold uppercase tracking-widest mt-0.5">
                                Direct Outbound Message
                              </p>
                            </div>
                            <button
                              onClick={() => setShowNewChatModal(false)}
                              className="text-gray-500 hover:text-gray-700"
                            >
                              <X size={20} />
                            </button>
                          </div>
                          <form
                            onSubmit={handleNewChat}
                            className="p-6 space-y-5"
                          >
                            <div className="space-y-1.5">
                              <label className="text-sm font-bold text-gray-600 uppercase tracking-widest">
                                Recipient Phone Number
                              </label>
                              <div className="relative">
                                <Smartphone
                                  className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-600"
                                  size={16}
                                />
                                <input
                                  type="text"
                                  placeholder="e.g. 919876543210"
                                  required
                                  value={newPhone}
                                  onChange={(e) => setNewPhone(e.target.value)}
                                  className="w-full pl-11 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#336B55]/20 transition-all font-medium placeholder:text-gray-500"
                                />
                              </div>
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-sm font-bold text-gray-600 uppercase tracking-widest">
                                Initial Message Content
                              </label>
                              <textarea
                                placeholder="Type the message to send..."
                                required
                                rows={4}
                                value={newMessage}
                                onChange={(e) => setNewMessage(e.target.value)}
                                className="w-full p-4 bg-gray-50 border border-gray-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#336B55]/20 transition-all min-h-[120px] font-medium placeholder:text-gray-500"
                              />
                            </div>
                            <button
                              type="submit"
                              disabled={sendingNewChat}
                              className="w-full py-3.5 bg-[#336B55] text-white font-bold rounded-xl text-sm hover:bg-[var(--chart-pie-read)] shadow-lg shadow-[#336B5520] flex items-center justify-center gap-2 transition-all active:scale-95"
                            >
                              {sendingNewChat ? (
                                <RefreshCw size={18} className="animate-spin" />
                              ) : (
                                <SendIcon size={18} />
                              )}{" "}
                              START CHATTING
                            </button>
                          </form>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {hubTab === "leads" && (
                <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-130px)] min-h-[650px] animate-in fade-in duration-300">
                  <div className="flex flex-col flex-1 h-full min-h-0">
                    <div className="p-4 border-b border-panel-border flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <h3 className="font-bold text-foreground pl-2">
                        Captured Leads
                      </h3>
                      <div className="flex items-center gap-3">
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
                            className="w-[200px] bg-panel border border-panel-border text-foreground text-sm rounded-xl py-2 pl-9 pr-4 focus:outline-none focus:border-[#336B55] transition-colors"
                          />
                        </div>
                        <button
                          onClick={fetchLeads}
                          className="w-[38px] h-[38px] flex items-center justify-center bg-panel border border-panel-border hover:bg-input-bg rounded-xl transition-colors text-foreground"
                        >
                          <RefreshCw size={15} />
                        </button>
                        <button
                          onClick={exportLeadsCSV}
                          disabled={leads.length === 0}
                          className="px-4 py-2 bg-[#336B55] hover:bg-[var(--chart-pie-read)] text-white flex items-center gap-2 rounded-xl text-sm font-bold shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Download size={15} /> Export CSV
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-hidden flex flex-col">
                      {filteredLeads.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center p-10 opacity-30">
                          <Users size={48} className="mb-4" />
                          <p className="text-sm font-bold uppercase tracking-widest">
                            {leadSearch
                              ? "No matching leads found"
                              : "No leads captured yet"}
                          </p>
                        </div>
                      ) : (
                        <div className="flex-1 overflow-y-auto">
                          <table className="w-full text-left border-collapse table-fixed">
                            <thead className="sticky top-0 z-10 bg-input-bg shadow-sm">
                              <tr className="border-b border-panel-border text-sm uppercase font-bold text-muted tracking-wider">
                                <th className="px-5 py-4 font-medium w-[20%]">
                                  Name
                                </th>
                                <th className="px-5 py-4 font-medium w-[20%]">
                                  Email
                                </th>
                                <th className="px-5 py-4 font-medium w-[20%]">
                                  Phone
                                </th>
                                <th className="px-5 py-4 font-medium w-[20%]">
                                  Summary
                                </th>
                                <th className="px-5 py-4 font-medium w-[10%]">
                                  Date
                                </th>
                                <th className="px-5 py-4 font-medium text-right w-[10%]">
                                  Session
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-panel-border">
                              {filteredLeads.map((l, i) => (
                                <React.Fragment key={i}>
                                  <tr className="hover:bg-input-bg/30 transition-colors">
                                  <td className="px-5 py-4 truncate">
                                    <span className="text-sm font-bold text-foreground">
                                      {l.name || "—"}
                                    </span>
                                  </td>
                                  <td className="px-5 py-4 truncate text-sm">
                                    {l.email || "—"}
                                  </td>
                                  <td className="px-5 py-4 truncate text-sm">
                                    {l.phone || "—"}
                                  </td>
                                  <td className="px-5 py-4 max-w-[200px]">
                                    <div className="flex items-center gap-2 text-sm text-foreground/80 cursor-default">
                                      <MessageSquare
                                        size={13}
                                        className="text-muted shrink-0 mt-0.5 self-start"
                                      />
                                      <span className="truncate block w-full">
                                        {l.summary || "—"}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-4 text-xs font-semibold text-muted">
                                    {fmtDate(l.created_at)}
                                  </td>
                                  <td className="px-5 py-4 text-right">
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        onClick={() => {
                                          setHubTab("chats");
                                          setSelSession(l.session_id);
                                        }}
                                        className="px-3 py-1 bg-[#336B55]/10 text-[#336B55] hover:bg-[#336B55]/20 transition-all font-bold text-sm rounded flex items-center gap-1.5"
                                      >
                                        <MessageSquare size={10} /> GO TO CHAT
                                      </button>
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
                                            ? "bg-[#336B55] text-white border-[#336B55] shadow-sm"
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
                                    <td colSpan={6} className="p-6">
                                      <div className="space-y-4 animate-in fade-in duration-200">
                                        <div className="flex items-center justify-between border-b border-panel-border/60 pb-3">
                                          <div className="flex items-center gap-2">
                                            <Sparkles size={16} className="text-[#336B55]" />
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
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <UserIcon size={12} className="text-[#336B55]" /> Full Name
                                            </span>
                                            <span className="text-xs font-semibold text-foreground truncate">
                                              {l.name || "Anonymous User"}
                                            </span>
                                          </div>
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <Mail size={12} className="text-[#336B55]" /> Email Address
                                            </span>
                                            <span className="text-xs font-mono text-foreground truncate">
                                              {l.email || "Not provided"}
                                            </span>
                                          </div>
                                          <div className="bg-panel p-3 rounded-xl border border-panel-border/60 flex flex-col gap-1">
                                            <span className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1.5">
                                              <Phone size={12} className="text-[#336B55]" /> Phone Number
                                            </span>
                                            <span className="text-xs font-mono text-foreground truncate">
                                              {l.phone || "Not provided"}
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
                    </div>
                  </div>
                </div>
              )}

              {hubTab === "meetings" && (
                <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-130px)] min-h-[650px] animate-in fade-in duration-300">
                  <div className="flex-1 flex flex-col overflow-hidden w-full p-6">
                    {!isCalendarConnected ? (
                      <div className="flex flex-col items-center justify-center text-center border border-panel-border bg-input-bg rounded-2xl shadow-sm h-full w-full">
                        <Calendar size={36} className="text-muted mb-4" />
                        <h3 className="text-xl font-bold text-foreground mb-3">
                          Calendar Disconnected
                        </h3>
                        <p className="text-sm text-muted max-w-sm mx-auto mb-6 leading-relaxed">
                          Connect your Google Calendar in the Integrations tab
                          to automatically sync and display your live upcoming
                          appointments here.
                        </p>
                        <a
                          href="/dashboard/integrations"
                          className="px-6 py-2 bg-foreground text-panel font-bold tracking-tight rounded-xl flex items-center gap-2"
                        >
                          <RefreshCw size={14} /> Go to Integrations
                        </a>
                      </div>
                    ) : (
                      <div className="w-full flex-1 flex flex-col h-full overflow-hidden">
                        <div className="flex items-center justify-between mb-6 shrink-0">
                          <div>
                            <h3 className="text-xl font-bold text-foreground tracking-tight flex items-center gap-2">
                              <Calendar size={20} className="text-[#336B55]" />{" "}
                              Upcoming Schedule
                            </h3>
                            <p className="text-sm text-muted font-medium mt-1">
                              Live data synced from your primary Google
                              Calendar.
                            </p>
                          </div>
                          <button
                            onClick={fetchMeetings}
                            className="p-2.5 bg-input-bg border border-panel-border rounded-xl text-muted hover:text-[#336B55] hover:border-[#336B5530] transition-all shadow-sm"
                          >
                            <RefreshCw
                              size={16}
                              className={
                                fetchingMeetings
                                  ? "animate-spin text-[#336B55]"
                                  : ""
                              }
                            />
                          </button>
                        </div>

                        {fetchingMeetings && meetings.length === 0 ? (
                          <div className="flex flex-col items-center justify-center flex-1 space-y-4">
                            <RefreshCw
                              size={24}
                              className="animate-spin text-muted/50"
                            />
                            <div className="text-xs font-bold text-muted uppercase tracking-widest">
                              Syncing Calendar...
                            </div>
                          </div>
                        ) : meetings.filter((m) => !!m.session_id).length ===
                          0 ? (
                          <div className="flex flex-col items-center justify-center flex-1 text-center border border-dashed border-panel-border rounded-2xl bg-input-bg">
                            <CheckCircle
                              size={28}
                              className="text-muted mb-4"
                            />
                            <h4 className="text-lg font-bold text-foreground">
                              You&apos;re all caught up
                            </h4>
                            <p className="text-sm text-muted">
                              No upcoming meetings scheduled by your assistant
                              right now.
                            </p>
                          </div>
                        ) : (
                          <div className="flex-1 border border-panel-border rounded-xl flex flex-col overflow-hidden bg-input-bg">
                            <div className="flex-1 overflow-y-auto">
                              <table className="w-full text-left border-collapse">
                                <thead className="sticky top-0 z-10 bg-panel">
                                  <tr className="border-b border-panel-border text-sm uppercase font-bold text-muted tracking-wider">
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
                                      Session
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-panel-border">
                                  {meetings
                                    .filter((m) => !!m.session_id)
                                    .map((m, idx) => {
                                      const st = m.start_time
                                        ? new Date(m.start_time)
                                        : null;
                                      const et = m.end_time
                                        ? new Date(m.end_time)
                                        : null;
                                      return (
                                        <tr
                                          key={m.id || idx}
                                          className="hover:bg-panel transition-colors"
                                        >
                                          <td className="px-5 py-4">
                                            <span className="text-sm font-bold text-foreground block">
                                              {m.title}
                                            </span>
                                          </td>
                                          <td className="px-5 py-4 max-w-[200px] truncate">
                                            <span className="text-sm text-foreground/80">
                                              {m.description || "—"}
                                            </span>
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
                                              <span className="text-sm font-bold text-muted bg-panel border border-panel-border px-2 py-0.5 rounded-full">
                                                {st && et
                                                  ? `${st.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} - ${et.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                                                  : "All Day"}
                                              </span>
                                            </div>
                                          </td>
                                          <td className="px-5 py-4 text-right">
                                            <button
                                              onClick={() => {
                                                setHubTab("chats");
                                                setSelSession(m.session_id);
                                              }}
                                              className="px-3 py-1 bg-[#336B55]/10 hover:bg-[#336B55]/20 transition-all font-bold text-sm text-[#336B55] rounded-xl flex items-center gap-1.5 ml-auto"
                                            >
                                              <MessageSquare size={10} /> GO TO
                                              CHAT
                                            </button>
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
                <div className="flex flex-col gap-8 w-full animate-in fade-in duration-300">
                  {/* Premium Horizontal Tabs for Settings */}
                  <div className="flex items-center md:justify-center overflow-x-auto no-scrollbar w-full px-2">
                    <div className="flex items-center gap-2 p-2 rounded-full border bg-panel/40 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.02)] w-max border-panel-border">
                      {[
                        { id: "credits", title: "Plan & Usage", icon: Zap },
                        { id: "persona", title: "AI Persona", icon: Bot },
                        {
                          id: "messaging",
                          title: "Automated Messaging",
                          icon: Smartphone,
                        },
                        {
                          id: "connection",
                          title: "Meta Connection",
                          icon: Key,
                        },
                      ].map((item) => {
                        const isActive =
                          activeSettingTab === item.id ||
                          (activeSettingTab === "menu" &&
                            item.id === "credits");
                        return (
                          <button
                            key={item.id}
                            onClick={() => setActiveSettingTab(item.id as any)}
                            className={`flex items-center gap-2.5 px-6 py-3 rounded-full transition-all duration-300 whitespace-nowrap group relative ${isActive ? "text-foreground font-bold" : "text-muted hover:text-foreground font-semibold"}`}
                          >
                            {isActive && (
                              <div
                                className="absolute inset-0 rounded-full bg-panel shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-panel-border"
                                style={{ zIndex: 0 }}
                              />
                            )}
                            <item.icon
                              size={16}
                              className={`relative z-10 transition-transform duration-300 ${isActive ? "scale-110 text-[#336B55]" : "group-hover:scale-110"}`}
                            />
                            <span className="relative z-10 text-sm tracking-tight">
                              {item.title}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Settings Content Area */}
                  <div className="rounded-[32px] border border-panel-border bg-panel/50 backdrop-blur-xl p-8 relative z-10 shadow-[0_8px_32px_rgba(0,0,0,0.02)] min-h-[550px]">
                    {(activeSettingTab === "credits" ||
                      activeSettingTab === "menu") && (
                      <div className="max-w-3xl mx-auto py-2 animate-in fade-in slide-in-from-bottom-3 duration-300">
                        <CreditManager
                          feature={{
                            id: "whatsapp_bot",
                            name: "WA Agent",
                            allocated_credits: allocatedCredits,
                          }}
                          mainBalance={mainBalance}
                          onSuccess={refreshBalances}
                        />
                      </div>
                    )}

                    {activeSettingTab === "persona" && (
                      <div className="w-full flex flex-col lg:flex-row gap-12 lg:gap-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {/* ── LEFT: Visual Identity Preview Card ── */}
                        <div className="flex-1 flex flex-col justify-center relative">
                          <h2 className="text-4xl lg:text-5xl font-bold text-foreground leading-tight mb-4 tracking-tight">
                            Define Your <br />
                            <span className="text-[var(--lt-primary)]">
                              WhatsApp AI Identity.
                            </span>
                          </h2>
                          <p className="text-sm text-muted leading-relaxed mb-8 max-w-sm">
                            Configure the name, conversational tone, and
                            response persona for your WhatsApp assistant.
                          </p>

                          {/* Glassmorphic ID Card Preview */}
                          <div className="relative w-full max-w-[380px] aspect-[1.586/1] rounded-[28px] p-6 overflow-hidden group shadow-xl border border-panel-border bg-gradient-to-br from-panel/80 via-panel/40 to-panel/20 backdrop-blur-xl transition-all duration-500 hover:-translate-y-1 hover:shadow-2xl">
                            <div className="absolute -bottom-20 -right-20 w-56 h-56 rounded-full blur-3xl opacity-20 bg-[#336B55] pointer-events-none" />

                            <div className="relative z-10 h-full flex flex-col justify-between">
                              <div className="flex justify-between items-start">
                                <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-lg bg-gradient-to-br from-[#336B55] to-[var(--chart-pie-read)] border border-white/20">
                                  <Bot size={24} />
                                </div>
                                <div className="px-3.5 py-1 rounded-full border border-panel-border bg-panel/60 backdrop-blur-md shadow-sm">
                                  <span className="text-[10px] font-extrabold uppercase tracking-widest text-[#336B55]">
                                    {cfg.tone || "Professional"}
                                  </span>
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] font-extrabold uppercase tracking-widest text-muted mb-1">
                                  WhatsApp Assistant
                                </div>
                                <div className="text-2xl font-bold text-foreground tracking-tight truncate">
                                  {cfg.bot_name || "WA Agent"}
                                </div>
                                <div className="text-xs font-semibold text-muted tracking-wider font-mono mt-3 opacity-70">
                                  CHANNEL: WHATSAPP
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* ── RIGHT: Form ── */}
                        <div className="flex-[1.2] flex flex-col gap-6 relative">
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-muted uppercase tracking-widest">
                              Bot Name
                            </label>
                            <input
                              value={cfg.bot_name}
                              onChange={(e) =>
                                setCfg({ ...cfg, bot_name: e.target.value })
                              }
                              className="w-full px-5 py-3.5 bg-input-bg border border-panel-border rounded-2xl text-base text-foreground focus:outline-none focus:border-[#336B55] font-semibold transition-all"
                              placeholder="e.g. Frosty WhatsApp Assistant"
                            />
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold text-muted uppercase tracking-widest">
                              Conversational Tone
                            </label>
                            <div className="grid grid-cols-3 gap-3">
                              {["Professional", "Friendly", "Casual"].map(
                                (t) => (
                                  <button
                                    key={t}
                                    type="button"
                                    onClick={() => setCfg({ ...cfg, tone: t })}
                                    className={`py-3 px-3 rounded-2xl border text-center transition-all duration-300 relative overflow-hidden text-xs font-bold uppercase tracking-wider ${
                                      cfg.tone === t
                                        ? "border-[#336B55] bg-[#336B55]/10 text-[#336B55] shadow-sm"
                                        : "border-panel-border bg-input-bg/50 text-muted hover:border-foreground/30"
                                    }`}
                                  >
                                    {t}
                                  </button>
                                ),
                              )}
                            </div>
                          </div>

                          <div className="space-y-2 flex-1 flex flex-col">
                            <div className="flex items-center justify-between">
                              <label className="text-xs font-bold text-muted uppercase tracking-widest">
                                Profile / Instructions
                              </label>
                              <span className="text-[10px] font-mono font-bold text-muted/60 uppercase">
                                System Persona
                              </span>
                            </div>
                            <textarea
                              value={cfg.persona}
                              onChange={(e) =>
                                setCfg({ ...cfg, persona: e.target.value })
                              }
                              className="w-full flex-1 p-5 rounded-2xl border border-panel-border bg-input-bg/60 text-sm text-foreground min-h-[160px] focus:outline-none focus:border-[#336B55] leading-relaxed"
                              placeholder="Define the AI assistant logic on WhatsApp..."
                            />
                          </div>

                          <button
                            onClick={handleSaveConfig}
                            disabled={isSavingCfg}
                            className="w-full py-4 bg-[#336B55] hover:bg-[var(--chart-pie-read)] text-white font-bold rounded-2xl text-xs uppercase tracking-widest shadow-xl shadow-[#336B55]/20 flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50"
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

                    {activeSettingTab === "messaging" && (
                      <div className="w-full flex flex-col lg:flex-row gap-12 lg:gap-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {/* ── LEFT: Title & Info Card ── */}
                        <div className="flex-1 flex flex-col justify-center relative">
                          <h2 className="text-4xl lg:text-5xl font-bold text-foreground leading-tight mb-4 tracking-tight">
                            Automated <br />
                            <span className="text-[var(--lt-primary)]">
                              Messaging Rules.
                            </span>
                          </h2>
                          <p className="text-sm text-muted leading-relaxed mb-8 max-w-sm">
                            Set fallback messages to keep customer conversations
                            smooth when the AI is unable to answer directly.
                          </p>

                          <div className="p-6 rounded-[28px] border border-panel-border bg-gradient-to-br from-panel/80 to-panel/20 backdrop-blur-xl shadow-lg space-y-3">
                            <div className="w-10 h-10 rounded-xl bg-[#336B55]/10 border border-[#336B55]/20 text-[#336B55] flex items-center justify-center">
                              <Smartphone size={20} />
                            </div>
                            <div className="text-sm font-bold text-foreground">
                              Fallback Response Protection
                            </div>
                            <p className="text-xs text-muted leading-relaxed">
                              Sent automatically if confidence is low or an
                              unknown request occurs.
                            </p>
                          </div>
                        </div>

                        {/* ── RIGHT: Form ── */}
                        <div className="flex-[1.2] flex flex-col gap-6 relative justify-center">
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-muted uppercase tracking-widest">
                              Fallback Message
                            </label>
                            <textarea
                              value={cfg.fallback_message}
                              onChange={(e) =>
                                setCfg({
                                  ...cfg,
                                  fallback_message: e.target.value,
                                })
                              }
                              className="w-full p-5 bg-input-bg/60 border border-panel-border rounded-2xl text-sm text-foreground min-h-[160px] outline-none focus:border-[#336B55] leading-relaxed"
                              placeholder="Message when bot doesn't understand..."
                            />
                          </div>
                          <button
                            onClick={handleSaveConfig}
                            disabled={isSavingCfg}
                            className="w-full py-4 bg-[#336B55] hover:bg-[var(--chart-pie-read)] text-white font-bold rounded-2xl text-xs uppercase tracking-widest shadow-xl shadow-[#336B55]/20 flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50"
                          >
                            {isSavingCfg ? (
                              <RefreshCw size={16} className="animate-spin" />
                            ) : (
                              <Save size={16} />
                            )}{" "}
                            SAVE MESSAGING RULES
                          </button>
                        </div>
                      </div>
                    )}

                    {activeSettingTab === "connection" && (
                      <div className="w-full animate-in fade-in slide-in-from-bottom-4 duration-500 space-y-8">
                        {/* Hero Integration Header */}
                        <div className="relative w-full rounded-[32px] overflow-hidden border border-panel-border p-8 md:p-10 bg-panel/60 backdrop-blur-xl shadow-lg">
                          {/* Background glow */}
                          <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-green-500/10 blur-[90px] rounded-full translate-x-1/3 -translate-y-1/3 pointer-events-none" />

                          <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                            <div className="flex flex-col md:flex-row items-start md:items-center gap-6">
                              <div
                                className="w-20 h-20 rounded-[24px] shadow-2xl flex items-center justify-center shrink-0"
                                style={{
                                  background:
                                    "linear-gradient(135deg, #128C7E 0%, var(--chart-pie-unread) 100%)",
                                }}
                              >
                                <MessageCircle
                                  size={38}
                                  className="text-white"
                                />
                              </div>
                              <div>
                                <div className="flex items-center gap-3 mb-2">
                                  <h2 className="text-3xl font-bold text-foreground tracking-tight">
                                    Meta Cloud API
                                  </h2>
                                  {waConnected ? (
                                    <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-green-500/10 text-green-600 border border-green-500/20 flex items-center gap-1.5">
                                      <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />{" "}
                                      Active
                                    </span>
                                  ) : (
                                    <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-muted/10 text-muted border border-panel-border">
                                      Disconnected
                                    </span>
                                  )}
                                </div>
                                <p className="text-sm text-muted max-w-lg leading-relaxed">
                                  Connect your agent directly to WhatsApp to
                                  automate customer interactions, capture leads,
                                  and provide 24/7 support.
                                </p>
                              </div>
                            </div>

                            <div className="shrink-0">
                              {waConnected ? (
                                <div className="flex flex-col items-end gap-2">
                                  <div className="flex items-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-bold bg-green-500/10 text-green-700 border border-green-500/20">
                                    <CheckCircle2 size={16} /> Connected as{" "}
                                    <span className="font-extrabold">
                                      {waPhone}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <ConnectWhatsAppButton tenantId={tenantId} />
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Features / Steps Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                          <div className="p-6 rounded-[24px] border border-panel-border bg-panel/40 backdrop-blur-md hover:shadow-lg transition-all">
                            <div className="w-12 h-12 rounded-[18px] bg-green-500/10 text-green-600 flex items-center justify-center mb-4 border border-green-500/20">
                              <Zap size={24} />
                            </div>
                            <h4 className="text-base font-bold text-foreground mb-2">
                              Real-time Webhook Sync
                            </h4>
                            <p className="text-xs text-muted leading-relaxed">
                              Messages sent to your WhatsApp Business number are
                              routed to your AI agent instantly.
                            </p>
                          </div>
                          <div className="p-6 rounded-[24px] border border-panel-border bg-panel/40 backdrop-blur-md hover:shadow-lg transition-all">
                            <div className="w-12 h-12 rounded-[18px] bg-blue-500/10 text-blue-600 flex items-center justify-center mb-4 border border-blue-500/20">
                              <Users size={24} />
                            </div>
                            <h4 className="text-base font-bold text-foreground mb-2">
                              Lead Generation
                            </h4>
                            <p className="text-xs text-muted leading-relaxed">
                              Automatically capture and organize customer phone
                              numbers and metadata into your dashboard.
                            </p>
                          </div>
                          <div className="p-6 rounded-[24px] border border-panel-border bg-panel/40 backdrop-blur-md hover:shadow-lg transition-all">
                            <div className="w-12 h-12 rounded-[18px] bg-purple-500/10 text-purple-600 flex items-center justify-center mb-4 border border-purple-500/20">
                              <ShieldCheck size={24} />
                            </div>
                            <h4 className="text-base font-bold text-foreground mb-2">
                              End-to-End Security
                            </h4>
                            <p className="text-xs text-muted leading-relaxed">
                              Built on the official Meta Cloud API
                              infrastructure ensuring full data privacy &
                              encryption.
                            </p>
                          </div>
                        </div>

                        {/* Developer / Manual Credentials Section */}
                        <div className="w-full rounded-[28px] border border-panel-border bg-panel/50 backdrop-blur-xl p-8 space-y-6">
                          <div className="flex items-center gap-4 pb-4 border-b border-panel-border">
                            <div className="w-10 h-10 rounded-2xl bg-input-bg border border-panel-border text-foreground flex items-center justify-center">
                              <Code size={18} />
                            </div>
                            <div>
                              <h4 className="text-lg font-bold text-foreground">
                                Developer Configuration
                              </h4>
                              <p className="text-xs text-muted">
                                Manual API keys for custom Meta App & WABA
                                integrations.
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                            <div className="space-y-2">
                              <label className="text-xs font-bold text-muted uppercase tracking-widest">
                                Phone Number ID
                              </label>
                              <input
                                value={credentials.phone_number_id}
                                onChange={(e) =>
                                  setCredentials({
                                    ...credentials,
                                    phone_number_id: e.target.value,
                                  })
                                }
                                className="w-full px-4 py-3 bg-input-bg border border-panel-border rounded-xl text-xs text-foreground outline-none focus:border-[#336B55] font-mono"
                              />
                            </div>
                            <div className="space-y-2">
                              <label className="text-xs font-bold text-muted uppercase tracking-widest">
                                WABA ID
                              </label>
                              <input
                                value={credentials.waba_id}
                                onChange={(e) =>
                                  setCredentials({
                                    ...credentials,
                                    waba_id: e.target.value,
                                  })
                                }
                                className="w-full px-4 py-3 bg-input-bg border border-panel-border rounded-xl text-xs text-foreground outline-none focus:border-[#336B55] font-mono"
                              />
                            </div>
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold text-muted uppercase tracking-widest">
                              Permanent Access Token
                            </label>
                            <input
                              type="password"
                              value={credentials.token}
                              onChange={(e) =>
                                setCredentials({
                                  ...credentials,
                                  token: e.target.value,
                                })
                              }
                              className="w-full px-4 py-3 bg-input-bg border border-panel-border rounded-xl text-xs text-foreground outline-none focus:border-[#336B55] font-mono"
                            />
                          </div>

                          <button
                            onClick={handleSaveCredentials}
                            disabled={isSavingCreds}
                            className="w-full py-4 bg-[#336B55] hover:bg-[var(--chart-pie-read)] text-white font-bold rounded-2xl text-xs uppercase tracking-widest shadow-xl shadow-[#336B55]/20 flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-50"
                          >
                            {isSavingCreds ? (
                              <RefreshCw size={16} className="animate-spin" />
                            ) : (
                              <Save size={16} />
                            )}{" "}
                            SAVE META CONNECTION
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Bot Offline State */
          <div className="flex-1 flex flex-col items-center justify-center py-20 px-4 bg-panel rounded-3xl shadow-sm border border-panel-border text-center mt-6 h-[500px]">
            <div className="w-24 h-24 bg-input-bg rounded-full flex items-center justify-center mb-8 border border-panel-border shadow-inner">
              <Bot size={48} className="text-muted" />
            </div>
            <h2 className="text-3xl font-bold text-foreground mb-3 tracking-tight">
              System is Resting
            </h2>
            <p className="text-muted max-w-sm mx-auto mb-10 text-sm leading-relaxed">
              The WhatsApp AI assistant is currently dormant. You can wake it up
              instantly using the toggle above or the button below.
            </p>
            <button
              onClick={() => {
                setIsBotOn(true);
                onToggleBot?.(true);
              }}
              className="px-10 py-3 bg-[#336B55] hover:bg-[var(--chart-pie-read)] text-white font-bold tracking-tight rounded-2xl transition-all shadow-xl shadow-[#336B5530] scale-105 active:scale-100"
            >
              Wake Up Assistant
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
