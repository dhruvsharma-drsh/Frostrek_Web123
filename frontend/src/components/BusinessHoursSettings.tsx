'use client';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { Clock, CheckCircle, ChevronUp, ChevronDown } from 'lucide-react';
import { useTheme } from 'next-themes';

// Generate hour options (00-23)
const HOURS = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, '0'));
// Generate minute options (00, 15, 30, 45)
const MINUTES = ['00', '15', '30', '45'];

interface TimePickerProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  isDark: boolean;
}

function TimePicker({ value, onChange, label, isDark }: TimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  
  const [hours, minutes] = value.split(':');

  // Handle click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        handleClose();
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  // Handle escape key
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && isOpen) handleClose();
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [isOpen]);

  const handleOpen = () => {
    setIsOpen(true);
    setIsAnimating(true);
  };

  const handleClose = () => {
    setIsAnimating(false);
    setTimeout(() => setIsOpen(false), 200);
  };

  const handleToggle = () => {
    if (isOpen) handleClose();
    else handleOpen();
  };

  const setHour = (h: string) => {
    onChange(`${h}:${minutes}`);
  };

  const setMinute = (m: string) => {
    onChange(`${hours}:${m}`);
  };

  const inp: React.CSSProperties = {
    background: isDark ? 'rgba(24, 24, 28, 0.8)' : 'var(--input-bg)',
    border: isDark ? '1px solid rgba(255, 255, 255, 0.08)' : '1px solid var(--border-strong)',
    borderRadius: 10,
    padding: '10px 13px',
    color: 'var(--foreground)',
    fontSize: 13,
    outline: 'none',
    width: '100%',
    cursor: 'pointer',
    transition: 'all 0.2s',
  };

  const lbl: React.CSSProperties = {
    display: 'block',
    fontSize: 10,
    color: 'var(--text-muted-heavy)',
    marginBottom: 6,
    fontWeight: 600,
    letterSpacing: '0.05em',
    textTransform: 'uppercase' as const,
  };

  return (
    <div ref={dropdownRef} style={{ position: 'relative' }}>
      <label style={lbl}>{label}</label>
      <button
        onClick={handleToggle}
        style={{
          ...inp,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderColor: isOpen 
            ? (isDark ? 'rgba(59, 130, 246, 0.3)' : 'var(--blue-accent)')
            : (isDark ? 'rgba(255, 255, 255, 0.08)' : 'var(--border-strong)'),
          boxShadow: isOpen 
            ? (isDark ? '0 0 0 2px rgba(59, 130, 246, 0.15)' : '0 0 0 2px rgba(59, 130, 246, 0.1)')
            : 'none' }}
      >
        <span>{value}</span>
        <Clock size={14} style={{ color: 'var(--text-muted)' }} />
      </button>

      {isOpen && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: 0,
          right: 0,
          marginTop: 6,
          padding: '12px',
          background: isDark 
            ? 'linear-gradient(135deg, rgba(18, 18, 22, 0.98) 0%, rgba(24, 24, 30, 0.98) 100%)'
            : '#ffffff',
          border: isDark 
            ? '1px solid rgba(59, 130, 246, 0.15)'
            : '1px solid var(--border-strong)',
          borderRadius: 12,
          zIndex: 999,
          boxShadow: isDark 
            ? '0 8px 32px rgba(59, 130, 246, 0.25), 0 16px 48px rgba(56, 189, 248, 0.15), 0 24px 64px rgba(0, 0, 0, 0.4)'
            : '0 8px 32px rgba(59, 130, 246, 0.15), 0 4px 16px rgba(0, 0, 0, 0.08)',
          opacity: isAnimating ? 1 : 0,
          transform: isAnimating ? 'translateY(0) scaleY(1)' : 'translateY(-10px) scaleY(0.95)',
          transformOrigin: 'top center',
          transition: 'opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1), transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)' }}>
          <div style={{ display: 'flex', gap: 12 }}>
            {/* Hours column */}
            <div style={{ flex: 1 }}>
              <div style={{ 
                fontSize: 9, 
                color: isDark ? 'rgba(125, 211, 252, 0.8)' : 'var(--blue-accent)',
                fontWeight: 600,
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
                marginBottom: 8,
                textAlign: 'center' }}>
                Hour
              </div>
              <div style={{ 
                maxHeight: 180, 
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 2 }}>
                {HOURS.map(h => (
                  <button
                    key={h}
                    onClick={() => setHour(h)}
                    style={{
                      padding: '8px 12px',
                      border: 'none',
                      borderRadius: 6,
                      background: hours === h 
                        ? (isDark ? 'rgba(59, 130, 246, 0.2)' : 'rgba(59, 130, 246, 0.1)')
                        : 'transparent',
                      color: hours === h 
                        ? (isDark ? '#7dd3fc' : '#0077ff')
                        : 'var(--foreground)',
                      fontSize: 13,
                      fontWeight: hours === h ? 600 : 400,
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                      textAlign: 'center' }}
                    onMouseEnter={e => {
                      if (hours !== h) {
                        e.currentTarget.style.background = isDark 
                          ? 'rgba(59, 130, 246, 0.08)' 
                          : 'rgba(59, 130, 246, 0.05)';
                      }
                    }}
                    onMouseLeave={e => {
                      if (hours !== h) {
                        e.currentTarget.style.background = 'transparent';
                      }
                    }}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            {/* Separator */}
            <div style={{ 
              width: 1, 
              background: isDark ? 'rgba(255, 255, 255, 0.06)' : 'var(--border-strong)',
              margin: '20px 0' }} />

            {/* Minutes column */}
            <div style={{ flex: 1 }}>
              <div style={{ 
                fontSize: 9, 
                color: isDark ? 'rgba(125, 211, 252, 0.8)' : 'var(--blue-accent)',
                fontWeight: 600,
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
                marginBottom: 8,
                textAlign: 'center' }}>
                Min
              </div>
              <div style={{ 
                display: 'flex',
                flexDirection: 'column',
                gap: 2 }}>
                {MINUTES.map(m => (
                  <button
                    key={m}
                    onClick={() => setMinute(m)}
                    style={{
                      padding: '8px 12px',
                      border: 'none',
                      borderRadius: 6,
                      background: minutes === m 
                        ? (isDark ? 'rgba(59, 130, 246, 0.2)' : 'rgba(59, 130, 246, 0.1)')
                        : 'transparent',
                      color: minutes === m 
                        ? (isDark ? '#7dd3fc' : '#0077ff')
                        : 'var(--foreground)',
                      fontSize: 13,
                      fontWeight: minutes === m ? 600 : 400,
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                      textAlign: 'center' }}
                    onMouseEnter={e => {
                      if (minutes !== m) {
                        e.currentTarget.style.background = isDark 
                          ? 'rgba(59, 130, 246, 0.08)' 
                          : 'rgba(59, 130, 246, 0.05)';
                      }
                    }}
                    onMouseLeave={e => {
                      if (minutes !== m) {
                        e.currentTarget.style.background = 'transparent';
                      }
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Done button */}
          <button
            onClick={handleClose}
            style={{
              width: '100%',
              marginTop: 12,
              padding: '8px 16px',
              background: isDark 
                ? 'linear-gradient(135deg, #3b82f6 0%, #60a5fa 100%)'
                : 'linear-gradient(135deg, #0077ff 0%, #00a8ff 100%)',
              border: 'none',
              borderRadius: 8,
              color: '#fff',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s',
              boxShadow: isDark ? '0 4px 12px rgba(59, 130, 246, 0.3)' : 'none' }}
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}

export default function BusinessHoursSettings({ tenantId }: { tenantId: string }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'ok' | 'err'>('idle');

  useEffect(() => {
    async function fetchHours() {
      if (!tenantId) return;
      const { data } = await supabase
        .from('bot_config')
        .select('meeting_start_time, meeting_end_time')
        .eq('tenant_id', tenantId)
        .single();
      if (data?.meeting_start_time) setStartTime(data.meeting_start_time);
      if (data?.meeting_end_time)   setEndTime(data.meeting_end_time);
    }
    fetchHours();
  }, [tenantId]);

  const handleSave = async () => {
    setIsSaving(true);
    setStatus('saving');
    const { error } = await supabase
      .from('bot_config')
      .update({ meeting_start_time: startTime, meeting_end_time: endTime })
      .eq('tenant_id', tenantId);
    setIsSaving(false);
    setStatus(error ? 'err' : 'ok');
    if (!error) setTimeout(() => setStatus('idle'), 3000);
  };

  return (
    <div className="business-hours-card" style={{
      background: isDark 
        ? 'linear-gradient(135deg, rgba(18, 18, 22, 0.95) 0%, rgba(24, 24, 30, 0.9) 100%)'
        : 'var(--panel-bg)',
      backdropFilter: 'var(--panel-backdrop)',
      boxShadow: isDark 
        ? '0 4px 24px rgba(59, 130, 246, 0.12), 0 8px 32px rgba(56, 189, 248, 0.06)'
        : 'var(--neu-shadow)',
      border: isDark 
        ? '1px solid rgba(255, 255, 255, 0.06)'
        : '1px solid var(--panel-border)',
      borderRadius: 16,
      padding: '24px 28px',
      position: 'relative',
      zIndex: 1,
      transition: 'all 0.3s ease' }}>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <div style={{
          width: 30, height: 30, borderRadius: 8,
          background: 'rgba(0,212,255,0.1)', border: '1px solid rgba(0,212,255,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#00d4ff' }}>
          <Clock size={15} />
        </div>
        <div style={{ fontWeight: 500, fontSize: 14, color: 'var(--foreground)' }}>
          AI Scheduler Settings
        </div>
      </div>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20, marginTop: 0, lineHeight: 1.5 }}>
        Set the hours your AI assistant is allowed to book meetings.
      </p>


      {/* Time pickers */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'end', gap: 12, marginBottom: 20 }}>
        <TimePicker 
          value={startTime} 
          onChange={setStartTime} 
          label="Start Time"
          isDark={isDark}
        />
        <span style={{ fontSize: 13, color: 'var(--text-muted)', paddingBottom: 11 }}>to</span>
        <TimePicker 
          value={endTime} 
          onChange={setEndTime} 
          label="End Time"
          isDark={isDark}
        />
      </div>

      {/* Footer */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{
          fontSize: 13,
          color: status === 'err' ? '#ef4444' : status === 'ok' ? '#3b82f6' : 'transparent',
          display: 'flex', alignItems: 'center', gap: 5 }}>
          {status === 'ok' && <><CheckCircle size={13}/> Business hours updated!</>}
          {status === 'err' && 'Failed to save settings.'}
          {status === 'saving' && 'Saving...'}
        </span>
        <button
          onClick={handleSave}
          disabled={isSaving}
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '9px 18px',
            background: isSaving 
              ? 'rgba(255,255,255,0.06)' 
              : (isDark 
                  ? 'linear-gradient(135deg, #3b82f6 0%, #60a5fa 100%)' 
                  : 'linear-gradient(135deg, #00d4ff, #0055ff)'),
            border: 'none', 
            borderRadius: 9,
            color: '#fff', 
            cursor: isSaving ? 'not-allowed' : 'pointer',
            fontWeight: 500, 
            fontSize: 13,
            opacity: isSaving ? 0.6 : 1, 
            transition: 'all 0.2s',
            boxShadow: isDark && !isSaving 
              ? '0 4px 16px rgba(59, 130, 246, 0.3)' 
              : 'none' }}
          onMouseEnter={e => { if (!isSaving) (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(0)'; }}
        >
          {isSaving ? 'Saving...' : 'Save Changes'}
        </button>
      </div>
    </div>
  );
}

