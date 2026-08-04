'use client';

import React from 'react';
import { Zap, TrendingUp, Users, Clock, Trophy } from 'lucide-react';
import PremiumOddsDashboard from './PremiumOddsDashboard';

export default function CostOfSlowSection() {
    return (
        <section id="cost" className="relative pt-10 sm:pt-12 lg:pt-16 pb-8 lg:pb-12 bg-[#121212] overflow-hidden">
            {/* Subtle Gradients */}
            <div className="absolute top-1/4 left-0 w-[40vw] h-[40vw] rounded-full pointer-events-none -translate-x-1/2" style={{ background: 'radial-gradient(circle, rgba(132,122,180,0.08) 0%, rgba(132,122,180,0) 70%)' }} />
            
            <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-10 xl:px-12 flex flex-col lg:flex-row gap-10 sm:gap-16 lg:gap-8 items-start relative z-10">
                
                {/* Left Column (45%) */}
                <div className="w-full lg:w-[45%] flex flex-col xl:pr-12 lg:pt-8">
                    
                    {/* Eyebrow */}
                    <div className="flex items-center gap-3 mb-6">
                        <span className="w-6 h-6 rounded-full bg-[#847AB4]/10 border border-[#847AB4]/20 flex items-center justify-center">
                            <Zap className="w-3.5 h-3.5 text-[#847AB4]" />
                        </span>
                        <span className="text-[12px] font-bold text-[#847AB4] tracking-widest uppercase">THE COST OF A SLOW REPLY</span>
                    </div>
                    
                    {/* Heading */}
                    <h2 className="text-[32px] sm:text-[44px] md:text-[56px] lg:text-[68px] leading-[1.05] tracking-tight text-white mb-4 sm:mb-6" style={{ fontFamily: "'Cormorant Garamond', serif" }}>
                        The first five minutes decide who they talk to.
                    </h2>
                    
                    {/* Body */}
                    <p className="text-[15px] sm:text-[17px] text-slate-400 leading-[1.7] max-w-[480px] mb-8 sm:mb-12 font-sans">
                        Reply inside five minutes and your odds of qualifying the lead multiply - and almost nobody replies that fast. Frosty is built to win that window, every time.
                    </p>
                    
                    {/* Premium Stat Cards */}
                    <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 mb-6 sm:mb-8">
                        
                        {/* Card 1 */}
                        <div className="group flex-1 bg-white/[0.03] backdrop-blur-md rounded-xl sm:rounded-2xl p-3.5 sm:p-5 border border-[rgba(255,255,255,0.08)] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.5)] hover:shadow-[0_16px_32px_-12px_rgba(132,122,180,0.15)] hover:-translate-y-1.5 hover:border-[#847AB4]/30 transition-all duration-300 cursor-pointer">
                            <div className="flex items-center gap-3 sm:gap-0 sm:block">
                                <div className="w-8 h-8 sm:w-10 sm:h-10 shrink-0 rounded-lg sm:rounded-xl bg-[#847AB4]/10 border border-[#847AB4]/20 flex items-center justify-center sm:mb-4 transition-transform duration-300 group-hover:scale-110 group-hover:bg-[#847AB4]/20">
                                    <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5 text-[#847AB4]" />
                                </div>
                                <div>
                                    <div className="text-[24px] sm:text-[32px] font-bold text-white leading-none mb-1 font-sans">7×</div>
                                    <p className="text-[12px] sm:text-[13px] text-slate-400 leading-[1.4] sm:leading-[1.5]">more likely to qualify a lead when you reply within the hour than an hour later.</p>
                                </div>
                            </div>
                        </div>
                        
                        {/* Card 2 */}
                        <div className="group flex-1 bg-white/[0.03] backdrop-blur-md rounded-xl sm:rounded-2xl p-3.5 sm:p-5 border border-[rgba(255,255,255,0.08)] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.5)] hover:shadow-[0_16px_32px_-12px_rgba(245,158,11,0.15)] hover:-translate-y-1.5 hover:border-[#F59E0B]/30 transition-all duration-300 cursor-pointer">
                            <div className="flex items-center gap-3 sm:gap-0 sm:block">
                                <div className="w-8 h-8 sm:w-10 sm:h-10 shrink-0 rounded-lg sm:rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/20 flex items-center justify-center sm:mb-4 transition-transform duration-300 group-hover:scale-110 group-hover:bg-[#F59E0B]/20">
                                    <Users className="w-4 h-4 sm:w-5 sm:h-5 text-[#F59E0B]" />
                                </div>
                                <div>
                                    <div className="text-[24px] sm:text-[32px] font-bold text-white leading-none mb-1 font-sans">60×</div>
                                    <p className="text-[12px] sm:text-[13px] text-slate-400 leading-[1.4] sm:leading-[1.5]">more likely than the teams that wait a day or more.</p>
                                </div>
                            </div>
                        </div>
                        
                        {/* Card 3 */}
                        <div className="group flex-1 bg-white/[0.03] backdrop-blur-md rounded-xl sm:rounded-2xl p-3.5 sm:p-5 border border-[rgba(255,255,255,0.08)] shadow-[0_8px_24px_-8px_rgba(0,0,0,0.5)] hover:shadow-[0_16px_32px_-12px_rgba(239,68,68,0.15)] hover:-translate-y-1.5 hover:border-[#EF4444]/30 transition-all duration-300 cursor-pointer">
                            <div className="flex items-center gap-3 sm:gap-0 sm:block">
                                <div className="w-8 h-8 sm:w-10 sm:h-10 shrink-0 rounded-lg sm:rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/20 flex items-center justify-center sm:mb-4 transition-transform duration-300 group-hover:scale-110 group-hover:bg-[#EF4444]/20">
                                    <Clock className="w-4 h-4 sm:w-5 sm:h-5 text-[#EF4444]" />
                                </div>
                                <div>
                                    <div className="text-[24px] sm:text-[32px] font-bold text-[#EF4444] leading-none mb-1 font-sans">0.4%</div>
                                    <p className="text-[12px] sm:text-[13px] text-slate-400 leading-[1.4] sm:leading-[1.5]">of first replies actually go out inside five minutes.</p>
                                </div>
                            </div>
                        </div>
                        
                    </div>

                    {/* Bottom Insight Card */}
                    <div className="w-full bg-[#847AB4]/5 rounded-2xl p-3 sm:p-4 px-4 sm:px-5 border border-[#847AB4]/20 flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-0 sm:justify-between transition-shadow">
                        <div className="flex items-center gap-3 sm:gap-4">
                            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#847AB4] flex items-center justify-center shadow-[0_0_15px_rgba(132,122,180,0.3)] shrink-0">
                                <Trophy className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
                            </div>
                            <div className="min-w-0">
                                <div className="text-[13px] sm:text-[14px] font-bold text-white leading-snug">Frosty replies in seconds - before this chart even starts.</div>
                                <div className="text-[12px] sm:text-[13px] text-slate-400">While others respond, we convert.</div>
                            </div>
                        </div>
                    </div>

                </div>

                {/* Right Column (55%) */}
                <div className="w-full lg:w-[55%] relative overflow-hidden">
                    <PremiumOddsDashboard />
                </div>

            </div>
        </section>
    );
}
