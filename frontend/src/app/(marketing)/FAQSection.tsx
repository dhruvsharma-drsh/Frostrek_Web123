'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Minus } from 'lucide-react';

const FAQ_GROUPS: [string, [string, string][]][] = [
    ["About Frosty", [
        ["What is Frosty?", "Frosty is an AI agent that talks to your website visitors and WhatsApp leads for you. It answers their questions in seconds, works out what they want, books meetings, and passes qualified leads to your team, day and night. Frostrek builds, trains, and runs it around your business, so you get a working agent without adding staff."],
        ["How is Frosty different from a basic automated chat?", "A basic automated chat follows a fixed script and gets stuck the moment a customer asks something it wasn't set up for. Frosty understands the actual question, replies in a natural way, and takes real steps like booking a call or sending a quote. It works more like a junior sales rep that never sleeps than a set of pre-written replies."],
        ["Can Frosty handle both my website and WhatsApp?", "Yes. Frosty runs on your website and on WhatsApp at the same time, using one shared memory. If someone starts a chat on your site and later messages you on WhatsApp, Frosty remembers the earlier conversation, so the customer never has to repeat themselves."],
        ["Can Frosty qualify leads and book meetings on its own?", "Yes. Frosty asks the right questions to understand budget, timeline, and intent, then tags each lead as warm or hot based on rules you set. When a lead is ready, it books a meeting straight into your calendar, sends a proposal or quote, and saves the contact details for your team to follow up."],
        ["Can Frosty handle customer support, not just lead generation?", "Yes. Frosty can handle around 90% of the everyday questions your customers ask, things like hours, pricing, availability, order and service queries, and how your process works. When something needs a person, it passes the conversation to your team, so support stays fast without your staff answering the same questions all day."],
        ["Does Frosty really work 24/7?", "Yes. Frosty answers the moment a message comes in, at any hour, including nights, weekends, and holidays. That matters because most buyers go with whoever replies first, and enquiries usually arrive long after your team has logged off."],
        ["Can't I just use ChatGPT for this?", "ChatGPT is a general tool that doesn't know your business, doesn't sit on your website and WhatsApp, and can't book a meeting or hand a lead to your team. Frosty is trained on your own content and runs on your channels, so it answers as your business and takes the next step for you. It's the difference between a general assistant and one built around how you actually sell."],
    ]],
    ["Setting it up", [
        ["Do I need a developer to set up Frosty?", "No. The Frostrek team sets Frosty up for you. We customize and train the agent around your business and deploy it on your website and WhatsApp, so there's nothing for you to build or code. You tell us about your services, and we handle the rest during onboarding."],
        ["How does Frosty learn about my business?", "The Frostrek team trains and customizes Frosty around your business, your services, and your rates. It also reads the content on your website to build its knowledge, and you can share PDFs or documents to add to what it knows. That's why its answers match what you actually offer instead of sounding generic."],
        ["How long does it take to get Frosty live?", "It usually takes anywhere from a few hours to a few days. The timeline depends on the size of your knowledge base and what you need Frosty to do, so a straightforward setup goes live quickly while custom requirements take a little longer. The Frostrek team confirms the timeline with you upfront."],
        ["Will Frosty answer in my brand's voice?", "Yes. The team sets the tone Frosty uses, and it answers from your own content, so it sounds like your business rather than a generic script. You stay in control of how it speaks and what it's allowed to say."],
        ["Does Frosty work with my existing website?", "Yes. Frosty can be added to most common website setups, and the Frostrek team handles the integration for you. Your customers get the same agent on your site and on WhatsApp, working from one shared knowledge base."],
        ["Which AI models does Frosty use?", "Frosty uses a multi-model approach. The Frostrek team picks the best available model for each type of task, so the right model handles the right kind of work behind the scenes. If you have a preference, the setup can be customized to your requirements."],
    ]],
    ["How it works day to day", [
        ["How does Frosty make sure its answers are accurate?", "Frosty answers from your own content rather than making things up, so it stays grounded in what you actually offer. When it isn't confident or a question needs a person, it hands the conversation to your team instead of guessing, and that question can be added to its knowledge for next time."],
        ["Where do my conversations and leads end up?", "Everything lands in one live dashboard. You can see every conversation across your website and WhatsApp, old and new, with leads sorted by intent and every action logged, from meetings booked to quotes sent. You also get analytics on response times and where leads drop off."],
        ["Can my whole team use Frosty and take over chats?", "Yes. Frosty runs on a shared dashboard that your whole team can log into. Any team member can step into a live conversation with one click and continue with the full history in front of them, and different people can handle different conversations at the same time. Frosty picks each one back up automatically once your team is done."],
        ["Does Frosty connect with my CRM, calendar, and email?", "Yes. Frosty syncs qualified leads and their full history into your CRM, and it works with Google Calendar for bookings, Gmail for follow-ups, and Slack for team alerts. It does more than reply, it acts through the tools you already use."],
        ["What languages can Frosty speak?", "Frosty is a multi-language agent. It replies in the language your customer writes in and picks up the language automatically during the chat, so you can help visitors from different regions with one agent."],
        ["Can Frosty answer phone calls too?", "Yes, through a separate voice agent. It answers inbound calls, qualifies the caller the same way the website and WhatsApp agents do, and books a callback when no one is free to pick up. Voice is offered as an add-on, so ask the Frosty team to include it."],
    ]],
    ["Trust and getting started", [
        ["Is my data safe with Frosty?", "Yes. Frostrek is ISO 27001 and ISO 9001 certified and GDPR-ready. Your content is used only to train your own agent, and Frosty is built and hosted end to end by Frostrek rather than pieced together from other people's tools."],
        ["Who maintains and updates Frosty after it goes live?", "The Frostrek team does. We keep Frosty running, update it as your business changes, and retrain it when you add new services or content. If something needs adjusting, you have a team to reach rather than a tool you're left to manage on your own."],
        ["What types of businesses is Frosty for?", "Frosty fits any business that gets enquiries and wants to answer them fast. That includes marketing agencies, real estate, clinics and healthcare, education and study-abroad consultancies, car dealers, financial services, and online stores. If your leads come in through a website or WhatsApp, Frosty can capture and qualify them."],
        ["How much does Frosty cost?", "Plans start at ₹19,999 per month for the enterprise-grade Frosty agent. Final pricing depends on how many conversations you handle and which features you need, so contact the Frosty team and they'll walk you through the options and quote for your business."],
        ["How can I see Frosty in action?", "Book a demo and the Frostrek team will set Frosty up on a sample of your own content, so you can watch it answer a real enquiry before you decide. You can reach the Frosty team through the Book a Demo button or on WhatsApp."],
    ]],
];

const FAQ_THEMES = [
    { border: 'border-[#1E3A5F]', hoverBorder: 'hover:border-[#3B82F6]/40', activeBorder: 'border-[#3B82F6]/40', shadow: 'shadow-[0_10px_35px_rgba(59,130,246,0.08)]', badgeBg: 'bg-[#3B82F6]/10', badgeBorder: 'border-[#3B82F6]/20', badgeText: 'text-[#60A5FA]', questionText: 'text-slate-200 group-hover:text-[#60A5FA]', activeQuestionText: 'text-[#60A5FA]', iconBgActive: 'bg-[#3B82F6]', iconTextActive: 'text-white', iconBgInactive: 'bg-[#3B82F6]/10', iconBorderInactive: 'border-[#3B82F6]/20', iconTextInactive: 'text-[#60A5FA]' },
    { border: 'border-[#1A3A2F]', hoverBorder: 'hover:border-[#10B981]/40', activeBorder: 'border-[#10B981]/40', shadow: 'shadow-[0_10px_35px_rgba(16,185,129,0.08)]', badgeBg: 'bg-[#10B981]/10', badgeBorder: 'border-[#10B981]/20', badgeText: 'text-[#34D399]', questionText: 'text-slate-200 group-hover:text-[#34D399]', activeQuestionText: 'text-[#34D399]', iconBgActive: 'bg-[#10B981]', iconTextActive: 'text-white', iconBgInactive: 'bg-[#10B981]/10', iconBorderInactive: 'border-[#10B981]/20', iconTextInactive: 'text-[#34D399]' },
    { border: 'border-[#3A1A2E]', hoverBorder: 'hover:border-[#EC4899]/40', activeBorder: 'border-[#EC4899]/40', shadow: 'shadow-[0_10px_35px_rgba(236,72,153,0.08)]', badgeBg: 'bg-[#EC4899]/10', badgeBorder: 'border-[#EC4899]/20', badgeText: 'text-[#F472B6]', questionText: 'text-slate-200 group-hover:text-[#F472B6]', activeQuestionText: 'text-[#F472B6]', iconBgActive: 'bg-[#EC4899]', iconTextActive: 'text-white', iconBgInactive: 'bg-[#EC4899]/10', iconBorderInactive: 'border-[#EC4899]/20', iconTextInactive: 'text-[#F472B6]' },
    { border: 'border-[#3A2A1A]', hoverBorder: 'hover:border-[#F59E0B]/40', activeBorder: 'border-[#F59E0B]/40', shadow: 'shadow-[0_10px_35px_rgba(245,158,11,0.08)]', badgeBg: 'bg-[#F59E0B]/10', badgeBorder: 'border-[#F59E0B]/20', badgeText: 'text-[#FBBF24]', questionText: 'text-slate-200 group-hover:text-[#FBBF24]', activeQuestionText: 'text-[#FBBF24]', iconBgActive: 'bg-[#F59E0B]', iconTextActive: 'text-white', iconBgInactive: 'bg-[#F59E0B]/10', iconBorderInactive: 'border-[#F59E0B]/20', iconTextInactive: 'text-[#FBBF24]' },
    { border: 'border-[#2A1A3A]', hoverBorder: 'hover:border-[#8B5CF6]/40', activeBorder: 'border-[#8B5CF6]/40', shadow: 'shadow-[0_10px_35px_rgba(139,92,246,0.08)]', badgeBg: 'bg-[#8B5CF6]/10', badgeBorder: 'border-[#8B5CF6]/20', badgeText: 'text-[#A78BFA]', questionText: 'text-slate-200 group-hover:text-[#A78BFA]', activeQuestionText: 'text-[#A78BFA]', iconBgActive: 'bg-[#8B5CF6]', iconTextActive: 'text-white', iconBgInactive: 'bg-[#8B5CF6]/10', iconBorderInactive: 'border-[#8B5CF6]/20', iconTextInactive: 'text-[#A78BFA]' },
];

export default function FAQSection() {
    const [faq, setFaq] = useState<string | null>(null);

    const faqSchema = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: FAQ_GROUPS.flatMap(([, qs]) => qs).map(([q, a]) => ({
            "@type": "Question", name: q,
            acceptedAnswer: { "@type": "Answer", text: a },
        })),
    };

    return (
        <section id="faq" className="relative pt-24 pb-24 bg-[#121212]">
            <div className="w-full max-w-[1600px] mx-auto px-6 lg:px-10 xl:px-12 relative z-10">
                <div className="text-center mx-auto flex flex-col items-center mb-12" style={{ maxWidth: 620 }}>
                    <span className="text-[12.5px] font-semibold tracking-[0.16em] uppercase text-[#847AB4] flex items-center mb-4">Questions</span>
                    <h2 className="text-[40px] sm:text-[52px] lg:text-[64px] leading-[1.05] tracking-tight text-white" style={{ fontFamily: "'Cormorant Garamond', serif" }}>
                        Everything you need to know.
                    </h2>
                </div>
            </div>

            <div className="w-full max-w-[1440px] mx-auto px-4 md:px-8 grid grid-cols-1 lg:grid-cols-2 gap-x-16 gap-y-16 items-start">
                {FAQ_GROUPS.map(([group, qs], g) => (
                    <div className="w-full" key={group}>
                        <div className="text-center mb-8">
                            <span className="text-[12.5px] font-semibold tracking-[0.16em] uppercase text-[#847AB4]">{group}</span>
                        </div>
                        <div className="space-y-4 text-left">
                            {qs.map(([q, a], i) => {
                                const key = g + "-" + i;
                                const isActive = faq === key;
                                const globalIndex = FAQ_GROUPS.slice(0, g).reduce((acc, [, faqs]) => acc + faqs.length, 0) + i;
                                const theme = FAQ_THEMES[globalIndex % FAQ_THEMES.length];

                                return (
                                    <motion.div
                                        key={key}
                                        initial={{ opacity: 0, y: 20 }}
                                        whileInView={{ opacity: 1, y: 0 }}
                                        viewport={{ once: true }}
                                        transition={{ duration: 0.4, delay: i * 0.05 }}
                                        className={`rounded-2xl border transition-all duration-500 bg-[#121212] group ${theme.border} ${theme.hoverBorder} ${isActive ? `${theme.activeBorder} ${theme.shadow}` : 'hover:shadow-lg'}`}
                                    >
                                        <button
                                            onClick={() => setFaq(isActive ? null : key)}
                                            className="w-full px-6 py-5 md:py-6 flex items-center justify-between gap-4 text-left focus:outline-none"
                                        >
                                            <div className="flex items-center gap-4 md:gap-6">
                                                <span className={`flex-shrink-0 w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold border transition-colors duration-300 ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}>
                                                    {String(i + 1).padStart(2, '0')}
                                                </span>
                                                <span className={`text-[17px] font-medium transition-colors duration-300 ${isActive ? theme.activeQuestionText : theme.questionText}`}>
                                                    {q}
                                                </span>
                                            </div>
                                            <div className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center transition-all duration-500 border ${isActive
                                                ? `${theme.iconBgActive} ${theme.iconTextActive} border-transparent rotate-180 shadow-md`
                                                : `${theme.iconBgInactive} ${theme.iconTextInactive} ${theme.iconBorderInactive}`
                                                }`}>
                                                {isActive ? <Minus className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                                            </div>
                                        </button>

                                        <AnimatePresence>
                                            {isActive && (
                                                <motion.div
                                                    initial={{ height: 0, opacity: 0 }}
                                                    animate={{ height: 'auto', opacity: 1 }}
                                                    exit={{ height: 0, opacity: 0 }}
                                                    transition={{ duration: 0.3, ease: "easeInOut" }}
                                                    className="overflow-hidden"
                                                >
                                                    <div className="px-6 pb-6 pt-2 md:pl-[5.5rem] leading-relaxed text-[15px] text-slate-400">
                                                        {a}
                                                    </div>
                                                </motion.div>
                                            )}
                                        </AnimatePresence>
                                    </motion.div>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>

            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema).replace(/</g, "\\u003c") }}
            />
        </section>
    );
}
