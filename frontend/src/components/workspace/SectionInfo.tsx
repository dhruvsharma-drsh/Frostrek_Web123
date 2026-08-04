'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

export type InfoBullet = { title: string; body: string };

type SectionInfoProps = {
  title: string;
  summary: string;
  items?: InfoBullet[];
  /** Prefer panel alignment relative to the button */
  align?: 'left' | 'right';
  className?: string;
};

const HIDE_DELAY_MS = 280;
const FADE_MS = 200;

/** Compact (i) button that shows a detailed help popover on hover. */
export default function SectionInfo({
  title,
  summary,
  items = [],
  align = 'left',
  className = '',
}: SectionInfoProps) {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [shown, setShown] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const overTrigger = useRef(false);
  const overPanel = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showRaf = useRef<number | null>(null);
  const panelId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  const clearHideTimers = () => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    if (unmountTimer.current) {
      clearTimeout(unmountTimer.current);
      unmountTimer.current = null;
    }
  };

  const showPanel = () => {
    clearHideTimers();
    setVisible(true);
    if (showRaf.current) cancelAnimationFrame(showRaf.current);
    // Next frame so the enter transition runs from opacity-0
    showRaf.current = requestAnimationFrame(() => {
      showRaf.current = requestAnimationFrame(() => setShown(true));
    });
  };

  const hidePanel = () => {
    // Only hide when cursor left both trigger and panel
    if (overTrigger.current || overPanel.current) return;
    clearHideTimers();
    setShown(false);
    unmountTimer.current = setTimeout(() => {
      if (!overTrigger.current && !overPanel.current) {
        setVisible(false);
      }
    }, FADE_MS);
  };

  const scheduleHide = () => {
    clearHideTimers();
    hideTimer.current = setTimeout(hidePanel, HIDE_DELAY_MS);
  };

  const onTriggerEnter = () => {
    overTrigger.current = true;
    showPanel();
  };

  const onTriggerLeave = () => {
    overTrigger.current = false;
    scheduleHide();
  };

  const onPanelEnter = () => {
    overPanel.current = true;
    clearHideTimers();
    setShown(true);
  };

  const onPanelLeave = () => {
    overPanel.current = false;
    scheduleHide();
  };

  useEffect(
    () => () => {
      clearHideTimers();
      if (showRaf.current) cancelAnimationFrame(showRaf.current);
    },
    [],
  );

  useLayoutEffect(() => {
    if (!visible || !mounted) return;

    const place = () => {
      const btn = rootRef.current;
      const panel = panelRef.current;
      if (!btn || !panel) return;

      const rect = btn.getBoundingClientRect();
      const width = Math.min(352, window.innerWidth - 16);
      const gap = 6;
      panel.style.width = `${width}px`;

      let left = align === 'right' ? rect.right - width : rect.left;
      left = Math.max(8, Math.min(left, window.innerWidth - width - 8));

      const panelH = panel.offsetHeight;
      const spaceBelow = window.innerHeight - rect.bottom - gap;
      const spaceAbove = rect.top - gap;
      const openAbove = spaceBelow < panelH && spaceAbove > spaceBelow;

      const top = openAbove
        ? Math.max(8, rect.top - gap - panelH)
        : Math.min(rect.bottom + gap, window.innerHeight - panelH - 8);

      panel.dataset.placement = openAbove ? 'above' : 'below';
      panel.style.top = `${top}px`;
      panel.style.left = `${left}px`;
    };

    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [visible, mounted, align, items.length, summary, title]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        overTrigger.current = false;
        overPanel.current = false;
        clearHideTimers();
        setShown(false);
        unmountTimer.current = setTimeout(() => setVisible(false), FADE_MS);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [visible]);

  return (
    <div
      ref={rootRef}
      className={`relative inline-flex ${className}`}
      onMouseEnter={onTriggerEnter}
      onMouseLeave={onTriggerLeave}
      onFocus={onTriggerEnter}
      onBlur={(e) => {
        if (rootRef.current?.contains(e.relatedTarget as Node)) return;
        if (panelRef.current?.contains(e.relatedTarget as Node)) return;
        onTriggerLeave();
      }}
    >
      <button
        type="button"
        aria-label={`About ${title}`}
        aria-expanded={shown}
        aria-describedby={shown ? panelId : undefined}
        tabIndex={0}
        className={`inline-flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-bold transition-colors ${
          shown
            ? 'border-[#336B55] bg-[#336B55] text-white'
            : 'border-panel-border text-muted hover:border-[#336B55] hover:text-[#336B55]'
        }`}
      >
        <Info size={12} strokeWidth={2.5} />
      </button>

      {visible && mounted
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="tooltip"
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                zIndex: 9999,
              }}
              className={`rounded-xl border border-panel-border bg-white p-3.5 shadow-xl text-[#1a1a1a] transition-[opacity,transform] duration-200 ease-out ${
                shown
                  ? 'opacity-100 translate-y-0 scale-100'
                  : 'opacity-0 -translate-y-1 scale-[0.98]'
              }`}
              onMouseEnter={onPanelEnter}
              onMouseLeave={onPanelLeave}
            >
              {/* Invisible bridge so moving from (i) → panel doesn't drop hover */}
              <div
                aria-hidden
                className="absolute left-0 right-0 h-3"
                style={{
                  top: '-12px',
                }}
              />
              <div className="text-sm font-bold text-[#1a1a1a]">{title}</div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#555]">{summary}</p>
              {items.length ? (
                <ul className="mt-3 space-y-2.5 border-t border-black/10 pt-3">
                  {items.map((item) => (
                    <li key={item.title}>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-[#333]">
                        {item.title}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-[#555]">{item.body}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function LabelWithInfo({
  label,
  info,
}: {
  label: string;
  info: Omit<SectionInfoProps, 'className'>;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-xs font-bold text-muted uppercase">{label}</span>
      <SectionInfo {...info} />
    </span>
  );
}
