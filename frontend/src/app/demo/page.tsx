import Chatbot from '../../../Chatbot';
import React from 'react';

export default function DemoPage({ searchParams }: { searchParams: { key?: string } }) {
  const apiKey = searchParams.key || '';
  
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 font-sans relative overflow-hidden">
      {/* Dummy Website Header */}
      <header className="px-8 py-6 border-b border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
        <div className="flex items-center justify-between max-w-5xl mx-auto">
          <div className="text-xl font-black tracking-tighter">YOUR<span className="text-[#3b82f6]">BRAND</span></div>
          <nav className="hidden md:flex gap-6 text-sm font-semibold text-gray-500 dark:text-gray-400">
            <span className="cursor-pointer hover:text-black dark:hover:text-white transition-colors">Home</span>
            <span className="cursor-pointer hover:text-black dark:hover:text-white transition-colors">Products</span>
            <span className="cursor-pointer hover:text-black dark:hover:text-white transition-colors">About Us</span>
            <span className="cursor-pointer hover:text-black dark:hover:text-white transition-colors">Contact</span>
          </nav>
        </div>
      </header>
      
      {/* Dummy Content */}
      <main className="max-w-5xl mx-auto px-8 py-20 space-y-12">
        <div className="space-y-6 max-w-2xl">
          <h1 className="text-4xl md:text-5xl font-black text-gray-900 dark:text-white leading-tight">
            See your AI agent in action.
          </h1>
          <p className="text-lg text-gray-500 dark:text-gray-400 leading-relaxed">
            This is a live preview of how the widget will look and behave for your actual visitors. Try clicking the bubble in the bottom right corner to start a conversation!
          </p>
          <div className="flex gap-4">
             <div className="h-12 w-32 bg-gray-200 dark:bg-zinc-800 rounded-full animate-pulse"></div>
             <div className="h-12 w-32 bg-gray-200 dark:bg-zinc-800 rounded-full animate-pulse"></div>
          </div>
        </div>
        
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-8 border-t border-gray-200 dark:border-zinc-800">
           <div className="h-40 rounded-2xl bg-gray-100 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800"></div>
           <div className="h-40 rounded-2xl bg-gray-100 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800"></div>
           <div className="h-40 rounded-2xl bg-gray-100 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800"></div>
        </div>
      </main>

      <Chatbot apiKey={apiKey} channel="website" />
    </div>
  );
}
