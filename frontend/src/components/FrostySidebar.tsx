'use client';
// src/components/FrostySidebar.tsx
// Enterprise-grade premium sidebar for the Frosty AI platform
// Inspired by Linear, Vercel, Stripe, Raycast, Arc Browser, Apple Vision Pro

import { useEffect, useState, useRef, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutDashboard, Bot, BookOpen, BarChart3,
  Plug, CreditCard, Settings, ChevronRight, ChevronDown,
  Menu, Globe, MessageCircle, Share2, Smartphone, UserRound,
  Snowflake, Crown, ChevronLeft, Sparkles, ArrowRight, FileText,
} from 'lucide-react';
import './frosty-sidebar.css';

// ─── Types ─────────────────────────────────────────────────────────────────────
interface Tenant {
  id: string;
  owner_name: string;
  owner_email: string;
  company_name: string;
  plan: string;
  credits_remaining: number;
  credits_used: number;
  tokens_used: number;
  api_key: string;
  status: string;
  onboarding_completed: boolean;
  bot_name?: string;
}

interface FrostySidebarProps {
  tenant: Tenant | null;
  open: boolean;
  onClose: () => void;
  onLogout: () => void;
  isExpanded: boolean;
  setIsExpanded: (v: boolean) => void;
}

// ─── Constants ─────────────────────────────────────────────────────────────────
const SERVICE_ITEMS = [
  { id: 'website',  name: 'Web Agent',           icon: <Globe size={16} /> },
  { id: 'whatsapp', name: 'WA Agent',            icon: <MessageCircle size={16} /> },
  { id: 'social',   name: 'Social Media Agent',  icon: <Share2 size={16} /> },
  { id: 'web-wa',   name: 'Website + WhatsApp',  icon: <Smartphone size={16} /> },
];

const SPRING = { type: 'spring' as const, stiffness: 300, damping: 30 };
const GLIDE = { duration: 0.25, ease: [0.22, 0.61, 0.36, 1] as const };

// ─── Stagger Animation Variants ────────────────────────────────────────────────
const containerVariants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.06,
      delayChildren: 0.15,
    },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 15 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ease: [0.22, 0.61, 0.36, 1] as [number, number, number, number] },
  },
};

// ─── Component ─────────────────────────────────────────────────────────────────
export default function FrostySidebar({
  tenant,
  open,
  onClose,
  onLogout,
  isExpanded,
  setIsExpanded,
}: FrostySidebarProps) {
  const router = useRouter();
  const pathname = usePathname();

  const isServicesActive =
    pathname.startsWith('/dashboard/services') ||
    pathname.startsWith('/dashboard/social') ||
    pathname.startsWith('/dashboard/website') ||
    pathname.startsWith('/dashboard/whatsapp') ||
    pathname.startsWith('/dashboard/combined');

  const [servicesOpen, setServicesOpen] = useState(isServicesActive);
  const [activePopup, setActivePopup] = useState<string | null>(null);
  const [renderedPopup, setRenderedPopup] = useState<string | null>(null);
  const [isPopupVisible, setIsPopupVisible] = useState(false);
  const POPUP_EXIT_MS = 280;

  // Popup enter/exit
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (activePopup) {
      setRenderedPopup(activePopup);
      requestAnimationFrame(() => setIsPopupVisible(true));
    } else {
      setIsPopupVisible(false);
      timer = setTimeout(() => setRenderedPopup(null), POPUP_EXIT_MS);
    }
    return () => clearTimeout(timer);
  }, [activePopup]);

  // Close services dropdown if sidebar collapses
  useEffect(() => {
    setServicesOpen(isExpanded && isServicesActive);
    setActivePopup(null);
  }, [isExpanded, isServicesActive]);

  useEffect(() => {
    if (!isExpanded) setServicesOpen(false);
  }, [isExpanded]);

  // ── Navigation Items ──
  const navItems = [
    { icon: <LayoutDashboard size={22} />, label: 'Overview',       href: '/dashboard',              active: pathname === '/dashboard' },
    { icon: <Bot size={22} />,             label: 'Services',       href: '/dashboard/services',     active: isServicesActive, hasChildren: true },
    { icon: <BookOpen size={22} />,        label: 'Knowledge Base', href: '/dashboard/knowledge',    active: pathname.startsWith('/dashboard/knowledge') },
    { icon: <FileText size={22} />,        label: 'Proposals',      href: '/dashboard/proposals',    active: pathname.startsWith('/dashboard/proposals') },
    { icon: <BarChart3 size={22} />,       label: 'Analytics',      href: '/dashboard/analytics',    active: pathname.startsWith('/dashboard/analytics') },
    { icon: <Plug size={22} />,            label: 'Integrations',   href: '/dashboard/integrations', active: pathname.startsWith('/dashboard/integrations') },
    { icon: <CreditCard size={22} />,      label: 'Billing',        href: '/dashboard/billing',      active: pathname.startsWith('/dashboard/billing') },
    { icon: <Settings size={22} />,        label: 'Settings',       href: '/dashboard/settings',     active: pathname.startsWith('/dashboard/settings') },
  ];

  const handleServiceClick = (svcId: string) => {
    const routes: Record<string, string> = {
      'website': '/dashboard/website',
      'whatsapp': '/dashboard/whatsapp',
      'social': '/dashboard/social',
      'web-wa': '/dashboard/combined',
    };
    router.push(routes[svcId] || `/dashboard/services?type=${svcId}`);
    onClose();
    setActivePopup(null);
  };

  const planBadgeClass =
    tenant?.plan === 'pro'
      ? 'frosty-plan-badge frosty-plan-badge--pro'
      : tenant?.plan === 'starter'
        ? 'frosty-plan-badge frosty-plan-badge--starter'
        : 'frosty-plan-badge frosty-plan-badge--free';

  const sidebarWidth = isExpanded ? 280 : 80;

  return (
    <>
      {/* Mobile Overlay */}
      <AnimatePresence>
        {open && (
          <motion.div
            className="frosty-sidebar-overlay lg:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            onClick={onClose}
          />
        )}
      </AnimatePresence>

      {/* ── Sidebar Container ── */}
      <aside
        className={`frosty-sidebar ${!open ? 'frosty-sidebar-hidden-mobile' : ''}`}
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          height: '100vh',
          width: sidebarWidth,
          background: 'linear-gradient(180deg, #050A18 0%, #081328 45%, #061020 100%)',
          borderRight: '1px solid rgba(255,255,255,0.08)',
          borderRadius: '0 28px 28px 0',
          zIndex: 50,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          backdropFilter: 'blur(30px)',
          opacity: 0.98,
          transition: 'width 0.4s cubic-bezier(0.22,0.61,0.36,1)' }}
      >
        {/* Ambient Glow Layers */}
        <div className="frosty-sidebar-glow-bottom" />
        <div className="frosty-sidebar-glow-logo" />

        {/* ── Logo Area ── */}
        <div
          style={{
            padding: isExpanded ? '24px 20px 16px' : '24px 0 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: isExpanded ? 'space-between' : 'center',
            position: 'relative',
            zIndex: 2,
            borderBottom: '1px solid rgba(255,255,255,0.06)' }}
        >
          <Link href="/" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 12 }}>
            {/* Snowflake Logo */}
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(37,99,255,0.2), rgba(37,99,255,0.05))',
                border: '1px solid rgba(37,99,255,0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 0 20px rgba(37,99,255,0.2)',
                flexShrink: 0 }}
            >
              <Snowflake size={22} strokeWidth={1.8} color="#5CA9FF" />
            </div>
            {isExpanded && (
              <motion.span
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3 }}
                style={{
                  fontWeight: 700,
                  fontSize: 28,
                  color: '#FFFFFF',
                  letterSpacing: '-1px',
                  lineHeight: 1
                }}
              >
                Frosty
              </motion.span>
            )}
          </Link>

          {/* Collapse / Expand Button */}
          {isExpanded ? (
            <button
              className="frosty-collapse-btn"
              onClick={() => setIsExpanded(false)}
              aria-label="Collapse sidebar"
            >
              <ChevronLeft size={16} />
            </button>
          ) : (
            <div style={{ position: 'absolute', bottom: -20, left: '50%', transform: 'translateX(-50%)' }}>
              {/* Show expand on hover below logo in collapsed */}
            </div>
          )}
        </div>

        {/* Collapsed Expand Toggle */}
        {!isExpanded && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0', position: 'relative', zIndex: 2 }}>
            <button
              className="frosty-collapse-btn"
              onClick={() => setIsExpanded(true)}
              aria-label="Expand sidebar"
            >
              <Menu size={16} />
            </button>
          </div>
        )}

        {/* ── Workspace Card ── */}
        {tenant && isExpanded && (
          <motion.div
            className="frosty-workspace-card"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.1 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {/* Company Avatar */}
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, rgba(37,99,255,0.25), rgba(92,169,255,0.1))',
                  border: '1px solid rgba(37,99,255,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 15,
                  fontWeight: 700,
                  color: '#5CA9FF',
                  fontFamily: "'Inter', sans-serif",
                  flexShrink: 0 }}
              >
                {(tenant.company_name || 'F').charAt(0).toUpperCase()}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontFamily: "'Outfit', sans-serif",
                    fontWeight: 600,
                    fontSize: 13,
                    color: '#FFFFFF',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis' }}
                >
                  {tenant.company_name}
                </div>
                <div
                  style={{
                    fontFamily: "'Inter', sans-serif",
                    fontSize: 11,
                    color: '#7A88A8',
                    marginTop: 2,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis' }}
                >
                  {tenant.owner_email}
                </div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <span className={planBadgeClass}>
                <span
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: '50%',
                    background: 'currentColor',
                    display: 'inline-block' }}
                />
                {tenant.plan || 'free'} plan
              </span>
            </div>
          </motion.div>
        )}

        {/* ── Navigation ── */}
        <nav
          className="frosty-sidebar-nav"
          style={{
            flex: 1,
            padding: isExpanded ? '12px 12px' : '12px 8px',
            overflowY: 'auto',
            overflowX: 'hidden',
            position: 'relative',
            zIndex: 2 }}
        >
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="visible"
          >
            {navItems.map((item) => (
              <motion.div key={item.href} variants={itemVariants}>
                {/* Nav Item */}
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    if (item.hasChildren) {
                      if (isExpanded) {
                        setServicesOpen((prev) => !prev);
                      } else {
                        setActivePopup(activePopup === item.label ? null : item.label);
                      }
                    } else {
                      router.push(item.href);
                      onClose();
                    }
                  }}
                  className={item.active ? 'frosty-nav-item-active' : ''}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: isExpanded ? 14 : 0,
                    justifyContent: isExpanded ? 'flex-start' : 'center',
                    height: 52,
                    padding: isExpanded ? '0 16px' : '0',
                    borderRadius: 16,
                    border: 'none',
                    cursor: 'pointer',
                    marginBottom: 4,
                    position: 'relative',
                    fontFamily: "'Outfit', sans-serif",
                    fontSize: 14,
                    fontWeight: item.active ? 600 : 500,
                    textAlign: 'left',
                    transition: 'all 250ms cubic-bezier(0.22,0.61,0.36,1)',
                    ...(item.active
                      ? {
                          background: 'linear-gradient(90deg, #2563FF, #1A49D7)',
                          color: '#FFFFFF',
                          boxShadow: '0 15px 40px rgba(37,99,255,0.35)',
                        }
                      : {
                          background: 'transparent',
                          color: '#A6B1CF',
                        }) }}
                  onMouseEnter={(e) => {
                    if (!item.active) {
                      (e.currentTarget as HTMLButtonElement).style.background = 'rgba(37,99,255,0.08)';
                      (e.currentTarget as HTMLButtonElement).style.color = '#FFFFFF';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!item.active) {
                      (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                      (e.currentTarget as HTMLButtonElement).style.color = '#A6B1CF';
                    }
                  }}
                >
                  {/* Active Indicator */}
                  {item.active && <div className="frosty-active-indicator" />}

                  {/* Ambient glow behind active item */}
                  <div className="frosty-sidebar-glow-active" />

                  {/* Icon */}
                  <div
                    style={{
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: item.active ? 1 : 0.7,
                      transition: 'opacity 250ms' }}
                  >
                    {item.icon}
                  </div>

                  {/* Label */}
                  {isExpanded && (
                    <span style={{ whiteSpace: 'nowrap', transition: 'opacity 0.2s' }}>
                      {item.label}
                    </span>
                  )}

                  {/* Chevron for services */}
                  {isExpanded && item.hasChildren && (
                    <span
                      style={{
                        marginLeft: 'auto',
                        display: 'flex',
                        transition: 'transform 0.25s cubic-bezier(0.22,0.61,0.36,1)',
                        transform: servicesOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }}
                    >
                      <ChevronDown size={14} />
                    </span>
                  )}

                  {/* Active chevron */}
                  {isExpanded && !item.hasChildren && item.active && (
                    <ChevronRight size={14} style={{ marginLeft: 'auto', opacity: 0.7 }} />
                  )}
                </motion.button>

                {/* ── Services Sub-Menu (Expanded) ── */}
                {item.hasChildren && (
                  <div
                    className="frosty-submenu-wrapper"
                    style={{
                      maxHeight: isExpanded && servicesOpen ? `${SERVICE_ITEMS.length * 44}px` : '0px' }}
                  >
                    <div style={{ paddingLeft: 20, paddingTop: 4, paddingBottom: 4 }}>
                      {SERVICE_ITEMS.map((svc) => (
                        <motion.button
                          key={svc.id}
                          whileHover={{ scale: 1.02 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleServiceClick(svc.id);
                          }}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '9px 12px',
                            borderRadius: 12,
                            border: 'none',
                            cursor: 'pointer',
                            marginBottom: 2,
                            background: 'transparent',
                            color: '#7A88A8',
                            fontFamily: "'Inter', sans-serif",
                            fontSize: 12,
                            fontWeight: 500,
                            textAlign: 'left',
                            transition: 'all 200ms cubic-bezier(0.22,0.61,0.36,1)' }}
                          onMouseEnter={(e) => {
                            (e.currentTarget as HTMLButtonElement).style.color = '#5CA9FF';
                            (e.currentTarget as HTMLButtonElement).style.background = 'rgba(37,99,255,0.08)';
                          }}
                          onMouseLeave={(e) => {
                            (e.currentTarget as HTMLButtonElement).style.color = '#7A88A8';
                            (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                          }}
                        >
                          <span style={{ opacity: 0.6 }}>{svc.icon}</span>
                          <span>{svc.name}</span>
                        </motion.button>
                      ))}
                    </div>
                  </div>
                )}
              </motion.div>
            ))}

            {/* Profile nav item */}
            <motion.div variants={itemVariants}>
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  router.push('/dashboard/profile');
                  onClose();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: isExpanded ? 14 : 0,
                  justifyContent: isExpanded ? 'flex-start' : 'center',
                  height: 52,
                  padding: isExpanded ? '0 16px' : '0',
                  borderRadius: 16,
                  border: 'none',
                  cursor: 'pointer',
                  marginBottom: 4,
                  position: 'relative',
                  fontFamily: "'Outfit', sans-serif",
                  fontSize: 14,
                  fontWeight: pathname.startsWith('/dashboard/profile') ? 600 : 500,
                  textAlign: 'left',
                  transition: 'all 250ms cubic-bezier(0.22,0.61,0.36,1)',
                  ...(pathname.startsWith('/dashboard/profile')
                    ? {
                        background: 'linear-gradient(90deg, #2563FF, #1A49D7)',
                        color: '#FFFFFF',
                        boxShadow: '0 15px 40px rgba(37,99,255,0.35)',
                      }
                    : {
                        background: 'transparent',
                        color: '#A6B1CF',
                      }) }}
                onMouseEnter={(e) => {
                  if (!pathname.startsWith('/dashboard/profile')) {
                    (e.currentTarget as HTMLButtonElement).style.background = 'rgba(37,99,255,0.08)';
                    (e.currentTarget as HTMLButtonElement).style.color = '#FFFFFF';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!pathname.startsWith('/dashboard/profile')) {
                    (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                    (e.currentTarget as HTMLButtonElement).style.color = '#A6B1CF';
                  }
                }}
              >
                {pathname.startsWith('/dashboard/profile') && <div className="frosty-active-indicator" />}
                <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: pathname.startsWith('/dashboard/profile') ? 1 : 0.7 }}>
                  <UserRound size={22} />
                </div>
                {isExpanded && <span style={{ whiteSpace: 'nowrap' }}>Profile</span>}
                {isExpanded && pathname.startsWith('/dashboard/profile') && (
                  <ChevronRight size={14} style={{ marginLeft: 'auto', opacity: 0.7 }} />
                )}
              </motion.button>
            </motion.div>
          </motion.div>
        </nav>

        {/* ── Collapsed Services Popup ── */}
        <AnimatePresence>
          {renderedPopup && !isExpanded && (
            <>
              <div
                style={{ position: 'fixed', inset: 0, zIndex: 80 }}
                onClick={() => setActivePopup(null)}
              />
              <motion.div
                className="frosty-collapsed-popup"
                initial={{ opacity: 0, x: -8, scale: 0.95 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -8, scale: 0.95 }}
                transition={GLIDE}
                style={{ top: 180 }}
              >
                <div
                  style={{
                    padding: '0 12px 12px',
                    fontSize: 11,
                    fontWeight: 700,
                    color: '#5CA9FF',
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    fontFamily: "'Inter', sans-serif" }}
                >
                  {activePopup}
                </div>
                {SERVICE_ITEMS.map((svc, index) => (
                  <motion.button
                    key={svc.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.05 + index * 0.04, duration: 0.3 }}
                    onClick={() => handleServiceClick(svc.id)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '12px 14px',
                      borderRadius: 10,
                      border: 'none',
                      cursor: 'pointer',
                      background: 'transparent',
                      color: '#A6B1CF',
                      fontFamily: "'Inter', sans-serif",
                      fontSize: 13,
                      fontWeight: 500,
                      textAlign: 'left',
                      transition: 'all 200ms',
                      borderBottom: index < SERVICE_ITEMS.length - 1
                        ? '1px solid rgba(255,255,255,0.06)'
                        : 'none' }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.color = '#5CA9FF';
                      (e.currentTarget as HTMLButtonElement).style.background = 'rgba(37,99,255,0.08)';
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.color = '#A6B1CF';
                      (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                    }}
                  >
                    <span style={{ opacity: 0.7 }}>{svc.icon}</span>
                    <span>{svc.name}</span>
                  </motion.button>
                ))}
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* ── AI Assistant Card ── */}
        {isExpanded && (
          <motion.div
            className="frosty-ai-card"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.3 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  background: 'rgba(37,99,255,0.15)',
                  border: '1px solid rgba(37,99,255,0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  flexShrink: 0 }}
              >
                🤖
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                  <div className="frosty-online-dot" />
                  <span
                    style={{
                      fontFamily: "'Inter', sans-serif",
                      fontSize: 11,
                      fontWeight: 600,
                      color: '#34D399' }}
                  >
                    Online
                  </span>
                </div>
                <div
                  style={{
                    fontFamily: "'Inter', sans-serif",
                    fontSize: 12,
                    color: '#7A88A8' }}
                >
                  GPT-4o Mini
                </div>
              </div>
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: '#7A88A8',
                  transition: 'all 200ms',
                  flexShrink: 0 }}
              >
                <ArrowRight size={14} />
              </div>
            </div>
          </motion.div>
        )}

        {/* ── Upgrade Card ── */}
        {isExpanded && tenant?.plan !== 'pro' && (
          <motion.div
            className="frosty-upgrade-card"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.4 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <Crown size={18} color="#FFB648" />
              <span
                style={{
                  fontFamily: "'Outfit', sans-serif",
                  fontWeight: 700,
                  fontSize: 14,
                  color: '#FFFFFF' }}
              >
                Upgrade to Pro
              </span>
            </div>
            <p
              style={{
                fontFamily: "'Inter', sans-serif",
                fontSize: 12,
                color: '#7A88A8',
                lineHeight: 1.5,
                marginBottom: 14,
                margin: '0 0 14px 0' }}
            >
              Unlock advanced features, higher limits and priority support.
            </p>
            <motion.button
              className="frosty-upgrade-btn"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => router.push('/dashboard/billing')}
            >
              <Sparkles size={14} />
              Upgrade Now
            </motion.button>
          </motion.div>
        )}

        {/* ── Footer ── */}
        <div className="frosty-sidebar-footer">
          <span
            style={{
              fontFamily: "'Inter', sans-serif",
              fontSize: 10,
              color: '#7A88A8',
              letterSpacing: '0.02em' }}
          >
            {isExpanded ? '© 2026 Frosty AI' : '©'}
          </span>
          {isExpanded && (
            <span
              style={{
                fontFamily: "'Inter', sans-serif",
                fontSize: 10,
                color: '#7A88A8' }}
            >
              All rights reserved.
            </span>
          )}
          <button
            onClick={() => {
              router.push('/dashboard/settings');
              onClose();
            }}
            style={{
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              color: '#7A88A8',
              display: 'flex',
              alignItems: 'center',
              padding: 4,
              borderRadius: 6,
              transition: 'color 200ms' }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = '#5CA9FF'; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = '#7A88A8'; }}
          >
            <Settings size={14} />
          </button>
        </div>
      </aside>
    </>
  );
}

