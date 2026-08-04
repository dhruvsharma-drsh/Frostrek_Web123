import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, ChevronUp, Zap } from 'lucide-react';

const ODDS = [
  { 
    t: "5 min", v: 100, color: "#2D6A4F", label: "100",
    head: "The window is open.",
    body: "The study's baseline. Every other number here is measured against this moment.",
    quote: null
  },
  { 
    t: "10 min", v: 25, color: "#D9B26F", label: "25",
    head: "Four times worse - after five more minutes.",
    body: "Five minutes of delay costs three-quarters of the odds.",
    quote: "From 5 minutes to 10 minutes the dial to qualify odds decrease 4 times."
  },
  { 
    t: "30 min", v: 4.8, color: "#D9796A", label: "4.8",
    head: "21× worse. The lead has gone cold.",
    body: "Half an hour is the difference between a live conversation and a voicemail.",
    quote: "The odds of qualifying a lead if called in 5 minutes versus 30 minutes drop 21 times."
  },
];

export default function PremiumOddsDashboard() {
  const [showTable, setShowTable] = useState(true);
  const [hoveredIndex, setHoveredIndex] = useState(0);
  const [activeBar, setActiveBar] = useState<number | null>(null);

  const cur = ODDS[hoveredIndex];

  return (
    <div className="relative w-full rounded-[28px] overflow-hidden bg-white/95 backdrop-blur-md border border-[rgba(45,106,79,0.12)] shadow-[0_24px_64px_-12px_rgba(45,106,79,0.08)] p-8 sm:p-10 font-sans">
      
      {/* Background Glows */}
      <div className="absolute top-0 right-0 w-[80%] h-[60%] rounded-full pointer-events-none -translate-y-1/2 translate-x-1/4" style={{ background: 'radial-gradient(circle, rgba(221,239,230,0.4) 0%, rgba(221,239,230,0) 70%)' }} />
      <div className="absolute bottom-0 left-0 w-[60%] h-[60%] rounded-full pointer-events-none translate-y-1/3 -translate-x-1/4" style={{ background: 'radial-gradient(circle, rgba(255,251,248,0.7) 0%, rgba(255,251,248,0) 70%)' }} />

      {/* Header Row */}
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-start justify-between gap-6 mb-12">
        <div className="flex-1">
          <h3 className="text-[17px] font-bold text-[#132A1F] mb-1.5 tracking-tight">Relative odds of qualifying a lead</h3>
          <p className="text-[13px] text-[#5B6B63] leading-[1.6]">Values are indexed to 100 at the five-minute mark (not a percentage).</p>
        </div>
      </div>

      {/* Chart Area */}
      <div className="relative z-10 mb-8 mt-4 pl-8">
        <div className="absolute -top-6 -left-2 text-[10px] text-[#5B6B63] font-medium tracking-wide">Relative odds (index)</div>
        
        {/* Y-Axis Labels */}
        <div className="absolute top-0 left-0 bottom-0 flex flex-col justify-between text-[11px] font-semibold text-[#5B6B63] py-[2px]">
          <span>100</span>
          <span>75</span>
          <span>50</span>
          <span>25</span>
          <span>0</span>
        </div>

        {/* Grid and Bars */}
        <div 
          className="relative h-[220px] w-full border-b border-[rgba(45,106,79,0.1)] flex items-end justify-around px-2 sm:px-8 pb-[1px]"
          onMouseLeave={() => setActiveBar(null)}
        >
          {/* Horizontal Grid lines */}
          {[0, 25, 50, 75, 100].map((val) => (
            <div 
              key={val} 
              className="absolute left-0 right-0 h-px bg-[rgba(45,106,79,0.06)] pointer-events-none" 
              style={{ bottom: `${val}%` }} 
            />
          ))}

          {/* Bars */}
          {ODDS.map((item, i) => {
            const isDull = activeBar !== null && activeBar !== i;
            return (
            <div 
              key={item.t} 
              className={`relative flex flex-col justify-end items-center group w-1/4 max-w-[80px] h-full cursor-pointer transition-all duration-300 ${isDull ? 'opacity-30 grayscale-[50%]' : 'opacity-100'}`}
              onMouseEnter={() => {
                setHoveredIndex(i);
                setActiveBar(i);
              }}
            >
              {/* Value Label */}
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 + i * 0.1, duration: 0.6 }}
                className="mb-2 text-[15px] font-bold text-[#132A1F] whitespace-nowrap"
              >
                {item.label}
              </motion.div>
              
              {/* Bar */}
              <motion.div
                initial={{ height: 0 }}
                animate={{ height: `${item.v}%` }}
                transition={{ type: "spring", stiffness: 60, damping: 15, delay: 0.1 + i * 0.1 }}
                className="w-full rounded-t-[10px] shadow-sm relative overflow-hidden group-hover:brightness-110 transition-all duration-300"
                style={{ backgroundColor: item.color }}
              >
                {/* Inner highlight */}
                <div className="absolute top-0 inset-x-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent" />
              </motion.div>
            </div>
          )})}
        </div>

        {/* X-Axis Labels */}
        <div className="flex justify-around px-2 sm:px-8 mt-3">
          {ODDS.map((item) => (
            <div key={item.t} className="text-[12px] font-bold text-[#132A1F] w-1/4 max-w-[80px] text-center">
              {item.t}
            </div>
          ))}
        </div>
      </div>

      {/* Floating Insight */}
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8 }}
        className="relative z-10 w-full mb-8 bg-[#F0FDF4] border border-[#DDEFE6] rounded-xl p-3 px-4 flex items-center gap-3 shadow-sm"
      >
        <Zap className="w-4 h-4 text-[#2D6A4F] fill-[#2D6A4F]" />
        <span className="text-[13px] font-semibold text-[#132A1F]">Frosty replies in seconds - before this chart even starts.</span>
      </motion.div>

      {/* Text block */}
      <div className="relative z-10 mb-6 min-h-[70px]">
        <h4 className="text-[15px] font-bold text-[#132A1F] mb-1.5">{cur.head}</h4>
        <p className="text-[13px] text-[#5B6B63]">
          {cur.body}
          {cur.quote && <span> The study's words: <q className="italic">{cur.quote}</q></span>}
        </p>
      </div>

      {/* Table Toggle */}
      <button 
        onClick={() => setShowTable(!showTable)}
        className="relative z-10 flex items-center gap-1.5 text-[12px] font-semibold text-[#2D6A4F] hover:text-[#1B4332] transition-colors mb-4 group"
      >
        <span className="border-b border-[#2D6A4F]/30 group-hover:border-[#1B4332]/60 pb-0.5">{showTable ? 'Hide the numbers' : 'Show the numbers'}</span>
        {showTable ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {/* Interactive Table */}
      <AnimatePresence>
        {showTable && (
          <motion.div 
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
            className="relative z-10 overflow-hidden"
          >
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-[rgba(45,106,79,0.08)]">
                  <th className="py-3 text-[12px] font-semibold text-[#132A1F]">Time to first response</th>
                  <th className="py-3 text-[12px] font-semibold text-[#132A1F]">Relative odds</th>
                  <th className="py-3 text-[12px] font-semibold text-[#132A1F]">vs. 5 min</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-[rgba(45,106,79,0.04)]">
                  <td className="py-3 text-[13px] font-semibold text-[#132A1F]">5 min</td>
                  <td className="py-3 text-[13px] text-[#5B6B63]">100</td>
                  <td className="py-3 text-[13px] text-[#5B6B63]">baseline</td>
                </tr>
                <tr className="border-b border-[rgba(45,106,79,0.04)]">
                  <td className="py-3 text-[13px] font-semibold text-[#132A1F]">10 min</td>
                  <td className="py-3 text-[13px] text-[#5B6B63]">25</td>
                  <td className="py-3 text-[13px] text-[#5B6B63]">4x lower</td>
                </tr>
                <tr>
                  <td className="py-3 text-[13px] font-semibold text-[#132A1F]">30 min</td>
                  <td className="py-3 text-[13px] text-[#5B6B63]">4.8</td>
                  <td className="py-3 text-[13px] text-[#5B6B63]">21x lower</td>
                </tr>
              </tbody>
            </table>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
