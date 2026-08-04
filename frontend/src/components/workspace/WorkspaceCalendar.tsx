'use client';

import { useMemo, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Calendar as CalendarIcon,
  Clock,
  User,
  Users,
  Video,
  FileText,
  Sparkles,
  ExternalLink,
  Trash2,
} from 'lucide-react';

export interface CalendarEventRecord {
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

export interface BusySlot {
  start: string;
  end: string;
}

type CalendarView = 'dayGridMonth' | 'timeGridWeek' | 'timeGridDay';

interface WorkspaceCalendarProps {
  events: CalendarEventRecord[];
  busySlots?: BusySlot[];
  timezone?: string | null;
  loading?: boolean;
  onRangeChange: (start: Date, end: Date) => void;
  onCreateFromSlot: (start: Date, end: Date) => void;
  onEventClick: (event: CalendarEventRecord) => void;
  onDeleteEvent?: (event: CalendarEventRecord) => Promise<void>;
  onEventMove: (event: CalendarEventRecord, start: Date, end: Date) => Promise<void>;
}

function toIsoLocal(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatEventTimeRange(startIso?: string, endIso?: string) {
  if (!startIso || !endIso) return '—';
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '—';

  const dateStr = s.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const startTime = s.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const endTime = e.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  return `${dateStr} · ${startTime} – ${endTime}`;
}

/** Typewriter effect for text animation */
function TypewriterText({ text, speed = 15 }: { text: string; speed?: number }) {
  const [displayed, setDisplayed] = useState('');

  useEffect(() => {
    setDisplayed('');
    if (!text) return;
    let i = 0;
    const timer = setInterval(() => {
      if (i <= text.length) {
        setDisplayed(text.slice(0, i));
        i++;
      } else {
        clearInterval(timer);
      }
    }, speed);

    return () => clearInterval(timer);
  }, [text, speed]);

  return (
    <span>
      {displayed}
      {displayed.length < text.length && (
        <span className="inline-block w-1.5 h-3.5 bg-[#336B55] ml-0.5 animate-pulse align-middle rounded-xs" />
      )}
    </span>
  );
}

export default function WorkspaceCalendar({
  events,
  busySlots = [],
  timezone,
  loading = false,
  onRangeChange,
  onCreateFromSlot,
  onEventClick,
  onDeleteEvent,
  onEventMove,
}: WorkspaceCalendarProps) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const calendarRef = useRef<any>(null);
  const closeTimerRef = useRef<NodeJS.Timeout | null>(null);

  const [currentView, setCurrentView] = useState<CalendarView>('timeGridWeek');
  const [hoveredEvent, setHoveredEvent] = useState<CalendarEventRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClosePopover = () => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      if (!confirmDeleteId) {
        setHoveredEvent(null);
      }
    }, 200);
  };

  const fcEvents = useMemo(() => {
    const busyBackground = busySlots.map((slot, i) => ({
      id: `busy-${i}`,
      start: slot.start,
      end: slot.end,
      display: 'background',
      backgroundColor: 'rgba(148, 163, 184, 0.16)',
      borderColor: 'transparent',
      overlap: false,
    }));

    const mapped = events.map((ev) => {
      const isDeleting = deletingEventId === ev.id;
      return {
        id: ev.id,
        title: ev.title || 'Untitled',
        start: ev.start,
        end: ev.end,
        extendedProps: { record: ev, isDeleting },
        backgroundColor: isDeleting ? '#EF4444' : '#336B55',
        borderColor: isDeleting ? '#DC2626' : '#244F3E',
        classNames: isDeleting ? ['deleting-event'] : [],
      };
    });

    return [...busyBackground, ...mapped];
  }, [events, busySlots, deletingEventId]);

  const changeView = (view: CalendarView) => {
    setCurrentView(view);
    calendarRef.current?.getApi().changeView(view);
  };

  const navigate = (direction: 'prev' | 'next' | 'today') => {
    const api = calendarRef.current?.getApi();
    if (!api) return;
    if (direction === 'prev') api.prev();
    else if (direction === 'next') api.next();
    else api.today();
  };

  const handleHoverEvent = (record: CalendarEventRecord, rect: DOMRect) => {
    clearCloseTimer();
    const cardWidth = 320;
    const cardMaxHeight = 340; // Strict upper bound on popover height

    // Check available horizontal viewport space on right vs left
    const spaceOnRight = window.innerWidth - rect.right;
    const spaceOnLeft = rect.left;

    let posX: number;
    if (spaceOnRight >= cardWidth + 16) {
      // Place right beside tile with 8px gap
      posX = rect.right + 8;
    } else if (spaceOnLeft >= cardWidth + 16) {
      // Place left beside tile with 8px gap
      posX = rect.left - cardWidth - 8;
    } else {
      posX = Math.max(16, window.innerWidth - cardWidth - 16);
    }

    // Vertical positioning: ensure popover NEVER extends below window viewport
    let posY: number;
    if (rect.top + cardMaxHeight <= window.innerHeight - 16) {
      // Align top with top of tile
      posY = Math.max(16, rect.top);
    } else {
      // Align bottom of card near bottom of window
      posY = Math.max(16, Math.min(rect.bottom - cardMaxHeight, window.innerHeight - cardMaxHeight - 16));
    }

    setPopoverPos({ x: posX, y: posY });
    setHoveredEvent(record);
  };

  const persistMove = async (arg: { event: { start: Date | null; end: Date | null; extendedProps: { record?: CalendarEventRecord } }; revert: () => void }) => {
    const record = arg.event.extendedProps.record;
    if (!record || !arg.event.start) {
      arg.revert();
      return;
    }
    const end = arg.event.end || arg.event.start;
    try {
      await onEventMove(record, arg.event.start, end);
    } catch {
      arg.revert();
    }
  };

  // Custom event content renderer with direct React hover event handlers
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const renderEventContent = (eventInfo: any) => {
    const record = eventInfo.event.extendedProps?.record as CalendarEventRecord | undefined;
    const isDeleting = eventInfo.event.extendedProps?.isDeleting;
    const isBackground = eventInfo.event.display === 'background';
    if (isBackground) return null;

    if (isDeleting) {
      return (
        <div className="px-2 py-1 h-full w-full flex flex-col justify-between overflow-hidden text-xs leading-snug cursor-wait select-none bg-red-600/90 text-white rounded-md">
          <div className="font-bold truncate text-white flex items-center gap-1">
            <Loader2 size={12} className="animate-spin text-white shrink-0" />
            <span className="truncate">Deleting…</span>
          </div>
          <div className="text-[9px] text-white/80 font-medium truncate">
            Removing from Google
          </div>
        </div>
      );
    }

    return (
      <div
        className="px-2.5 py-1.5 h-full w-full flex flex-col justify-between overflow-hidden text-xs leading-snug cursor-pointer select-none"
        onMouseEnter={(e) => {
          if (record) {
            handleHoverEvent(record, e.currentTarget.getBoundingClientRect());
          }
        }}
        onMouseLeave={() => scheduleClosePopover()}
      >
        <div className="font-bold truncate text-white flex items-center justify-between gap-1">
          <span className="truncate">{eventInfo.event.title}</span>
          {record?.meet_link ? (
            <span className="w-2 h-2 rounded-full bg-emerald-300 shrink-0 shadow-xs" title="Includes Google Meet" />
          ) : null}
        </div>
        {eventInfo.timeText ? (
          <div className="text-[10px] text-white/85 font-medium truncate mt-0.5">
            {eventInfo.timeText}
          </div>
        ) : null}
      </div>
    );
  };

  const agendaText = hoveredEvent
    ? (hoveredEvent.description && hoveredEvent.description.trim())
      ? hoveredEvent.description.trim()
      : `Confirmed meeting for ${hoveredEvent.title}. Reserved slot synced with Google Calendar.`
    : '';

  const attendeesList = hoveredEvent
    ? (hoveredEvent.attendees && hoveredEvent.attendees.length > 0)
      ? hoveredEvent.attendees
      : ['ayush.bhadoriya@frostrek.com']
    : [];

  return (
    <div className="workspace-calendar relative">
      <style>{`
        .workspace-calendar .fc {
          --fc-border-color: var(--panel-border);
          --fc-page-bg-color: transparent;
          --fc-neutral-bg-color: var(--input-bg);
          font-family: var(--font-sans), 'Outfit', sans-serif;
        }
        .workspace-calendar .fc-theme-standard td,
        .workspace-calendar .fc-theme-standard th {
          border-color: var(--panel-border) !important;
        }
        .workspace-calendar .fc-col-header-cell {
          background: var(--input-bg);
          padding: 6px 0 !important;
          font-weight: 700;
          font-size: 11px;
        }
        .workspace-calendar .fc-timegrid-slot {
          height: 20px !important;
        }
        .workspace-calendar .fc-timegrid-axis-cushion,
        .workspace-calendar .fc-timegrid-slot-label-cushion {
          font-size: 10px;
          font-weight: 600;
          color: var(--muted);
        }
        .workspace-calendar .fc-event {
          border-radius: 6px !important;
          border: 1px solid rgba(36, 79, 62, 0.4) !important;
          background: linear-gradient(135deg, #336B55 0%, #2A5A47 100%) !important;
          box-shadow: 0 2px 5px rgba(51, 107, 85, 0.2) !important;
          transition: transform 0.15s ease, box-shadow 0.15s ease !important;
          cursor: pointer !important;
        }
        .workspace-calendar .fc-event:hover {
          transform: translateY(-1px) scale(1.01);
          box-shadow: 0 4px 12px rgba(51, 107, 85, 0.35) !important;
        }
        .workspace-calendar .fc-event.deleting-event {
          background: linear-gradient(135deg, #EF4444 0%, #B91C1C 100%) !important;
          border-color: #F87171 !important;
          animation: pulse-delete 0.7s infinite ease-in-out !important;
          box-shadow: 0 0 16px rgba(239, 68, 68, 0.6) !important;
        }
        @keyframes pulse-delete {
          0%, 100% { opacity: 0.95; transform: scale(1); }
          50% { opacity: 0.35; transform: scale(0.96); }
        }
        .workspace-calendar .fc-day-today {
          background: rgba(51, 107, 85, 0.05) !important;
        }
        .workspace-calendar .fc-timegrid-now-indicator-line {
          border-color: #336B55 !important;
          border-width: 2px !important;
        }
        .workspace-calendar .fc-timegrid-now-indicator-arrow {
          border-color: #336B55 !important;
          border-width: 5px !important;
        }
      `}</style>

      {/* Header controls bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 p-1.5 rounded-2xl border border-[#336B55]/20 bg-[var(--panel-bg)] shadow-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('today')}
            className="px-3 py-1 rounded-xl border border-panel-border bg-input-bg/70 text-xs font-semibold hover:border-[#336B55]/50 hover:bg-[#336B55]/10 hover:text-[#336B55] transition-all shadow-2xs"
          >
            Today
          </button>
          <div className="flex items-center gap-0.5 bg-input-bg/70 p-0.5 rounded-xl border border-panel-border">
            <button
              type="button"
              onClick={() => navigate('prev')}
              className="p-1 rounded-lg hover:bg-[#336B55]/10 hover:text-[#336B55] text-muted transition-all"
              aria-label="Previous"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              onClick={() => navigate('next')}
              className="p-1 rounded-lg hover:bg-[#336B55]/10 hover:text-[#336B55] text-muted transition-all"
              aria-label="Next"
            >
              <ChevronRight size={15} />
            </button>
          </div>
          {loading ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#336B55] bg-[#336B55]/10 px-2.5 py-1 rounded-full border border-[#336B55]/20 animate-pulse ml-1">
              <Loader2 size={12} className="animate-spin" /> Syncing…
            </span>
          ) : null}
        </div>

        {/* View Segmented Control Tabs */}
        <div className="flex bg-input-bg/70 p-0.5 rounded-xl border border-panel-border gap-0.5 shadow-2xs">
          {(
            [
              ['timeGridWeek', 'Week'],
              ['dayGridMonth', 'Month'],
              ['timeGridDay', 'Day'],
            ] as const
          ).map(([view, label]) => (
            <button
              key={view}
              type="button"
              onClick={() => changeView(view)}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all duration-200 ${
                currentView === view
                  ? 'bg-[#336B55] text-white shadow-sm'
                  : 'text-muted hover:text-foreground hover:bg-input-bg'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-panel-border overflow-hidden bg-[var(--panel-bg)] shadow-xs p-1">
        <FullCalendar
          ref={calendarRef}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="timeGridWeek"
          headerToolbar={false}
          height="auto"
          contentHeight={340}
          timeZone={timezone || 'local'}
          events={fcEvents}
          eventContent={renderEventContent}
          selectable
          selectMirror
          editable
          droppable={false}
          eventResizableFromStart
          nowIndicator
          slotMinTime="08:00:00"
          slotMaxTime="19:00:00"
          slotDuration="00:30:00"
          snapDuration="00:15:00"
          allDaySlot
          dayMaxEvents={2}
          datesSet={(info) => onRangeChange(info.start, info.end)}
          select={(info) => {
            onCreateFromSlot(info.start, info.end);
            calendarRef.current?.getApi().unselect();
          }}
          eventClick={(info) => {
            info.jsEvent.preventDefault();
          }}
          eventDrop={persistMove}
          eventResize={persistMove}
        />
      </div>

      {/* Render popover via React Portal directly into document.body to bypass parent CSS transform coordinates */}
      {isMounted && hoveredEvent
        ? createPortal(
            <div
              className="fixed z-[9999] w-80 p-3.5 rounded-2xl border border-[#336B55]/30 bg-[var(--panel-bg)] shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-150 pointer-events-auto text-foreground max-h-[360px] overflow-y-auto"
              style={{
                left: popoverPos.x,
                top: popoverPos.y,
                boxShadow: '0 20px 45px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(51, 107, 85, 0.2)',
              }}
              onMouseEnter={() => clearCloseTimer()}
              onMouseLeave={() => scheduleClosePopover()}
            >
              {confirmDeleteId === hoveredEvent.id ? (
                <div className="min-h-[220px] flex flex-col justify-between p-1 space-y-3 animate-in fade-in zoom-in-95 duration-150">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-red-500 font-bold text-xs pb-2 border-b border-red-500/20">
                      <div className="w-6 h-6 rounded-lg bg-red-500/15 flex items-center justify-center font-bold shrink-0">
                        <Trash2 size={14} />
                      </div>
                      <span className="text-xs">Delete from Google Calendar?</span>
                    </div>
                    <div className="text-xs text-foreground/90 leading-relaxed bg-red-500/5 p-2.5 rounded-xl border border-red-500/20">
                      Are you sure you want to delete <span className="font-bold text-foreground">"{hoveredEvent.title || 'Untitled Meeting'}"</span>? This cannot be undone.
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-panel-border/50">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-3.5 py-1.5 rounded-xl border border-panel-border bg-input-bg text-xs font-semibold hover:bg-card-bg transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        const ev = hoveredEvent;
                        setConfirmDeleteId(null);
                        setHoveredEvent(null);
                        if (ev && onDeleteEvent) {
                          setDeletingEventId(ev.id);
                          try {
                            await onDeleteEvent(ev);
                          } finally {
                            setDeletingEventId(null);
                          }
                        }
                      }}
                      className="px-4 py-1.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-xs font-bold shadow-md active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Confirm Delete</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Header Badge */}
                  <div className="flex items-center justify-between gap-2 mb-2 pb-2 border-b border-panel-border/60">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[#336B55]/15 text-[#336B55]">
                      <Sparkles size={11} /> Meeting Overview
                    </span>
                    {hoveredEvent.meet_link ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                        <Video size={11} /> Google Meet
                      </span>
                    ) : null}
                  </div>

                  {/* Meeting Title with Typewriter Effect */}
                  <h4 className="font-bold text-sm text-foreground mb-1 leading-snug">
                    <TypewriterText text={hoveredEvent.title || 'Untitled Meeting'} speed={18} />
                  </h4>

                  {/* Time & Date */}
                  <div className="flex items-center gap-1.5 text-xs text-muted font-medium mb-2.5">
                    <Clock size={13} className="text-[#336B55] shrink-0" />
                    <span>{formatEventTimeRange(hoveredEvent.start, hoveredEvent.end)}</span>
                  </div>

                  {/* Participants */}
                  <div className="space-y-1 mb-2.5 pt-2 border-t border-panel-border/40">
                    <div className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center justify-between mb-1">
                      <span className="flex items-center gap-1">
                        <Users size={12} className="text-[#336B55]" /> Participants ({attendeesList.length})
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto pr-0.5">
                      {attendeesList.map((email, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-input-bg/80 border border-panel-border text-[11px] font-medium text-foreground truncate max-w-full"
                        >
                          <span className="w-3.5 h-3.5 rounded-full bg-[#336B55] text-white flex items-center justify-center text-[8px] font-bold shrink-0">
                            {email.charAt(0).toUpperCase()}
                          </span>
                          <span className="truncate max-w-[190px]">{email}</span>
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Description / Agenda (with typewriter animation) */}
                  <div className="pt-2 border-t border-panel-border/40">
                    <div className="text-[10px] font-bold text-muted uppercase tracking-wider flex items-center gap-1 mb-1">
                      <FileText size={12} className="text-[#336B55]" /> Agenda & Notes
                    </div>
                    <div className="text-xs text-foreground/90 leading-relaxed bg-input-bg/50 p-2 rounded-xl border border-panel-border/50 max-h-20 overflow-y-auto">
                      <TypewriterText text={agendaText} speed={12} />
                    </div>
                  </div>

                  {/* Video Join & Action Footer */}
                  <div className="mt-3 pt-2.5 border-t border-panel-border/50 flex items-center justify-between gap-2">
                    {onDeleteEvent ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          clearCloseTimer();
                          setConfirmDeleteId(hoveredEvent.id);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-500/30 bg-red-500/10 text-red-500 hover:bg-red-500/20 text-xs font-bold transition-all cursor-pointer active:scale-95 shrink-0"
                        title="Delete meeting from Google Calendar"
                      >
                        <Trash2 size={13} />
                        <span>Delete</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-muted font-medium">
                        <Video size={14} className="text-[#336B55]" />
                        <span>Video Call</span>
                      </div>
                    )}

                    {hoveredEvent.meet_link ? (
                      <a
                        href={hoveredEvent.meet_link}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#336B55] hover:bg-[#3D7A62] text-white text-xs font-bold shadow-md hover:shadow-lg hover:scale-[1.02] active:scale-95 transition-all cursor-pointer truncate"
                      >
                        <span>Join Google Meet</span>
                        <ExternalLink size={13} />
                      </a>
                    ) : null}
                  </div>
                </>
              )}
            </div>,
            document.body
          )
        : null}

      <p className="text-[11px] text-muted mt-2.5 flex items-center gap-1.5">
        <CalendarIcon size={13} className="text-[#336B55]" />
        <span>Hover over any meeting card for detailed overview & typewriter agenda preview. Drag to reschedule or resize.</span>
      </p>
    </div>
  );
}

export { toIsoLocal };
