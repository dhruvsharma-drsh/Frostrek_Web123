import React from 'react';

export default function CookiePolicyPage() {
  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white/80 font-sans selection:bg-[#00d4ff]/30">
      <div className="max-w-4xl mx-auto px-6 py-20">
        <h1 className="text-4xl md:text-5xl font-display font-bold text-white mb-8 bg-gradient-to-r from-white to-white/40 bg-clip-text text-transparent">
          Cookie Policy
        </h1>
        
        <p className="text-lg mb-12 text-white/60 leading-relaxed">
          Last updated: March 17, 2026
        </p>

        <section className="space-y-12">
          <div className="glass-strong rounded-2xl p-8 border border-white/10">
            <h2 className="text-2xl font-bold text-white mb-4">1. What are cookies?</h2>
            <p className="leading-relaxed">
              Cookies are small text files that are stored on your device when you visit a website. They help the website recognize your device and remember information about your visit, like your preferred language and other settings.
            </p>
          </div>

          <div className="glass-strong rounded-2xl p-8 border border-white/10">
            <h2 className="text-2xl font-bold text-white mb-4">2. How we use cookies</h2>
            <p className="mb-6 leading-relaxed">
              We use cookies to enhance your browsing experience, provide personalized content, and analyze our traffic. In compliance with <strong>GDPR (EU)</strong> and the <strong>DPDP Act (India)</strong>, we obtain your explicit consent before placing any non-essential cookies.
            </p>
            
            <div className="grid md:grid-cols-3 gap-6">
              <div className="p-4 rounded-xl bg-white/5 border border-white/5">
                <h3 className="font-bold text-[#00d4ff] mb-2 text-sm uppercase tracking-wider">Essential</h3>
                <p className="text-xs leading-relaxed text-white/50">Required for basic site functionality, such as security and user sessions.</p>
              </div>
              <div className="p-4 rounded-xl bg-white/5 border border-white/5">
                <h3 className="font-bold text-[#8250ff] mb-2 text-sm uppercase tracking-wider">Analytics</h3>
                <p className="text-xs leading-relaxed text-white/50">Help us understand how users interact with the site so we can improve it.</p>
              </div>
              <div className="p-4 rounded-xl bg-white/5 border border-white/5">
                <h3 className="font-bold text-pink-500 mb-2 text-sm uppercase tracking-wider">Marketing</h3>
                <p className="text-xs leading-relaxed text-white/50">Used to track visitors across websites to display relevant advertisements.</p>
              </div>
            </div>
          </div>

          <div className="glass-strong rounded-2xl p-8 border border-white/10">
            <h2 className="text-2xl font-bold text-white mb-4">3. Third-party services</h2>
            <p className="leading-relaxed">
              We may use third-party services like Google Analytics that also place cookies. These services have their own privacy policies and may use cookies for their own purposes.
            </p>
          </div>

          <div className="glass-strong rounded-2xl p-8 border border-white/10">
            <h2 className="text-2xl font-bold text-white mb-4">4. Managing your preferences</h2>
            <p className="leading-relaxed">
              You can change your cookie preferences at any time by clicking the shield icon in the bottom left corner of your screen. This will reopen the consent modal where you can update your choices.
            </p>
          </div>
        </section>

        <footer className="mt-20 pt-8 border-t border-white/5 text-center">
          <a href="/" className="text-[#00d4ff] hover:underline font-medium">Back to Home</a>
        </footer>
      </div>
    </div>
  );
}
