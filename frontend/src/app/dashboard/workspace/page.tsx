'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import axios from 'axios';
import {
  Calendar,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { API, DashboardShell, getToken, getOAuthStartBase, useAuth } from '../_shared';
import { GenericPageSkeleton } from '@/components/DashboardSkeleton';
import type { CalendarEventRecord, BusySlot } from '@/components/workspace/WorkspaceCalendar';
import { toIsoLocal } from '@/components/workspace/WorkspaceCalendar';
import SectionInfo, { LabelWithInfo } from '@/components/workspace/SectionInfo';
import TimePicker from '@/components/workspace/TimePicker';

const WorkspaceCalendar = dynamic(
  () => import('@/components/workspace/WorkspaceCalendar'),
  {
    ssr: false,
    loading: () => (
      <div className="h-[640px] rounded-xl border border-panel-border bg-input-bg/20 flex items-center justify-center text-sm text-muted">
        Loading calendar…
      </div>
    ),
  },
);

interface CalendarOption {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
}

interface WorkspaceRules {
  booking_calendar_id: string;
  conflict_calendar_ids: string[];
  synced_timezone: string | null;
  meeting_duration_min: number;
  buffer_before_min: number;
  buffer_after_min: number;
  min_notice_min: number;
  lookahead_days: number;
  public_hours_enabled: boolean;
  public_hours_start: string;
  public_hours_end: string;
  public_hours_days: string;
  /** ISO weekday "1"=Mon … "7"=Sun → { start, end }. Missing day = closed. */
  public_hours_schedule: Record<string, { start: string; end: string }>;
}

const WEEKDAY_ROWS: { iso: number; label: string; short: string }[] = [
  { iso: 1, label: 'Monday', short: 'Mon' },
  { iso: 2, label: 'Tuesday', short: 'Tue' },
  { iso: 3, label: 'Wednesday', short: 'Wed' },
  { iso: 4, label: 'Thursday', short: 'Thu' },
  { iso: 5, label: 'Friday', short: 'Fri' },
  { iso: 6, label: 'Saturday', short: 'Sat' },
  { iso: 7, label: 'Sunday', short: 'Sun' },
];

const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const hours = Math.floor(i / 2);
  const minutes = (i % 2) * 30;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const value = `${hh}:${mm}`;
  const period = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;
  const label = `${displayHours}:${mm} ${period}`;
  return { value, label };
});

function defaultWeekdaySchedule(): Record<string, { start: string; end: string }> {
  return {
    '1': { start: '09:00', end: '17:00' },
    '2': { start: '09:00', end: '17:00' },
    '3': { start: '09:00', end: '17:00' },
    '4': { start: '09:00', end: '17:00' },
    '5': { start: '09:00', end: '17:00' },
  };
}

function parseDaysString(days: string): number[] {
  const out = new Set<number>();
  for (const part of (days || '1-5').split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes('-')) {
      const [a, b] = p.split('-', 2).map(Number);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      for (let d = a; d <= b; d++) out.add(d);
    } else {
      const n = Number(p);
      if (Number.isFinite(n)) out.add(n);
    }
  }
  return [...out].sort((a, b) => a - b);
}

function normalizeSchedule(
  rules: Partial<WorkspaceRules>,
): Record<string, { start: string; end: string }> {
  const raw = rules.public_hours_schedule;
  if (raw && typeof raw === 'object' && Object.keys(raw).length > 0) {
    const out: Record<string, { start: string; end: string }> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!v?.start || !v?.end) continue;
      out[String(k)] = { start: v.start.slice(0, 5), end: v.end.slice(0, 5) };
    }
    if (Object.keys(out).length) return out;
  }
  const start = rules.public_hours_start || '09:00';
  const end = rules.public_hours_end || '17:00';
  const days = parseDaysString(rules.public_hours_days || '1-5');
  const out: Record<string, { start: string; end: string }> = {};
  for (const d of days) out[String(d)] = { start, end };
  return out;
}

function flatFromSchedule(schedule: Record<string, { start: string; end: string }>) {
  const keys = Object.keys(schedule).sort((a, b) => Number(a) - Number(b));
  if (!keys.length) {
    return { public_hours_start: '09:00', public_hours_end: '17:00', public_hours_days: '' };
  }
  const first = schedule[keys[0]];
  return {
    public_hours_start: first.start,
    public_hours_end: first.end,
    public_hours_days: keys.join(','),
  };
}

interface WorkspaceEvent {
  id: string;
  calendar_id?: string;
  account_id?: string;
  title: string;
  description?: string;
  start: string;
  end: string;
  meet_link?: string;
  html_link?: string;
  attendees?: string[];
}

interface WorkspaceAccount {
  id: string;
  email: string;
  display_name: string;
  priority: number;
  synced_timezone?: string | null;
  calendars?: CalendarOption[];
  rules?: WorkspaceRules;
  last_synced_at?: string | null;
}

const defaultRules: WorkspaceRules = {
  booking_calendar_id: 'primary',
  conflict_calendar_ids: ['primary'],
  synced_timezone: null,
  meeting_duration_min: 60,
  buffer_before_min: 0,
  buffer_after_min: 0,
  min_notice_min: 120,
  lookahead_days: 30,
  public_hours_enabled: true,
  public_hours_start: '09:00',
  public_hours_end: '17:00',
  public_hours_days: '1-5',
  public_hours_schedule: defaultWeekdaySchedule(),
};

function apiBase() {
  return `${API}/tenant/google-workspace`;
}

function localDatetimeForApi(value: string) {
  if (!value) return value;
  return value.length === 16 ? `${value}:00` : value;
}

function isoToDatetimeLocal(iso: string) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function CustomSingleSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { id: string; summary?: string }[];
  onChange: (val: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selectedOption = options.find((o) => o.id === value) || options[0];

  return (
    <div className="relative mt-1" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium hover:border-[#336B55]/50 transition-all text-left"
      >
        <span className="truncate text-foreground font-semibold">
          {selectedOption?.summary || selectedOption?.id || 'Select Calendar'}
        </span>
        <ChevronDown size={16} className={`text-muted transition-transform duration-200 shrink-0 ${open ? 'rotate-180 text-[#336B55]' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-[var(--panel-bg)] border border-[#336B55]/30 rounded-2xl shadow-xl overflow-hidden p-1 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 max-h-60 overflow-y-auto">
          {options.map((opt) => {
            const isSelected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors text-left ${
                  isSelected
                    ? 'bg-[#336B55]/15 text-[#336B55]'
                    : 'text-foreground hover:bg-input-bg'
                }`}
              >
                <span className="truncate">{opt.summary || opt.id}</span>
                {isSelected && <Check size={14} className="text-[#336B55] shrink-0 ml-2" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function CustomMultiSelect({
  values,
  options,
  onChange,
}: {
  values: string[];
  options: { id: string; summary?: string }[];
  onChange: (vals: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleOption = (id: string) => {
    let next: string[];
    if (values.includes(id)) {
      next = values.filter((v) => v !== id);
    } else {
      next = [...values, id];
    }
    onChange(next.length ? next : ['primary']);
  };

  const selectedSummaries = options
    .filter((o) => values.includes(o.id))
    .map((o) => o.summary || o.id);

  return (
    <div className="relative mt-1" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium hover:border-[#336B55]/50 transition-all text-left min-h-[42px]"
      >
        <div className="flex flex-wrap gap-1 pr-2 truncate">
          {selectedSummaries.length > 0 ? (
            selectedSummaries.map((summary, idx) => (
              <span
                key={idx}
                className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#336B55]/15 text-[#336B55] text-xs font-bold truncate"
              >
                {summary}
              </span>
            ))
          ) : (
            <span className="text-muted text-xs">Select Conflict Calendars</span>
          )}
        </div>
        <ChevronDown size={16} className={`text-muted transition-transform duration-200 shrink-0 ${open ? 'rotate-180 text-[#336B55]' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-[var(--panel-bg)] border border-[#336B55]/30 rounded-2xl shadow-xl overflow-hidden p-1 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 max-h-60 overflow-y-auto">
          {options.map((opt) => {
            const isSelected = values.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleOption(opt.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors text-left ${
                  isSelected
                    ? 'bg-[#336B55]/15 text-[#336B55]'
                    : 'text-foreground hover:bg-input-bg'
                }`}
              >
                <span className="truncate">{opt.summary || opt.id}</span>
                {isSelected && <Check size={14} className="text-[#336B55] shrink-0 ml-2" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function WorkspacePage() {
  const { tenant, loading, logout } = useAuth();
  const [connected, setConnected] = useState(false);
  const [accounts, setAccounts] = useState<WorkspaceAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [maxAccounts, setMaxAccounts] = useState(5);
  const [email, setEmail] = useState('');
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [rules, setRules] = useState<WorkspaceRules>(defaultRules);
  const [events, setEvents] = useState<WorkspaceEvent[]>([]);
  const [busySlots, setBusySlots] = useState<BusySlot[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [calendarRange, setCalendarRange] = useState<{ start: Date; end: Date } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [editingEvent, setEditingEvent] = useState<WorkspaceEvent | null>(null);
  const [deleteConfirmEvent, setDeleteConfirmEvent] = useState<WorkspaceEvent | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [newAttendee, setNewAttendee] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [addMeet, setAddMeet] = useState(true);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [hoursScheduleOpen, setHoursScheduleOpen] = useState(false);

  const applyRules = useCallback((incoming?: Partial<WorkspaceRules> | null) => {
    const merged = { ...defaultRules, ...(incoming || {}) };
    const schedule = normalizeSchedule(merged);
    const flat = flatFromSchedule(schedule);
    setRules({ ...merged, public_hours_schedule: schedule, ...flat });
  }, []);

  const headers = useMemo(
    () => ({
      Authorization: `Bearer ${getToken()}`,
      'Content-Type': 'application/json',
    }),
    [],
  );

  const queryClient = useQueryClient();

  const { data: statusData, isLoading: statusLoading, refetch: loadStatus } = useQuery({
    queryKey: ['workspace-status'],
    queryFn: async () => {
      const res = await axios.get(`${apiBase()}/status`, { headers });
      return res.data;
    },
    enabled: !loading && Boolean(tenant),
  });

  useEffect(() => {
    if (statusData) {
      const accs: WorkspaceAccount[] = statusData.accounts || [];
      setConnected(Boolean(statusData.connected));
      setAccounts(accs);
      setMaxAccounts(statusData.max_accounts || 5);
      setEmail(statusData.email || '');
      setSelectedAccountId((prev) => {
        if (prev && accs.some((a) => a.id === prev)) return prev;
        return accs[0]?.id || '';
      });
      const pickId = selectedAccountId || accs[0]?.id || '';
      const active = accs.find((a) => a.id === pickId);
      setCalendars(active?.calendars || statusData.calendars || []);
      applyRules(active?.rules || statusData.rules || {});
    }
  }, [statusData, applyRules, selectedAccountId]);

  const selectAccount = (accountId: string) => {
    setSelectedAccountId(accountId);
    const acc = accounts.find((a) => a.id === accountId);
    if (acc) {
      setCalendars(acc.calendars || []);
      applyRules(acc.rules || {});
    }
  };

  const loadCalendarData = useCallback(
    async (start: Date, end: Date) => {
      if (!connected || !selectedAccountId) return;
      setEventsLoading(true);
      setError('');
      try {
        const [eventsRes, busyRes] = await Promise.all([
          axios.get(`${apiBase()}/events`, {
            headers,
            params: {
              time_min: start.toISOString(),
              time_max: end.toISOString(),
              account_id: selectedAccountId,
            },
          }),
          axios.get(`${apiBase()}/busy`, {
            headers,
            params: {
              time_min: start.toISOString(),
              time_max: end.toISOString(),
              account_id: selectedAccountId,
            },
          }),
        ]);
        setEvents(eventsRes.data.events || []);
        setBusySlots(busyRes.data.busy || []);
        setCalendarRange({ start, end });
      } catch (err: any) {
        setError(err?.response?.data?.detail || 'Failed to load calendar');
      } finally {
        setEventsLoading(false);
      }
    },
    [connected, headers, selectedAccountId],
  );

  const handleCalendarRangeChange = useCallback(
    (start: Date, end: Date) => {
      void loadCalendarData(start, end);
    },
    [loadCalendarData],
  );

  useEffect(() => {
    if (connected && selectedAccountId && calendarRange) {
      void loadCalendarData(calendarRange.start, calendarRange.end);
    }
    // Reload when switching accounts; range comes from the calendar widget.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, selectedAccountId]);

  const syncWorkspace = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await axios.post(
        `${apiBase()}/sync`,
        {},
        { headers, params: { account_id: selectedAccountId } },
      );
      setCalendars(res.data.calendars || []);
      applyRules(res.data.rules || {});
      setSuccess('Synced timezone and calendars from Google');
      if (calendarRange) await loadCalendarData(calendarRange.start, calendarRange.end);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Sync failed');
    } finally {
      setBusy(false);
    }
  };

  const saveRules = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await axios.patch(`${apiBase()}/rules`, rules, {
        headers,
        params: { account_id: selectedAccountId },
      });
      applyRules(res.data.rules || {});
      setSuccess('Booking rules saved');
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to save rules');
    } finally {
      setBusy(false);
    }
  };

  const createEvent = async () => {
    if (!newTitle.trim() || !newStart || !newEnd) {
      setError('Title, start, and end are required');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await axios.post(
        `${apiBase()}/events`,
        {
          title: newTitle.trim(),
          start_iso: localDatetimeForApi(newStart),
          end_iso: localDatetimeForApi(newEnd),
          description: newDescription.trim(),
          attendee_email: newAttendee.trim() || undefined,
          add_meet: addMeet,
          account_id: selectedAccountId,
        },
        { headers },
      );
      setShowCreate(false);
      setNewTitle('');
      setNewStart('');
      setNewEnd('');
      setNewDescription('');
      setNewAttendee('');
      setSuccess('Event created');
      if (calendarRange) await loadCalendarData(calendarRange.start, calendarRange.end);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Create failed');
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (ev: WorkspaceEvent) => {
    setEditingEvent(ev);
    setNewTitle(ev.title || '');
    setNewDescription(ev.description || '');
    setNewStart(isoToDatetimeLocal(ev.start));
    setNewEnd(isoToDatetimeLocal(ev.end));
    setShowEdit(true);
    setError('');
  };

  const updateEvent = async () => {
    if (!editingEvent || !newTitle.trim() || !newStart || !newEnd) {
      setError('Title, start, and end are required');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await axios.patch(
        `${apiBase()}/events/${editingEvent.id}`,
        {
          title: newTitle.trim(),
          description: newDescription.trim(),
          start_iso: localDatetimeForApi(newStart),
          end_iso: localDatetimeForApi(newEnd),
          calendar_id: editingEvent.calendar_id,
          account_id: selectedAccountId,
        },
        { headers },
      );
      setShowEdit(false);
      setEditingEvent(null);
      setNewTitle('');
      setNewStart('');
      setNewEnd('');
      setSuccess('Event updated');
      if (calendarRange) await loadCalendarData(calendarRange.start, calendarRange.end);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const deleteEvent = async (ev: WorkspaceEvent) => {
    setBusy(true);
    setError('');
    try {
      await axios.delete(`${apiBase()}/events/${ev.id}`, {
        headers,
        params: { calendar_id: ev.calendar_id, account_id: selectedAccountId },
      });
      setShowEdit(false);
      setEditingEvent(null);
      setSuccess('Event deleted from Google Calendar');
      if (calendarRange) await loadCalendarData(calendarRange.start, calendarRange.end);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Delete failed');
    } finally {
      setBusy(false);
    }
  };

  const disconnectAccount = async (accountId: string) => {
    if (!confirm('Disconnect this Google account?')) return;
    setBusy(true);
    try {
      await axios.delete(`${apiBase()}/accounts/${accountId}`, { headers });
      setSuccess('Account disconnected');
      await loadStatus();
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Disconnect failed');
    } finally {
      setBusy(false);
    }
  };

  const connectGoogle = () => {
    const tenantId = tenant?.id || tenant?.tenant_id;
    const frontendUrl = encodeURIComponent(window.location.origin);
    window.location.href = `${getOAuthStartBase()}/integrations/google?tenant_id=${tenantId}&return_to=dashboard/workspace&frontend_url=${frontendUrl}`;
  };

  const openCreateFromSlot = (start: Date, end: Date) => {
    setNewTitle('');
    setNewDescription('');
    setNewStart(isoToDatetimeLocal(start.toISOString()));
    setNewEnd(isoToDatetimeLocal(end.toISOString()));
    setNewAttendee('');
    setAddMeet(true);
    setShowCreate(true);
    setError('');
  };

  const moveEvent = async (ev: CalendarEventRecord, start: Date, end: Date) => {
    setError('');
    try {
      await axios.patch(
        `${apiBase()}/events/${ev.id}`,
        {
          start_iso: toIsoLocal(start),
          end_iso: toIsoLocal(end),
          calendar_id: ev.calendar_id,
          account_id: selectedAccountId,
        },
        { headers },
      );
      setSuccess('Event rescheduled on Google Calendar');
      if (calendarRange) await loadCalendarData(calendarRange.start, calendarRange.end);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to reschedule event');
      throw err;
    }
  };

  if (loading || statusLoading || !tenant) return <GenericPageSkeleton />;

  return (
    <DashboardShell tenant={tenant} onLogout={logout} title="Google Workspace">
      <div className="max-w-7xl mx-auto space-y-6 pb-12">
        {/* Subtitle & Header Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
          <div className="flex items-center gap-2">
            <p className="text-sm text-muted">
              Manage connected Google Calendar accounts, booking rules, and Google Meet scheduling
            </p>
            <SectionInfo
              title="Google Workspace"
              summary="Connect Google Calendar so Frosty can check availability and book meetings with visitors. Work top to bottom: connect accounts → set calendars & rules → save → use the scheduler to review."
              items={[
                {
                  title: 'Connected accounts',
                  body: 'Link Google logins the bot can schedule on. Priority order decides which account is tried first.',
                },
                {
                  title: 'Calendars & booking rules',
                  body: 'Choose where events are written, which calendars count as busy, meeting length, notice, lookahead, and open hours.',
                },
                {
                  title: 'Calendar scheduler',
                  body: 'Inspect and manage events in week/month/day views synced with Google.',
                },
                {
                  title: 'Sync from Google',
                  body: 'Refresh calendars, timezone, and events after you change something in Google Calendar.',
                },
              ]}
            />
          </div>
          <button
            type="button"
            onClick={syncWorkspace}
            disabled={!connected || busy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-panel-border bg-input-bg text-sm font-semibold hover:border-[#336B55]/50 hover:bg-[#336B55]/10 hover:text-[#336B55] transition-all shadow-2xs cursor-pointer"
          >
            <RefreshCw size={15} className={busy ? 'animate-spin' : ''} />
            <span>Sync from Google</span>
          </button>
        </div>

        {/* Top KPI Cards Grid aligned with Forest Green theme */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Google Accounts',
              value: `${accounts.length}/${maxAccounts}`,
              subtext: 'Connected Logins',
              icon: <Users size={20} />,
              gradient: 'linear-gradient(135deg, rgba(51,107,85,0.15), rgba(51,107,85,0.04))',
            },
            {
              label: 'Active Calendars',
              value: calendars.length,
              subtext: 'Synced & Ready',
              icon: <Calendar size={20} />,
              gradient: 'linear-gradient(135deg, rgba(51,107,85,0.12), rgba(51,107,85,0.03))',
            },
            {
              label: 'Scheduled Events',
              value: events.length,
              subtext: 'Meetings in View',
              icon: <Clock size={20} />,
              gradient: 'linear-gradient(135deg, rgba(51,107,85,0.10), rgba(51,107,85,0.02))',
            },
            {
              label: 'Auto-Booking Bot',
              value: connected ? 'Active' : 'Offline',
              subtext: 'Google Meet Ready',
              icon: <Video size={20} />,
              gradient: 'linear-gradient(135deg, rgba(51,107,85,0.14), rgba(51,107,85,0.03))',
            },
          ].map((kpi, idx) => (
            <div
              key={idx}
              className="p-5 rounded-2xl border border-[#336B55]/20 flex items-center gap-4 transition-all duration-200 hover:border-[#336B55]/40 shadow-2xs"
              style={{ background: kpi.gradient }}
            >
              <div
                className="w-11 h-11 rounded-xl flex items-center justify-center font-bold shrink-0 text-[#336B55] bg-[#336B55]/15"
              >
                {kpi.icon}
              </div>
              <div className="truncate">
                <div className="text-2xl font-extrabold text-foreground leading-none tracking-tight">
                  {kpi.value}
                </div>
                <div className="text-xs font-bold text-foreground/80 mt-1 truncate">
                  {kpi.label}
                </div>
                <div className="text-[11px] text-muted font-medium truncate">
                  {kpi.subtext}
                </div>
              </div>
            </div>
          ))}
        </div>

        {error ? (
          <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-semibold">{error}</div>
        ) : null}
        {success ? (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-sm font-semibold">{success}</div>
        ) : null}

        {!connected ? (
          <div className="p-8 rounded-3xl border border-[#336B55]/20 bg-[var(--panel-bg)] shadow-xs space-y-4">
            <p className="text-sm text-muted">
              Connect Google Calendar to sync timezone, manage events, and let the bot schedule
              meetings with Google Meet.
            </p>
            <button
              type="button"
              onClick={connectGoogle}
              className="px-5 py-2.5 rounded-xl bg-[#336B55] hover:bg-[#3D7A62] text-white text-sm font-bold shadow-md transition-all active:scale-95"
            >
              Connect Google Calendar
            </button>
            <p className="text-xs text-muted mt-3">
              Or connect from{' '}
              <Link href="/dashboard/integrations" className="text-[#336B55] font-bold underline">
                Integrations
              </Link>
            </p>
          </div>
        ) : (
          <>
            <section className="p-8 rounded-[32px] border border-[#336B55]/15 bg-white shadow-xl space-y-6 transition-all duration-500 hover:shadow-2xl hover:border-[#336B55]/30">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-panel-border/60">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl flex items-center justify-center font-bold text-white bg-gradient-to-br from-[#336B55] to-[#265341] shadow-lg">
                    <Users size={20} />
                  </div>
                  <h2 className="font-extrabold text-2xl tracking-tight text-foreground">Connected Google accounts ({accounts.length}/{maxAccounts})</h2>
                  <SectionInfo
                    title="Connected Google accounts"
                    summary="Link one or more Google calendars so Frosty can check availability and book meetings. Each account has its own calendars and booking rules."
                    items={[
                      {
                        title: 'Account tabs',
                        body: 'Click an account to select it. Booking rules and calendar dropdowns below always apply to the selected account only.',
                      },
                      {
                        title: 'Priority (#1, #2…)',
                        body: 'When a visitor asks to book, the bot checks account #1 first. If that slot is busy or blocked by rules, it tries #2, then #3, and so on.',
                      },
                      {
                        title: 'Add account',
                        body: 'Connect another Google login (up to your plan limit) if you have multiple people who can take meetings.',
                      },
                      {
                        title: 'Disconnect',
                        body: 'Removes Frosty’s access for the selected account. Existing Google Calendar events stay in Google — only the bot connection is removed.',
                      },
                    ]}
                  />
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={connectGoogle}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#336B55] to-[#265341] text-white text-sm font-extrabold transition-all shadow-md hover:shadow-xl hover:-translate-y-0.5 active:scale-95"
                  >
                    <Plus size={16} /> Add account
                  </button>
                  <button
                    type="button"
                    onClick={() => selectedAccountId && disconnectAccount(selectedAccountId)}
                    className="px-5 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white text-sm font-extrabold shadow-sm transition-all"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
              
              <div className="grid md:grid-cols-2 gap-6 p-6 rounded-[24px] bg-[#336B55]/[0.02] border border-[#336B55]/10 mt-6">
                {accounts.map((acc, idx) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => selectAccount(acc.id)}
                    className={`relative px-5 py-3 rounded-[20px] border-2 text-sm font-extrabold transition-all duration-300 flex items-center gap-2 overflow-hidden ${
                      selectedAccountId === acc.id
                        ? 'border-[#336B55] bg-[#336B55]/10 text-[#336B55] shadow-sm transform scale-[1.02]'
                        : 'border-transparent bg-input-bg text-muted hover:text-foreground hover:bg-muted/10'
                    }`}
                  >
                    {selectedAccountId === acc.id && (
                      <span className="absolute inset-0 bg-gradient-to-tr from-[#336B55]/10 to-transparent pointer-events-none" />
                    )}
                    <span className="relative z-10 flex items-center justify-center w-6 h-6 rounded-full bg-[#336B55] text-white text-[10px]">
                      #{idx + 1}
                    </span>
                    <span className="relative z-10">{acc.email}</span>
                  </button>
                ))}
              </div>

              <p className="text-xs text-muted">
                Priority order: the bot checks account #1 first, then #2, and so on when booking.
              </p>
            </section>

            <div className="p-5 rounded-3xl border border-panel-border/70 bg-input-bg/40 grid md:grid-cols-3 gap-4 text-sm shadow-2xs">
              <div>
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted font-extrabold">
                  Connected account
                  <SectionInfo
                    title="Connected account"
                    summary="The Google login currently selected for editing rules and viewing the calendar below."
                    items={[
                      {
                        title: 'What to do',
                        body: 'Switch account tabs above if you need to configure a different person’s calendar.',
                      },
                    ]}
                  />
                </div>
                <div className="font-bold text-foreground mt-1">
                  {accounts.find((a) => a.id === selectedAccountId)?.email || email || 'Google account'}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted font-extrabold">
                  Synced timezone
                  <SectionInfo
                    title="Synced timezone"
                    summary="Timezone pulled from this Google account’s primary calendar. Meeting times and public hours are interpreted in this zone."
                    items={[
                      {
                        title: 'What to do',
                        body: 'Click “Sync from Google” after changing timezone in Google Calendar so Frosty stays aligned.',
                      },
                    ]}
                  />
                </div>
                <div className="font-bold text-[#336B55] mt-1">{rules.synced_timezone || 'Not synced yet'}</div>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-muted font-extrabold">
                  Privacy & Encryption
                  <SectionInfo
                    title="Privacy"
                    summary="What Frosty can access when Google Calendar is connected."
                    items={[
                      {
                        title: 'Reads',
                        body: 'Busy / free times on the conflict calendars you select — enough to avoid double-booking.',
                      },
                      {
                        title: 'Writes',
                        body: 'Creates or updates events only when you (or the bot, with a visitor) schedule a meeting.',
                      },
                      {
                        title: 'Tokens',
                        body: 'OAuth tokens are stored encrypted. Disconnect anytime to revoke access.',
                      },
                    ]}
                    align="right"
                  />
                </div>
                <div className="text-xs text-muted mt-1 font-medium">
                  Frosty reads busy times and writes events you create or the bot schedules. Tokens
                  are encrypted at rest.
                </div>
              </div>
            </div>

            <section className="relative p-8 rounded-[32px] border border-[#336B55]/15 bg-white shadow-xl space-y-6 overflow-hidden transition-all duration-500 hover:shadow-2xl hover:border-[#336B55]/30">
              <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-[#336B55]/5 rounded-full blur-[80px] -mr-32 -mt-32 pointer-events-none transition-opacity duration-700" />
              {/* Header with Account Context Pill */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-panel-border/60">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl flex items-center justify-center font-bold text-white bg-gradient-to-br from-[#336B55] to-[#265341] shadow-lg">
                    <Calendar size={20} />
                  </div>
                  <h2 className="font-extrabold text-2xl tracking-tight text-foreground">Calendars & booking rules</h2>
                  <SectionInfo
                    title="Calendars & booking rules"
                    summary="These settings control where meetings are created and when the bot is allowed to offer slots. They apply only to the Google account selected in the tabs above."
                    items={[
                      {
                        title: 'Booking calendar',
                        body: 'The calendar where new bot-booked meetings are written (and where you usually want them to appear).',
                      },
                      {
                        title: 'Conflict calendars',
                        body: 'Calendars Frosty checks for busy time so visitors are never offered a slot that overlaps existing events.',
                      },
                      {
                        title: 'Duration / Min notice / Lookahead',
                        body: 'How long each meeting lasts, how soon someone can book, and how far ahead they can book.',
                      },
                      {
                        title: 'Public booking hours',
                        body: 'When enabled, the bot only offers meetings inside your weekly availability windows.',
                      },
                    ]}
                  />
                </div>
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#336B55]/10 border border-[#336B55]/20 text-[#336B55] text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-[#336B55] animate-pulse" />
                  <span>Account: {accounts.find((a) => a.id === selectedAccountId)?.email || 'Selected Account'}</span>
                </div>
              </div>

              {/* Sub-Card A: Calendar Routing & Conflict Checking */}
              <div className="p-6 rounded-[24px] border border-[#336B55]/10 bg-white/60 backdrop-blur-md space-y-5 shadow-sm hover:border-[#336B55]/20 transition-colors relative z-10">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#336B55] flex items-center gap-2">
                  <div className="p-1.5 bg-[#336B55]/10 rounded-lg">
                    <Calendar size={14} className="text-[#336B55]" />
                  </div>
                  <span>1. Calendar Routing & Conflict Checks</span>
                </div>

                <div className="grid md:grid-cols-2 gap-6">
                  <div>
                    <label className="flex items-center gap-1.5 mb-1 text-xs font-bold text-foreground">
                      <LabelWithInfo
                        label="Booking calendar (this account)"
                        info={{
                          title: 'Booking calendar',
                          summary: 'Where Frosty creates the calendar event when a visitor books a meeting.',
                          items: [
                            {
                              title: 'What to choose',
                              body: 'Usually your primary work calendar, or a dedicated "Meetings" calendar if you keep bookings separate.',
                            },
                          ],
                        }}
                      />
                    </label>
                    <CustomSingleSelect
                      value={rules.booking_calendar_id}
                      options={calendars.length ? calendars : [{ id: 'primary', summary: 'Primary' }]}
                      onChange={(val) => setRules({ ...rules, booking_calendar_id: val })}
                    />
                    {calendars.length <= 1 ? (
                      <p className="text-[11px] text-muted mt-1 font-medium">
                        Only one calendar returned. Use &quot;Sync from Google&quot; after adding more calendars in Google Calendar.
                      </p>
                    ) : null}
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 mb-1 text-xs font-bold text-foreground">
                      <LabelWithInfo
                        label="Conflict calendars (busy check)"
                        info={{
                          title: 'Conflict calendars',
                          summary: 'Frosty treats events on these calendars as busy and will not offer overlapping slots.',
                          items: [
                            {
                              title: 'What to select',
                              body: 'Include every calendar that shows real commitments (primary, shared team calendars, etc.).',
                            },
                          ],
                        }}
                      />
                    </label>
                    <CustomMultiSelect
                      values={rules.conflict_calendar_ids}
                      options={calendars.length ? calendars : [{ id: 'primary', summary: 'Primary' }]}
                      onChange={(vals) => setRules({ ...rules, conflict_calendar_ids: vals })}
                    />
                  </div>
                </div>
              </div>

              {/* Sub-Card B: Booking Parameters & Limits */}
              <div className="p-6 rounded-[24px] border border-[#336B55]/10 bg-white/60 backdrop-blur-md space-y-5 shadow-sm hover:border-[#336B55]/20 transition-colors relative z-10">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#336B55] flex items-center gap-2">
                  <div className="p-1.5 bg-[#336B55]/10 rounded-lg">
                    <Clock size={14} className="text-[#336B55]" />
                  </div>
                  <span>2. Meeting Limits & Buffer Windows</span>
                </div>

                <div className="grid md:grid-cols-4 gap-6">
                  <div>
                    <label className="flex items-center gap-1.5 mb-1 text-xs font-bold text-foreground">
                      <LabelWithInfo
                        label="Duration"
                        info={{
                          title: 'Meeting duration',
                          summary: 'Length of each bot-booked meeting, in minutes.',
                          items: [
                            {
                              title: 'What to set',
                              body: 'Common values: 15, 30, or 60 minutes.',
                            },
                          ],
                        }}
                      />
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min={15}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-semibold text-foreground focus:border-[#336B55] transition-all pr-12"
                        value={rules.meeting_duration_min}
                        onChange={(e) =>
                          setRules({ ...rules, meeting_duration_min: Number(e.target.value) })
                        }
                      />
                      <span className="absolute right-3 top-2.5 text-xs text-muted font-bold pointer-events-none">min</span>
                    </div>
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 mb-1 text-xs font-bold text-foreground">
                      <LabelWithInfo
                        label="Min Notice"
                        info={{
                          title: 'Minimum notice',
                          summary: 'How far in advance a visitor must book. Same-day last-minute requests below this window are rejected.',
                          items: [
                            {
                              title: 'Example',
                              body: '60 means someone cannot book a meeting starting in less than 1 hour from now.',
                            },
                          ],
                        }}
                      />
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min={0}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-semibold text-foreground focus:border-[#336B55] transition-all pr-12"
                        value={rules.min_notice_min}
                        onChange={(e) =>
                          setRules({ ...rules, min_notice_min: Number(e.target.value) })
                        }
                      />
                      <span className="absolute right-3 top-2.5 text-xs text-muted font-bold pointer-events-none">min</span>
                    </div>
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 mb-1 text-xs font-bold text-foreground">
                      <LabelWithInfo
                        label="Lookahead"
                        info={{
                          title: 'Lookahead window',
                          summary: 'How many days into the future visitors can book.',
                          items: [
                            {
                              title: 'Example',
                              body: '14 means the bot only shows availability within the next two weeks.',
                            },
                          ],
                        }}
                      />
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min={1}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-semibold text-foreground focus:border-[#336B55] transition-all pr-14"
                        value={rules.lookahead_days}
                        onChange={(e) =>
                          setRules({ ...rules, lookahead_days: Number(e.target.value) })
                        }
                      />
                      <span className="absolute right-3 top-2.5 text-xs text-muted font-bold pointer-events-none">days</span>
                    </div>
                  </div>

                  <div className="flex flex-col justify-end">
                    <label className="flex items-center justify-between p-2.5 rounded-xl border border-panel-border bg-input-bg/70 hover:border-[#336B55]/40 transition-all cursor-pointer">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <span>Public Booking Hours</span>
                        <SectionInfo
                          title="Public booking hours"
                          summary="When enabled, the bot only offers meetings inside the weekly availability schedule below."
                          items={[
                            {
                              title: 'When to enable',
                              body: 'Turn on if you only take calls on certain weekdays or hours (e.g. Mon–Fri 9–5).',
                            },
                          ]}
                        />
                      </span>
                      <input
                        type="checkbox"
                        className="accent-[#336B55] cursor-pointer w-4 h-4 rounded-xs"
                        checked={rules.public_hours_enabled}
                        onChange={(e) =>
                          setRules({ ...rules, public_hours_enabled: e.target.checked })
                        }
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* Sub-Card C: Weekly Availability Schedule */}
              {rules.public_hours_enabled ? (
                <div className="rounded-2xl border border-panel-border overflow-hidden bg-[var(--panel-bg)] shadow-2xs">
                  <div className="w-full px-4 py-3 bg-input-bg/60 border-b border-panel-border flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setHoursScheduleOpen((v) => !v)}
                      className="flex items-center gap-2.5 text-left hover:opacity-80 transition-opacity min-w-0 flex-1 cursor-pointer"
                      aria-expanded={hoursScheduleOpen}
                    >
                      <ChevronDown
                        size={16}
                        className={`shrink-0 text-[#336B55] transition-transform duration-200 ${hoursScheduleOpen ? 'rotate-0' : '-rotate-90'}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-extrabold text-foreground flex items-center gap-2">
                          <span>Weekly Availability Schedule</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#336B55]/15 text-[#336B55] text-[10px] uppercase tracking-wider font-extrabold">
                            {rules.synced_timezone || 'Local Zone'}
                          </span>
                        </div>
                        <p className="text-xs text-muted mt-0.5">
                          {hoursScheduleOpen
                            ? 'Configure per-day open hours for public booking.'
                            : 'Collapsed schedule view. Click to expand.'}
                        </p>
                      </div>
                    </button>

                    {/* Quick Preset Button */}
                    <button
                      type="button"
                      onClick={() => {
                        const defaultSched: Record<string, { start: string; end: string }> = {};
                        WEEKDAY_ROWS.forEach((d) => {
                          if (d.iso >= 1 && d.iso <= 5) {
                            defaultSched[String(d.iso)] = { start: '09:00', end: '17:00' };
                          }
                        });
                        const flat = flatFromSchedule(defaultSched);
                        setRules({
                          ...rules,
                          public_hours_schedule: defaultSched,
                          ...flat,
                        });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#336B55]/30 bg-[#336B55]/10 text-[#336B55] text-xs font-bold hover:bg-[#336B55]/20 transition-all cursor-pointer shrink-0"
                    >
                      <Sparkles size={12} />
                      <span>Mon–Fri 9am-5pm Preset</span>
                    </button>
                  </div>

                  {hoursScheduleOpen ? (
                    <div className="divide-y divide-panel-border/60">
                      {WEEKDAY_ROWS.map((day) => {
                        const key = String(day.iso);
                        const open = Boolean(rules.public_hours_schedule?.[key]);
                        const window = rules.public_hours_schedule?.[key] || {
                          start: '09:00',
                          end: '17:00',
                        };
                        return (
                          <div
                            key={day.iso}
                            className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${open ? 'bg-[#336B55]/5' : 'opacity-55'}`}
                          >
                            <label className="flex items-center gap-2.5 w-40 shrink-0 text-sm font-bold text-foreground cursor-pointer">
                              <input
                                type="checkbox"
                                className="accent-[#336B55] cursor-pointer w-4 h-4 rounded-xs"
                                checked={open}
                                onChange={(e) => {
                                  const next = { ...(rules.public_hours_schedule || {}) };
                                  if (e.target.checked) {
                                    next[key] = {
                                      start: rules.public_hours_start || '09:00',
                                      end: rules.public_hours_end || '17:00',
                                    };
                                  } else {
                                    delete next[key];
                                  }
                                  const flat = flatFromSchedule(next);
                                  setRules({
                                    ...rules,
                                    public_hours_schedule: next,
                                    ...flat,
                                  });
                                }}
                              />
                              <span className={open ? 'text-[#336B55] font-extrabold' : ''}>{day.label}</span>
                            </label>

                            {open ? (
                              <div className="flex items-center gap-2 flex-wrap">
                                <TimePicker
                                  value={window.start || '09:00'}
                                  onChange={(val) => {
                                    const next = {
                                      ...(rules.public_hours_schedule || {}),
                                      [key]: { ...window, start: val },
                                    };
                                    const flat = flatFromSchedule(next);
                                    setRules({
                                      ...rules,
                                      public_hours_schedule: next,
                                      ...flat,
                                    });
                                  }}
                                />
                                <span className="text-xs text-muted font-bold px-1">to</span>
                                <TimePicker
                                  value={window.end || '17:00'}
                                  onChange={(val) => {
                                    const next = {
                                      ...(rules.public_hours_schedule || {}),
                                      [key]: { ...window, end: val },
                                    };
                                    const flat = flatFromSchedule(next);
                                    setRules({
                                      ...rules,
                                      public_hours_schedule: next,
                                      ...flat,
                                    });
                                  }}
                                />
                              </div>
                            ) : (
                              <span className="text-xs text-muted font-semibold px-2 py-1 rounded-lg bg-input-bg/60 border border-panel-border/50">
                                Closed (Unavailable)
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Save CTA Action Button */}
              <div className="pt-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={saveRules}
                  disabled={busy}
                  className="px-7 py-3 rounded-2xl bg-[#336B55] hover:bg-[#3D7A62] text-white text-sm font-extrabold shadow-md hover:shadow-lg hover:scale-[1.01] active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
                >
                  <Check size={16} />
                  <span>Save Booking Rules</span>
                </button>
              </div>
            </section>

            <section className="p-6 rounded-3xl border border-panel-border/70 bg-[var(--panel-bg)] shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setCalendarOpen((v) => !v)}
                    className="flex items-start gap-3 text-left min-w-0 flex-1 group"
                    aria-expanded={calendarOpen}
                  >
                    <ChevronDown
                      size={18}
                      className={`mt-1 shrink-0 text-muted transition-transform duration-200 ${calendarOpen ? 'rotate-0' : '-rotate-90'}`}
                    />
                    <div className="min-w-0">
                      <h2 className="font-extrabold text-xl text-foreground group-hover:opacity-80 transition-opacity">
                        Calendar scheduler
                      </h2>
                      <p className="text-xs text-muted mt-1">
                        {calendarOpen
                          ? 'Week, month, and day views synced with Google Calendar. Gray blocks show busy times from your conflict calendars.'
                          : 'Collapsed — click to expand your Google Calendar week/month/day views.'}
                      </p>
                    </div>
                  </button>
                  <SectionInfo
                    title="Calendar scheduler"
                    summary="A live view of the selected account’s Google Calendar. Use it to review bookings, create events manually, or drag to reschedule."
                    items={[
                      {
                        title: 'Views',
                        body: 'Switch between week, month, and day to inspect availability and existing meetings.',
                      },
                      {
                        title: 'New event',
                        body: 'Create a meeting manually in the booking calendar (with optional Meet link and guests).',
                      },
                      {
                        title: 'Busy blocks',
                        body: 'Gray blocks are busy times from your conflict calendars — the bot will not offer those slots.',
                      },
                      {
                        title: 'Edit / move',
                        body: 'Click an event to edit details, or drag it to move. Changes sync back to Google.',
                      },
                    ]}
                    align="right"
                    className="mt-1 shrink-0"
                  />
                </div>
                {calendarOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      const end = new Date(now);
                      end.setHours(end.getHours() + 1);
                      openCreateFromSlot(now, end);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#336B55] hover:bg-[#3D7A62] text-white text-sm font-semibold transition-colors"
                  >
                    <Plus size={14} /> New event
                  </button>
                ) : null}
              </div>

              {calendarOpen ? (
                <div className="mt-4">
                  <WorkspaceCalendar
                    events={events}
                    busySlots={busySlots}
                    timezone={rules.synced_timezone}
                    loading={eventsLoading}
                    onRangeChange={handleCalendarRangeChange}
                    onCreateFromSlot={openCreateFromSlot}
                    onEventClick={openEdit}
                    onDeleteEvent={deleteEvent}
                    onEventMove={moveEvent}
                  />
                </div>
              ) : null}
            </section>
          </>
        )}

        {showEdit && editingEvent ? (
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowEdit(false);
                setEditingEvent(null);
              }
            }}
          >
            <div className="bg-[var(--panel-bg)] border border-[#336B55]/30 rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl animate-in fade-in zoom-in-95 duration-150 text-foreground">
              {/* Header */}
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-panel-border">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#336B55]/15 text-[#336B55] flex items-center justify-center font-bold">
                    <Calendar size={19} />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg text-foreground leading-none">Event details</h3>
                    <p className="text-xs text-muted mt-1">Review & edit synced Google Calendar event</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {editingEvent.html_link ? (
                    <a
                      href={editingEvent.html_link}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2 rounded-xl border border-panel-border text-muted hover:text-[#336B55] hover:bg-[#336B55]/10 transition-colors"
                      title="Open in Google Calendar"
                    >
                      <ExternalLink size={15} />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => deleteEvent(editingEvent)}
                    className="p-2 rounded-xl border border-red-500/20 text-red-500 hover:bg-red-500/10 transition-colors"
                    title="Delete event"
                  >
                    <Trash2 size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowEdit(false);
                      setEditingEvent(null);
                    }}
                    className="p-2 rounded-xl text-muted hover:text-foreground hover:bg-input-bg transition-colors ml-1"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Title Input */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Title</label>
                <input
                  placeholder="Meeting title"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium focus:border-[#336B55] transition-all"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>

              {/* Description Input */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Description / Agenda</label>
                <textarea
                  placeholder="Add notes or agenda..."
                  rows={3}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium resize-y focus:border-[#336B55] transition-all"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                />
              </div>

              {/* Time Pickers Grid */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Start Time</label>
                  <input
                    type="datetime-local"
                    className="w-full px-3 py-2 rounded-xl border border-panel-border bg-input-bg text-xs font-medium focus:border-[#336B55] transition-all"
                    value={newStart}
                    onChange={(e) => setNewStart(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-muted uppercase tracking-wider">End Time</label>
                  <input
                    type="datetime-local"
                    className="w-full px-3 py-2 rounded-xl border border-panel-border bg-input-bg text-xs font-medium focus:border-[#336B55] transition-all"
                    value={newEnd}
                    onChange={(e) => setNewEnd(e.target.value)}
                  />
                </div>
              </div>

              {/* Meet link */}
              {editingEvent.meet_link ? (
                <div className="p-3 rounded-2xl bg-[#336B55]/10 border border-[#336B55]/20 flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#336B55] flex items-center gap-1.5">
                    <Video size={15} /> Google Meet Video Call
                  </span>
                  <a
                    href={editingEvent.meet_link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-bold text-white bg-[#336B55] px-3 py-1.5 rounded-xl hover:bg-[#3D7A62] transition-colors"
                  >
                    Join Meeting <ExternalLink size={12} />
                  </a>
                </div>
              ) : null}

              {/* Guests */}
              {editingEvent.attendees?.length ? (
                <div className="pt-1">
                  <label className="text-[11px] font-bold text-muted uppercase tracking-wider block mb-1.5">Guests & Attendees</label>
                  <div className="flex flex-wrap gap-1.5">
                    {editingEvent.attendees.map((email, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-input-bg border border-panel-border text-xs font-medium text-foreground"
                      >
                        <span className="w-4 h-4 rounded-full bg-[#336B55] text-white flex items-center justify-center text-[9px] font-bold">
                          {email.charAt(0).toUpperCase()}
                        </span>
                        {email}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-panel-border">
                <button
                  type="button"
                  onClick={() => {
                    setShowEdit(false);
                    setEditingEvent(null);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-panel-border text-sm font-semibold hover:bg-input-bg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={updateEvent}
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-[#336B55] hover:bg-[#3D7A62] text-white text-sm font-semibold transition-colors shadow-md"
                >
                  Save to Google Calendar
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {showCreate ? (
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowCreate(false);
            }}
          >
            <div className="bg-[var(--panel-bg)] border border-[#336B55]/30 rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl animate-in fade-in zoom-in-95 duration-150 text-foreground">
              {/* Header */}
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-panel-border">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#336B55]/15 text-[#336B55] flex items-center justify-center font-bold">
                    <Plus size={19} />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg text-foreground leading-none">New calendar event</h3>
                    <p className="text-xs text-muted mt-1">Schedule a new meeting on Google Calendar</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="p-2 rounded-xl text-muted hover:text-foreground hover:bg-input-bg transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Title Input */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Title</label>
                <input
                  placeholder="Meeting title"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium focus:border-[#336B55] transition-all"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>

              {/* Description Input */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Description (optional)</label>
                <textarea
                  placeholder="Add notes or agenda..."
                  rows={3}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium resize-y focus:border-[#336B55] transition-all"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                />
              </div>

              {/* Time Pickers Grid */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Start Time</label>
                  <input
                    type="datetime-local"
                    className="w-full px-3 py-2 rounded-xl border border-panel-border bg-input-bg text-xs font-medium focus:border-[#336B55] transition-all"
                    value={newStart}
                    onChange={(e) => setNewStart(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-muted uppercase tracking-wider">End Time</label>
                  <input
                    type="datetime-local"
                    className="w-full px-3 py-2 rounded-xl border border-panel-border bg-input-bg text-xs font-medium focus:border-[#336B55] transition-all"
                    value={newEnd}
                    onChange={(e) => setNewEnd(e.target.value)}
                  />
                </div>
              </div>

              {/* Guest email */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-muted uppercase tracking-wider">Guest Email (optional)</label>
                <input
                  placeholder="guest@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-panel-border bg-input-bg text-sm font-medium focus:border-[#336B55] transition-all"
                  value={newAttendee}
                  onChange={(e) => setNewAttendee(e.target.value)}
                />
              </div>

              {/* Add Google Meet Checkbox */}
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer pt-1">
                <input
                  type="checkbox"
                  className="accent-[#336B55] cursor-pointer w-4 h-4"
                  checked={addMeet}
                  onChange={(e) => setAddMeet(e.target.checked)}
                />
                <span>Add Google Meet video link</span>
              </label>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-panel-border">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2.5 rounded-xl border border-panel-border text-sm font-semibold hover:bg-input-bg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={createEvent}
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-[#336B55] hover:bg-[#3D7A62] text-white text-sm font-semibold transition-colors shadow-md"
                >
                  Create on Google Calendar
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </DashboardShell>
  );
}
