import { useState, useEffect, type JSX } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

const chatScript = [
  { role: 'user', text: "Hi! I'm looking for pricing details.", label: 'Website Visitor', time: '10:30 AM' },
  { role: 'bot', text: "Sure! I'd be happy to help you with our pricing. Can I know how many users are you looking for?", label: 'Frosty', time: '10:30 AM' },
  { role: 'user', text: "We're a team of 15.", label: 'Website Visitor', time: '10:31 AM' },
  { role: 'bot', text: "Great! I've scheduled a demo for you.\n📅 Tomorrow, 11:00 AM\nOur team will connect with you then.", label: 'Frosty', time: '10:31 AM' },
];

function SidebarIcon({ type, active }: { type: string; active?: boolean }) {
  const cls = `w-[18px] h-[18px] ${active ? 'text-white' : 'text-white/50'}`;
  const icons: Record<string, JSX.Element> = {
    chat: <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>,
    calendar: <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>,
    chart: <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 20V10M12 20V4M6 20v-6" /></svg>,
    users: <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
  };
  return icons[type] || null;
}

function CalendarPanel() {
  const today = new Date();
  const currentMonth = today.toLocaleString('default', { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const firstDay = new Date(today.getFullYear(), today.getMonth(), 1).getDay();
  const meetingDays = [3, 7, 12, 15, 18, 22, 25, 29];

  const days = [];
  for (let i = 0; i < firstDay; i++) days.push(null);
  for (let d = 1; d <= daysInMonth; d++) days.push(d);

  return (
    <div className="flex-1 flex flex-col min-h-[480px] max-h-[540px] bg-white overflow-hidden">
      <div className="h-[50px] border-b border-[rgba(45,106,79,.08)] px-5 flex items-center justify-between bg-white shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-bold text-[#0F172A]">Scheduled Meetings</span>
          <span className="w-2 h-2 rounded-full bg-[#2D6A4F]" />
        </div>
        <span className="text-[11px] font-semibold text-[#2D6A4F] bg-[#E8F5EE] px-2.5 py-0.5 rounded-full">{currentMonth}</span>
      </div>

      <div className="flex-1 px-5 py-3 flex flex-col justify-between overflow-hidden bg-[#FAFBFC]">
        <div className="grid grid-cols-7 gap-1 text-center mb-1">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
            <span key={i} className="text-[10px] font-bold text-[#94A3B8] uppercase tracking-wider">{d}</span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 my-auto">
          {days.map((day, i) => {
            const isToday = day === today.getDate();
            const hasMeeting = day && meetingDays.includes(day);
            return (
              <motion.div
                key={i}
                whileHover={day ? { scale: 1.05 } : {}}
                className={`relative text-[12px] h-[34px] flex items-center justify-center rounded-lg transition-all cursor-pointer select-none
                  ${!day ? '' : isToday ? 'bg-[#2D6A4F] text-white font-bold shadow-md shadow-[#2D6A4F]/20' : hasMeeting ? 'bg-[#E8F5EE] text-[#2D6A4F] font-bold border border-[#2D6A4F]/20' : 'text-[#334155] hover:bg-white hover:shadow-sm font-medium'}
                `}
              >
                {day}
                {hasMeeting && !isToday && (
                  <span className="absolute bottom-[3px] w-1.5 h-1.5 rounded-full bg-[#2D6A4F]" />
                )}
              </motion.div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-[rgba(45,106,79,.08)]">
          <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider mb-1.5">Upcoming Meetings</p>
          <div className="grid grid-cols-2 gap-2">
            {[
              { time: '10:00 AM', title: 'Demo - Acme Corp', color: '#2D6A4F' },
              { time: '2:30 PM', title: 'Follow-up - GrowthLabs', color: '#40916C' },
            ].map((m, i) => (
              <div key={i} className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-[rgba(45,106,79,.08)] shadow-[0_1px_2px_rgba(0,0,0,.02)]">
                <div className="w-1 h-6 rounded-full shrink-0" style={{ background: m.color }} />
                <div className="overflow-hidden">
                  <p className="text-[10px] font-bold text-[#0F172A] truncate leading-none">{m.title}</p>
                  <p className="text-[9px] font-medium text-[#64748B] mt-0.5">{m.time}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function AnalyticsPanel() {
  const barData = [65, 45, 80, 55, 90, 70, 85];
  const barLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const maxBar = Math.max(...barData);

  const channels = [
    { name: 'Website Chat', pct: 52, color: '#2D6A4F' },
    { name: 'WhatsApp AI', pct: 30, color: '#40916C' },
    { name: 'Direct Links', pct: 18, color: '#74C69D' },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-[480px] max-h-[540px] bg-white overflow-hidden">
      <div className="h-[50px] border-b border-[rgba(45,106,79,.08)] px-5 flex items-center justify-between bg-white shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-bold text-[#0F172A]">Performance Analytics</span>
          <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
        </div>
        <span className="text-[11px] font-semibold text-[#64748B] bg-[#F1F5F9] px-2.5 py-0.5 rounded-full">Real-time</span>
      </div>

      <div className="flex-1 px-5 py-4 flex flex-col justify-between overflow-hidden bg-[#FAFBFC]">
        <div className="flex items-center justify-between pb-2 border-b border-[rgba(45,106,79,.08)]">
          <div>
            <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider">Total Qualified Leads</p>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-[24px] font-extrabold text-[#0F172A] leading-none">1,248</span>
              <span className="text-[11px] font-bold text-[#22C55E] bg-[#E8F5EE] px-2 py-0.5 rounded-full">+32.4%</span>
            </div>
          </div>
          <div className="text-right">
            <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider">Avg Response Time</p>
            <p className="text-[18px] font-extrabold text-[#2D6A4F] leading-none mt-1">1.2s</p>
          </div>
        </div>

        <div className="grid grid-cols-12 gap-3 items-center py-2">
          <div className="col-span-5 flex flex-col items-center justify-center">
            <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider mb-2 self-start">Lead Sources</p>
            <div className="relative w-[100px] h-[100px]">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 36 36">
                <path className="text-slate-100" strokeWidth="4.5" stroke="currentColor" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
                <motion.path
                  initial={{ strokeDasharray: "0, 100" }}
                  animate={{ strokeDasharray: "52, 100" }}
                  transition={{ duration: 0.8, ease: "easeOut" }}
                  strokeWidth="4.5" stroke="#2D6A4F" strokeLinecap="round" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
                <motion.path
                  initial={{ strokeDasharray: "0, 100" }}
                  animate={{ strokeDasharray: "30, 100" }}
                  transition={{ duration: 0.8, delay: 0.2, ease: "easeOut" }}
                  strokeWidth="4.5" stroke="#40916C" strokeDashoffset="-52" strokeLinecap="round" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
                <motion.path
                  initial={{ strokeDasharray: "0, 100" }}
                  animate={{ strokeDasharray: "18, 100" }}
                  transition={{ duration: 0.8, delay: 0.4, ease: "easeOut" }}
                  strokeWidth="4.5" stroke="#74C69D" strokeDashoffset="-82" strokeLinecap="round" fill="none" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[13px] font-extrabold text-[#0F172A]">100%</span>
                <span className="text-[8px] font-semibold text-[#94A3B8]">Automated</span>
              </div>
            </div>
          </div>

          <div className="col-span-7 flex flex-col justify-between h-full pl-2 border-l border-[rgba(45,106,79,.08)]">
            <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider mb-2">Weekly Lead Volume</p>
            <div className="flex items-end justify-between gap-1.5 h-[85px] pt-1">
              {barData.map((val, i) => (
                <div key={i} className="flex-1 flex flex-col items-center gap-1">
                  <motion.div
                    initial={{ height: 0 }}
                    animate={{ height: `${(val / maxBar) * 100}%` }}
                    transition={{ delay: 0.1 + i * 0.05, duration: 0.4, ease: 'easeOut' }}
                    className={`w-full rounded-t-sm ${i === 4 ? 'bg-[#2D6A4F]' : 'bg-[#2D6A4F]/25'}`}
                    style={{ minHeight: 4 }}
                  />
                  <span className="text-[8px] font-bold text-[#64748B]">{barLabels[i]}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[rgba(45,106,79,.08)]">
          {channels.map((ch, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full" style={{ background: ch.color }} />
              <span className="text-[10px] font-semibold text-[#475569]">{ch.name}</span>
              <span className="text-[10px] font-bold text-[#0F172A]">({ch.pct}%)</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function RBACPanel() {
  const roles = [
    { name: 'Admin', count: 2, color: '#DC2626', permissions: ['Full Access', 'Manage Users'] },
    { name: 'Manager', count: 5, color: '#2D6A4F', permissions: ['Analytics', 'Export'] },
    { name: 'Agent', count: 12, color: '#3B82F6', permissions: ['Chat Access'] },
    { name: 'Viewer', count: 8, color: '#94A3B8', permissions: ['Read Only'] },
  ];

  const users = [
    { name: 'Yash', role: 'Admin', avatar: 'Y', status: 'online' },
    { name: 'Ayush', role: 'Manager', avatar: 'A', status: 'online' },
    { name: 'Dhruv', role: 'Agent', avatar: 'D', status: 'away' },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-[480px] max-h-[540px] bg-[#FAFBFC] overflow-hidden">
      <div className="h-[50px] border-b border-[rgba(45,106,79,.08)] px-5 flex items-center justify-between bg-white shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-bold text-[#0F172A]">Team & Access Control</span>
          <span className="w-2 h-2 rounded-full bg-[#2D6A4F]" />
        </div>
        <span className="text-[11px] font-semibold text-[#2D6A4F] bg-[#E8F5EE] px-2.5 py-0.5 rounded-full">RBAC Active</span>
      </div>

      <div className="flex-1 px-5 py-4 flex flex-col justify-between overflow-hidden">
        <div>
          <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider mb-2">Role Permissions</p>
          <div className="grid grid-cols-2 gap-2 mb-3">
            {roles.map((r, i) => (
              <div key={i} className="p-2 bg-white rounded-xl border border-[rgba(45,106,79,.08)] shadow-[0_1px_2px_rgba(0,0,0,.02)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ background: r.color }} />
                    <span className="text-[11px] font-bold text-[#0F172A]">{r.name}</span>
                  </div>
                  <span className="text-[10px] font-semibold text-[#64748B] bg-slate-100 px-1.5 py-0.5 rounded">{r.count}</span>
                </div>
                <p className="text-[9px] text-[#64748B] mt-1 truncate">{r.permissions.join(' • ')}</p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <p className="text-[9px] font-bold text-[#94A3B8] uppercase tracking-wider mb-2">Active Team Members</p>
          <div className="space-y-1.5">
            {users.map((u, i) => (
              <div key={i} className="flex items-center justify-between p-2 bg-white rounded-xl border border-[rgba(45,106,79,.08)]">
                <div className="flex items-center gap-2.5">
                  <div className="relative">
                    <div className="w-7 h-7 rounded-full bg-[#E8F5EE] text-[#2D6A4F] text-[11px] font-extrabold flex items-center justify-center">
                      {u.avatar}
                    </div>
                    <span className={`absolute bottom-0 right-0 w-2 h-2 rounded-full border border-white ${u.status === 'online' ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'}`} />
                  </div>
                  <div>
                    <p className="text-[11px] font-bold text-[#0F172A] leading-tight">{u.name}</p>
                    <p className="text-[9px] text-[#64748B]">{u.role}</p>
                  </div>
                </div>
                <span className="text-[9px] font-semibold text-[#2D6A4F] bg-[#E8F5EE] px-2 py-0.5 rounded-full">
                  {u.status === 'online' ? 'Active now' : 'Away'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InteractiveDashboard() {
  const [activeTab, setActiveTab] = useState<'chat' | 'calendar' | 'chart' | 'users'>('chat');
  const [visibleMsgs, setVisibleMsgs] = useState<typeof chatScript>([]);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    let step = 0;
    let alive = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>(r => { timers.push(setTimeout(r, ms)); });

    if (activeTab === 'chat') {
      (async () => {
        await wait(500);
        while (alive) {
          setVisibleMsgs([]);
          setTyping(false);
          step = 0;
          await wait(400);
          for (; step < chatScript.length && alive; step++) {
            const m = chatScript[step];
            if (!m) continue;
            if (m.role === 'bot') {
              setTyping(true);
              await wait(1100);
              setTyping(false);
            }
            if (!alive) break;
            setVisibleMsgs((prev) => [...prev, m]);
            await wait(m.role === 'bot' ? 1800 : 1200);
          }
          await wait(3500);
        }
      })();
    }

    return () => { alive = false; timers.forEach(clearTimeout); };
  }, [activeTab]);

  return (
    <div className="relative w-full max-w-[720px] mx-auto bg-white rounded-[28px] shadow-[0_30px_80px_rgba(0,0,0,.08)] border border-[rgba(45,106,79,.08)] overflow-hidden">
      <div className="flex">
        {/* Sidebar */}
        <div className="w-[56px] bg-[#0B3D2E] flex flex-col items-center py-5 gap-5 shrink-0">
          <div className="w-8 h-8 rounded-xl bg-white shadow-sm flex items-center justify-center mb-2 p-1">
            <img src="/logonew.png" alt="frosty logo" className="w-full h-full object-contain" />
          </div>
          {(['chat', 'calendar', 'chart', 'users'] as const).map((icon) => (
            <div
              key={icon}
              onClick={() => setActiveTab(icon)}
              className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                activeTab === icon ? 'bg-white/15' : 'hover:bg-white/10'
              }`}
            >
              <SidebarIcon type={icon} active={activeTab === icon} />
            </div>
          ))}
        </div>

        {/* Content panel */}
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12 }}
            transition={{ duration: 0.25, ease: 'easeInOut' }}
            className="flex-1 flex flex-col"
          >
            {activeTab === 'chat' && (
              <div className="flex-1 flex flex-col min-h-[480px] max-h-[540px]">
                <div className="h-[52px] border-b border-[rgba(45,106,79,.08)] px-5 flex items-center justify-between bg-white">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold text-[#0F172A]">New Lead</span>
                    <span className="w-2 h-2 rounded-full bg-[#2D6A4F]" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                    <span className="text-[12px] font-medium text-[#22C55E]">Online</span>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3 scrollbar-hide bg-[#FAFBFC]">
                  {visibleMsgs.filter(Boolean).map((msg, i) => (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ type: 'spring', stiffness: 300, damping: 24 }}
                      className={`flex flex-col max-w-[82%] ${msg?.role === 'user' ? 'self-end items-end' : 'self-start items-start'}`}
                    >
                      <div className={`px-3.5 py-2.5 text-[13px] leading-[1.5] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,.04)] ${
                        msg?.role === 'user'
                          ? 'bg-[#E8F5EE] text-[#0F172A] rounded-tr-md'
                          : 'bg-white border border-[rgba(45,106,79,.1)] text-[#0F172A] rounded-tl-md'
                      }`}>
                        {msg?.text ? msg.text.split('\n').map((line, li) => (
                          <span key={li}>{line}{li < msg.text.split('\n').length - 1 && <br />}</span>
                        )) : null}
                      </div>
                      <span className="text-[10px] text-[#94A3B8] mt-1 px-1">
                        {msg?.label} • {msg?.time}
                      </span>
                    </motion.div>
                  ))}

                  {typing && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="self-start bg-white border border-[rgba(45,106,79,.1)] rounded-2xl rounded-tl-md px-4 py-3 shadow-sm flex items-center gap-1.5"
                    >
                      {[0, 0.15, 0.3].map((d, i) => (
                        <motion.div key={i} animate={{ y: [0, -3, 0] }} transition={{ duration: 0.5, repeat: Infinity, delay: d }} className="w-1.5 h-1.5 bg-[#94A3B8] rounded-full" />
                      ))}
                    </motion.div>
                  )}
                </div>
              </div>
            )}
            {activeTab === 'calendar' && <CalendarPanel />}
            {activeTab === 'chart' && <AnalyticsPanel />}
            {activeTab === 'users' && <RBACPanel />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
