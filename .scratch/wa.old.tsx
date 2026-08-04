'use client';

import React, { useState, useEffect } from 'react';
import {
   Bot, Settings, BarChart2, TrendingUp, TrendingDown, Clock, Activity as ActivityIcon,
   CheckCircle2, Globe, Search, Filter, Play, Trash2, Calendar, ArrowLeft, RefreshCw,
   Zap, Heart, Sparkles, Upload, X, Undo2, Redo2, Cpu, LayoutDashboard, Eye,
   ChevronLeft, ChevronRight, Lock, MessageSquare, Clipboard as ClipboardIcon, Palette, Code,
   FileText, ShieldCheck, Mail, Smartphone, Key, Phone, Link2, User as UserIcon, Save, MoreVertical, Video as VideoIcon, PhoneCall, Smile, Paperclip, Mic, Check, Send, Paperclip as Attachment, Send as SendIcon, Trash, Download, Users, CheckCircle, MessageCircle
} from 'lucide-react';
import { AreaChart, Area, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { adminHeaders, toAdminWsUrl } from '../app/dashboard/_shared';
import CreditManager from './CreditManager';
import ConnectWhatsAppButton from './ConnectWhatsAppButton';

const calcTrend = (items: any[]) => {
   const now = Date.now();
   const oneWeek = 7 * 24 * 60 * 60 * 1000;
   let lastWeek = 0;
   let prevWeek = 0;
   items.forEach(item => {
      const tsStr = item.created_at || item.createdAt || item.date || '';
      const ts = new Date(tsStr).getTime();
      if (isNaN(ts)) return;
      if (now - ts <= oneWeek) lastWeek++;
      else if (now - ts <= 2 * oneWeek) prevWeek++;
   });
   if (prevWeek === 0) return lastWeek > 0 ? 100 : 0;
   return Math.round(((lastWeek - prevWeek) / prevWeek) * 100);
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
   setHubTab: propSetHubTab
}: {
   tenantId: string,
   allocatedCredits?: number,
   mainBalance?: number,
   isEnabled?: boolean,
   onManageCredits?: () => void,
   refreshBalances?: () => void,
   onToggleBot?: (enabled: boolean) => void,
   hubTab?: 'analytics' | 'chats' | 'leads' | 'meetings' | 'apikey' | 'settings',
   setHubTab?: (t: 'analytics' | 'chats' | 'leads' | 'meetings' | 'apikey' | 'settings') => void
}) {
   const [showSettings, setShowSettings] = useState(false);
   const [activeSettingTab, setActiveSettingTab] = useState<'menu' | 'credits' | 'persona' | 'messaging' | 'connection'>('menu');
   const [isBotOn, setIsBotOn] = useState(isEnabled);

   useEffect(() => {
      setIsBotOn(isEnabled);
   }, [isEnabled]);

   const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);

   // ΓöÇΓöÇΓöÇ BOT CONFIG STATE ΓöÇΓöÇΓöÇ
   const [cfg, setCfg] = useState({
      bot_name: '',
      persona: '',
      tone: 'Professional',
      language: 'English',
      fallback_message: "I'm sorry, I didn't understand that.",
   });
   const [isSavingCfg, setIsSavingCfg] = useState(false);

   // ΓöÇΓöÇΓöÇ WHATSAPP CREDENTIALS STATE ΓöÇΓöÇΓöÇ
   const [credentials, setCredentials] = useState({
      token: '',
      phone_number_id: '',
      waba_id: '',
      verify_token: 'assistant_whatsapp_' + tenantId.slice(0, 8)
   });
   const [isSavingCreds, setIsSavingCreds] = useState(false);
   const [waConnected, setWaConnected] = useState(false);
   const [waPhone, setWaPhone] = useState('');

   // Auto-fill credentials from the connected WhatsApp account (set via integrations page)
   const fetchWaStatus = async () => {
      try {
         const res = await fetch(`/api/whatsapp/status`, { headers: adminHeaders() });
         const data = await res.json();
         if (data.connected) {
            setWaConnected(true);
            setWaPhone(data.phone_number || '');
            setCredentials(prev => ({
               ...prev,
               phone_number_id: data.phone_number_id || prev.phone_number_id,
               waba_id: data.waba_id || prev.waba_id,
               token: data.access_token_set
                  ? (prev.token?.startsWith('ΓÇó') ? '' : prev.token) || ''
                  : prev.token,
            }));
         }
      } catch (e) {
         console.error('Failed to fetch WA status', e);
      }
   };

   // ΓöÇΓöÇΓöÇ ANALYTICS & HISTORY STATE ΓöÇΓöÇΓöÇ
   const [analytics, setAnalytics] = useState({
      total_messages: 0,
      unique_users: 0,
      active_sessions: 0,
      unread_messages: 0,
      total_leads: 0,
      meetings_scheduled: 0,
      response_rate: '0%',
      daily_burned_credits: 0,
      trends: {
         total_messages: 0,
         unique_users: 0,
         total_leads: 0,
         meetings_scheduled: 0
      },
      weekly_activity: [
         { name: 'Mon', count: 0 }, { name: 'Tue', count: 0 }, { name: 'Wed', count: 0 },
         { name: 'Thu', count: 0 }, { name: 'Fri', count: 0 }, { name: 'Sat', count: 0 }, { name: 'Sun', count: 0 }
      ]
   });
   const [sessions, setSessions] = useState<any[]>([]);
   const [fetchingSessions, setFetchingSessions] = useState(false);
   const [selSession, setSelSession] = useState<string | null>(null);
   const [convos, setConvos] = useState<any[]>([]);
   const [summaries, setSummaries] = useState<Record<string, string>>({});
   const [loadingSummary, setLoadingSummary] = useState<Record<string, boolean>>({});

   // --- Cutstruct Integration State ---
   const [activeContactId, setActiveContactId] = useState<string | null>(null);
   const [showInfoPanel, setShowInfoPanel] = useState(false);
   const [inputText, setInputText] = useState('');
   const [isRecording, setIsRecording] = useState(false);
   const [recordingTime, setRecordingTime] = useState(0);
   const [micError, setMicError] = useState('');
   const [togglingBot, setTogglingBot] = useState<Record<string, boolean>>({});

   // New Chat Modal State
   const [showNewChatModal, setShowNewChatModal] = useState(false);
   const [newPhone, setNewPhone] = useState('');
   const [newMessage, setNewMessage] = useState('');
   const [sendingNewChat, setSendingNewChat] = useState(false);

   // Refs for audio
   const mediaRecorderRef = React.useRef<any>(null);
   const audioChunksRef = React.useRef<any[]>([]);
   const timerRef = React.useRef<any>(null);
   const cancelRecordingRef = React.useRef(false);
   const scrollRef = React.useRef<HTMLDivElement>(null);
   const inputRef = React.useRef<HTMLInputElement>(null);

   const [localHubTab, setLocalHubTab] = useState<'analytics' | 'chats' | 'leads' | 'meetings' | 'apikey' | 'settings'>('analytics');
   const hubTab = propHubTab || localHubTab;
   const setHubTab = propSetHubTab || setLocalHubTab;
   const [leads, setLeads] = useState<any[]>([]);
   const [leadSearch, setLeadSearch] = useState('');
   const [meetings, setMeetings] = useState<any[]>([]);
   const [isCalendarConnected, setIsCalendarConnected] = useState<boolean>(true);
   const [fetchingMeetings, setFetchingMeetings] = useState(false);

   const getNormId = (id: string | null) => {
      if (!id) return '';
      const parts = id.split('--');
      const core = parts[parts.length - 1];
      return core.toLowerCase().replace('sess_', '').replace('wa_', '').split(':whatsapp:')[0].trim();
   };

   const filteredLeads = leads.filter(l =>
      !leadSearch || 
      [l.name, l.email, l.phone, l.summary, l.session_id].some(v => v?.toLowerCase().includes(leadSearch.toLowerCase())) ||
      getNormId(l.session_id) === getNormId(leadSearch)
   );
   
   const fmtDate = (ts: string) => ts ? new Date(ts).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
   
   const handleViewLead = (sid: string) => {
      setHubTab('leads');
      setLeadSearch(sid);
   };
   
   const exportLeadsCSV = () => {
      const rows = [['Name', 'Email', 'Phone', 'Summary', 'Date'], ...leads.map(l => [l.name ?? '', l.email ?? '', l.phone ?? '', l.summary ?? '', l.created_at ?? ''])];
      const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'whatsapp_leads.csv'; a.click();
   };

   // ΓöÇΓöÇΓöÇ API HANDLERS ΓöÇΓöÇΓöÇ

   const fetchBotConfig = async () => {
      try {
         const res = await fetch(`/api/tenant/bot-config`, { headers: adminHeaders() });
         const data = await res.json();
         if (data) setCfg(prev => ({ ...prev, ...data }));
      } catch (e) { console.error("Failed to fetch bot config", e); }
   };

   const fetchLeads = async () => {
      try {
         const res = await fetch(`/api/tenant/leads`, { headers: adminHeaders() });
         const data = await res.json();
         if (data.success) {
            const leadsArr = data.leads || [];
            setLeads(leadsArr);
            setAnalytics(prev => ({ ...prev, total_leads: leadsArr.length, trends: { ...prev.trends, total_leads: calcTrend(leadsArr) } }));
         }
      } catch (e) {
         console.error("Failed to fetch leads", e);
      }
   };
   
   const fetchMeetings = async () => {
      setFetchingMeetings(true);
      try {
         const res = await fetch(`/api/tenant/meetings`, { headers: adminHeaders() });
         const data = await res.json();
         if (data.success) {
            setMeetings(data.meetings || []);
         }
      } catch (e) { console.error("Failed to fetch meetings", e); }
      finally { setFetchingMeetings(false); }
   };

   const fetchSessions = async () => {
      setFetchingSessions(true);
      setIsLoadingAnalytics(true);
      try {
         // ΓöÇΓöÇ Fetch sessions from WhatsApp-specific endpoint (whatsapp_log ΓåÆ chat_logs)
         const sessRes = await fetch(`/api/tenant/whatsapp/sessions`, {
            headers: { ...adminHeaders(), 'X-Tenant-Id': tenantId }
         });
         const sessData = await sessRes.json();
         const sessionList: any[] = sessData.sessions ?? [];
         setSessions(sessionList);

         // ΓöÇΓöÇ Fetch all messages for the WhatsApp sessions
         const convRes = await fetch(`/api/tenant/whatsapp/conversations`, {
            headers: { ...adminHeaders(), 'X-Tenant-Id': tenantId }
         });
         const convData = await convRes.json();
         const c: any[] = convData.conversations ?? [];
         setConvos(c);

         // Calculate analytics
         const unread = sessionList.filter(s => s.role === 'user').length;
         const meetingMsgs = c.filter((m: any) => m.intent === 'meeting_booked' || m.intent === 'appointment');
         
         const dayOrder = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
         const dayToCount: Record<string, number> = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0, Sun: 0 };
         sessionList.forEach((s: any) => {
            const ts = new Date(s.created_at || '').getTime();
            if (!isNaN(ts)) dayToCount[dayOrder[new Date(ts).getDay()]] += 1;
         });
         const weeklyActivity = [
            { name: 'Mon', count: dayToCount.Mon }, { name: 'Tue', count: dayToCount.Tue }, { name: 'Wed', count: dayToCount.Wed },
            { name: 'Thu', count: dayToCount.Thu }, { name: 'Fri', count: dayToCount.Fri }, { name: 'Sat', count: dayToCount.Sat }, { name: 'Sun', count: dayToCount.Sun }
         ];

         const userMsgs = c.filter(m => m.role === 'user').length;
         const botMsgs = c.filter(m => m.role !== 'user').length;
         const responseRateStr = userMsgs > 0 ? Math.min(100, (botMsgs / userMsgs) * 100).toFixed(1) + '%' : '100%';

         setAnalytics(prev => ({
            ...prev,
            total_messages: c.length,
            unique_users: sessionList.length,
            unread_messages: unread,
            response_rate: responseRateStr,
            meetings_scheduled: meetingMsgs.length,
            active_sessions: sessionList.filter(s => {
               const hours = (Date.now() - new Date(s.created_at).getTime()) / (1000 * 60 * 60);
               return hours < 24;
            }).length,
            weekly_activity: weeklyActivity,
            trends: {
               ...prev.trends,
               total_messages: calcTrend(c),
               unique_users: calcTrend(sessionList),
               meetings_scheduled: calcTrend(meetingMsgs)
            }
         }));
      } catch (e) { console.error("Failed to fetch WhatsApp conversations", e); }
      finally { setFetchingSessions(false); setIsLoadingAnalytics(false); }
   };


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
               if (data.type === 'bot_paused') {
                  const sid = String(data.session_id || '');
                  const paused = Boolean(data.bot_paused);
                  setSessions(prev => prev.map(s =>
                     s.session_id === sid ? { ...s, bot_paused: paused } : s
                  ));
                  return;
               }
               if (data.type === 'new_message') {
                  const newMsg = data.message;
                  const sid = data.session_id;
                  const createdAt = String(newMsg?.created_at || '');
                  const content = String(newMsg?.content || '');

                  setConvos(prev => {
                     const exists = prev.some(
                        (m) =>
                           m.session_id === sid &&
                           String(m.content || '') === content &&
                           String(m.created_at || '') === createdAt
                     );
                     if (exists) return prev;
                     return [...prev, { ...newMsg, session_id: sid }];
                  });

                  setSessions(prev => {
                     const idx = prev.findIndex(s => s.session_id === sid);
                     const updatedSession = {
                        session_id: sid,
                        content: newMsg.content,
                        role: newMsg.role,
                        created_at: newMsg.created_at,
                        bot_paused: idx >= 0 ? prev[idx].bot_paused : false
                     };

                     if (idx >= 0) {
                        const filtered = prev.filter((_, i) => i !== idx);
                        return [updatedSession, ...filtered];
                     } else {
                        return [updatedSession, ...prev];
                     }
                  });

                  setAnalytics(prev => ({
                     ...prev,
                     total_messages: prev.total_messages + 1,
                     unread_messages: newMsg.role === 'user' ? prev.unread_messages + 1 : prev.unread_messages
                  }));
               }
            } catch (e) {
               console.error("[WhatsAppWS] Message error:", e);
            }
         };

         socket.onclose = () => {
            if (cleanedUp) return;
            console.log("[WhatsAppWS] Disconnected. Reconnecting in 5s...");
            reconnectTimer = setTimeout(connect, 5000);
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

   // Poll backup (~15s) when WS drops messages
   useEffect(() => {
      if (!tenantId) return;
      const id = window.setInterval(() => {
         fetchSessions().catch(() => {});
      }, 15000);
      return () => window.clearInterval(id);
   }, [tenantId]);


   const handleSaveConfig = async () => {
      setIsSavingCfg(true);
      try {
         const res = await fetch(`/api/tenant/bot-config`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders() },
            body: JSON.stringify(cfg)
         });
         if (res.ok) alert("Γ£à Settings saved successfully!");
      } catch (e) { alert("Γ¥î Failed to save settings."); }
      finally { setIsSavingCfg(false); }
   };

   const handleSaveCredentials = async () => {
      setIsSavingCreds(true);
      try {
         if (!credentials.token || !credentials.phone_number_id || !credentials.waba_id) {
            alert('Please fill Phone Number ID, WABA ID, and Access Token.');
            return;
         }
         if (credentials.token.startsWith('ΓÇó')) {
            alert('Paste a full Meta access token (masked values cannot be saved).');
            return;
         }
         const res = await fetch(`/api/tenant/whatsapp/auth/whatsapp/save`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
            body: JSON.stringify({
               whatsapp_access_token: credentials.token,
               whatsapp_phone_number_id: credentials.phone_number_id,
               whatsapp_business_account_id: credentials.waba_id,
            }),
         });
         const data = await res.json();
         if (data.success) {
            alert('WhatsApp credentials saved securely for this tenant.');
            setWaConnected(true);
            setCredentials(prev => ({ ...prev, token: '' }));
            fetchWaStatus();
         } else {
            alert('Save failed: ' + (data.error || 'Unknown error'));
         }
      } catch (e) {
         alert('Failed to save credentials.');
      } finally {
         setIsSavingCreds(false);
      }
   };

   // --- Cutstruct Integration Handlers ---

   const handleToggleBotPause = async (sid: string, currentPaused: boolean) => {
      setTogglingBot(prev => ({ ...prev, [sid]: true }));
      try {
         const res = await fetch(`/api/tenant/whatsapp/toggle-bot`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
            body: JSON.stringify({ session_id: sid, bot_paused: !currentPaused })
         });
         const data = await res.json();
         if (data.success) {
            setSessions(prev => prev.map(s => s.session_id === sid ? { ...s, bot_paused: !currentPaused } : s));
         }
      } catch (e) {
         console.error("Toggle bot failed", e);
      } finally {
         setTogglingBot(prev => ({ ...prev, [sid]: false }));
      }
   };

   const handleSendManual = async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const text = inputText.trim();
      if (!text || !activeContactId) return;

      const session = sessions.find(s => s.session_id === activeContactId);
      if (!session) return;

      const optimisticMsg = {
         id: 'optimistic-' + Date.now(),
         session_id: activeContactId,
         content: text,
         role: 'assistant',
         created_at: new Date().toISOString(),
         status: 'sending'
      };

      setConvos(prev => [...prev, optimisticMsg]);
      setInputText('');
      if (inputRef.current) inputRef.current.focus();

      try {
         const res = await fetch(`/api/tenant/whatsapp/send-message`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
            body: JSON.stringify({
               phone_number: session.session_id, // assuming session_id is phone if no better ID
               session_id: activeContactId,
               content: text
            })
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
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders(), 'X-Tenant-Id': tenantId },
            body: JSON.stringify({
               phone_number: newPhone.trim(),
               content: newMessage.trim()
            })
         });
         const data = await res.json();
         if (data.success) {
            setShowNewChatModal(false);
            setNewPhone('');
            setNewMessage('');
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
      setMicError('');
      setIsRecording(true);
      try {
         const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
         const mediaRecorder = new MediaRecorder(stream);
         audioChunksRef.current = [];

         mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) audioChunksRef.current.push(e.data);
         };

         mediaRecorder.onstop = async () => {
            stream.getTracks().forEach(t => t.stop());
            clearInterval(timerRef.current);
            setRecordingTime(0);

            if (cancelRecordingRef.current) {
               setIsRecording(false);
               return;
            }

            const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
            if (audioBlob.size < 500) {
               setIsRecording(false);
               return;
            }

            const formData = new FormData();
            const session = sessions.find(s => s.session_id === activeContactId);
            formData.append('file', audioBlob, 'recording.webm');
            formData.append('phone_number', session?.session_id || '');
            if (activeContactId) formData.append('session_id', activeContactId);

            try {
               const res = await fetch(`/api/tenant/whatsapp/send-audio`, {
                  method: 'POST',
                  headers: { ...adminHeaders(), 'X-Tenant-Id': tenantId }, // adminHeaders usually handles bearer, fetch handles formdata multi-part
                  body: formData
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
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
         mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
   };

   const cancelRecording = () => {
      cancelRecordingRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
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
      setLoadingSummary(prev => ({ ...prev, [sid]: true }));
      try {
         const res = await fetch(`/api/tenant/conversations/${sid}/summarize`, {
            method: 'POST', headers: adminHeaders()
         });
         const data = await res.json();
         if (data.summary) setSummaries(prev => ({ ...prev, [sid]: data.summary }));
      } catch (e) { console.error(e); }
      finally { setLoadingSummary(prev => ({ ...prev, [sid]: false })); }
   };

   // ΓöÇΓöÇΓöÇ RENDERERS ΓöÇΓöÇΓöÇ

   return (
      <div className="font-sans">
         <div className="space-y-6">



            {isBotOn ? (
               <div className="space-y-6 animate-in fade-in duration-300">
                  {/* Tabbed Navigation */}
                  {!propHubTab && (
                     <div className="flex border-b border-panel-border gap-8 overflow-x-auto no-scrollbar">
                     {([
                        { id: 'analytics', label: 'Analytics', icon: BarChart2 },
                        { id: 'chats', label: 'Conversations', icon: MessageSquare },
                        { id: 'leads', label: 'Leads', icon: ClipboardIcon },
                        { id: 'meetings', label: 'Meetings', icon: Calendar },
                        { id: 'settings', label: 'Settings', icon: Settings }
                     ]).map(tab => (
                        <button
                           key={tab.id}
                           onClick={() => setHubTab(tab.id as any)}
                           className={`py-4 px-1 border-b-2 transition-all flex items-center gap-2 text-sm font-bold tracking-tight whitespace-nowrap ${hubTab === tab.id ? 'border-[#336B55] text-[#336B55]' : 'border-transparent text-muted hover:text-foreground'}`}
                        >
                           <tab.icon size={18} /> {tab.label}
                        </button>
                     ))}
                     </div>
                  )}

                  <div className="min-h-[500px]">
                     {hubTab === 'analytics' && (
                        <div className="space-y-6 animate-in fade-in duration-300">
                           {/* 2. Analytics Hero */}
                           <div className="space-y-6">
                              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                                 {[
                                    { title: 'Total Messages', value: analytics.total_messages, icon: MessageSquare, color: 'text-[#275544]', bg: 'bg-[#336B55]/10', trend: analytics.trends.total_messages },
                                    { title: 'Unique Contacts', value: analytics.unique_users, icon: UserIcon, color: 'text-[#275544]', bg: 'bg-[#336B55]/10', trend: analytics.trends.unique_users },
                                    { title: 'Unread Message', value: analytics.unread_messages, icon: Mail, color: 'text-[#336B55]', bg: 'bg-[#336B55]/10', trend: null },
                                    { title: 'Lead Capture', value: analytics.total_leads, icon: Heart, color: 'text-amber-600', bg: 'bg-amber-500/10', trend: analytics.trends.total_leads },
                                    { title: 'Meeting Scheduled', value: analytics.meetings_scheduled, icon: Calendar, color: 'text-pink-600', bg: 'bg-pink-500/10', trend: analytics.trends.meetings_scheduled },
                                    { title: 'Response Rate', value: analytics.response_rate, icon: ActivityIcon, color: 'text-[#336B55]', bg: 'bg-[#336B55]/10', trend: null },
                                 ].map((stat, i) => (
                                    <div key={i} className="p-4 rounded-xl border border-panel-border bg-panel flex flex-col justify-between hover:border-[#336B5540] transition-all hover:-translate-y-1 hover:shadow-md group">
                                       <div className="flex items-center gap-3 mb-4">
                                          <div className={`w-8 h-8 rounded-full bg-input-bg shadow-sm border border-panel-border flex items-center justify-center ${stat.color} group-hover:scale-110 transition-transform`}>
                                             <stat.icon size={14} />
                                          </div>
                                       </div>
                                       <div>
                                          <div className="text-2xl font-bold text-foreground">{stat.value}</div>
                                          <div className="text-sm font-bold text-muted mt-1 leading-tight">{stat.title}</div>
                                          {stat.trend !== null && (
                                             <div className={`text-sm font-semibold flex items-center gap-1 mt-1 ${stat.trend >= 0 ? 'text-[#336B55]' : 'text-red-500'}`}>
                                                {stat.trend >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                                                {Math.abs(stat.trend)}% <span className="text-muted font-normal">from last week</span>
                                             </div>
                                          )}
                                          {stat.trend === null && (
                                             <div className="text-sm font-semibold text-transparent flex items-center gap-1 mt-1 select-none">
                                                -
                                             </div>
                                          )}
                                       </div>
                                    </div>
                                 ))}
                              </div>
                              <div className="grid grid-cols-1 gap-6">
                                 <div className="p-6 rounded-2xl border border-panel-border bg-panel shadow-sm">
                                    <div className="text-sm font-bold text-foreground mb-6 flex items-center justify-between">
                                       <span>Performance Trends</span>
                                       <div className="flex items-center gap-3">
                                          {isLoadingAnalytics && <RefreshCw size={14} className="animate-spin text-muted" />}
                                          <select className="bg-input-bg text-xs font-bold text-foreground rounded-lg px-2 py-1 border border-panel-border">
                                             <option>Messages</option>
                                          </select>
                                       </div>
                                    </div>
                                    <div className="h-[250px] w-full">
                                       <ResponsiveContainer width="100%" height="100%">
                                          <AreaChart data={analytics.weekly_activity}>
                                             <defs>
                                                <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                                                   <stop offset="5%" stopColor="#336B55" stopOpacity={0.3}/>
                                                   <stop offset="95%" stopColor="#336B55" stopOpacity={0}/>
                                                </linearGradient>
                                             </defs>
                                             <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--panel-border)" />
                                             <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} dy={10} />
                                             <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} dx={-10} />
                                             <Tooltip contentStyle={{ backgroundColor: 'var(--panel-bg)', borderRadius: '12px', border: '1px solid var(--panel-border)', fontSize: '12px' }} />
                                             <Area type="linear" dataKey="count" stroke="#336B55" strokeWidth={3} fillOpacity={1} fill="url(#colorCount)" dot={{ r: 4, fill: '#336B55' }} activeDot={{ r: 6 }} animationDuration={1500} />
                                          </AreaChart>
                                       </ResponsiveContainer>
                                    </div>
                                 </div>
                                 <div className="p-6 rounded-2xl border border-panel-border bg-panel shadow-sm flex flex-col">
                                    <div className="text-sm font-bold text-foreground mb-4 flex justify-between items-center">
                                       Latest Conversations
                                       <button onClick={() => setHubTab('chats')} className="text-sm text-muted border border-panel-border rounded px-2 py-0.5 hover:bg-input-bg transition-all">View All</button>
                                    </div>
                                    <div className="flex-1 overflow-y-auto pr-2 space-y-3">
                                       {sessions.slice(0, 5).map((s, i) => (
                                          <div key={i} onClick={() => { setHubTab('chats'); setSelSession(s.session_id); setActiveContactId(s.session_id); }} className="p-3 rounded-xl border border-panel-border bg-input-bg hover:bg-muted/5 cursor-pointer transition-all group flex items-center justify-between">
                                             <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-full bg-[#336B55]/10 flex items-center justify-center text-sm font-bold text-[#336B55]">
                                                   {s.session_id.slice(-2).toUpperCase() || 'U'}
                                                </div>
                                                <div className="min-w-0">
                                                   <div className="text-sm font-bold text-foreground truncate">User +{s.session_id}</div>
                                                   <div className="text-sm text-muted line-clamp-1 max-w-[400px]">"{s.content || 'Start of conversion'}"</div>
                                                </div>
                                             </div>
                                             <div className="flex flex-col items-end gap-1">
                                                <span className="text-sm text-muted font-medium">{new Date(s.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                <span className="px-2 py-0.5 bg-[#336B55]/10 text-[#336B55] rounded-full text-xs font-bold">Open</span>
                                             </div>
                                          </div>
                                       ))}
                                       {sessions.length === 0 && <div className="text-center text-xs text-muted py-10">No recent conversations</div>}
                                    </div>
                                 </div>
                              </div>
                           </div>
                        </div>
                     )}
                     
                     {hubTab === 'chats' && (
                        <div className="space-y-6 animate-in fade-in duration-300">
                           {/* 3. High Fidelity WhatsApp Interface with Cutstruct Logic */}
                  <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-250px)] min-h-[500px]">
                     <div className="flex flex-1 overflow-hidden">

                        {/* Left: Sidebar (Contact List) */}
                        <div className="w-full lg:w-[320px] border-r border-panel-border flex flex-col bg-panel overflow-hidden">
                           <div className="p-5 shrink-0 flex items-center justify-between border-b border-panel-border bg-input-bg">
                              <div className="text-xs font-bold text-muted uppercase tracking-widest flex items-center gap-2">
                                 <MessageSquare size={14} /> ACTIVE SESSIONS
                              </div>
                              <button
                                 onClick={() => setShowNewChatModal(true)}
                                 className="p-2 bg-[#336B55]/10 text-[#336B55] rounded-lg hover:bg-[#336B55]/20 transition-all btn-glow-green"
                                 title="Start New Chat"
                              >
                                 <Send size={16} />
                              </button>
                           </div>

                           <div className="p-3 shrink-0">
                              <div className="bg-input-bg rounded-xl flex items-center px-4 py-2 gap-3 border border-panel-border">
                                 <Search size={16} className="text-muted" />
                                 <input type="text" placeholder="Filter contacts" className="bg-transparent text-sm w-full outline-none text-foreground placeholder:text-muted" />
                              </div>
                           </div>

                           <div className="flex-1 overflow-y-auto overflow-x-hidden">
                              {sessions.length === 0 ? (
                                 <div className="flex flex-col items-center justify-center p-10 text-center space-y-4 opacity-40 h-full">
                                    <Smartphone size={32} className="text-muted" />
                                    <div className="text-sm font-bold uppercase tracking-widest text-muted">No active streams</div>
                                 </div>
                              ) : (
                                 sessions.map((s, i) => (
                                    <button
                                       key={i}
                                       onClick={() => {
                                          setSelSession(s.session_id);
                                          setActiveContactId(s.session_id);
                                       }}
                                       className={`w-full flex items-center gap-3 px-4 py-3 transition-all border-b border-panel-border/30 last:border-none ${activeContactId === s.session_id ? 'bg-[#336B55]/10 border-l-4 border-l-[#336B55]' : 'border-l-4 border-l-transparent hover:bg-muted/5'}`}
                                    >
                                       <div className="w-11 h-11 rounded-full bg-input-bg border border-panel-border flex items-center justify-center text-muted font-bold shrink-0">
                                          {s.session_id.slice(-2).toUpperCase()}
                                       </div>
                                       <div className="flex-1 text-left min-w-0">
                                          <div className="flex justify-between items-center mb-0.5">
                                             <span className="font-bold text-[13px] text-foreground truncate">+{s.session_id}</span>
                                             <span className="text-sm text-muted">
                                                {new Date(s.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                             </span>
                                          </div>
                                          <div className="flex items-center justify-between">
                                             <span className="text-sm text-muted truncate max-w-[120px]">{s.content || 'Start of conversion...'}</span>
                                             {s.bot_paused ? (
                                                <span className="text-xs font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">MANUAL</span>
                                             ) : (
                                                <span className="text-xs font-bold text-[#336B55] bg-[#336B55]/5 px-1.5 py-0.5 rounded border border-[#336B55]/20">BOT</span>
                                             )}
                                          </div>
                                       </div>
                                    </button>
                                 ))
                              )}
                           </div>
                        </div>

                        {/* Middle: Active Chat View */}
                        <div className="flex-1 flex flex-col bg-panel relative overflow-hidden">
                           {activeContactId ? (
                              <div className="flex flex-col h-full">
                                 {/* Chat Header */}
                                 <div className="bg-input-bg px-6 py-3 flex items-center justify-between shrink-0 shadow-sm border-b border-panel-border z-10">
                                    <div className="flex items-center gap-4">
                                       <div className="w-10 h-10 rounded-full bg-panel flex items-center justify-center text-[#336B55] border border-panel-border font-bold shadow-sm cursor-pointer" onClick={() => setShowInfoPanel(!showInfoPanel)}>
                                          {activeContactId.slice(-2).toUpperCase()}
                                       </div>
                                       <div className="cursor-pointer" onClick={() => setShowInfoPanel(!showInfoPanel)}>
                                          <div className="text-[15px] font-bold text-foreground leading-tight">+{activeContactId}</div>
                                          <div className="flex items-center gap-2">
                                             <div className={`w-2 h-2 rounded-full ${isBotOn ? 'bg-green-500' : 'bg-muted'}`}></div>
                                             <div className="text-sm font-bold text-muted uppercase tracking-tight">
                                                {sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'Paused AI - Manual Control' : 'AI Assistant Live Stream'}
                                             </div>
                                          </div>
                                       </div>
                                    </div>
                                    <div className="flex items-center gap-4">
                                       <button
                                          className={`flex items-center bg-panel border border-panel-border rounded-xl px-3 py-1.5 gap-3 shadow-sm cursor-pointer hover:bg-muted/5 hover:scale-105 transition-all ${sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'btn-glow-amber' : 'btn-glow-green'
                                             }`}
                                          onClick={() => handleToggleBotPause(activeContactId, !!sessions.find(s => s.session_id === activeContactId)?.bot_paused)}
                                       >
                                          <span className={`text-sm font-bold ${sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'text-amber-600' : 'text-[#336B55]'}`}>
                                             {togglingBot[activeContactId] ? 'SYNCING...' : sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'MANUAL MODE' : 'AI AUTO-REPLY'}
                                          </span>
                                          <div className={`w-8 h-4 rounded-full relative transition-colors ${sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'bg-amber-500' : 'bg-[#336B55]'}`}>
                                             <div className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'left-0.5' : 'right-0.5'}`}></div>
                                          </div>
                                       </button>
                                       <button onClick={() => setShowInfoPanel(!showInfoPanel)} className={`p-2 transition-colors ${showInfoPanel ? 'text-[#336B55]' : 'text-muted hover:text-foreground'}`}>
                                          <UserIcon size={20} />
                                       </button>
                                       <MoreVertical size={20} className="text-muted cursor-pointer" />
                                    </div>
                                 </div>

                                 {/* Messages List */}
                                 <div className="flex-1 overflow-y-auto p-6 space-y-4" ref={scrollRef}>
                                    {convos.filter(c => c.session_id === activeContactId).length === 0 ? (
                                       <div className="flex justify-center flex-col items-center py-20 opacity-30 italic">
                                          <MessageSquare size={40} className="mb-2" />
                                          <span className="text-sm">No message history found for this session</span>
                                       </div>
                                    ) : (
                                       convos.filter(c => c.session_id === activeContactId).sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()).map((m, i) => (
                                          <div key={i} className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}>
                                             <div className={`p-3.5 rounded-2xl text-[12px] font-medium max-w-[75%] shadow-sm relative ${m.role === 'user' ? 'bg-input-bg border border-panel-border text-foreground rounded-bl-sm' : 'bg-[#336B55] text-white rounded-br-sm'}`}>
                                                <div className="leading-relaxed break-words">
                                                   {m.content}
                                                </div>
                                                <div className="flex items-center justify-end gap-1.5 mt-1.5">
                                                   <span className="text-xs font-bold opacity-50 uppercase">
                                                      {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                   </span>
                                                   {m.role !== 'user' && (
                                                      <div className="flex -space-x-1">
                                                         <Check size={12} className={m.status === 'read' ? 'text-white' : 'text-white/60'} />
                                                         <Check size={12} className={m.status === 'read' ? 'text-white' : 'text-white/60'} />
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
                                                {Math.floor(recordingTime / 60)}:{(recordingTime % 60).toString().padStart(2, '0')}
                                             </span>
                                          </div>
                                          <div className="flex items-center gap-4">
                                             <button onClick={cancelRecording} className="text-gray-500 hover:text-red-600 hover:scale-110 transition-all btn-glow-red p-1 rounded-lg">
                                                <Trash size={20} />
                                             </button>
                                             <button onClick={stopRecordingAndSend} className="w-8 h-8 bg-green-500 text-white rounded-full flex items-center justify-center shadow-lg transform hover:scale-125 transition-all btn-glow-green">
                                                <Check size={16} />
                                             </button>
                                          </div>
                                       </div>
                                    ) : (
                                       <>
                                          <div className="flex items-center gap-3 text-gray-500">
                                             <Smile size={24} className="hover:text-gray-600 cursor-pointer" />
                                             <Attachment size={24} className="hover:text-gray-600 cursor-pointer rotate-45" />
                                          </div>
                                          <form onSubmit={handleSendManual} className="flex-1 flex items-center gap-3">
                                             <input
                                                ref={inputRef}
                                                type="text"
                                                value={inputText}
                                                onChange={(e) => setInputText(e.target.value)}
                                                placeholder="Type a manual message..."
                                                className="w-full bg-white rounded-xl px-5 py-2.5 text-[14px] outline-none shadow-sm focus:ring-1 focus:ring-[#336B55]/20 transition-all border border-transparent focus:border-[#336B55]/30"
                                             />
                                             {inputText.trim() ? (
                                                <button type="submit" className="w-[44px] h-[44px] bg-[#336B55] text-white rounded-full flex items-center justify-center shadow-md hover:scale-110 active:scale-95 transition-all btn-glow-green">
                                                   <SendIcon size={20} />
                                                </button>
                                             ) : (
                                                <button type="button" onClick={startRecording} className="w-[44px] h-[44px] bg-[#336B55] text-white rounded-full flex items-center justify-center shadow-md hover:scale-110 active:scale-95 transition-all btn-glow-green">
                                                   <Mic size={20} />
                                                </button>
                                             )}
                                          </form>
                                       </>
                                    )}
                                 </div>
                                 {micError && <div className="absolute bottom-20 left-1/2 -translate-x-1/2 bg-red-600 text-white text-sm px-4 py-1.5 rounded-full font-bold shadow-xl animate-bounce">{micError}</div>}
                              </div>
                           ) : (
                              <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-4 opacity-50 bg-[#efeae2] dark:bg-[#0b141a]">
                                 <MessageSquare size={48} className="text-muted" />
                                 <h3 className="text-[12px] font-bold text-muted uppercase tracking-widest">Select a Conversation</h3>
                              </div>
                           )}
                        </div>

                        {/* Right: Info / Lead Panel */}
                        {showInfoPanel && activeContactId && (
                           <div className="w-[300px] border-l border-gray-100 bg-gray-50/50 flex flex-col overflow-y-auto animate-in slide-in-from-right duration-300">
                              <div className="p-4 border-b border-gray-100 bg-white flex items-center justify-between shrink-0">
                                 <span className="text-xs font-bold text-gray-900">Contact Details</span>
                                 <button onClick={() => setShowInfoPanel(false)} className="text-gray-400 hover:text-gray-600">
                                    <X size={18} />
                                 </button>
                              </div>

                              <div className="p-6 flex flex-col items-center border-b border-gray-100 bg-white">
                                 <div className="w-24 h-24 rounded-full bg-[#336B55]/5 border border-[#336B55]/20 flex items-center justify-center text-[#336B55] font-bold text-2xl mb-4 shadow-sm">
                                    {activeContactId.slice(-2).toUpperCase()}
                                 </div>
                                 <h3 className="font-bold text-gray-900">+{activeContactId}</h3>
                                 <p className="text-sm font-bold text-green-600 uppercase tracking-widest mt-1">Lead Captured</p>
                              </div>

                              <div className="p-4 space-y-6">
                                 <div className="space-y-3">
                                    <div className="text-sm font-bold text-gray-600 uppercase tracking-widest">AI Conversation Discovery</div>
                                    <div className="p-4 bg-white rounded-xl border border-gray-100 shadow-sm">
                                       {loadingSummary[activeContactId] ? (
                                          <div className="flex items-center gap-2 text-sm text-gray-400">
                                             <RefreshCw size={12} className="animate-spin" /> Analyzing chat...
                                          </div>
                                       ) : summaries[activeContactId] ? (
                                          <p className="text-xs text-gray-700 leading-relaxed italic">&quot;{summaries[activeContactId]}&quot;</p>
                                       ) : (
                                          <button
                                             onClick={() => handleSummarize(activeContactId)}
                                             className="w-full py-2 bg-[#336B55]/5 text-[#336B55] text-sm font-bold rounded-lg border border-[#336B55]/20 hover:bg-[#336B55]/10 transition-all"
                                          >
                                             GENERATE AI PROFILE
                                          </button>
                                       )}
                                    </div>
                                 </div>

                                 <div className="space-y-3">
                                    <div className="text-sm font-bold text-gray-600 uppercase tracking-widest">Metadata</div>
                                    <div className="space-y-2">
                                       {[
                                          { label: 'Status', value: sessions.find(s => s.session_id === activeContactId)?.bot_paused ? 'Manual' : 'Automated', color: 'text-[#336B55]' },
                                          { label: 'Platform', value: 'WhatsApp API', color: 'text-gray-600' },
                                          { label: 'Language', value: 'English (Inferred)', color: 'text-gray-600' },
                                       ].map((item, i) => (
                                          <div key={i} className="flex justify-between items-center bg-white p-3 rounded-lg border border-gray-50">
                                             <span className="text-sm font-medium text-gray-500">{item.label}</span>
                                             <span className={`text-sm font-bold ${item.color}`}>{item.value}</span>
                                          </div>
                                       ))}
                                    </div>
                                 </div>

                                 <button className="w-full py-3 bg-gray-900 text-white text-sm font-bold uppercase tracking-widest rounded-xl shadow-lg hover:bg-black transition-all">
                                    Convert to Lead
                                 </button>
                              </div>
                           </div>
                        )}

                     </div>

                     {/* New Chat Modal */}
                     {showNewChatModal && (
                        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                           <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl transform animate-in slide-in-from-bottom-4 duration-300">
                              <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                                 <div>
                                    <h2 className="text-lg font-bold text-gray-900 tracking-tight">Launch New Conversation</h2>
                                    <p className="text-sm text-gray-600 font-bold uppercase tracking-widest mt-0.5">Direct Outbound Message</p>
                                 </div>
                                 <button onClick={() => setShowNewChatModal(false)} className="text-gray-500 hover:text-gray-700">
                                    <X size={20} />
                                 </button>
                              </div>
                              <form onSubmit={handleNewChat} className="p-6 space-y-5">
                                 <div className="space-y-1.5">
                                    <label className="text-sm font-bold text-gray-600 uppercase tracking-widest">Recipient Phone Number</label>
                                    <div className="relative">
                                       <Smartphone className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-600" size={16} />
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
                                    <label className="text-sm font-bold text-gray-600 uppercase tracking-widest">Initial Message Content</label>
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
                                    className="w-full py-3.5 bg-[#336B55] text-white font-bold rounded-xl text-sm hover:bg-[#275544] shadow-lg shadow-[#336B5520] flex items-center justify-center gap-2 transition-all active:scale-95"
                                 >
                                    {sendingNewChat ? <RefreshCw size={18} className="animate-spin" /> : <SendIcon size={18} />} START CHATTING
                                 </button>
                              </form>
                           </div>
                        </div>
                     )}
                  </div>
               </div>
            )}
                     {hubTab === 'leads' && (
                        <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-250px)] min-h-[500px] animate-in fade-in duration-300">
                           <div className="flex flex-col flex-1 h-full min-h-0">
                              <div className="p-4 border-b border-panel-border flex items-center justify-between shrink-0">
                                 <h3 className="font-bold text-foreground pl-2">Captured Leads</h3>
                                 <div className="flex items-center gap-3">
                                    <div className="relative">
                                       <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                                       <input
                                          type="text"
                                          value={leadSearch}
                                          onChange={(e) => setLeadSearch(e.target.value)}
                                          placeholder="Search leads..."
                                          className="w-[200px] bg-panel border border-panel-border text-foreground text-sm rounded-xl py-2 pl-9 pr-4 focus:outline-none focus:border-[#336B55] transition-colors"
                                       />
                                    </div>
                                    <button onClick={fetchLeads} className="w-[38px] h-[38px] flex items-center justify-center bg-panel border border-panel-border hover:bg-input-bg rounded-xl transition-colors text-foreground">
                                       <RefreshCw size={15} />
                                    </button>
                                    <button
                                       onClick={exportLeadsCSV}
                                       disabled={leads.length === 0}
                                       className="px-4 py-2 bg-[#336B55] hover:bg-[#275544] text-white flex items-center gap-2 rounded-xl text-sm font-bold shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                       <Download size={15} /> Export CSV
                                    </button>
                                 </div>
                              </div>

                              <div className="flex-1 overflow-hidden flex flex-col">
                                 {filteredLeads.length === 0 ? (
                                    <div className="flex-1 flex flex-col items-center justify-center text-center p-10 opacity-30">
                                       <Users size={48} className="mb-4" />
                                       <p className="text-sm font-bold uppercase tracking-widest">{leadSearch ? 'No matching leads found' : 'No leads captured yet'}</p>
                                    </div>
                                 ) : (
                                    <div className="flex-1 overflow-y-auto">
                                       <table className="w-full text-left border-collapse table-fixed">
                                          <thead className="sticky top-0 z-10 bg-input-bg shadow-sm">
                                             <tr className="border-b border-panel-border text-sm uppercase font-bold text-muted tracking-wider">
                                                <th className="px-5 py-4 font-medium w-[14%] min-w-[120px]">Name</th>
                                                <th className="px-5 py-4 font-medium w-[20%] min-w-[150px]">Email</th>
                                                <th className="px-5 py-4 font-medium w-[14%] min-w-[120px]">Phone</th>
                                                <th className="px-5 py-4 font-medium w-[16%] min-w-[130px]">Summary</th>
                                                <th className="px-5 py-4 font-medium w-[7%] min-w-[70px]">Score</th>
                                                <th className="px-5 py-4 font-medium w-[9%] min-w-[85px]">Category</th>
                                                <th className="px-5 py-4 font-medium w-[9%] min-w-[90px]">Channel</th>
                                                <th className="px-5 py-4 font-medium w-[8%] min-w-[85px]">Date</th>
                                                <th className="px-5 py-4 font-medium text-right w-[8%] min-w-[85px]">Session</th>
                                             </tr>
                                          </thead>
                                          <tbody className="divide-y divide-panel-border">
                                             {filteredLeads.map((l, i) => (
                                                <tr key={i} className="hover:bg-input-bg/30 transition-colors">
                                                   <td className="px-5 py-4 min-w-0">
                                                      <div className="flex items-center gap-3 min-w-0" title={l.name}>
                                                         <div className="w-8 h-8 rounded-full bg-[#075e54]/10 text-[#075e54] flex items-center justify-center shrink-0"><UserIcon size={14} /></div>
                                                         <span className="text-sm font-bold text-foreground truncate min-w-0">{l.name || 'ΓÇö'}</span>
                                                      </div>
                                                   </td>
                                                   <td className="px-5 py-4 min-w-0 text-sm">
                                                      <div className="flex items-center gap-2 text-foreground/80 min-w-0" title={l.email}>
                                                         <Mail size={13} className="text-muted shrink-0" />
                                                         <span className="truncate block min-w-0">{l.email || 'ΓÇö'}</span>
                                                      </div>
                                                   </td>
                                                   <td className="px-5 py-4 min-w-0 text-sm">
                                                      <div className="flex items-center gap-2 text-foreground/80 min-w-0" title={l.phone}>
                                                         <Phone size={13} className="text-muted shrink-0" />
                                                         <span className="truncate block min-w-0">{l.phone || 'ΓÇö'}</span>
                                                      </div>
                                                   </td>
                                                   <td className="px-5 py-4 min-w-0 text-sm">
                                                      <span className="truncate block max-w-[200px]" title={l.summary}>{l.summary || 'ΓÇö'}</span>
                                                   </td>
                                                   <td className="px-5 py-4">
                                                      <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                                                         (l.score >= 80) ? 'bg-red-500/10 text-red-500 border border-red-500/20' :
                                                         (l.score >= 50) ? 'bg-amber-500/10 text-amber-500 border border-amber-500/20' :
                                                         (l.score > 0) ? 'bg-indigo-500/10 text-indigo-500 border border-indigo-500/20' :
                                                         'bg-zinc-500/10 text-zinc-500 border border-zinc-500/20'
                                                      }`}>
                                                         {l.score !== undefined && l.score !== null ? l.score : 'ΓÇö'}
                                                      </span>
                                                   </td>
                                                   <td className="px-5 py-4">
                                                      {(() => {
                                                         const cat = String(l.category || '').toLowerCase();
                                                         if (cat === 'hot') {
                                                            return <span className="text-[10px] font-extrabold uppercase tracking-wider bg-red-500/10 text-red-500 px-2 py-0.5 rounded border border-red-500/20">HOT</span>;
                                                         } else if (cat === 'warm') {
                                                            return <span className="text-[10px] font-extrabold uppercase tracking-wider bg-amber-500/10 text-amber-500 px-2 py-0.5 rounded border border-amber-500/20">WARM</span>;
                                                         } else if (cat === 'cold') {
                                                            return <span className="text-[10px] font-extrabold uppercase tracking-wider bg-blue-500/10 text-[#3b82f6] px-2 py-0.5 rounded border border-blue-500/20">COLD</span>;
                                                         } else if (cat === 'not_qualified') {
                                                            return <span className="text-[10px] font-extrabold uppercase tracking-wider bg-zinc-500/10 text-zinc-400 px-2 py-0.5 rounded border border-zinc-500/20">UNQUALIFIED</span>;
                                                         } else {
                                                            return <span className="text-xs text-muted/60">ΓÇö</span>;
                                                         }
                                                      })()}
                                                   </td>
                                                   <td className="px-5 py-4">
                                                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border bg-[#075e54]/10 text-[#075e54] border-[#075e54]/20">
                                                         <MessageCircle size={10} />
                                                         WHATSAPP
                                                      </div>
                                                   </td>
                                                   <td className="px-5 py-4 text-xs font-semibold text-muted">{fmtDate(l.created_at)}</td>
                                                   <td className="px-5 py-4 text-right">
                                                      <button 
                                                         onClick={() => {
                                                            setHubTab('chats');
                                                            setSelSession(l.session_id);
                                                         }} 
                                                         className="px-3 py-1 bg-[#336B55]/10 text-[#336B55] hover:bg-[#336B55]/20 transition-all font-bold text-sm rounded flex items-center gap-1.5 ml-auto"
                                                      >
                                                         <MessageSquare size={10} /> GO TO CHAT
                                                      </button>
                                                   </td>
                                                </tr>
                                             ))}
                                          </tbody>
                                       </table>
                                    </div>
                                 )}
                              </div>
                           </div>
                        </div>
                     )}

                     {hubTab === 'meetings' && (
                        <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-250px)] min-h-[500px] animate-in fade-in duration-300">
                           <div className="flex-1 flex flex-col overflow-hidden w-full p-6">
                              {!isCalendarConnected ? (
                                 <div className="flex flex-col items-center justify-center text-center border border-panel-border bg-input-bg rounded-2xl shadow-sm h-full w-full">
                                    <Calendar size={36} className="text-muted mb-4" />
                                    <h3 className="text-xl font-bold text-foreground mb-3">Calendar Disconnected</h3>
                                    <p className="text-sm text-muted max-w-sm mx-auto mb-6 leading-relaxed">Connect your Google Calendar in the Integrations tab to automatically sync and display your live upcoming appointments here.</p>
                                    <a href="/dashboard/integrations" className="px-6 py-2 bg-foreground text-panel font-bold tracking-tight rounded-xl flex items-center gap-2">
                                       <RefreshCw size={14} /> Go to Integrations
                                    </a>
                                 </div>
                              ) : (
                                 <div className="w-full flex-1 flex flex-col h-full overflow-hidden">
                                    <div className="flex items-center justify-between mb-6 shrink-0">
                                       <div>
                                          <h3 className="text-xl font-bold text-foreground tracking-tight flex items-center gap-2">
                                             <Calendar size={20} className="text-[#336B55]" /> Upcoming Schedule
                                          </h3>
                                          <p className="text-sm text-muted font-medium mt-1">Live data synced from your primary Google Calendar.</p>
                                       </div>
                                       <button onClick={fetchMeetings} className="p-2.5 bg-input-bg border border-panel-border rounded-xl text-muted hover:text-[#336B55] hover:border-[#336B5530] transition-all shadow-sm">
                                          <RefreshCw size={16} className={fetchingMeetings ? "animate-spin text-[#336B55]" : ""} />
                                       </button>
                                    </div>

                                    {fetchingMeetings && meetings.length === 0 ? (
                                       <div className="flex flex-col items-center justify-center flex-1 space-y-4">
                                          <RefreshCw size={24} className="animate-spin text-muted/50" />
                                          <div className="text-xs font-bold text-muted uppercase tracking-widest">Syncing Calendar...</div>
                                       </div>
                                    ) : meetings.filter(m => !!m.session_id).length === 0 ? (
                                       <div className="flex flex-col items-center justify-center flex-1 text-center border border-dashed border-panel-border rounded-2xl bg-input-bg">
                                          <CheckCircle size={28} className="text-muted mb-4" />
                                          <h4 className="text-lg font-bold text-foreground">You&apos;re all caught up</h4>
                                          <p className="text-sm text-muted">No upcoming meetings scheduled by your assistant right now.</p>
                                       </div>
                                    ) : (
                                       <div className="flex-1 border border-panel-border rounded-xl flex flex-col overflow-hidden bg-input-bg">
                                          <div className="flex-1 overflow-y-auto">
                                             <table className="w-full text-left border-collapse">
                                                <thead className="sticky top-0 z-10 bg-panel">
                                                   <tr className="border-b border-panel-border text-sm uppercase font-bold text-muted tracking-wider">
                                                      <th className="px-5 py-4 font-medium">Event</th>
                                                      <th className="px-5 py-4 font-medium">Message Context</th>
                                                      <th className="px-5 py-4 font-medium text-right">Schedule</th>
                                                      <th className="px-5 py-4 font-medium text-right">Session</th>
                                                   </tr>
                                                </thead>
                                                <tbody className="divide-y divide-panel-border">
                                                   {meetings.filter(m => !!m.session_id).map((m, idx) => {
                                                      const st = m.start_time ? new Date(m.start_time) : null;
                                                      const et = m.end_time ? new Date(m.end_time) : null;
                                                      return (
                                                         <tr key={m.id || idx} className="hover:bg-panel transition-colors">
                                                            <td className="px-5 py-4">
                                                               <span className="text-sm font-bold text-foreground block">{m.title}</span>
                                                            </td>
                                                            <td className="px-5 py-4 max-w-[200px] truncate">
                                                               <span className="text-sm text-foreground/80">{m.description || 'ΓÇö'}</span>
                                                            </td>
                                                            <td className="px-5 py-4 text-right">
                                                               <div className="flex flex-col items-end gap-1">
                                                                  <span className="text-xs font-semibold text-foreground">{st ? st.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : 'ΓÇö'}</span>
                                                                  <span className="text-sm font-bold text-muted bg-panel border border-panel-border px-2 py-0.5 rounded-full">{st && et ? `${st.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} - ${et.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : "All Day"}</span>
                                                               </div>
                                                            </td>
                                                            <td className="px-5 py-4 text-right">
                                                               <button 
                                                                  onClick={() => {
                                                                     setHubTab('chats');
                                                                     setSelSession(m.session_id);
                                                                  }} 
                                                                  className="px-3 py-1 bg-[#336B55]/10 hover:bg-[#336B55]/20 transition-all font-bold text-sm text-[#336B55] rounded-xl flex items-center gap-1.5 ml-auto"
                                                               >
                                                                  <MessageSquare size={10} /> GO TO CHAT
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

                     {hubTab === 'settings' && (
                        <div className="bg-panel rounded-2xl shadow-sm border border-panel-border overflow-hidden flex flex-col h-[calc(100vh-250px)] min-h-[500px] animate-in fade-in duration-300">
                           <div className="flex-1 flex overflow-hidden">
                              <div className="w-64 border-r border-panel-border bg-input-bg p-4 flex flex-col gap-2 shrink-0 overflow-y-auto">
                                 {[
                                    { id: 'credits', title: 'Plan & Usage', icon: Zap },
                                    { id: 'persona', title: 'AI Persona', icon: Bot },
                                    { id: 'messaging', title: 'Automated Messaging', icon: Smartphone },
                                    { id: 'connection', title: 'Meta Connection', icon: Key },
                                 ].map(item => (
                                    <button 
                                       key={item.id} 
                                       onClick={() => setActiveSettingTab(item.id as any)} 
                                       className={`p-3 rounded-xl flex items-center gap-3 text-left transition-all font-bold text-xs ${activeSettingTab === item.id ? 'bg-[#336B55]/10 text-[#336B55] shadow-sm' : 'text-muted hover:bg-panel hover:text-foreground'}`}
                                    >
                                       <item.icon size={16} /> {item.title}
                                    </button>
                                 ))}
                              </div>
                              <div className="flex-1 overflow-y-auto p-8">
                                 
                                 {(activeSettingTab === 'credits' || activeSettingTab === 'menu') && (
                                    <div className="max-w-2xl">
                                       <CreditManager 
                                          feature={{ id: 'whatsapp_bot', name: 'WhatsApp Agent', allocated_credits: allocatedCredits }}
                                          mainBalance={mainBalance}
                                          onSuccess={refreshBalances}
                                       />
                                    </div>
                                 )}

                                 {activeSettingTab === 'persona' && (
                                    <div className="max-w-2xl space-y-6">
                                       <h3 className="text-xl font-bold text-foreground mb-4">AI Persona configuration</h3>
                                       <div className="grid grid-cols-2 gap-4">
                                          <div className="space-y-1.5">
                                             <label className="text-sm font-bold text-muted uppercase tracking-widest">Bot Name</label>
                                             <input value={cfg.bot_name} onChange={e => setCfg({...cfg, bot_name: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-sm text-foreground outline-none focus:border-[#336B55]" />
                                          </div>
                                          <div className="space-y-1.5">
                                             <label className="text-sm font-bold text-muted uppercase tracking-widest">Tone</label>
                                             <select value={cfg.tone} onChange={e => setCfg({...cfg, tone: e.target.value})} className="w-full px-4 py-2.5 bg-input-bg border border-panel-border rounded-xl text-sm text-foreground outline-none focus:border-[#336B55]">
                                                {['Professional','Friendly','Casual'].map(t => <option key={t} value={t}>{t}</option>)}
                                             </select>
                                          </div>
                                       </div>
                                       <div className="space-y-1.5">
                                          <label className="text-sm font-bold text-muted uppercase tracking-widest">Profile / Instructions</label>
                                          <textarea value={cfg.persona} onChange={e => setCfg({...cfg, persona: e.target.value})} className="w-full p-4 bg-input-bg border border-panel-border rounded-2xl text-sm text-foreground min-h-[150px] outline-none focus:border-[#336B55] placeholder:text-gray-500" placeholder="Define the AI assistant logic on WhatsApp..." />
                                       </div>
                                       <button onClick={handleSaveConfig} className="py-3 px-6 bg-gradient-to-r from-[#336B55] to-[#275544] text-white font-bold rounded-xl text-sm hover:from-[#275544] hover:to-[#1D4033] shadow-lg shadow-[#336B55]/20 flex items-center justify-center gap-2 transition-all">
                                          {isSavingCfg ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />} SAVE CHANGES
                                       </button>
                                    </div>
                                 )}

                                 {activeSettingTab === 'messaging' && (
                                    <div className="max-w-2xl space-y-6">
                                       <h3 className="text-xl font-bold text-foreground mb-4">Automated Messaging</h3>
                                       <div className="space-y-2">
                                          <label className="text-sm font-bold text-muted uppercase tracking-widest">Fallback Message</label>
                                          <textarea value={cfg.fallback_message} onChange={e => setCfg({...cfg, fallback_message: e.target.value})} className="w-full p-4 bg-input-bg border border-panel-border rounded-2xl text-xs text-foreground min-h-[100px] outline-none focus:border-[#336B55] placeholder:text-gray-500" placeholder="Message when bot doesn't understand..." />
                                       </div>
                                       <button onClick={handleSaveConfig} className="py-3 px-6 bg-gradient-to-r from-[#336B55] to-[#275544] text-white font-bold rounded-xl text-sm hover:from-[#275544] hover:to-[#1D4033] shadow-lg shadow-[#336B55]/20 flex items-center justify-center gap-2 transition-all">
                                          {isSavingCfg ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />} SAVE CHANGES
                                       </button>
                                    </div>
                                 )}

                                 {activeSettingTab === 'connection' && (
                                    <div className="max-w-3xl space-y-8">
                                       <div className="flex items-center gap-4 mb-4">
                                          <div className="w-12 h-12 bg-[#336B55]/10 text-[#336B55] rounded-2xl flex items-center justify-center border border-[#336B55]/20">
                                             <Key size={24} />
                                          </div>
                                          <div>
                                             <h3 className="text-xl font-bold text-foreground tracking-tight">Cloud API Connection</h3>
                                             <p className="text-sm text-muted font-medium">Connect your Business Account to start messaging.</p>
                                          </div>
                                       </div>

                                       <div className="flex flex-col items-center justify-center p-10 border-2 border-dashed border-panel-border rounded-3xl bg-input-bg space-y-6">
                                          <ConnectWhatsAppButton tenantId={tenantId} />
                                          <p className="text-sm text-muted font-bold uppercase tracking-[0.2em]">or manage existing credentials manually</p>
                                       </div>

                                       {waConnected && (
                                          <div className="flex items-center gap-3 p-4 bg-green-500/10 border border-green-500/20 rounded-2xl">
                                             <div className="w-2 h-2 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]"></div>
                                             <div className="text-xs font-semibold text-green-700 dark:text-green-400">
                                                Connected as <span className="font-bold">{waPhone}</span> ΓÇö fields auto-filled from Integrations
                                             </div>
                                          </div>
                                       )}
                                       
                                       <div className="grid grid-cols-2 gap-6">
                                          <div className="space-y-2">
                                             <label className="text-sm font-bold text-muted uppercase tracking-widest px-1">Phone Number ID</label>
                                             <input 
                                                value={credentials.phone_number_id} 
                                                onChange={e => setCredentials({...credentials, phone_number_id: e.target.value})} 
                                                className="w-full px-5 py-3 bg-input-bg border border-panel-border rounded-2xl text-xs text-foreground outline-none focus:ring-2 focus:ring-[#336B55]/20 transition-all font-medium" 
                                             />
                                          </div>
                                          <div className="space-y-2">
                                             <label className="text-sm font-bold text-muted uppercase tracking-widest px-1">WABA ID</label>
                                             <input 
                                                value={credentials.waba_id} 
                                                onChange={e => setCredentials({...credentials, waba_id: e.target.value})} 
                                                className="w-full px-5 py-3 bg-input-bg border border-panel-border rounded-2xl text-xs text-foreground outline-none focus:ring-2 focus:ring-[#336B55]/20 transition-all font-medium" 
                                             />
                                          </div>
                                       </div>

                                       <div className="space-y-2">
                                          <label className="text-sm font-bold text-muted uppercase tracking-widest px-1">Permanent Access Token</label>
                                          <input 
                                             type="password"
                                             value={credentials.token} 
                                             onChange={e => setCredentials({...credentials, token: e.target.value})} 
                                             className="w-full px-5 py-3 bg-input-bg border border-panel-border rounded-2xl text-xs text-foreground outline-none focus:ring-2 focus:ring-blue-100 transition-all font-medium" 
                                          />
                                       </div>

                                       <button 
                                          onClick={handleSaveCredentials} 
                                          disabled={isSavingCreds}
                                          className="py-4 px-8 bg-gray-900 text-white font-bold rounded-xl text-xs tracking-[0.2em] uppercase hover:bg-black transition-all shadow-lg active:scale-95 flex items-center justify-center gap-2"
                                       >
                                          {isSavingCreds ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />} Save Connection
                                       </button>
                                    </div>
                                 )}
                              </div>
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
                  <h2 className="text-3xl font-bold text-foreground mb-3 tracking-tight">System is Resting</h2>
                  <p className="text-muted max-w-sm mx-auto mb-10 text-sm leading-relaxed">
                     The WhatsApp AI assistant is currently dormant. You can wake it up instantly using the toggle above or the button below.
                  </p>
                  <button onClick={() => { setIsBotOn(true); onToggleBot?.(true); }} className="px-10 py-3 bg-[#336B55] hover:bg-[#275544] text-white font-bold tracking-tight rounded-2xl transition-all shadow-xl shadow-[#336B5530] scale-105 active:scale-100">
                     Wake Up Assistant
                  </button>
               </div>
            )}

         </div>
      </div>
   );
}
