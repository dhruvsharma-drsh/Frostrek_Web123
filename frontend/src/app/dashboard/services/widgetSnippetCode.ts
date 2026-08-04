export function getWidgetSnippetCode(tenantId: string, widgetTheme: string, widgetPosition: string, botName: string = "AI Assistant", botTagline: string = "Online & Ready", apiKey: string = "") {
  return `"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { Send, Bot, Mic, Square, MessageSquare, X, Sparkles, ChevronDown } from "lucide-react";
import { useTheme } from "../../context/ThemeContext";

// ═══════════════════════════════════════════════════════════════════
// THEME TOKENS — Fully Customizable
// ═══════════════════════════════════════════════════════════════════
const DARK = {
  void: "#2D241E",
  pane: "#322d27",
  card: "#373027",
  surface: "#443A2F",
  input: "#2a2622",
  text: "#f9fafb",
  textMuted: "#A89A8A",
  textDim: "#8C7E72",
  bronze: "${widgetTheme}",
  bronzeDark: "#8A5A35",
  bronzeLight: "#C48F71",
  gold: "#D4BB75",
  goldDark: "#9E8547",
  goldLight: "#E0CC94",
  accent: "#bf8440",
  error: "#D73357",
  userBubbleBg: \`linear-gradient(135deg, ${widgetTheme}, #8A5A35)\`,
  userBubbleText: "#FDFBF7",
  scrollThumb: \`linear-gradient(180deg, ${widgetTheme} 0%, #8A5A35 100%)\`,
  scrollThumbHover: \`linear-gradient(180deg, #C48F71 0%, ${widgetTheme} 100%)\`,
};

const LIGHT = {
  void: "#FDFBF7",
  pane: "#F7F5F0",
  card: "#FFFFFF",
  surface: "#E6D0C6",
  input: "#FAF6F3",
  text: "#2D241E",
  textMuted: "#5D5046",
  textDim: "#8C7E72",
  bronze: "${widgetTheme}",
  bronzeDark: "#8A5A35",
  bronzeLight: "#C48F71",
  gold: "#D4BB75",
  goldDark: "#9E8547",
  goldLight: "#E0CC94",
  accent: "#A97142",
  error: "#D73357",
  userBubbleBg: \`linear-gradient(135deg, ${widgetTheme}, #A97142)\`,
  userBubbleText: "#FFFFFF",
  scrollThumb: \`linear-gradient(180deg, ${widgetTheme} 0%, #8A5A35 100%)\`,
  scrollThumbHover: \`linear-gradient(180deg, #8A5A35 0%, #6E4629 100%)\`,
};

// --- DYNAMIC GEMINI-STYLE LOADER COMPONENT ---
export const DynamicGeminiLoader = ({ T }: { T: typeof DARK }) => {
  const phrases = [
    "Analyzing request...",
    "Scanning knowledge base...",
    "Drafting response...",
    "Synthesizing...",
  ];
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setIndex((prev) => (prev + 1) % phrases.length);
    }, 2000);
    return () => clearInterval(interval);
  }, [phrases.length]);

  return (
    <div className="flex flex-col gap-2 w-full max-w-[85%] mt-1 mb-2">
      <style>{\\\`
        @keyframes shine {
          to { background-position: 200% center; }
        }
        @keyframes magical-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes fade-up {
          0% { opacity: 0; transform: translateY(4px); }
          15% { opacity: 1; transform: translateY(0); }
          85% { opacity: 1; transform: translateY(0); }
          100% { opacity: 0; transform: translateY(-4px); }
        }
        .magical-glow {
          position: absolute;
          inset: -2px;
          border-radius: 50%;
          background: conic-gradient(from 0deg, transparent 0%, \\\${T.neutral} 25%, \\\${T.gold} 50%, \\\${T.accent} 75%, transparent 100%);
          animation: magical-spin 2s linear infinite;
          filter: blur(4px);
        }
        .text-shimmer {
          background-size: 200% auto;
          animation: shine 3s linear infinite;
        }
        .phrase-animate {
          animation: fade-up 2s ease-in-out forwards;
        }
      \\\`}</style>
      <div className="flex items-center gap-3">
        <div className="relative w-8 h-8 flex items-center justify-center shrink-0">
          <div className="magical-glow" style={{ boxShadow: \\\`0 0 15px \\\${T.neutral}99\\\` }}></div>
          <div className="relative z-10 rounded-full w-full h-full flex items-center justify-center" style={{ background: T.void, border: \\\`1px solid \\\${T.surface}\\\` }}>
            <Sparkles className="w-4 h-4 animate-pulse" style={{ color: T.gold }} />
          </div>
        </div>
        <div className="flex flex-col w-full pt-1">
          <div className="h-[28px] flex items-center relative">
            <span key={index} className="absolute flex items-center text-xs font-semibold tracking-wide text-transparent bg-clip-text text-shimmer phrase-animate py-1" style={{ backgroundImage: \\\`linear-gradient(to right, \\\${T.neutral}, \\\${T.gold}, \\\${T.accent})\\\` }}>
              {phrases[index]}
            </span>
          </div>
          <div className="flex gap-2 mt-1.5 opacity-80">
            <div className="h-1.5 w-full max-w-[70px] rounded-full text-shimmer" style={{ backgroundImage: \\\`linear-gradient(to right, transparent, \\\${T.neutral}80, transparent)\\\`, boxShadow: \\\`0 0 8px \\\${T.neutral}66\\\` }}></div>
            <div className="h-1.5 w-full max-w-[40px] rounded-full text-shimmer" style={{ backgroundImage: \\\`linear-gradient(to right, transparent, \\\${T.gold}80, transparent)\\\`, boxShadow: \\\`0 0 8px \\\${T.gold}66\\\`, animationDelay: "1s" }}></div>
          </div>
        </div>
      </div>
    </div>
  );
};

// --- SMOOTH TYPING EFFECT COMPONENT ---
const SmoothTypingMessage = ({ content }: { content: string }) => {
  const [displayedContent, setDisplayedContent] = useState('');

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (displayedContent.length < content.length) {
      interval = setInterval(() => {
        setDisplayedContent(prev => {
          const nextChars = content.slice(prev.length, prev.length + 2);
          const nextStr = prev + nextChars;
          if (nextStr.length >= content.length) {
            clearInterval(interval);
            return content;
          }
          return nextStr;
        });
      }, 15);
    }
    return () => clearInterval(interval);
  }, [content, displayedContent.length]);

  return <>{displayedContent}</>;
};

const SplashAnimation = ({ isDark }: { isDark: boolean }) => {
  return (
    <div className="absolute inset-0 z-[100] flex items-center justify-center overflow-hidden"
      style={{
        background: isDark ? 'rgba(15, 15, 18, 0.4)' : 'rgba(255, 255, 255, 0.3)',
        backdropFilter: 'blur(25px)',
        WebkitBackdropFilter: 'blur(25px)' }}>

      {/* 5-second timeline container */}
      <div className="relative w-full h-full flex flex-col items-center justify-center animate-[splashTimeline_5s_ease-in-out_forwards]">

        <div className="relative w-40 h-40 flex items-center justify-center animate-[breathe_3s_ease-in-out_infinite]">
          {/* Ring 1 - Outer */}
          <div className="absolute w-36 h-36 rounded-full border border-transparent animate-[spin_3s_linear_infinite]"
            style={{ borderTopColor: isDark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.4)', borderRightColor: isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.1)' }}>
          </div>

          {/* Ring 2 - Middle (Counter-spin) */}
          <div className="absolute w-28 h-28 rounded-full border border-transparent animate-[spin_2s_linear_infinite_reverse]"
            style={{ borderBottomColor: isDark ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,0.6)', borderLeftColor: isDark ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.2)' }}>
          </div>

          {/* Ring 3 - Inner */}
          <div className="absolute w-20 h-20 rounded-full border border-transparent animate-[spin_1.5s_linear_infinite]"
            style={{ borderTopColor: isDark ? 'rgba(255,255,255,1)' : 'rgba(0,0,0,0.8)', borderLeftColor: isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.3)' }}>
          </div>

          {/* Core Pulse */}
          <div className="absolute w-12 h-12 flex items-center justify-center rounded-full animate-ping opacity-20"
            style={{ background: isDark ? '#ffffff' : '#000000' }}>
          </div>

          {/* Center Bot Icon */}
          <div className="relative z-10 p-4 rounded-full" style={{ background: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)', backdropFilter: 'blur(4px)' }}>
            <Bot className="w-7 h-7" style={{ color: isDark ? '#ffffff' : '#333333' }} />
          </div>
        </div>

        {/* Engaging Timeline Text */}
        <div className="mt-8 flex flex-col items-center h-14 relative w-full">

          {/* Text slider mask (exactly the height of one line) */}
          <div className="h-6 overflow-hidden flex flex-col items-center w-full relative">
            <div className="flex flex-col items-center transition-transform animate-[textSlide_5s_ease-in-out_forwards]">
              <span className="h-6 flex items-center justify-center text-sm font-[500] tracking-[0.2em] uppercase opacity-70" style={{ color: isDark ? '#ffffff' : '#111111' }}>Initializing</span>
              <span className="h-6 flex items-center justify-center text-sm font-[500] tracking-[0.2em] uppercase opacity-70" style={{ color: isDark ? '#ffffff' : '#111111' }}>Connecting</span>
              <span className="h-6 flex items-center justify-center text-sm font-[500] tracking-[0.2em] uppercase opacity-70" style={{ color: isDark ? '#ffffff' : '#111111' }}>Ready</span>
            </div>
          </div>

          {/* Bouncing dots under the text */}
          <div className="flex gap-1.5 mt-2 opacity-50">
            <div className="w-1.5 h-1.5 rounded-full animate-[bounce_1s_infinite]" style={{ background: isDark ? '#fff' : '#000', animationDelay: '0s' }}></div>
            <div className="w-1.5 h-1.5 rounded-full animate-[bounce_1s_infinite]" style={{ background: isDark ? '#fff' : '#000', animationDelay: '0.2s' }}></div>
            <div className="w-1.5 h-1.5 rounded-full animate-[bounce_1s_infinite]" style={{ background: isDark ? '#fff' : '#000', animationDelay: '0.4s' }}></div>
          </div>
        </div>

      </div>

      <style>{\\\`
        @keyframes splashTimeline {
          0% { opacity: 0; transform: scale(0.95); filter: blur(5px); }
          10% { opacity: 1; transform: scale(1); filter: blur(0px); }
          90% { opacity: 1; transform: scale(1); filter: blur(0px); }
          100% { opacity: 0; transform: scale(1.1); filter: blur(15px); }
        }
        @keyframes breathe {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.1); }
        }
        @keyframes textSlide {
          0%, 25% { transform: translateY(0); }
          35%, 65% { transform: translateY(-24px); }
          75%, 100% { transform: translateY(-48px); }
        }
      \\\`}</style>
    </div>
  );
};

const API_KEY = "PLEASE_FETCH_API_KEY_FROM_API_KEYS_DASHBOARD";

interface ChatWidgetProps {
  apiKey?: string;
  apiUrl?: string;
  botName?: string;
  botTagline?: string;
}

export default function ChatWidget({
  apiKey = API_KEY,
  apiUrl = "${process.env.NEXT_PUBLIC_BOT_URL || 'http://localhost:8001'}",
  botName = "${botName}",
  botTagline = "${botTagline}"
}: ChatWidgetProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const T = useMemo(() => (isDark ? DARK : LIGHT), [isDark]);

  const [isOpen, setIsOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isSplashing, setIsSplashing] = useState(false);
  const [hasWarmedUp, setHasWarmedUp] = useState(false);
  const [messages, setMessages] = useState<{ role: string; content: string }[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  // Mic state
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);

  // Click-outside refs
  const chatWindowRef = useRef<HTMLDivElement>(null);
  const fabRef = useRef<HTMLDivElement>(null);
  const userSocketRef = useRef<WebSocket | null>(null);
  const socketRetryRef = useRef(0);
  const socketTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWarmupAtRef = useRef(0);

  // Animated close
  const triggerClose = () => {
    if (!isOpen || isClosing) return;
    setIsClosing(true);
    setTimeout(() => {
      setIsOpen(false);
      setIsClosing(false);
    }, 700);
  };

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        isOpen && !isClosing &&
        chatWindowRef.current && !chatWindowRef.current.contains(e.target as Node) &&
        fabRef.current && !fabRef.current.contains(e.target as Node)
      ) triggerClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [isOpen, isClosing]);

  useEffect(() => {
    if (isAtBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [isOpen, isAtBottom]);

  // Scroll to bottom immediately (used during streaming)
  const scrollToBottom = (smooth = true) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
  };

  // Removed custom wheel event that broke scrolling. 
  // Using native CSS overscroll-contain instead.

  const handleScroll = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const threshold = 60;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < threshold;
    setIsAtBottom(atBottom);
  };

  const generateSessionId = () => {
    let sid = sessionStorage.getItem("frosty_session");
    if (!sid) {
      sid = "sess_" + Math.random().toString(36).substring(2, 9);
      sessionStorage.setItem("frosty_session", sid);
    }
    return sid;
  };

  const sessionId = useMemo(() => generateSessionId(), []);

  const resolveLiveWsUrls = () => {
    const candidates: string[] = [];
    const pushCandidate = (value: string) => {
      const next = String(value || '').trim();
      if (!next) return;
      try {
        const parsed = new URL(next);
        // Never open live human-chat websocket against langgraph service.
        if (parsed.port === '8001') return;
      } catch {
        // Keep non-URL fallback values if any.
      }
      candidates.push(next);
    };

    try {
      const source = /^https?:\/\//i.test(apiUrl)
        ? new URL(apiUrl)
        : new URL(apiUrl || window.location.origin, window.location.origin);
      const wsProtocol = source.protocol === "https:" ? "wss:" : "ws:";
      let basePath = source.pathname.replace(/\/$/, "");
      const isLocalLanggraph = source.port === "8001";

      if (basePath.endsWith("/chat/stream")) {
        basePath = basePath.slice(0, -"/chat/stream".length);
      } else if (basePath.endsWith("/chat")) {
        basePath = basePath.slice(0, -"/chat".length);
      }

      if (basePath === "/bot" || basePath.startsWith("/bot/")) {
        basePath = "/api" + basePath.slice(4);
      }

      if (!isLocalLanggraph && basePath && basePath !== "/") {
        pushCandidate(wsProtocol + "//" + source.host + basePath + "/ws/chat/" + encodeURIComponent(sessionId));
      }

      if (!isLocalLanggraph) {
        pushCandidate(wsProtocol + "//" + source.host + "/api/ws/chat/" + encodeURIComponent(sessionId));
        pushCandidate(wsProtocol + "//" + source.host + "/ws/chat/" + encodeURIComponent(sessionId));
      }

      // Local dev default: widget hits langgraph on :8001, but live websocket is on backend :8000.
      if (isLocalLanggraph) {
        pushCandidate(wsProtocol + "//" + source.hostname + ":8000/ws/chat/" + encodeURIComponent(sessionId));
        pushCandidate(wsProtocol + "//" + source.hostname + ":8000/api/ws/chat/" + encodeURIComponent(sessionId));
      }
    } catch {
      const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      pushCandidate(wsProtocol + "//" + window.location.host + "/api/ws/chat/" + encodeURIComponent(sessionId));
      pushCandidate(wsProtocol + "//" + window.location.host + "/ws/chat/" + encodeURIComponent(sessionId));
    }

    const fallbackProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    pushCandidate(fallbackProtocol + "//" + window.location.host + "/api/ws/chat/" + encodeURIComponent(sessionId));
    pushCandidate(fallbackProtocol + "//" + window.location.host + "/ws/chat/" + encodeURIComponent(sessionId));

    return Array.from(new Set(candidates.filter(Boolean)));
  };

  useEffect(() => {
    if (!isOpen) {
      if (socketTimerRef.current) {
        clearTimeout(socketTimerRef.current);
        socketTimerRef.current = null;
      }
      if (userSocketRef.current) {
        try {
          userSocketRef.current.close();
        } catch {
          // Ignore close failures.
        }
        userSocketRef.current = null;
      }
      return;
    }

    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const wsCandidates = resolveLiveWsUrls();
      if (!wsCandidates.length) return;
      const wsUrl = wsCandidates[socketRetryRef.current % wsCandidates.length];

      try {
        const ws = new WebSocket(wsUrl);
        userSocketRef.current = ws;

        ws.onopen = () => {
          socketRetryRef.current = 0;
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(String(event.data || "{}"));
            const text = String(payload?.text || "").trim();
            if (!text) return;
            const roleRaw = String(payload?.role || "assistant").toLowerCase();
            if (roleRaw === "system") {
              // Keep handoff transitions silent in widget UX.
              return;
            }
            // Normalize admin/agent messages so they display as assistant bubbles
            const role = (roleRaw === "admin" || roleRaw === "agent") ? "assistant" : roleRaw;
            setMessages((prev) => [...prev, { role, content: text }]);
            setTimeout(() => scrollToBottom(false), 0);
          } catch {
            // Ignore malformed websocket payloads.
          }
        };

        ws.onclose = () => {
          if (disposed) return;
          const delays = [1200, 2500, 5000, 10000];
          const attempt = socketRetryRef.current;
          const delay = delays[Math.min(attempt, delays.length - 1)];
          socketRetryRef.current = attempt + 1;
          if (socketTimerRef.current) clearTimeout(socketTimerRef.current);
          socketTimerRef.current = setTimeout(connect, delay);
        };

        ws.onerror = () => {
          try {
            ws.close();
          } catch {
            // Ignore close failures.
          }
        };
      } catch {
        const delay = 2500;
        if (socketTimerRef.current) clearTimeout(socketTimerRef.current);
        socketTimerRef.current = setTimeout(connect, delay);
      }
    };

    connect();

    return () => {
      disposed = true;
      if (socketTimerRef.current) {
        clearTimeout(socketTimerRef.current);
        socketTimerRef.current = null;
      }
      if (userSocketRef.current) {
        try {
          userSocketRef.current.close();
        } catch {
          // Ignore close failures.
        }
        userSocketRef.current = null;
      }
    };
  }, [isOpen, apiUrl, sessionId]);

  const streamResponse = async (fetchPromise: Promise<Response>) => {
    const response = await fetchPromise;
    if (!response.ok) throw new Error("Network response was not ok");

    const reader = response.body!.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\\\\n\\\\n");
      buffer = parts.pop() || "";

      for (const part of parts) {
        if (part.startsWith("data: ")) {
          const jsonStr = part.replace("data: ", "").trim();
          if (!jsonStr) continue;

          try {
            const data = JSON.parse(jsonStr);

            if (data.token) {
              setMessages((prev) => {
                const updated = [...prev];
                const lastIdx = updated.length - 1;
                updated[lastIdx] = {
                  ...updated[lastIdx],
                  content: updated[lastIdx].content + data.token,
                };
                return updated;
              });
              // Auto-scroll on every token if user is near bottom
              const container = scrollContainerRef.current;
              if (container) {
                const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 120;
                if (nearBottom) container.scrollTop = container.scrollHeight;
              }
            }

            // Human takeover: remove the pending empty bot bubble immediately
            if (data.human_takeover) {
              setMessages((prev) => {
                // Remove trailing empty assistant bubble
                const last = prev[prev.length - 1];
                if (last && last.role === "assistant" && !last.content) {
                  return prev.slice(0, -1);
                }
                return prev;
              });
              setIsLoading(false);
              return; // stop processing this stream
            }

            if (data.final && data.final.reply) {
              setMessages((prev) => {
                const updated = [...prev];
                const lastIdx = updated.length - 1;
                updated[lastIdx] = {
                  ...updated[lastIdx],
                  content: data.final.reply,
                };
                return updated;
              });
              // Scroll to bottom when final reply arrives
              setTimeout(() => scrollToBottom(), 50);
            }

            // Handle final with empty reply (e.g. disabled/human mode)
            if (data.final && data.final.reply === "") {
              setMessages((prev) => {
                const last = prev[prev.length - 1];
                if (last && last.role === "assistant" && !last.content) {
                  return prev.slice(0, -1);
                }
                return prev;
              });
            }

            if (data.audio_base64) {
              const audio = new Audio(\\\`data:\\\${data.audio_mime_type || 'audio/mpeg'};base64,\\\${data.audio_base64}\\\`);
              audio.play().catch(e => console.error("Audio playback blocked by browser:", e));
            }
          } catch (e) {
            // Ignore malformed chunks
          }
        }
      }
    }
  };

  const runSilentWarmup = async () => {
    try {
      await fetch(\`\${apiUrl}/chat\`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify({
          message: "hi",
          session_id: sessionId,
        }),
      });
    } catch {
      // Warmup is best-effort and should never disrupt UX.
    }
  };

  const handleOpenWidget = () => {
    setIsOpen(true);
    if (!hasWarmedUp) {
      setHasWarmedUp(true);
      setIsSplashing(true);
      lastWarmupAtRef.current = Date.now();

      setMessages([{ role: "assistant", content: "" }]);

      streamResponse(
        fetch(\\\`\\\${apiUrl}/chat/stream\\\`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
          },
          body: JSON.stringify({
            message: "hi",
            session_id: sessionId,
          }),
        })
      ).catch(error => {
        console.error("Warmup Error:", error);
        setMessages([{ role: "assistant", content: "System online. How can I help?" }]);
      });

      setTimeout(() => {
        setIsSplashing(false);
      }, 5000);
      return;
    }

    // Keep backend/model warm on reopen without adding extra chat bubbles.
    const now = Date.now();
    if (now - lastWarmupAtRef.current > 30000) {
      lastWarmupAtRef.current = now;
      runSilentWarmup();
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userText = input.trim();
    setInput("");
    setIsLoading(true);

    setMessages((prev) => [
      ...prev,
      { role: "user", content: userText },
      { role: "assistant", content: "" },
    ]);

    try {
      await streamResponse(
        fetch(\\\`\\\${apiUrl}/chat/stream\\\`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
          },
          body: JSON.stringify({
            message: userText,
            session_id: sessionId,
          }),
        })
      );
    } catch (error) {
      console.error("Chat error:", error);
      setMessages((prev) => {
        const updated = [...prev];
        updated[updated.length - 1] = {
          role: "assistant",
          content: "Sorry, I'm having trouble connecting right now.",
        };
        return updated;
      });
    } finally {
      setIsLoading(false);
    }
  };

  const sendVoiceMessage = async (audioBlob: Blob) => {
    setIsLoading(true);

    setMessages((prev) => [
      ...prev,
      { role: "user", content: "🎤 Voice message sent" },
      { role: "assistant", content: "" },
    ]);

    try {
      const formData = new FormData();
      formData.append("audio", audioBlob, "voice-message.webm");
      formData.append("session_id", sessionId);
      formData.append("voice_reply", "true");

      await streamResponse(
        fetch(\\\`\\\${apiUrl}/chat/stream\\\`, {
          method: "POST",
          headers: { "x-api-key": apiKey },
          body: formData,
        })
      );

    } catch (error) {
      console.error("Voice chat error:", error);
      setMessages((prev) => {
        const updated = [...prev];
        updated[updated.length - 1] = {
          role: "assistant",
          content: "Sorry, I couldn't process the voice message.",
        };
        return updated;
      });
    } finally {
      setIsLoading(false);
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";

      const mediaRecorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        sendVoiceMessage(audioBlob);
        stream.getTracks().forEach((t) => t.stop());
      };

      mediaRecorder.start();
      setIsRecording(true);
    } catch (err) {
      console.error("Microphone error:", err);
      alert("Cannot access microphone. Please check browser permissions.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  return (
    <>
      <style>{\\\`
        .frostrek-scrollbar::-webkit-scrollbar {
          width: 5px;
        }
        .frostrek-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .frostrek-scrollbar::-webkit-scrollbar-thumb {
          background: \\\${T.scrollThumb};
          border-radius: 10px;
        }
        .frostrek-scrollbar::-webkit-scrollbar-thumb:hover {
          background: \\\${T.scrollThumbHover};
        }
      \\\`}</style>

      <style>{\\\`
        @keyframes fab-pop-in {
          0%   { transform: scale(0) rotate(-200deg); opacity:0; }
          65%  { transform: scale(1.18) rotate(12deg);  opacity:1; }
          82%  { transform: scale(0.93) rotate(-6deg); }
          100% { transform: scale(1) rotate(0deg);     opacity:1; }
        }
        @keyframes fab-pop-out {
          0%   { transform: scale(1) rotate(0deg);   opacity:1; }
          100% { transform: scale(0) rotate(180deg); opacity:0; }
        }
        @keyframes window-open {
          0%   { transform: scale(0.45) translateY(80px);  opacity:0; filter:blur(16px); }
          55%  { transform: scale(1.03) translateY(-6px);  opacity:1; filter:blur(0); }
          75%  { transform: scale(0.98) translateY(3px); }
          100% { transform: scale(1)    translateY(0);    opacity:1; filter:blur(0); }
        }
        @keyframes window-close {
          0%   { transform: scale(1) translateY(0) rotate(0deg);     opacity:1; filter:blur(0); }
          25%  { transform: scale(1.04) translateY(-10px) rotate(0deg); opacity:1; }
          100% { transform: scale(0.08) translateY(140px) rotate(10deg); opacity:0; filter:blur(20px); }
        }
      \\\`}</style>

      {/* ── Floating Action Button ── */}
      <div
        ref={fabRef}
        className={\\\`fixed bottom-6 \\\${"${widgetPosition}" === "left" ? "left-6" : "right-6"} z-50\\\`}
        style={{
          animation: isOpen
            ? 'fab-pop-out 0.38s cubic-bezier(0.4,0,1,1) forwards'
            : 'fab-pop-in 0.72s cubic-bezier(0.34,1.56,0.64,1) forwards',
          pointerEvents: isOpen ? 'none' : 'auto' }}
      >
        <button
          onClick={handleOpenWidget}
          className="relative group w-16 h-16 flex items-center justify-center rounded-full p-[2px] transition-all duration-300"
          style={{
            background: \\\`linear-gradient(135deg, \\\${T.neutral}, \\\${T.gold}, \\\${T.accent})\\\`,
            boxShadow: \\\`0 0 30px \\\${T.neutral}66, 0 8px 32px rgba(0,0,0,0.3)\\\` }}
        >
          <div className="absolute inset-0 rounded-full opacity-50 blur-xl group-hover:opacity-80 transition-opacity" style={{ background: \\\`linear-gradient(135deg, \\\${T.neutral}, \\\${T.gold})\\\` }}></div>
          <div className="relative w-full h-full rounded-full flex items-center justify-center group-hover:bg-transparent transition-colors duration-300 overflow-hidden" style={{ background: T.void }}>
            <MessageSquare className="w-7 h-7 transition-colors relative z-10" style={{ color: T.gold }} />
            <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300" style={{ background: \\\`linear-gradient(135deg, \\\${T.neutral}, \\\${T.gold})\\\` }}></div>
          </div>
        </button>
      </div>

      {/* ── Chat Window ── */}
      <div
        ref={chatWindowRef}
        className={\\\`fixed bottom-6 \\\${"${widgetPosition}" === "left" ? "left-6 origin-bottom-left" : "right-6 origin-bottom-right"} w-[400px] h-[650px] max-h-[85vh] max-w-[calc(100vw-3rem)] flex flex-col z-50\\\`}
        style={{
          animation: (!isOpen && !isClosing)
            ? 'none'
            : isClosing
              ? 'window-close 0.70s cubic-bezier(0.4,0,1,1) forwards'
              : 'window-open  0.72s cubic-bezier(0.34,1.56,0.64,1) forwards',
          pointerEvents: (!isOpen || isClosing) ? 'none' : 'auto',
          display: (!isOpen && !isClosing) ? 'none' : 'flex' }}
      >
        {/* Warm glow behind glass */}
        <div className="absolute inset-0 blur-3xl -z-10 rounded-3xl" style={{ background: \\\`linear-gradient(135deg, \\\${T.neutral}1A, \\\${T.gold}0D, \\\${T.accent}0D)\\\` }}></div>

        {/* Main Glass Panel */}
        <div className="flex-1 flex flex-col backdrop-blur-2xl rounded-3xl overflow-hidden relative transition-colors duration-300" style={{
          background: isDark ? \\\`\\\${T.pane}E6\\\` : \\\`\\\${T.pane}F2\\\`,
          border: \\\`1px solid \\\${isDark ? T.surface + '55' : T.surface + '88'}\\\`,
          boxShadow: isDark
            ? \\\`0 20px 60px -15px rgba(0,0,0,0.5), 0 0 40px -10px \\\${T.neutral}26\\\`
            : \\\`0 20px 60px -15px rgba(0,0,0,0.15), 0 0 40px -10px \\\${T.neutral}1A\\\` }}>

          {isSplashing && <SplashAnimation isDark={isDark} />}

          {/* Wrapper to fade in the actual chat contents after splash */}
          <div className={\\\`absolute inset-0 flex flex-col transition-opacity duration-1000 \\\${isSplashing ? 'opacity-0 pointer-events-none' : 'opacity-100'}\\\`}>

            {/* Noise overlay */}
            <div className="absolute inset-0 opacity-[0.03] pointer-events-none mix-blend-overlay" style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg viewBox=\\\\'0 0 200 200\\\\' xmlns=\\\\'http://www.w3.org/2000/svg\\\\'%3E%3Cfilter id=\\\\'noiseFilter\\\\'%3E%3CfeTurbulence type=\\\\'fractalNoise\\\\' baseFrequency=\\\\'0.85\\\\' numOctaves=\\\\'3\\\\' stitchTiles=\\\\'stitch\\\\'/%3E%3C/filter%3E%3Crect width=\\\\'100%25\\\\' height=\\\\'100%25\\\\' filter=\\\\'url(%23noiseFilter)\\\\'/%3E%3C/svg%3E")' }}></div>

            {/* Header */}
            <div className="relative px-5 py-4 flex items-center justify-between transition-colors duration-300" style={{
              borderBottom: \\\`1px solid \\\${isDark ? T.surface + '44' : T.surface + '66'}\\\`,
              background: isDark
                ? \\\`linear-gradient(to bottom, \\\${T.card}CC, transparent)\\\`
                : \\\`linear-gradient(to bottom, \\\${T.card}CC, transparent)\\\` }}>
              {/* Top edge warm highlight */}
              <div className="absolute top-0 inset-x-0 h-[1px]" style={{ background: \\\`linear-gradient(to right, transparent, \\\${T.neutral}66, transparent)\\\` }}></div>

              <div className="flex items-center gap-3">
                <div className="relative w-10 h-10 rounded-full flex items-center justify-center p-[2px] overflow-hidden group">
                  <div className="absolute inset-0 animate-[spin_4s_linear_infinite] group-hover:animate-[spin_2s_linear_infinite]" style={{ background: \\\`linear-gradient(135deg, \\\${T.neutral}, \\\${T.gold}, \\\${T.accent})\\\` }}></div>
                  <div className="relative w-full h-full rounded-full flex items-center justify-center backdrop-blur-md shadow-inner" style={{ background: T.void }}>
                    <Bot className="w-5 h-5" style={{ color: isDark ? T.gold : T.bronzeDark }} />
                  </div>
                </div>
                <div className="flex flex-col">
                  <h3 className="font-['Raleway'] font-semibold tracking-wide text-[15px] flex items-center gap-2" style={{ color: T.text }}>
                    {botName}
                    <span className="flex h-2 w-2 relative">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75" style={{ background: T.gold }}></span>
                      <span className="relative inline-flex rounded-full h-2 w-2" style={{ background: T.gold }}></span>
                    </span>
                  </h3>
                  <p className="font-['Quicksand'] text-sm uppercase tracking-wider" style={{ color: T.textMuted }}>{botTagline}</p>
                </div>
              </div>

              <button
                onClick={triggerClose}
                className="w-8 h-8 flex items-center justify-center rounded-full transition-colors hover:bg-black/10 dark:hover:bg-white/10"
                style={{ color: T.textMuted }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Chat Area */}
            <div className="relative flex-1 bg-transparent overflow-hidden flex flex-col pt-2">
              <div
                ref={scrollContainerRef}
                className="absolute inset-0 overflow-y-auto overscroll-contain p-5 pb-[80px] space-y-6 scroll-smooth frostrek-scrollbar"
                onScroll={handleScroll}
              >
                {messages.map((msg, i) => (
                  <div key={i} className={\\\`flex gap-3 group \\\${msg.role === "user" ? "justify-end" : "justify-start"}\\\`}>

                    {/* Assistant Avatar */}
                    {msg.role === "assistant" && (
                      <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-1" style={{
                        background: \\\`linear-gradient(135deg, \\\${T.neutral}33, \\\${T.gold}33)\\\`,
                        border: \\\`1px solid \\\${isDark ? T.surface + '44' : T.surface + '66'}\\\`,
                        boxShadow: \\\`0 0 10px \\\${T.neutral}1A\\\` }}>
                        <Sparkles className="w-3.5 h-3.5" style={{ color: T.neutral }} />
                      </div>
                    )}

                    <div
                      className="relative px-4 py-3 max-w-[82%] text-sm transition-colors duration-300"
                      style={msg.role === "user"
                        ? {
                          background: T.userBubbleBg,
                          color: T.userBubbleText,
                          borderRadius: "1rem 0.25rem 1rem 1rem",
                          boxShadow: \\\`0 4px 15px \\\${T.neutral}33, inset 0 1px 0 \\\${T.bronzeLight}44\\\`,
                        }
                        : {
                          color: T.text,
                          lineHeight: "1.6",
                          letterSpacing: "0.01em",
                        }
                      }
                    >
                      {msg.role === "assistant" && (
                        <div className="whitespace-pre-wrap">
                          {msg.content ? <SmoothTypingMessage content={msg.content} /> : <DynamicGeminiLoader T={T} />}
                        </div>
                      )}
                      {msg.role === "user" && <div className="whitespace-pre-wrap">{msg.content}</div>}
                      {msg.role !== "user" && msg.role !== "assistant" && (
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      )}
                    </div>
                  </div>
                ))}
                <div ref={messagesEndRef} className="h-4" />
              </div>

              {/* Bottom fade */}
              <div className="absolute bottom-0 inset-x-0 h-12 pointer-events-none" style={{ background: \\\`linear-gradient(to top, \\\${isDark ? T.pane + 'E6' : T.pane + 'F2'}, transparent)\\\` }}></div>

              {/* Jump to bottom */}
              <div className={\\\`absolute left-0 right-0 bottom-6 flex justify-center transition-all duration-300 \\\${isAtBottom ? 'translate-y-10 opacity-0 pointer-events-none' : 'translate-y-0 opacity-100'}\\\`}>
                <button
                  onClick={() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })}
                  className="backdrop-blur-md p-2 rounded-full shadow-lg transition-all z-10"
                  style={{
                    background: isDark ? \\\`\\\${T.card}E6\\\` : \\\`\\\${T.card}F2\\\`,
                    border: \\\`1px solid \\\${isDark ? T.surface + '44' : T.surface + '66'}\\\`,
                    color: T.text }}
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Input Area */}
            <div className="relative p-4 pb-2 flex flex-col z-10 backdrop-blur-lg transition-colors duration-300" style={{
              borderTop: \\\`1px solid \\\${isDark ? T.surface + '44' : T.surface + '66'}\\\`,
              background: isDark ? \\\`\\\${T.void}66\\\` : \\\`\\\${T.card}99\\\` }}>

              <form onSubmit={sendMessage} className="relative flex items-center gap-2 mb-2">
                <button
                  type="button"
                  onClick={isRecording ? stopRecording : startRecording}
                  disabled={isLoading && !isRecording}
                  title={isRecording ? "Stop recording" : "Start voice message"}
                  className={\\\`flex-shrink-0 w-[42px] h-[42px] flex items-center justify-center rounded-full transition-all duration-300 \\\${isRecording ? "animate-pulse" : "disabled:opacity-40"}\\\`}
                  style={isRecording
                    ? { background: \\\`\\\${T.error}33\\\`, color: T.error, border: \\\`1px solid \\\${T.error}4D\\\`, boxShadow: \\\`0 0 15px \\\${T.error}66\\\` }
                    : { background: isDark ? T.input : T.pane, color: T.textMuted, border: \\\`1px solid \\\${isDark ? T.surface + '33' : T.surface + '55'}\\\` }
                  }
                >
                  {isRecording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
                </button>

                <div className="relative flex-1 group">
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={isRecording ? "Listening..." : \\\`Message \\\${botName}...\\\`}
                    disabled={isLoading || isRecording}
                    className="w-full rounded-full py-3.5 pl-5 pr-14 text-[13px] focus:outline-none transition-all disabled:opacity-50"
                    style={{
                      background: isDark ? \\\`\\\${T.input}CC\\\` : T.input,
                      border: \\\`1px solid \\\${isDark ? T.surface + '44' : T.surface + '88'}\\\`,
                      color: T.text,
                      boxShadow: isDark ? \\\`inset 0 2px 4px rgba(0,0,0,0.3)\\\` : \\\`inset 0 2px 4px rgba(0,0,0,0.05)\\\` }}
                    onFocus={(e) => {
                      e.currentTarget.style.borderColor = \\\`\\\${T.neutral}80\\\`;
                      e.currentTarget.style.background = isDark ? T.card : '#FFFFFF';
                    }}
                    onBlur={(e) => {
                      e.currentTarget.style.borderColor = isDark ? \\\`\\\${T.surface}44\\\` : \\\`\\\${T.surface}88\\\`;
                      e.currentTarget.style.background = isDark ? \\\`\\\${T.input}CC\\\` : T.input;
                    }}
                  />
                  <button
                    type="submit"
                    disabled={!input.trim() || isLoading || isRecording}
                    className="absolute right-[5px] top-[5px] bottom-[5px] min-w-[36px] flex items-center justify-center rounded-full transition-all disabled:opacity-30 disabled:grayscale disabled:cursor-not-allowed"
                    style={{
                      background: \\\`linear-gradient(135deg, \\\${T.neutral}, \\\${T.accent})\\\`,
                      color: "#FDFBF7",
                      boxShadow: \\\`0 0 12px \\\${T.neutral}4D\\\` }}
                  >
                    <Send className="w-4 h-4 ml-0.5" />
                  </button>
                </div>
              </form>
              <div className="w-full text-center pb-2 pt-1 z-0">
                <span className="text-sm uppercase tracking-widest opacity-40 font-semibold" style={{ color: T.text, letterSpacing: '0.2em' }}>Powered by Frostrek</span>
              </div>

              {/* Frostrek Footer */}
              <div className="flex justify-center items-center pb-1">
                <span className="text-sm font-['Quicksand'] font-medium tracking-wider uppercase flex items-center gap-1.5" style={{ color: \\\`\\\${T.textDim}80\\\` }}>
                  Powered by
                  <span className="font-semibold tracking-widest text-transparent bg-clip-text" style={{ backgroundImage: \\\`linear-gradient(to right, \\\${T.neutral}, \\\${T.gold})\\\` }}>FROSTREK</span>
                </span>
              </div>

            </div>
          </div>
        </div>
      </div>
    </>
  );
}
`.replace('PLEASE_FETCH_API_KEY_FROM_API_KEYS_DASHBOARD', apiKey || 'YOUR_API_KEY_HERE');
}

