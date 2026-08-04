'use client';

import React from 'react';
import { motion } from 'framer-motion';

function Icon({ n }: { n: string }) {
    const p: Record<string, React.ReactNode> = {
        arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
        check: <path d="M4 12l5 5L20 6" />,
    };
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p[n]}</svg>;
}

const DEMO = "https://www.frostrek.ai/schedule-demo";

export default function PricingSection() {
    return (
        <section className="relative w-full overflow-hidden font-sans pt-16 sm:pt-24 pb-20 sm:pb-32 bg-[#121212]" id="pricing">
            <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-10 xl:px-12 relative z-10">
                <div className="flex flex-col lg:flex-row items-center justify-between gap-12 lg:gap-8 w-full relative z-10">
                    {/* Left Column */}
                    <div className="w-full lg:w-[45%] flex flex-col items-start text-left lg:pr-8 xl:pr-12">
                        <motion.div
                            initial={{ opacity: 0, y: 16 }}
                            whileInView={{ opacity: 1, y: 0 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.6, ease: [0.23, 1, 0.32, 1] }}
                            className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full mb-3 relative group"
                            style={{
                                background: 'rgba(255, 255, 255, 0.05)',
                                backdropFilter: 'blur(12px)',
                                border: '1px solid rgba(255, 255, 255, 0.1)',
                                boxShadow: '0 2px 8px rgba(0,0,0,0.4)'
                            }}
                        >
                            <span className="text-[11px] font-bold text-[#847AB4] tracking-widest uppercase">🇮🇳 Pricing · India</span>
                        </motion.div>

                        <motion.h2
                            initial={{ opacity: 0, y: 20 }}
                            whileInView={{ opacity: 1, y: 0 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.6, delay: 0.15, ease: [0.23, 1, 0.32, 1] }}
                            style={{
                                fontSize: 'clamp(32px, 4.5vw, 64px)',
                                lineHeight: 1.05,
                                letterSpacing: '-0.03em',
                                fontWeight: 500,
                                color: '#FFFFFF',
                                marginBottom: '1rem',
                                fontFamily: "'Cormorant Garamond', serif"
                            }}
                        >
                            One agent,<br />
                            <span style={{ color: '#847AB4' }}>priced around</span><br />
                            your business.
                        </motion.h2>

                        <motion.div
                            initial={{ width: 0, opacity: 0 }}
                            whileInView={{ width: '48px', opacity: 1 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.6, delay: 0.25, ease: 'easeOut' }}
                            className="h-[2px] bg-[#847AB4]/60 mb-6"
                        />

                        <motion.p
                            initial={{ opacity: 0, y: 20 }}
                            whileInView={{ opacity: 1, y: 0 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.6, delay: 0.3, ease: 'easeOut' }}
                            className="text-slate-400 space-y-4 mb-8"
                            style={{ fontSize: '17px', lineHeight: 1.65, fontWeight: 400, maxWidth: '520px' }}
                        >
                            No tiers to compare or confusing credit calculators. We scope Frosty to your exact workflow and quote it from a single starting price.
                        </motion.p>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            whileInView={{ opacity: 1, y: 0 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.6, delay: 0.4, ease: 'easeOut' }}
                            className="flex items-start gap-3 p-4 rounded-2xl bg-[#121212] border border-[#334155] shadow-2xs max-w-[520px]"
                        >
                            <span className="text-[#847AB4] shrink-0 font-bold text-lg mt-0.5">💡</span>
                            <p className="text-xs md:text-sm text-slate-400 font-medium leading-relaxed">
                                <strong className="text-slate-200 font-semibold">Note:</strong> Final pricing depends on enquiry volume and how much custom integration we build around you. We&apos;ll provide an exact quote on the demo call.
                            </p>
                        </motion.div>
                    </div>

                    {/* Right Column: Desktop Pricing Card */}
                    <div className="hidden lg:flex w-full lg:w-[55%] relative flex-col justify-center items-center pt-8 lg:pt-0">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.96 }}
                            whileInView={{ opacity: 1, scale: 1 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.7, ease: [0.23, 1, 0.32, 1] }}
                            className="w-full relative bg-gradient-to-br from-[#121212] via-[#121212]/80 to-[#121212]/90 border-2 border-[#847AB4]/25 shadow-[0_24px_60px_rgba(132, 122, 180,0.1)] rounded-[24px] sm:rounded-[32px] p-5 sm:p-8 md:p-12 overflow-hidden group hover:border-[#847AB4]/45 hover:shadow-[0_30px_70px_rgba(132, 122, 180,0.18)] transition-all duration-500"
                        >
                            {/* Decorative glows */}
                            <div className="absolute -right-20 -top-20 w-72 h-72 bg-[#847AB4]/10 rounded-full blur-3xl pointer-events-none group-hover:bg-[#847AB4]/15 transition-colors duration-500" />
                            <div className="absolute -left-20 -bottom-20 w-72 h-72 bg-[#847AB4]/10 rounded-full blur-3xl pointer-events-none" />

                            <div className="relative z-10 flex flex-col items-start text-left w-full">
                                {/* Top Price Bar */}
                                <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 md:gap-6 w-full border-b border-white/10 pb-8 mb-8">
                                    <div className="flex flex-col">
                                        <span className="text-[11px] font-extrabold tracking-widest uppercase text-[#847AB4] mb-2 block">
                                            Plans Start At
                                        </span>
                                        <div className="flex flex-wrap items-center sm:items-baseline gap-3 sm:gap-4 my-1">
                                            <span className="text-5xl sm:text-6xl font-extrabold font-serif text-white tracking-tight leading-none drop-shadow-sm">
                                                ₹19,999
                                            </span>
                                            <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-[#847AB4]/15 text-[#847AB4] border border-[#847AB4]/30 text-[10px] font-extrabold tracking-widest uppercase shadow-inner transform -translate-y-1 sm:translate-y-0">
                                                Per Month
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 md:justify-end md:pb-1.5">
                                        <div className="w-1.5 h-1.5 rounded-full bg-[#847AB4] animate-pulse shadow-[0_0_8px_#847AB4]" />
                                        <span className="text-[13px] font-bold text-slate-300">Custom scoped to you</span>
                                    </div>
                                </div>

                                {/* Card Body */}
                                <h3 className="text-2xl md:text-3xl font-bold text-white font-serif mb-2 tracking-tight">
                                    The enterprise-grade Frosty agent.
                                </h3>
                                <p className="text-slate-400 text-sm md:text-base leading-relaxed mb-6">
                                    Built, trained and deployed by the Frosty engineering team around your business rules — not a generic template you configure yourself.
                                </p>

                                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full mb-8">
                                    {[
                                        "Website + WhatsApp agent",
                                        "Live dashboard & CRM sync",
                                        "Human takeover, any time",
                                        "Trained on your own content"
                                    ].map((feat, idx) => (
                                        <li key={idx} className="flex items-center gap-3 text-slate-200 font-medium text-[15px]">
                                            <div className="w-6 h-6 rounded-full bg-[#847AB4]/20 text-[#847AB4] flex items-center justify-center shrink-0 shadow-2xs border border-[#847AB4]/20">
                                                <Icon n="check" />
                                            </div>
                                            <span>{feat}</span>
                                        </li>
                                    ))}
                                </ul>

                                <div className="flex flex-col sm:flex-row items-center gap-4 w-full pt-4 mt-2">
                                    <a 
                                        href={DEMO}
                                        className="w-full sm:w-auto group relative inline-flex items-center justify-center gap-3 px-8 py-4 rounded-full font-bold text-[15px] text-white bg-gradient-to-r from-[#847AB4] to-[#847AB4] hover:from-[#847AB4] hover:to-[#847AB4] border border-[#847AB4]/50 shadow-[0_0_20px_-5px_rgba(132, 122, 180,0.6)] hover:shadow-[0_0_30px_0px_rgba(132, 122, 180,0.8)] active:scale-95 transition-all duration-300 overflow-hidden"
                                        style={{ color: '#FFFFFF', textDecoration: 'none' }}
                                    >
                                        <span className="absolute inset-x-0 -top-px h-px w-full bg-gradient-to-r from-transparent via-white/60 to-transparent pointer-events-none" />
                                        <span className="absolute inset-0 w-full h-full bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />
                                        <span className="flex h-2.5 w-2.5 relative shrink-0">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white shadow-[0_0_10px_#fff]" />
                                        </span>
                                        <span className="relative z-10 tracking-wide font-bold text-white whitespace-nowrap">Book a demo</span>
                                        <span className="w-4 h-4 relative z-10 transform group-hover:translate-x-1.5 transition-transform duration-300 flex items-center justify-center text-white shrink-0">
                                            <Icon n="arrow" />
                                        </span>
                                    </a>
                                    <a className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-4 border-2 border-slate-700 hover:bg-[#847AB4]/10 hover:border-[#847AB4]/50 transition-all duration-300 rounded-full font-bold text-white text-[15px]" href="https://www.frostrek.ai/contact">
                                        Talk to us
                                    </a>
                                </div>
                            </div>
                        </motion.div>
                    </div>

                    {/* Mobile Only: VIP Pass Ticket UI */}
                    <div className="flex lg:hidden w-full relative flex-col items-center mt-8">
                        <motion.div
                            initial={{ opacity: 0, y: 30 }}
                            whileInView={{ opacity: 1, y: 0 }}
                            viewport={{ once: true }}
                            transition={{ duration: 0.7, ease: [0.23, 1, 0.32, 1] }}
                            className="w-full relative bg-[#121212] rounded-[32px] overflow-hidden border border-[#847AB4]/30 shadow-[0_20px_60px_rgba(0,0,0,0.6)]"
                        >
                            {/* Glowing top rim */}
                            <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#847AB4] to-transparent shadow-[0_0_15px_#847AB4]" />
                            
                            {/* Top Section: Price */}
                            <div className="p-7 relative bg-gradient-to-b from-[#121212]/40 to-transparent">
                                <div className="absolute -right-20 -top-20 w-64 h-64 bg-[#847AB4]/15 rounded-full blur-3xl pointer-events-none" />
                                <span className="text-[11px] font-extrabold tracking-widest uppercase text-[#847AB4] mb-4 block">
                                    Plans Start At
                                </span>
                                <div className="flex flex-col gap-1 mb-5">
                                    <span className="text-6xl font-extrabold font-serif text-white tracking-tighter leading-none drop-shadow-sm">
                                        ₹19,999
                                    </span>
                                    <span className="text-[13px] font-extrabold tracking-widest uppercase text-slate-400 mt-1">
                                        Per Month
                                    </span>
                                </div>
                                <div className="inline-flex items-center gap-2 bg-[#847AB4]/10 border border-[#847AB4]/30 rounded-full px-3 py-1.5 shadow-inner backdrop-blur-sm">
                                    <div className="w-1.5 h-1.5 rounded-full bg-[#847AB4] animate-pulse" />
                                    <span className="text-xs font-semibold text-slate-200">Custom scoped to you</span>
                                </div>
                            </div>

                            {/* Divider with semi-circle cutouts (Ticket effect) */}
                            <div className="relative w-full flex items-center justify-between h-8 bg-[#121212]">
                                <div className="w-4 h-8 bg-[#121212] rounded-r-full absolute -left-px" style={{ boxShadow: 'inset -1px 0 0 rgba(132, 122, 180,0.3)' }} />
                                <div className="w-full border-t-2 border-dashed border-[#334155] mx-6" />
                                <div className="w-4 h-8 bg-[#121212] rounded-l-full absolute -right-px" style={{ boxShadow: 'inset 1px 0 0 rgba(132, 122, 180,0.3)' }} />
                            </div>

                            {/* Bottom Section: Details & CTA */}
                            <div className="p-7 pt-4">
                                <h3 className="text-[22px] font-bold text-white mb-2 tracking-tight leading-snug">
                                    The enterprise-grade Frosty agent.
                                </h3>
                                <p className="text-slate-400 text-[13px] leading-relaxed mb-6">
                                    Built, trained and deployed by the Frosty engineering team around your business rules.
                                </p>

                                <ul className="flex flex-col gap-3 w-full mb-8">
                                    {[
                                        "Website + WhatsApp agent",
                                        "Live dashboard & CRM sync",
                                        "Human takeover, any time",
                                        "Trained on your own content"
                                    ].map((feat, idx) => (
                                        <li key={idx} className="flex items-center gap-3 text-slate-200 font-medium text-[13px]">
                                            <div className="w-5 h-5 rounded-full bg-gradient-to-br from-[#847AB4] to-[#847AB4] text-white flex items-center justify-center shrink-0 shadow-[0_0_10px_rgba(132, 122, 180,0.4)]">
                                                <Icon n="check" />
                                            </div>
                                            <span>{feat}</span>
                                        </li>
                                    ))}
                                </ul>

                                <div className="flex flex-col gap-3 w-full">
                                    <a 
                                        href={DEMO}
                                        className="w-full relative flex items-center justify-center gap-2 px-6 py-4 rounded-2xl font-bold text-[15px] text-white bg-gradient-to-r from-[#847AB4] to-[#847AB4] shadow-[0_10px_30px_-10px_rgba(132, 122, 180,0.8)] active:scale-95 transition-all duration-300"
                                    >
                                        Book a demo
                                        <div className="w-4 h-4 flex items-center justify-center">
                                            <Icon n="arrow" />
                                        </div>
                                    </a>
                                    <a className="w-full flex items-center justify-center px-6 py-4 rounded-2xl font-bold text-slate-300 text-[15px] hover:text-white hover:bg-white/5 active:scale-95 transition-all duration-300 border border-transparent hover:border-white/10" href="https://www.frostrek.ai/contact">
                                        Talk to us
                                    </a>
                                </div>
                            </div>
                        </motion.div>
                    </div>
                </div>
            </div>
        </section>
    );
}
