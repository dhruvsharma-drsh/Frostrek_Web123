'use client';

import { Suspense, useEffect, useState, useCallback, useId, useRef } from 'react';
import {
  Settings, Bell, BellOff, Volume2, VolumeX, Clock, Zap,
  ChevronRight, Shield, Monitor, Moon, Sun, Check, Sparkles,
  RefreshCw, MousePointer2, Keyboard, AudioWaveform, Activity,
  SlidersHorizontal, Play
} from 'lucide-react';
import { DashboardShell, useAuth, LoadingScreen, API, adminHeaders } from '../_shared';
import axios from 'axios';
import { useTheme } from 'next-themes';
import { motion, AnimatePresence, useAnimation } from 'framer-motion';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';

// ─── Theme & Constants ───────────────────────────────────────────────────────
const T = {
  card: 'var(--lt-card)',
  surface: 'var(--lt-surface)',
  border: 'var(--lt-border)',
  divider: 'var(--lt-divider)',
  primary: 'var(--lt-primary)',
  primaryHover: 'var(--lt-primary-hover)',
  sage: 'var(--lt-sage)',
  lightSage: 'var(--lt-light-sage)',
  gold: 'var(--lt-gold)',
  text: 'var(--foreground)',
  textSec: 'var(--lt-text-secondary)',
  textMuted: 'var(--lt-text-muted)',
  success: 'var(--lt-success)',
  warning: 'var(--lt-warning)',
  error: 'var(--lt-error)',
};

// ─── Types & Storage ────────────────────────────────────────────────────────
export interface NotificationPreferences {
  soundEnabled: boolean;
  volume: number;
  alertOnNewSession: boolean;
  alertOnHandoff: boolean;
  alertOnEveryMessage: boolean;
  throttleCooldownMs: number;
  snoozedUntil: number | null;
}

const DEFAULT_PREFS: NotificationPreferences = {
  soundEnabled: true,
  volume: 60,
  alertOnNewSession: true,
  alertOnHandoff: true,
  alertOnEveryMessage: false,
  throttleCooldownMs: 30000,
  snoozedUntil: null,
};

const STORAGE_KEY = 'frosty_notification_prefs';

function loadNotificationPrefs(): NotificationPreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
  } catch { return DEFAULT_PREFS; }
}

function saveNotificationPrefs(prefs: NotificationPreferences): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}

// ─── Custom UI Components ───────────────────────────────────────────────────

const SpringToggle = ({ checked, onChange, activeColor = T.primary }: { checked: boolean, onChange: () => void, activeColor?: string }) => (
  <motion.button
    type="button"
    onClick={onChange}
    className="relative flex items-center p-1 rounded-full cursor-pointer outline-none border-none"
    style={{
      width: 54, height: 32,
      background: checked ? activeColor : 'rgba(0,0,0,0.06)',
      boxShadow: checked ? `inset 0 2px 4px rgba(0,0,0,0.1), 0 4px 12px ${activeColor}40` : 'inset 0 2px 6px rgba(0,0,0,0.08)'
    }}
    animate={{ background: checked ? activeColor : 'rgba(0,0,0,0.06)' }}
    transition={{ duration: 0.3 }}
  >
    <motion.div
      layout
      transition={{ type: "spring", stiffness: 600, damping: 30 }}
      className="w-6 h-6 bg-white rounded-full flex items-center justify-center"
      style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.15)' }}
      animate={{ x: checked ? 22 : 0 }}
    >
      {checked ? <Check size={12} color={activeColor} /> : <div className="w-1.5 h-1.5 rounded-full bg-black/20" />}
    </motion.div>
  </motion.button>
);

const RadialVolumeDial = ({ value, onChange, color }: { value: number, onChange: (v: number) => void, color: string }) => {
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (value / 100) * circumference;

  const dialRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const lastValue = useRef(value);
  const [isDragging, setIsDragging] = useState(false);

  // Sync ref with prop on external changes
  useEffect(() => {
    if (!isDraggingRef.current) {
      lastValue.current = value;
    }
  }, [value]);

  const handleMove = useCallback((clientX: number, clientY: number) => {
    if (!dialRef.current) return;
    const rect = dialRef.current.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const dx = clientX - centerX;
    const dy = clientY - centerY;
    let angle = Math.atan2(dy, dx) + Math.PI / 2;
    if (angle < 0) angle += 2 * Math.PI;

    let newValue = Math.round((angle / (2 * Math.PI)) * 100);
    if (newValue > 100) newValue = 100;
    if (newValue < 0) newValue = 0;

    // Prevent jumping across the 0/100 boundary
    if (Math.abs(newValue - lastValue.current) > 50) {
      return;
    }

    lastValue.current = newValue;
    onChange(newValue);
  }, [onChange]);

  const handlePointerDown = (e: React.PointerEvent) => {
    isDraggingRef.current = true;
    setIsDragging(true);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    handleMove(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current) return;
    handleMove(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    isDraggingRef.current = false;
    setIsDragging(false);
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  };

  const rotation = (value / 100) * 360;
  const animTransition = isDragging ? { type: "tween" as const, duration: 0 } : { type: "spring" as const, stiffness: 200, damping: 25 };

  return (
    <div
      ref={dialRef}
      className="relative flex items-center justify-center cursor-pointer rounded-full group"
      style={{ width: 140, height: 140, touchAction: 'none' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div className="absolute inset-2 rounded-full shadow-inner transition-colors group-hover:bg-black/5" style={{ background: 'rgba(0,0,0,0.02)' }} />
      {/* Background track */}
      <svg className="absolute inset-0 w-full h-full transform -rotate-90 pointer-events-none" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(0,0,0,0.04)" strokeWidth="8" />
        <motion.circle
          cx="60" cy="60" r={radius} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round"
          strokeDasharray={circumference}
          animate={{ strokeDashoffset }}
          transition={animTransition}
          style={{ filter: `drop-shadow(0 0 8px ${color}70)` }}
        />
      </svg>
      {/* Knob Indicator */}
      <motion.div
        className="absolute inset-0 pointer-events-none"
        animate={{ rotate: rotation }}
        transition={animTransition}
      >
        <div className="absolute top-0 left-1/2 -ml-2.5 w-5 h-5 bg-white rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.2)] flex items-center justify-center" style={{ border: `2px solid ${color}`, transform: 'translateY(-2px)' }}>
          <div className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />
        </div>
      </motion.div>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span style={{ fontSize: 36, fontWeight: 700, color: T.text, lineHeight: 1 }}>{value}</span>
        <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: 2, color: T.textMuted, marginTop: 4 }}>Vol</span>
      </div>
    </div>
  );
};

// ─── Main Content ───────────────────────────────────────────────────────────
function SettingsContent() {
  const { tenant, loading, logout } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_PREFS);
  const [testPlaying, setTestPlaying] = useState(false);
  const [aiConfig, setAiConfig] = useState<{ enabled: boolean, credits_allocated: number, credits_per_call: number, unallocated_credits: number } | null>(null);
  const [allocationInput, setAllocationInput] = useState('');
  const [allocating, setAllocating] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [handoffEnabled, setHandoffEnabled] = useState(false);
  const [togglingHandoff, setTogglingHandoff] = useState(false);
  const waveControls = useAnimation();

  const loadHandoffState = useCallback(async () => {
    try {
      const res = await axios.get(`${API}/api/tenant/features`, { headers: adminHeaders() });
      const features = res.data?.features || [];
      const row = features.find((f: any) => f.feature === 'human_handoff');
      setHandoffEnabled(Boolean(row?.is_enabled));
    } catch (err) {
      console.error('Failed to load human handoff state', err);
    }
  }, []);

  useEffect(() => {
    setPrefs(loadNotificationPrefs());
    axios.get(`${API}/api/tenant/ai-insights/config`, { headers: adminHeaders() })
      .then(res => setAiConfig(res.data))
      .catch(console.error);
    void loadHandoffState();
  }, [loadHandoffState]);

  const handleToggleHandoff = async () => {
    if (togglingHandoff) return;
    setTogglingHandoff(true);
    try {
      const next = !handoffEnabled;
      const res = await axios.post(
        `${API}/api/tenant/features/human_handoff/toggle`,
        { enabled: next },
        { headers: adminHeaders() },
      );
      if (!res.data?.success) {
        throw new Error(res.data?.error || 'Failed to toggle Human Handoff');
      }
      setHandoffEnabled(Boolean(res.data.enabled));
      await loadHandoffState();
    } catch (err: any) {
      alert(err.response?.data?.error || err.message || "Failed to toggle Human Handoff");
      await loadHandoffState();
    } finally {
      setTogglingHandoff(false);
    }
  };

  const handleToggleAi = async () => {
    if (!aiConfig || toggling) return;
    if (aiConfig.credits_allocated <= 0 && !aiConfig.enabled) {
      alert("Allocate credits below to enable this feature");
      return;
    }
    setToggling(true);
    try {
      await axios.post(`${API}/api/tenant/ai-insights/toggle`, { enabled: !aiConfig.enabled }, { headers: adminHeaders() });
      setAiConfig({ ...aiConfig, enabled: !aiConfig.enabled });
    } catch (err: any) {
      alert(err.response?.data?.detail || "Failed to toggle");
    } finally {
      setToggling(false);
    }
  };

  const handleAllocate = async () => {
    const amount = parseInt(allocationInput);
    if (!aiConfig || isNaN(amount) || amount <= 0) return;

    setAllocating(true);
    try {
      await axios.post(`${API}/api/tenant/ai-insights/allocate`, { credits: amount }, { headers: adminHeaders() });
      setAiConfig({
        ...aiConfig,
        credits_allocated: aiConfig.credits_allocated + amount,
        unallocated_credits: aiConfig.unallocated_credits - amount
      });
      setAllocationInput('');
    } catch (err: any) {
      alert(err.response?.data?.detail || "Allocation failed");
    } finally {
      setAllocating(false);
    }
  };

  const updatePref = useCallback(<K extends keyof NotificationPreferences>(key: K, value: NotificationPreferences[K]) => {
    setPrefs(p => {
      const n = { ...p, [key]: value };
      saveNotificationPrefs(n);
      return n;
    });
  }, []);

  const playTestSound = useCallback(() => {
    if (typeof window === 'undefined') return;
    setTestPlaying(true);
    waveControls.start({ scaleY: [0.2, 1, 0.4, 0.8, 0.2], transition: { duration: 0.6, repeat: 1, ease: "easeInOut" } });

    try {
      const Ctx = (window.AudioContext || (window as any).webkitAudioContext);
      if (!Ctx) return;
      const ctx = new Ctx();
      const vol = prefs.volume / 100;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(800, ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(vol * 0.2, ctx.currentTime + 0.05);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch { }

    setTimeout(() => setTestPlaying(false), 800);
  }, [prefs.volume, waveControls]);

  if (loading) return <DashboardShell tenant={null} onLogout={logout}><LoadingScreen /></DashboardShell>;

  const isSnoozed = prefs.snoozedUntil !== null && prefs.snoozedUntil > Date.now();

  return (
    <DashboardShell 
      tenant={tenant} 
      onLogout={logout}
      title="Ecosystem Settings"
      subtitle="Refine the sensory experience of your dashboard."
      headerActions={
        <div className="px-4 py-1.5 rounded-full border flex items-center gap-2 bg-white/40 backdrop-blur-md" style={{ borderColor: T.border }}>
          <Monitor size={14} color={T.primary} />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground)]">Local Device</span>
        </div>
      }
    >
      <style>{`
        .awwwards-fade { animation: fadeUp 0.8s cubic-bezier(0.16, 1, 0.3, 1) both; }
        .d-1 { animation-delay: 0.1s; } .d-2 { animation-delay: 0.2s; } .d-3 { animation-delay: 0.3s; }
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(30px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>

      <div className="relative w-full max-w-[1100px] mx-auto pb-32 pt-8 px-4 md:px-8">

        <div className="flex flex-col gap-12 relative z-10">

          {/* ─── 1. AUDIO SENSORY ─────────────────────────────────────────────────── */}
          <section className="awwwards-fade d-1">
            <div className="flex items-end justify-between mb-8 pb-4 border-b" style={{ borderColor: T.divider }}>
              <h2 className="text-2xl font-bold text-[var(--foreground)] m-0">Sensory & Audio</h2>
              <SpringToggle checked={prefs.soundEnabled} onChange={() => updatePref('soundEnabled', !prefs.soundEnabled)} activeColor={T.sage} />
            </div>

            <motion.div
              animate={{ opacity: prefs.soundEnabled ? 1 : 0.4, filter: prefs.soundEnabled ? 'grayscale(0%)' : 'grayscale(100%)' }}
              className="grid grid-cols-1 md:grid-cols-12 gap-8 pointer-events-auto"
              style={{ pointerEvents: prefs.soundEnabled ? 'auto' : 'none' }}
            >
              {/* Volume Dial */}
              <div className="col-span-1 md:col-span-5 rounded-[32px] p-8 flex flex-col items-center justify-center bg-white border relative overflow-hidden group" style={{ borderColor: T.border, boxShadow: 'var(--lt-shadow)' }}>
                <div className="absolute top-6 left-6 flex items-center gap-2 opacity-50">
                  <SlidersHorizontal size={16} /> <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>Output</span>
                </div>

                <RadialVolumeDial value={prefs.volume} onChange={v => updatePref('volume', v)} color={T.primary} />

                <button onClick={playTestSound} className="mt-8 px-6 py-3 rounded-full flex items-center gap-3 border transition-all duration-300 hover:-translate-y-1 hover:shadow-xl group-hover:border-transparent"
                  style={{ background: testPlaying ? T.primary : 'transparent', color: testPlaying ? '#fff' : T.primary, borderColor: T.primary }}>
                  {testPlaying ? <Activity size={16} className="animate-pulse" /> : <Play size={16} />}
                  <span style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>{testPlaying ? 'Testing...' : 'Test Resonance'}</span>
                </button>
              </div>

              {/* Triggers */}
              <div className="col-span-1 md:col-span-7 flex flex-col gap-4">
                {[
                  { key: 'alertOnNewSession' as const, label: 'Arrivals', desc: 'Chime on new visitor connections.', icon: Zap },
                  { key: 'alertOnHandoff' as const, label: 'Interventions', desc: 'Alert when human handoff is requested.', icon: Shield },
                  { key: 'alertOnEveryMessage' as const, label: 'Pulse', desc: 'A subtle tick for every incoming message.', icon: Activity },
                ].map((item, i) => {
                  const active = prefs[item.key];
                  const Icon = item.icon;
                  return (
                    <motion.div key={item.key} whileHover={{ scale: 1.01 }} className="flex items-center justify-between p-6 rounded-[24px] border bg-white transition-colors"
                      style={{ borderColor: active ? `${T.primary}40` : T.border, background: active ? `${T.primary}08` : '#fff' }}>
                      <div className="flex items-center gap-5">
                        <div className="w-12 h-12 rounded-full flex items-center justify-center transition-colors" style={{ background: active ? T.primary : 'rgba(0,0,0,0.04)', color: active ? '#fff' : T.textMuted }}>
                          <Icon size={18} />
                        </div>
                        <div>
                          <div style={{ fontSize: 20, fontWeight: 600, color: T.text }}>{item.label}</div>
                          <div style={{ fontSize: 13, color: T.textMuted, marginTop: 2 }}>{item.desc}</div>
                        </div>
                      </div>
                      <SpringToggle checked={active} onChange={() => updatePref(item.key, !active)} activeColor={T.primary} />
                    </motion.div>
                  )
                })}
              </div>
            </motion.div>
          </section>

          {/* ─── 2 & 3. GRID (ZEN + AI) ──────────────────────────────────────────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 awwwards-fade d-2">

            {/* ZEN MODE */}
            <section className="flex flex-col h-full">
              <div className="flex items-end justify-between mb-4 pb-3 border-b" style={{ borderColor: T.divider }}>
                <h2 style={{ fontSize: 24, color: T.text, margin: 0 }}>Focus & Zen</h2>
              </div>

              <div className="relative rounded-[24px] overflow-hidden border p-6 transition-all duration-700 h-full flex flex-col gap-5 bg-white"
                style={{
                  borderColor: isSnoozed ? 'transparent' : T.border,
                  background: isSnoozed ? 'linear-gradient(to right, #1E293B, #0F172A)' : '#fff',
                  boxShadow: isSnoozed ? '0 20px 40px rgba(0,0,0,0.3)' : 'var(--lt-shadow)',
                  color: isSnoozed ? '#F1F5F9' : T.text
                }}
              >
                <div className="flex items-center gap-5">
                  <motion.div animate={{ rotate: isSnoozed ? [0, -5, 5, 0] : 0 }} transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
                    className="w-14 h-14 rounded-full flex items-center justify-center shrink-0"
                    style={{ background: isSnoozed ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)' }}>
                    {isSnoozed ? <Moon size={24} color="#fff" /> : <BellOff size={24} color={T.textMuted} />}
                  </motion.div>
                  <div>
                    <h3 style={{ fontSize: 26, margin: 0, fontWeight: 600, lineHeight: 1.1 }}>
                      {isSnoozed ? 'Deep Focus Active' : 'Silence Disturbances'}
                    </h3>
                    <p style={{ fontSize: 13, color: isSnoozed ? 'rgba(255,255,255,0.6)' : T.textMuted, margin: '4px 0 0' }}>
                      {isSnoozed ? `Paused until ${new Date(prefs.snoozedUntil!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : 'Mute alerts for deep work.'}
                    </p>
                  </div>
                </div>

                {isSnoozed ? (
                  <button onClick={() => updatePref('snoozedUntil', null)}
                    className="w-full py-3 rounded-2xl bg-white text-slate-900 font-bold text-xs uppercase tracking-widest shadow-lg hover:bg-slate-50 transition-colors">
                    Resume Alerts
                  </button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { label: '15 Min', val: 15 * 60000 },
                      { label: '1 Hour', val: 3600000 },
                      { label: '4 Hours', val: 14400000 },
                      { label: 'Tomorrow', val: 86400000 },
                    ].map(opt => (
                      <button key={opt.val} onClick={() => updatePref('snoozedUntil', Date.now() + opt.val)}
                        className="py-2.5 px-2 rounded-xl border bg-white/60 hover:bg-white hover:shadow transition-all text-center cursor-pointer"
                        style={{ borderColor: T.border, color: T.text, fontSize: 12, fontWeight: 600 }}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 awwwards-fade d-3 mt-8">
            {/* HUMAN HANDOFF */}
            <section className="flex flex-col h-full">
              <div className="flex items-end justify-between mb-4 pb-3 border-b" style={{ borderColor: T.divider }}>
                <h2 style={{ fontSize: 24, color: T.text, margin: 0 }}>Human Handoff</h2>
                <SpringToggle checked={handoffEnabled} onChange={handleToggleHandoff} activeColor={T.primary} />
              </div>

              <div className="relative rounded-[24px] p-6 border bg-white flex flex-col h-full overflow-hidden transition-all duration-500 hover:shadow-xl group"
                style={{ borderColor: T.border, boxShadow: 'var(--lt-shadow)' }}>
                {/* Decorative ambient background */}
                <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full blur-3xl opacity-20 pointer-events-none transition-opacity duration-500 group-hover:opacity-30" style={{ background: T.primary }} />

                <div className="relative z-10">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full flex items-center justify-center bg-white shadow-sm" style={{ border: `1px solid ${T.primary}40` }}>
                        <Shield size={16} color={T.primary} />
                      </div>
                      <h3 style={{ fontSize: 26, fontWeight: 600, color: T.text, margin: 0, lineHeight: 1.1 }}>
                        Live Agent Transfer
                      </h3>
                    </div>
                  </div>
                  <p style={{ fontSize: 13, color: T.textMuted, margin: '8px 0 20px', lineHeight: 1.5, paddingRight: 40 }}>
                    When enabled, the bot will route visitors who ask for a real person to the Human Handoff queue, pausing the bot until you claim or resolve the chat.
                  </p>
                </div>
              </div>
            </section>

            {/* AI INFERENCE */}
            <section className="flex flex-col h-full">
              <div className="flex items-end justify-between mb-4 pb-3 border-b" style={{ borderColor: T.divider }}>
                <h2 style={{ fontSize: 24, color: T.text, margin: 0 }}>AI Inference</h2>
                <SpringToggle checked={!!aiConfig?.enabled} onChange={handleToggleAi} activeColor={T.primary} />
              </div>

              <div className="relative rounded-[24px] p-6 border bg-white flex flex-col h-full overflow-hidden transition-all duration-500 hover:shadow-xl group"
                style={{ borderColor: T.border, boxShadow: 'var(--lt-shadow)' }}>
                {/* Decorative ambient background */}
                <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full blur-3xl opacity-20 pointer-events-none transition-opacity duration-500 group-hover:opacity-30" style={{ background: T.primary }} />

                <div className="relative z-10">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full flex items-center justify-center bg-white shadow-sm" style={{ border: `1px solid ${T.primary}40` }}>
                        <Sparkles size={16} color={T.primary} />
                      </div>
                      <h3 style={{ fontSize: 26, fontWeight: 600, color: T.text, margin: 0, lineHeight: 1.1 }}>
                        Smart Insights
                      </h3>
                    </div>
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white shadow-sm transition-transform hover:scale-105 cursor-default" style={{ border: `1px solid ${T.primary}40` }}>
                      <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.5, color: T.primary, textTransform: 'uppercase' }}>Balance:</span>
                      <span style={{ fontSize: 16, fontWeight: 700, color: T.text, lineHeight: 1 }}>{aiConfig?.credits_allocated || 0}</span>
                    </div>
                  </div>
                  <p style={{ fontSize: 14, color: T.textMuted, margin: '12px 0 0', lineHeight: 1.5 }}>
                    Enable AI to process logs and extract actionable insights. Consumes <strong style={{ color: T.text, fontWeight: 600 }}>{aiConfig?.credits_per_call || 5} cr/call</strong>.
                  </p>
                </div>

                <div className="mt-auto pt-8 relative z-10">
                  <div className="w-full flex items-center p-1.5 rounded-xl border bg-white/80 backdrop-blur-sm transition-all focus-within:ring-2 focus-within:ring-[#336B55]/20 focus-within:bg-white shadow-sm hover:shadow" style={{ borderColor: T.border }}>
                    <div className="pl-3 pr-2 flex items-center justify-center opacity-40">
                      <Zap size={14} color={T.text} />
                    </div>
                    <input type="number" placeholder="Enter amount to fund..." value={allocationInput} onChange={e => setAllocationInput(e.target.value)}
                      className="w-full bg-transparent border-none outline-none font-sans text-sm placeholder:text-slate-400" style={{ color: T.text }} />
                    <button onClick={handleAllocate} className="px-5 py-2.5 rounded-lg text-white font-semibold text-[11px] tracking-wide transition-all hover:opacity-90 hover:shadow-md hover:-translate-y-0.5 shrink-0 cursor-pointer flex items-center gap-1.5"
                      style={{ background: `linear-gradient(135deg, ${T.primary}, ${T.lightSage})`, boxShadow: `0 4px 12px ${T.primary}30` }}>
                      Add Funds
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

        </div>
      </div>
    </DashboardShell>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <SettingsContent />
    </Suspense>
  );
}

