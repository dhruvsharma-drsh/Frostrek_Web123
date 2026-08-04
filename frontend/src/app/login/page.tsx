"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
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

const INDUSTRIES = [
  "Technology", "Healthcare", "Finance", "Education", "E-commerce",
  "Real Estate", "Legal", "Marketing", "Hospitality", "Other",
];

function AuthHubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMode = searchParams.get("mode") === "register" ? "register" : "login";

  // Logic State
  const [authMode, setAuthMode] = useState<"login" | "register">(initialMode);
  const containerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  // Synchronous detection of redirect to prevent flicker (skip for prefill/register mode)
  const [isRedirecting, setIsRedirecting] = useState(() => {
    if (typeof window === 'undefined') return false;
    const hasToken = window.location.hash.includes('access_token') || window.location.hash.includes('error');
    const isRegisterMode = new URLSearchParams(window.location.search).get('mode') === 'register';
    return hasToken && !isRegisterMode;
  });

  const [userName, setUserName] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(isRedirecting);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [googlePrefilled, setGooglePrefilled] = useState(false);
  const hasSetInitialPos = useRef(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Login Specific
  const [loginForm, setLoginForm] = useState({ email: "", password: "" });

  // Register Specific
  const [names, setNames] = useState({ first: "", last: "" });
  const [regForm, setRegForm] = useState({
    email: "", password: "", confirm_password: "",
    company_name: "", industry: "", phone: "",
  });
  const [showIndustryDropdown, setShowIndustryDropdown] = useState(false);

  // OTP Verification Specific
  const [otpMode, setOtpMode] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpSentTo, setOtpSentTo] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpSuccess, setOtpSuccess] = useState(false);
  const [resendStatus, setResendStatus] = useState("");

  // --- LOGIC: Auth Effects ---
  useEffect(() => {
    const token = localStorage.getItem("frosty_token");
    if (token) {
      fetch(`/api/auth/me`, {
        headers: { "Authorization": `Bearer ${token}` },
      }).then(r => r.json()).then(data => {
        if (data.tenant) {
          const t = data.tenant;
          const isComplete = t.onboarding_completed || (t.onboarding_step != null && t.onboarding_step >= 5);
          router.push(isComplete ? "/dashboard" : "/onboarding/profile");
        }
      }).catch(() => {
        localStorage.removeItem("frosty_token");
      });
    }
  }, [router]);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "SIGNED_IN" && session?.user) {
        const email = session.user.email || "";
        const fullName = session.user.user_metadata?.full_name || session.user.user_metadata?.name || "";

        // --- PREFILL MODE: detect via URL param (prefill redirects to ?mode=register) ---
        const urlParams = new URLSearchParams(window.location.search);
        const isPrefillMode = urlParams.get('mode') === 'register';
        if (isPrefillMode) {
          // Sign out of Supabase immediately — we don't want a session
          await supabase.auth.signOut();
          setGoogleLoading(false);
          setIsRedirecting(false);

          try {
            const checkRes = await fetch(`/api/auth/check-email`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email }),
            });
            const checkData = await checkRes.json();
            if (checkData.exists) {
              setError("An account with this email already exists. Please log in instead.");
              setGooglePrefilled(false);
              setNames({ first: "", last: "" });
              setRegForm(f => ({ ...f, email: "" }));
              return;
            }
          } catch {
            // If check fails, let user continue — registration will catch dupes
          }

          // Split name into first/last
          const nameParts = fullName.trim().split(/\s+/);
          const first = nameParts[0] || "";
          const last = nameParts.slice(1).join(" ") || "";

          setNames({ first, last });
          setRegForm(f => ({ ...f, email }));
          setGooglePrefilled(true);
          setError("");
          return;
        }

        // --- NORMAL LOGIN MODE ---
        setIsRedirecting(true);
        setGoogleLoading(true);
        try {
          const res = await fetch(`/api/auth/social-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, name: fullName }),
          });
          const data = await res.json();
          if (!res.ok) {
            const errorMsg = typeof data.detail === 'string' ? data.detail : (data.detail?.error || data.error || "Social login failed.");
            setError(errorMsg);
            setGoogleLoading(false);
            return;
          }
          if (data.access_token) localStorage.setItem("frosty_token", data.access_token);

          setUserName(fullName);
          setSuccess(true);

          const nextPath = data.tenant?.onboarding_completed ? "/dashboard" : "/onboarding/profile";
          setTimeout(() => router.replace(nextPath), 2500);
        } catch {
          setError("Network error during social login.");
          setGoogleLoading(false);
        }
      }
    });
    return () => subscription.unsubscribe();
  }, [router]);

  // --- HANDLERS: Common ---
  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    setError("");
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/login` },
      });
      if (error) throw error;
    } catch (err: any) {
      setError(err.message || "Failed to connect with Google");
      setGoogleLoading(false);
    }
  };

  // --- HANDLER: Google Prefill (Register mode) ---
  const handleGooglePrefill = async () => {
    setGoogleLoading(true);
    setError("");
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/login?mode=register` },
      });
      if (error) throw error;
    } catch (err: any) {
      setError(err.message || "Failed to connect with Google");
      setGoogleLoading(false);
    }
  };

  // --- HANDLERS: Login ---
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginForm.email, password: loginForm.password }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403 && data.email_verified === false) {
          if (data.access_token) localStorage.setItem("frosty_token", data.access_token);
          setOtpSentTo(loginForm.email);
          setOtpMode(true);
          setLoading(false);
          return;
        }
        const errorMsg = typeof data.detail === 'string' ? data.detail : (data.detail?.error || data.error || "Invalid credentials.");
        setError(errorMsg);
        setLoading(false);
        return;
      }
      if (data.access_token) localStorage.setItem("frosty_token", data.access_token);

      setUserName(data.user?.name || ""); // Assuming backend returns user info
      setSuccess(true);

      const nextPath = data.tenant?.onboarding_completed ? "/dashboard" : "/onboarding/profile";
      setTimeout(() => router.replace(nextPath), 2500);
    } catch {
      setError("Network error. Please try again.");
      setLoading(false);
    }
  };

  // --- HANDLERS: Register ---
  const handleRegSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!names.first.trim() || !names.last.trim()) { setError("Please enter your full name."); return; }
    if (names.first.length > 50 || names.last.length > 50) { setError("Name fields must be under 50 characters."); return; }
    if (!regForm.email.trim()) { setError("Email is required."); return; }
    if (!regForm.phone || !isValidPhoneNumber(regForm.phone)) { setError("Please enter a valid phone number."); return; }
    
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
    if (!passwordRegex.test(regForm.password)) { 
      setError("Password must contain at least 8 chars, 1 uppercase, 1 lowercase, 1 number, and 1 special character."); 
      return; 
    }
    if (regForm.password !== regForm.confirm_password) { setError("Passwords do not match."); return; }

    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner_name: `${names.first} ${names.last}`.trim(),
          owner_email: regForm.email,
          password: regForm.password,
          company_name: regForm.company_name,
          industry: regForm.industry,
          phone: regForm.phone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errorMsg = typeof data.detail === 'string' ? data.detail : (data.detail?.error || data.error || data.detail || "Registration failed.");
        setError(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg));
        setLoading(false);
        return;
      }
      if (data.access_token) localStorage.setItem("frosty_token", data.access_token);
      if (data.email_verified === false) {
        setOtpSentTo(regForm.email);
        setOtpMode(true);
        setLoading(false);
        return;
      }
      setSuccess(true);
      setTimeout(() => router.replace("/onboarding/profile"), 1500);
    } catch {
      setError("Network error. Please try again.");
      setLoading(false);
    }
  };

  // --- HANDLERS: OTP ---
  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpCode.trim() || otpCode.trim().length !== 6 || !/^\d+$/.test(otpCode)) {
      setError("Please enter a valid 6-digit OTP code.");
      return;
    }
    setOtpLoading(true);
    setError("");
    setResendStatus("");
    try {
      const token = localStorage.getItem("frosty_token") || "";
      const res = await fetch(`/api/auth/verify-email-otp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ otp_code: otpCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errorMsg = typeof data.detail === 'string' ? data.detail : (data.detail?.error || data.error || "OTP verification failed.");
        setError(errorMsg);
        setOtpLoading(false);
        return;
      }
      if (data.access_token) localStorage.setItem("frosty_token", data.access_token);
      setUserName(data.tenant?.owner_name || "");
      setOtpSuccess(true);
      setSuccess(true);
      const nextPath = data.tenant?.onboarding_completed ? "/dashboard" : "/onboarding/profile";
      setTimeout(() => router.replace(nextPath), 1500);
    } catch {
      setError("Network error. Please try again.");
      setOtpLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setOtpLoading(true);
    setError("");
    setResendStatus("");
    try {
      const token = localStorage.getItem("frosty_token") || "";
      const res = await fetch(`/api/auth/resend-email-otp`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        },
      });
      const data = await res.json();
      if (!res.ok) {
        const errorMsg = typeof data.detail === 'string' ? data.detail : (data.detail?.error || data.error || "Resend failed.");
        setError(errorMsg);
        setOtpLoading(false);
        return;
      }
      setResendStatus("A new OTP has been sent to your email.");
      setOtpLoading(false);
    } catch {
      setError("Network error. Please try again.");
      setOtpLoading(false);
    }
  };

  // --- ANIMATION: Switcher ---
  const { contextSafe } = useGSAP({ scope: containerRef });

  const switchMode = contextSafe((mode: "login" | "register") => {
    if (mode === authMode) return;
    setError("");

    const isLogin = mode === "login";

    // Simultaneous Cross-fade
    gsap.to(containerRef.current, { scale: 0.995, duration: 0.2, ease: "power2.inOut", yoyo: true, repeat: 1 });

    setAuthMode(mode);
    const newPath = isLogin ? "/login" : "/login?mode=register";
    window.history.pushState(null, "", newPath);
  });

  useGSAP(() => {
    const isSuccessMode = success || googleLoading || isRedirecting;

    // Initial entrance fade only if NOT in success/loading state
    if (!isSuccessMode) {
      gsap.fromTo(containerRef.current,
        { opacity: 0, scale: 0.98 },
        { opacity: 1, scale: 1, duration: 1, ease: "power2.out", clearProps: "opacity" }
      );
    } else {
      // Explicitly fade out the auth card if entering success/loading state
      gsap.to(containerRef.current, { opacity: 0, scale: 0.95, duration: 0.4, ease: "power2.inOut" });
    }

    // Snowflake rotation
    gsap.to(".rotating-icon", {
      rotation: 360,
      duration: 15,
      repeat: -1,
      ease: "none"
    });

    // Welcome animation logic
    if (isSuccessMode) {
      const welcomeTl = gsap.timeline();
      welcomeTl.fromTo(".welcome-screen",
        { opacity: 0, scale: 0.9, filter: "blur(10px)" },
        { opacity: 1, scale: 1, filter: "blur(0px)", duration: 0.6, ease: "power4.out" }
      );
      welcomeTl.fromTo(".welcome-icon",
        { y: 20, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.6, ease: "back.out(1.7)" },
        "-=0.3"
      );
      welcomeTl.fromTo(".welcome-text",
        { y: 15, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.5 },
        "-=0.2"
      );
      welcomeTl.fromTo(".welcome-subtext",
        { opacity: 0 },
        { opacity: 1, duration: 0.8 },
        "-=0.1"
      );
    }

  }, { dependencies: [success, googleLoading, isRedirecting, isMounted], scope: mainRef });

  return (
    <main ref={mainRef} className="relative min-h-screen w-full flex flex-col items-center justify-center overflow-hidden font-sans selection:bg-blue-500/30 p-4"
      style={{ background: 'radial-gradient(ellipse at 60% 0%, rgba(37,99,235,0.35) 0%, rgba(11,19,43,0.9) 40%, #050915 70%)' }}
    >
      <HeroCanvas />

      {/* Brand Logo Top Left */}
      <div className="fixed top-6 left-6 z-50">
        <BrandLogo forceLight={true} />
      </div>

      {/* Star particles layer */}
      <div className="absolute inset-0 z-0 pointer-events-none" style={{
        backgroundImage: `radial-gradient(1px 1px at 20% 30%, rgba(255,255,255,0.5) 0%, transparent 100%),
                          radial-gradient(1px 1px at 80% 10%, rgba(255,255,255,0.4) 0%, transparent 100%),
                          radial-gradient(1px 1px at 50% 60%, rgba(255,255,255,0.3) 0%, transparent 100%),
                          radial-gradient(1px 1px at 10% 80%, rgba(255,255,255,0.35) 0%, transparent 100%)`
      }} />

      {/* Auth Viewport */}
      {isMounted && (
        <>
          <div ref={containerRef} className={`relative z-10 w-full max-w-[460px] transition-opacity duration-500 will-change-transform ${(success || googleLoading || isRedirecting) ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
            <div className="relative rounded-3xl p-8 md:p-10">
              <div className="absolute inset-0 bg-white/[0.03] backdrop-blur-3xl rounded-3xl border border-white/[0.12]" />

              {/* GRID OVERLAP: Allows simultaneous cross-fading */}
              <div className="relative z-10 grid items-start">

                {/* --- LOGIN SECTION --- */}
                <div className={`col-start-1 row-start-1 transition-all duration-500 ease-in-out will-change-transform ${authMode === "login" && !otpMode ? "opacity-100 translate-y-0 z-10 pointer-events-auto" : "opacity-0 -translate-y-4 z-0 pointer-events-none"}`}>
                  <div className="flex flex-col items-center text-center mb-8">
                    <div className="mb-5 rotating-icon">
                      <FrostyIcon size={22} glow={1.2} />
                    </div>
                    <h1 className="text-2xl font-semibold text-white tracking-tight mb-2">Welcome back</h1>
                    <p className="text-sm text-slate-400 text-center">Sign in to your Frosty account</p>
                  </div>

                  {error && authMode === "login" && (
                    <div className="mb-6 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-xs text-red-400 text-center animate-pulse">
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleLoginSubmit} className="flex flex-col gap-5">
                    <div>
                      <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Work Email</label>
                      <input
                        type="email"
                        value={loginForm.email}
                        onChange={e => setLoginForm(f => ({ ...f, email: e.target.value }))}
                        className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600"
                        placeholder="name@company.com"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between mb-2 ml-1 mr-1">
                        <label className="text-xs font-medium text-slate-300">Password</label>
                        <span className="text-sm text-blue-400 cursor-pointer hover:text-white transition-colors">Forgot password?</span>
                      </div>
                      <div className="relative">
                        <input
                          type={showPass ? "text" : "password"}
                          value={loginForm.password}
                          onChange={e => setLoginForm(f => ({ ...f, password: e.target.value }))}
                          className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600"
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass(!showPass)}
                          className="absolute right-4 top-1/2 -translate-y-1/2 text-sm text-slate-500 hover:text-white uppercase font-bold tracking-tighter transition-colors"
                        >
                          {showPass ? "Hide" : "Show"}
                        </button>
                      </div>
                    </div>
                    <button type="submit" disabled={loading} className="mt-4 bg-blue-600 hover:bg-blue-700 py-3 rounded-xl text-white font-medium shadow-lg transition-all active:scale-[0.98] disabled:opacity-50">
                      {loading ? "Signing in..." : "Sign In"}
                    </button>

                    <div className="flex items-center my-4">
                      <div className="flex-grow border-t border-white/10"></div>
                      <span className="mx-4 text-sm text-slate-500 uppercase tracking-widest">or</span>
                      <div className="flex-grow border-t border-white/10"></div>
                    </div>

                    <button type="button" onClick={handleGoogleLogin} className="bg-white/[0.04] border border-white/10 py-3 rounded-xl text-white text-sm flex items-center justify-center gap-2 hover:bg-white/[0.08] transition-all backdrop-blur-sm">
                      <svg viewBox="0 0 24 24" width="18" height="18"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" /><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" /><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" /><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" /></svg>
                      Continue with Google
                    </button>

                    <p className="text-center text-xs text-slate-500 mt-6">
                      Don't have an account? <span onClick={() => switchMode("register")} className="text-white cursor-pointer hover:text-blue-400 font-medium transition-colors">Create one</span>
                    </p>
                  </form>
                </div>

                {/* --- REGISTER SECTION --- */}
                <div className={`col-start-1 row-start-1 transition-all duration-500 ease-in-out will-change-transform ${authMode === "register" && !otpMode ? "opacity-100 translate-y-0 z-10 pointer-events-auto" : "opacity-0 translate-y-4 z-0 pointer-events-none"}`}>
                  <div className="flex flex-col items-center text-center mb-6">
                    <div className="mb-4 rotating-icon">
                      <FrostyIcon size={20} glow={1.2} />
                    </div>
                    <h1 className="text-xl font-semibold text-white tracking-tight mb-1">Create account</h1>
                    <p className="text-[13px] text-slate-400">Start your AI automation journey</p>
                  </div>

                  <button
                    type="button"
                    onClick={handleGooglePrefill}
                    disabled={googleLoading}
                    className={`w-full mb-4 py-2.5 rounded-xl text-white text-sm flex items-center justify-center gap-2 transition-all backdrop-blur-sm disabled:opacity-50 ${googlePrefilled ? 'bg-green-500/10 border border-green-500/30 hover:bg-green-500/20' : 'bg-white/[0.04] border border-white/10 hover:bg-white/[0.08]'}`}
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" /><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" /><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" /><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" /></svg>
                    {googlePrefilled
                      ? "✓ Google Connected"
                      : error === "An account with this email already exists. Please log in instead."
                        ? "Try another Google account"
                        : "Autofill with Google"}
                  </button>

                  <div className="flex items-center mb-4">
                    <div className="flex-grow border-t border-white/10"></div>
                    <span className="mx-4 text-xs text-slate-500 uppercase tracking-widest">or use email</span>
                    <div className="flex-grow border-t border-white/10"></div>
                  </div>

                  {error && authMode === "register" && (
                    <div className="mb-4 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-2 text-sm text-red-400 text-center animate-pulse">
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleRegSubmit} className="flex flex-col gap-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">First Name</label>
                        <input
                          placeholder="Ayush"
                          value={names.first}
                          maxLength={50}
                          readOnly={googlePrefilled}
                          onChange={e => setNames(n => ({ ...n, first: e.target.value }))}
                          className={`w-full bg-white/[0.04] border rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600 ${googlePrefilled ? 'border-green-500/30 bg-green-500/[0.04]' : 'border-white/10'}`}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Last Name</label>
                        <input
                          placeholder="Sharma"
                          value={names.last}
                          maxLength={50}
                          readOnly={googlePrefilled}
                          onChange={e => setNames(n => ({ ...n, last: e.target.value }))}
                          className={`w-full bg-white/[0.04] border rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600 ${googlePrefilled ? 'border-green-500/30 bg-green-500/[0.04]' : 'border-white/10'}`}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Work Email</label>
                      <input
                        placeholder="name@company.com"
                        type="email"
                        value={regForm.email}
                        readOnly={googlePrefilled}
                        onChange={e => setRegForm(f => ({ ...f, email: e.target.value }))}
                        className={`w-full bg-white/[0.04] border rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600 ${googlePrefilled ? 'border-green-500/30 bg-green-500/[0.04]' : 'border-white/10'}`}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Company</label>
                        <input
                          placeholder="Frostrek"
                          value={regForm.company_name}
                          onChange={e => setRegForm(f => ({ ...f, company_name: e.target.value }))}
                          className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600"
                        />
                      </div>
                      <div className="relative">
                        <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Industry</label>
                        <div
                          className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:bg-white/[0.06] transition-all"
                          onClick={() => setShowIndustryDropdown(!showIndustryDropdown)}
                        >
                          <span className={regForm.industry ? "" : "text-slate-600"}>{regForm.industry || "Select..."}</span>
                          <svg className={`w-3 h-3 transition-transform ${showIndustryDropdown ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 9l-7 7-7-7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </div>
                        {showIndustryDropdown && (
                          <div className="absolute top-[calc(100%+4px)] left-0 right-0 z-[100] bg-[#080C14] border border-white/10 rounded-xl overflow-hidden shadow-2xl backdrop-blur-xl">
                            <div className="max-h-[120px] overflow-y-auto custom-scrollbar">
                              {INDUSTRIES.map(ind => (
                                <div key={ind} onClick={() => { setRegForm(f => ({ ...f, industry: ind })); setShowIndustryDropdown(false); }} className="px-3 py-2 text-sm text-slate-300 hover:bg-blue-600/20 hover:text-white cursor-pointer border-b border-white/5 last:border-0">{ind}</div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Phone Number</label>
                      <div className="enterprise-phone-input text-xs">
                        <PhoneInput
                          international
                          defaultCountry="IN"
                          limitMaxLength
                          placeholder="Enter phone"
                          value={regForm.phone}
                          onChange={(val) => setRegForm(f => ({ ...f, phone: val || "" }))}
                          className="phone-container-mini"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Password</label>
                        <input
                          type="password"
                          placeholder="Min. 8 chars"
                          value={regForm.password}
                          onChange={e => setRegForm(f => ({ ...f, password: e.target.value }))}
                          className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600"
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-400 ml-1 mb-1.5 block">Confirm</label>
                        <input
                          type="password"
                          placeholder="Repeat"
                          value={regForm.confirm_password}
                          onChange={e => setRegForm(f => ({ ...f, confirm_password: e.target.value }))}
                          className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600"
                        />
                      </div>
                    </div>
                    <button type="submit" disabled={loading} className="mt-2 bg-blue-600 hover:bg-blue-700 py-3 rounded-xl text-white font-medium shadow-lg transition-all active:scale-[0.98] disabled:opacity-50 text-sm">
                      {loading ? "Creating..." : "Create Account"}
                    </button>

                  </form>

                    <p className="text-center text-xs text-slate-500 mt-2">
                      Already have an account? <span onClick={() => switchMode("login")} className="text-white cursor-pointer hover:text-blue-400 font-medium transition-colors">Log in</span>
                    </p>
                </div>

                {/* --- OTP SECTION --- */}
                {otpMode && (
                  <div className="col-start-1 row-start-1 opacity-100 translate-y-0 z-20 pointer-events-auto">
                    <div className="flex flex-col items-center text-center mb-8">
                      <div className="mb-5 rotating-icon">
                        <FrostyIcon size={22} glow={1.2} />
                      </div>
                      <h1 className="text-2xl font-semibold text-white tracking-tight mb-2">Verify your email</h1>
                      <p className="text-sm text-slate-400 text-center">
                        We sent a 6-digit verification code to <br />
                        <span className="text-white font-medium">{otpSentTo}</span>
                      </p>
                    </div>

                    {error && (
                      <div className="mb-6 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-xs text-red-400 text-center animate-pulse">
                        {error}
                      </div>
                    )}

                    {resendStatus && (
                      <div className="mb-6 rounded-xl border border-green-500/20 bg-green-500/5 px-4 py-3 text-xs text-green-400 text-center">
                        {resendStatus}
                      </div>
                    )}

                    <form onSubmit={handleOtpSubmit} className="flex flex-col gap-5">
                      <div>
                        <label className="text-xs font-medium text-slate-300 ml-1 mb-2 block">Verification Code</label>
                        <input
                          type="text"
                          maxLength={6}
                          value={otpCode}
                          onChange={e => setOtpCode(e.target.value.replace(/\D/g, ""))}
                          className="w-full bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3 text-white text-center text-lg font-mono tracking-[0.5em] focus:outline-none focus:border-blue-500/50 backdrop-blur-sm transition-all placeholder:text-slate-600"
                          placeholder="000000"
                        />
                      </div>
                      <button type="submit" disabled={otpLoading} className="mt-4 bg-blue-600 hover:bg-blue-700 py-3 rounded-xl text-white font-medium shadow-lg transition-all active:scale-[0.98] disabled:opacity-50">
                        {otpLoading ? "Verifying..." : "Verify Code"}
                      </button>

                      <div className="flex justify-between items-center text-xs text-slate-500 mt-4">
                        <button type="button" onClick={() => { setOtpMode(false); setOtpCode(""); setError(""); }} className="hover:text-white transition-colors">
                          ← Back to sign in
                        </button>
                        <button type="button" onClick={handleResendOtp} disabled={otpLoading} className="text-blue-400 hover:text-blue-300 transition-colors font-medium">
                          Resend Code
                        </button>
                      </div>
                    </form>
                  </div>
                )}

              </div>
            </div>
          </div>

          {/* --- SUCCESS OVERLAY: Welcome / Connecting Animation --- */}
          {(success || googleLoading || isRedirecting) && (
            <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center bg-transparent rounded-3xl p-10 welcome-screen">
              <div className="welcome-icon mb-6 rotating-icon">
                <FrostyIcon size={56} glow={2.5} />
              </div>
              <h2 className="welcome-text text-3xl font-bold text-white mb-2 text-center tracking-tight">
                {success ? (
                  <>Welcome back, <span className="bg-gradient-to-r from-blue-400 to-[#00E5FF] bg-clip-text text-transparent">{userName || "Partner"}</span></>
                ) : (
                  "Establishing Connection..."
                )}
              </h2>
              <div className="welcome-subtext flex flex-col items-center gap-3">
                <p className="text-slate-400 font-mono tracking-[0.2em] uppercase text-sm">
                  {success ? "Synchronizing Secure Nodes" : "Verifying Identity Matrix"}
                </p>
                <div className="w-32 h-0.5 bg-white/5 rounded-full overflow-hidden">
                  <div className="w-full h-full bg-blue-500 origin-left animate-welcome-progress" />
                </div>
              </div>
            </div>
          )}
        </>
      )}


    </main>
  );
}

export default function UnifiedAuthPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-black flex items-center justify-center text-white/50 text-sm font-light">Loading...</div>}>
      <AuthHubContent />
    </Suspense>
  );
}
