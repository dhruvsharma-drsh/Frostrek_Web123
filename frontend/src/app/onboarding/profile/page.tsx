"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import PhoneInput, { isValidPhoneNumber } from "react-phone-number-input";
import "react-phone-number-input/style.css";
import BrandLogo from "@/app/(marketing)/BrandLogo";
import FrostyIcon from "@/components/FrostyIcon";
import dynamic from "next/dynamic";
const HeroCanvas = dynamic(() => import("@/app/(marketing)/HeroCanvas"), { ssr: false });
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

const STEPS = [
  { id: 1, label: "Identity", desc: "Profile Core" },
  { id: 2, label: "Nexus", desc: "Integrations" },
];

const INDUSTRIES = [
  "Technology", "Healthcare", "Finance", "Education", "E-commerce",
  "Real Estate", "Legal", "Marketing", "Hospitality", "Other",
];

const isValidUrl = (url: string) => {
  if (!url) return true;
  try {
    const urlWithProtocol = url.startsWith("http://") || url.startsWith("https://") ? url : `https://${url}`;
    const parsed = new URL(urlWithProtocol);
    return parsed.hostname.includes(".");
  } catch {
    return false;
  }
};

function OnboardingContent() {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  // Logic State
  const [step, setStep] = useState(1);
  const [tenant, setTenant] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [initialLoading, setInitialLoading] = useState(true);
  const [isMounted, setIsMounted] = useState(false);

  // Step 1 - Profile
  const [profile, setProfile] = useState({ owner_name: "", company_name: "", phone: "", industry: "", website: "" });
  const [showIndustryDropdown, setShowIndustryDropdown] = useState(false);

  // Step 2 - Connect
  const [connected, setConnected] = useState({ google: false, slack: false });
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // --- LOGIC: Initialization ---
  useEffect(() => {
    const token = localStorage.getItem("frosty_token");
    if (!token) {
      router.push("/login");
      return;
    }

    fetch(`/api/auth/me`, {
      headers: { "Authorization": `Bearer ${token}` }
    })
      .then(r => r.json())
      .then(d => {
        const t = d.tenant || d;
        if (t) {
          setTenant(t);
          setProfile({
            owner_name: t.owner_name || "",
            company_name: t.company_name || "",
            phone: t.phone ? t.phone.replace(/\s+/g, '') : "",
            industry: t.industry || "",
            website: "",
          });
          
          if (t.onboarding_completed || (t.onboarding_step != null && t.onboarding_step >= 5)) {
            router.push("/dashboard");
            return;
          }
          if (t.onboarding_step > 1) setStep(Math.min(t.onboarding_step, 2));

          setConnected({
            google: !!(t.google_access_token || t.google_refresh_token),
            slack: !!t.slack_access_token
          });
        } else {
          router.push("/login");
        }
      })
      .catch(() => router.push("/login"))
      .finally(() => setInitialLoading(false));
  }, [router]);

  // --- LOGIC: Handlers ---
  const saveStep = async (stepNum: number, data: any) => {
    setSaving(true);
    setError("");
    try {
      const token = localStorage.getItem("frosty_token");
      const res = await fetch(`/api/auth/onboarding/step`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ step: stepNum, data }),
      });

      const resData = await res.json();
      if (resData.access_token) {
        localStorage.setItem("frosty_token", resData.access_token);
      }
      return resData;
    } catch { 
      setError("Synchronization failed. Retry protocol."); 
    } finally { 
      setSaving(false); 
    }
  };

  const { contextSafe } = useGSAP({ scope: containerRef });

  const switchStep = contextSafe((newStep: number) => {
    if (newStep === step) return;
    setError("");
    
    // Card shifting animation
    gsap.to(containerRef.current, { scale: 0.995, duration: 0.2, ease: "power2.inOut", yoyo: true, repeat: 1 });
    
    setStep(newStep);
  });

  const handleNext = async () => {
    setError("");
    if (step === 1) {
      if (!profile.owner_name || !profile.company_name) { setError("Name and Company fields are mandatory."); return; }
      if (profile.phone && !isValidPhoneNumber(profile.phone)) { setError("Invalid phone number format."); return; }
      if (profile.website && !isValidUrl(profile.website)) { setError("Invalid website URL."); return; }

      const resData = await saveStep(1, profile);
      if (resData) switchStep(2);
    } else if (step === 2) {
      const resData = await saveStep(4, {});
      if (resData) router.push("/dashboard");
    }
  };

  const connectGoogle = () => {
    if (!tenant) return;
    setConnectingGoogle(true);
    window.location.href = `/api/integrations/google?tenant_id=${tenant.tenant_id}&return_to=onboarding`;
  };

  const handleLogout = async () => {
    localStorage.removeItem("frosty_token");
    try {
      await supabase.auth.signOut();
    } catch (e) {
      // Ignore
    }
    router.push("/login");
  };

  useGSAP(() => {
    if (initialLoading) return;

    gsap.fromTo(containerRef.current, 
      { opacity: 0, scale: 0.98 },
      { opacity: 1, scale: 1, duration: 1, ease: "power2.out", clearProps: "opacity" }
    );
    
    // Snowflake rotation
    gsap.to(".rotating-icon", {
      rotation: 360,
      duration: 15,
      repeat: -1,
      ease: "none"
    });

  }, { dependencies: [initialLoading], scope: mainRef });

  if (initialLoading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center text-white/50 text-sm font-light">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-2 border-white/10 border-t-blue-500 rounded-full animate-spin" />
          <p className="animate-pulse tracking-widest text-sm uppercase">Initializing Protocol</p>
        </div>
      </div>
    );
  }

  return (
    <main ref={mainRef} className="relative min-h-screen w-full flex flex-col items-center justify-center overflow-hidden font-sans selection:bg-blue-500/30 p-4"
      style={{ background: 'radial-gradient(ellipse at 60% 0%, rgba(37,99,235,0.35) 0%, rgba(11,19,43,0.9) 40%, #050915 70%)' }}
    >
      <HeroCanvas />
      
      {/* Brand Logo Top Left */}
      <div className="fixed top-6 left-6 z-50">
        <BrandLogo forceLight={true} />
      </div>

      {/* Logout Top Right */}
      <div className="fixed top-6 right-6 z-50">
        <button 
          onClick={handleLogout}
          className="text-xs text-slate-400 hover:text-white transition-colors flex items-center gap-2 bg-white/[0.04] px-4 py-2 rounded-full border border-white/10 hover:bg-white/[0.1] backdrop-blur-md cursor-pointer"
        >
          Sign Out
        </button>
      </div>

      {/* Star particles layer */}
      <div className="absolute inset-0 z-0 pointer-events-none" style={{
        backgroundImage: `radial-gradient(1px 1px at 20% 30%, rgba(255,255,255,0.5) 0%, transparent 100%),
                          radial-gradient(1px 1px at 80% 10%, rgba(255,255,255,0.4) 0%, transparent 100%),
                          radial-gradient(1px 1px at 50% 60%, rgba(255,255,255,0.3) 0%, transparent 100%),
                          radial-gradient(1px 1px at 10% 80%, rgba(255,255,255,0.35) 0%, transparent 100%)`
      }} />

      {isMounted && (
        <div ref={containerRef} className="relative z-10 w-full max-w-[500px]">
          <div className="relative rounded-3xl p-8 md:p-10">
            <div className="absolute inset-0 bg-white/[0.03] backdrop-blur-3xl rounded-3xl border border-white/[0.12]" />
            
            <div className="relative z-10 grid items-start">
              
              {/* --- STEP 1: IDENTITY --- */}
              <div className={`col-start-1 row-start-1 transition-all duration-500 ease-in-out will-change-transform ${step === 1 ? "opacity-100 translate-y-0 z-10 pointer-events-auto" : "opacity-0 -translate-y-4 z-0 pointer-events-none"}`}>
                <div className="flex flex-col items-center text-center mb-8">
                  <div className="mb-5 rotating-icon">
                    <FrostyIcon size={24} glow={1.5} />
                  </div>
                  <h1 className="text-2xl font-semibold text-white tracking-tight mb-2">Identity Registration</h1>
                  <p className="text-sm text-slate-400">Step 01: Build your operator profile</p>
                </div>

                {error && (
                  <div className="mb-6 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-xs text-red-400 text-center animate-pulse">
                    {error}
                  </div>
                )}

                <div className="flex flex-col gap-5">
                  <div>
                    <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Operator Name</label>
                    <input 
                      placeholder="e.g. Ayush Singh" 
                      value={profile.owner_name} 
                      onChange={e => setProfile(p => ({ ...p, owner_name: e.target.value }))}
                      className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600" 
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Phone Number</label>
                    <div className="enterprise-phone-input text-xs">
                      <PhoneInput
                        international
                        defaultCountry="IN"
                        placeholder="Enter phone"
                        value={profile.phone}
                        onChange={(val) => setProfile(p => ({ ...p, phone: val || "" }))}
                        className="phone-container-mini"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Company Name</label>
                    <input 
                      placeholder="e.g. Frostrek" 
                      value={profile.company_name} 
                      onChange={e => setProfile(p => ({ ...p, company_name: e.target.value }))}
                      className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600" 
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Website URL</label>
                    <input 
                      placeholder="e.g. frostrek.com" 
                      value={profile.website} 
                      onChange={e => setProfile(p => ({ ...p, website: e.target.value }))}
                      className={`w-full bg-white/[0.04] border ${profile.website && !isValidUrl(profile.website) ? 'border-red-500/50' : 'border-white/10'} rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600`} 
                    />
                  </div>

                  <div className="relative">
                    <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Industry</label>
                    <div 
                      className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3 text-white text-sm flex items-center justify-between cursor-pointer hover:bg-white/[0.06] transition-all backdrop-blur-sm"
                      onClick={() => setShowIndustryDropdown(!showIndustryDropdown)}
                    >
                      <span className={profile.industry ? "" : "text-slate-600"}>{profile.industry || "Select..."}</span>
                      <svg className={`w-4 h-4 text-slate-500 transition-transform ${showIndustryDropdown ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 9l-7 7-7-7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                    </div>
                    {showIndustryDropdown && (
                      <div className="absolute top-[calc(100%+8px)] left-0 right-0 z-[100] bg-[#080C14]/95 border border-white/10 rounded-xl overflow-hidden shadow-2xl backdrop-blur-xl">
                        <div className="max-h-[160px] overflow-y-auto custom-scrollbar">
                          {INDUSTRIES.map(ind => (
                            <div 
                              key={ind} 
                              onClick={() => { setProfile(p => ({...p, industry: ind})); setShowIndustryDropdown(false); }} 
                              className="px-4 py-3 text-xs text-slate-300 hover:bg-blue-600/20 hover:text-white cursor-pointer border-b border-white/5 last:border-0 transition-colors"
                            >
                              {ind}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <button 
                    onClick={handleNext} 
                    disabled={saving} 
                    className="mt-4 bg-blue-600 hover:bg-blue-700 py-3.5 rounded-xl text-white font-medium shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {saving ? "Synchronizing..." : "Continue"}
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
                  </button>
                </div>
              </div>

              {/* --- STEP 2: NEXUS (INTEGRATIONS) --- */}
              <div className={`col-start-1 row-start-1 transition-all duration-500 ease-in-out will-change-transform ${step === 2 ? "opacity-100 translate-y-0 z-10 pointer-events-auto" : "opacity-0 translate-y-4 z-0 pointer-events-none"}`}>
                <div className="flex flex-col items-center text-center mb-10">
                  <div className="mb-5 rotating-icon">
                    <FrostyIcon size={24} glow={1.5} />
                  </div>
                  <h1 className="text-2xl font-semibold text-white tracking-tight mb-2">Nexus Connection</h1>
                  <p className="text-sm text-slate-400">Step 02: Link your external networks</p>
                </div>

                <div className="flex flex-col gap-6">
                  {/* Google Integration */}
                  <div className={`group relative p-6 rounded-2xl border transition-all duration-300 ${connected.google ? "border-blue-500/30 bg-blue-500/5" : "border-white/10 bg-white/[0.02] hover:bg-white/[0.04] hover:border-white/20"}`}>
                    <div className="flex items-center gap-5">
                      <div className="w-12 h-12 rounded-xl bg-white/[0.03] border border-white/10 flex items-center justify-center group-hover:scale-105 transition-transform">
                        <svg width="24" height="24" viewBox="0 0 24 24">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                        </svg>
                      </div>
                      <div className="flex-1">
                        <h3 className="text-sm font-semibold text-white">Google Workspace</h3>
                        <p className="text-sm text-slate-500 mt-0.5">Calendar & Mail Automation</p>
                      </div>
                      {connected.google ? (
                        <div className="bg-blue-500/10 text-blue-400 text-sm font-bold px-3 py-1 rounded-full border border-blue-500/20">CONNECTED</div>
                      ) : (
                        <button 
                          onClick={connectGoogle} 
                          disabled={connectingGoogle}
                          className="bg-white/[0.04] border border-white/10 px-4 py-2 rounded-lg text-white text-sm font-medium hover:bg-white/[0.1] transition-all active:scale-95"
                        >
                          {connectingGoogle ? "Connecting..." : "Link"}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Slack Integration */}
                  <div className="relative p-6 rounded-2xl border border-white/5 bg-white/[0.01] opacity-40">
                    <div className="flex items-center gap-5">
                      <div className="w-12 h-12 rounded-xl bg-white/[0.03] border border-white/5 flex items-center justify-center grayscale text-xl">💬</div>
                      <div className="flex-1">
                        <h3 className="text-sm font-semibold text-slate-400">Slack Network</h3>
                        <p className="text-sm text-slate-600 mt-0.5">Real-time Notification Node</p>
                      </div>
                      <div className="text-slate-600 text-sm font-medium tracking-tight">ENCRYPTED</div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-4 mt-8">
                    <button 
                      onClick={handleNext} 
                      disabled={saving} 
                      className="w-full bg-blue-600 hover:bg-blue-700 py-3.5 rounded-xl text-white font-medium shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
                    >
                      {saving ? "Finalizing..." : "Complete Setup"}
                    </button>
                    <button 
                      onClick={() => switchStep(1)} 
                      className="w-full bg-white/[0.04] border border-white/10 py-3 rounded-xl text-slate-400 text-xs font-medium hover:text-white transition-all"
                    >
                      Back to Profile
                    </button>
                  </div>
                </div>
              </div>

            </div>
          </div>
          
          {/* Bottom Footer Text */}
          <p className="text-center text-sm text-slate-600 mt-8 uppercase tracking-[0.3em]">
            Onboarding Protocol v2.4 // Frosty Engine
          </p>
        </div>
      )}

      {/* Styles for progress bar and phone consistency */}
      <style jsx global>{`
        .phone-container-mini {
          background: rgba(255, 255, 255, 0.04) !important;
          border: 1px solid rgba(255, 255, 255, 0.1) !important;
          border-radius: 0.75rem !important;
          padding: 0.5rem 0.75rem !important;
          display: flex;
          align-items: center;
        }
        .phone-container-mini .PhoneInputInput {
          background: transparent !important;
          border: none !important;
          color: white !important;
          font-size: 0.875rem !important;
          outline: none !important;
          width: 100%;
        }
        .phone-container-mini .PhoneInputCountry {
          margin-right: 0.5rem;
        }
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.2);
        }
      `}</style>
    </main>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-black flex items-center justify-center text-white/50 text-sm font-light">Loading...</div>}>
      <OnboardingContent />
    </Suspense>
  );
}
