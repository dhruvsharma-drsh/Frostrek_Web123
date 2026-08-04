'use client';

import { X, ArrowRightLeft, ShieldCheck, Sparkles } from 'lucide-react';
import CreditManager from './CreditManager';

interface CreditAllocationModalProps {
  show: boolean;
  onClose: () => void;
  feature: {
    id: string;
    name: string;
    allocated_credits: number;
  };
  mainBalance: number;
  onSuccess: () => void;
}

export default function CreditAllocationModal({ 
  show, 
  onClose, 
  feature, 
  mainBalance,
  onSuccess 
}: CreditAllocationModalProps) {
  
  if (!show || !feature) return null;

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200">
      {/* Modal shell — solid bg in dark, white in light */}
      <div
        className="w-full max-w-[560px] overflow-hidden flex flex-col shadow-2xl animate-in zoom-in-95 duration-250 border border-panel-border rounded-[32px]"
        style={{ background: 'var(--modal-bg, var(--panel-bg))' }}
      >
        {/* ── Gradient accent bar at top ── */}
        <div className="h-1 w-full bg-gradient-to-r from-[#00BFA6] via-[#00d4ff] to-[#7c3aed]" />

        {/* ── Header ── */}
        <div className="px-8 pt-7 pb-5 flex items-center justify-between border-b border-panel-border bg-input-bg">
          <div className="flex items-center gap-4">
            {/* Icon badge */}
            <div className="relative">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#00BFA6] to-[#00d4ff] flex items-center justify-center shadow-lg shadow-blue-500/25">
                <ArrowRightLeft size={26} className="text-white" />
              </div>
              <div className="absolute -top-1 -right-1 w-5 h-5 bg-gradient-to-br from-[#7c3aed] to-[#00BFA6] rounded-full flex items-center justify-center">
                <Sparkles size={10} className="text-white" />
              </div>
            </div>
            <div>
              <h2 className="font-bold text-xl text-foreground leading-tight">Plan & Usage</h2>
              <div className="flex items-center gap-1.5 mt-1">
                <span className="text-sm font-bold text-muted uppercase tracking-[0.18em]">{feature.name}</span>
                <ShieldCheck size={11} className="text-[#00BFA6]" />
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl bg-panel border border-panel-border text-muted hover:text-foreground hover:bg-input-bg transition-all"
          >
            <X size={18} />
          </button>
        </div>

        {/* ── Body ── */}
        <div className="px-8 py-6 bg-panel">
          <CreditManager 
            feature={feature}
            mainBalance={mainBalance}
            onSuccess={onSuccess}
          />
        </div>
        
        {/* ── Footer ── */}
        <div className="px-8 py-4 bg-input-bg border-t border-panel-border flex items-center justify-between">
          <p className="text-xs font-bold text-muted opacity-40 uppercase tracking-[0.2em]">Management Interface v2.0</p>
          <div className="flex items-center gap-1.5">
            <div className="w-1.5 h-1.5 rounded-full bg-[#00BFA6] animate-pulse" />
            <span className="text-xs font-bold text-[#00BFA6] uppercase tracking-widest opacity-70">Live</span>
          </div>
        </div>
      </div>
    </div>
  );
}
