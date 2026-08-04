import type { NextConfig } from "next";

// BACKEND_URL is the internal server address for SSR rewrites (never the public ngrok/tunnel URL).
// BOT_API_INTERNAL_URL targets langgraph inside Docker (http://langgraph:8001) or host port 8012.
const backendBase = (process.env.BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const botApiBase = (process.env.BOT_API_INTERNAL_URL || process.env.BOT_API_URL || process.env.NEXT_PUBLIC_BOT_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  reactCompiler: true,
  allowedDevOrigins: ['margy-parheliacal-nella.ngrok-free.dev'],
  typescript: {
    ignoreBuildErrors: true,
  },
  // @ts-ignore - 'eslint' is not typed in NextConfig but works at build time
  eslint: {
    ignoreDuringBuilds: true,
  },
  async rewrites() {
    return [
      // Routes where backend ALSO has /api prefix — must be listed BEFORE the generic rule
      { source: '/api/wallet/:path*',      destination: `${backendBase}/api/wallet/:path*` },
      { source: '/api/scraper/:path*',     destination: `${backendBase}/api/scraper/:path*` },
      { source: '/api/billing/:path*',     destination: `${backendBase}/api/billing/:path*` },
      { source: '/api/tenant/ai-insights/:path*', destination: `${backendBase}/api/tenant/ai-insights/:path*` },
      // Generic rule: all other /api/... calls — backend does NOT have /api prefix for these
      {
        source: '/api/:path*',
        destination: `${backendBase}/:path*`,
      },
      {
        // Langgraph owns inbound WhatsApp webhooks + reply pipeline.
        source: '/whatsapp/:path*',
        destination: `${botApiBase}/whatsapp/:path*`,
      },
      {
        source: '/bot-api/:path*',
        destination: `${botApiBase}/:path*`,
      },
      // Legacy Meta path — prefer pointing Meta at /whatsapp/webhook (langgraph).
      // Keep backend webhook for audio-STT path if still registered.
      {
        source: '/webhook/:path*',
        destination: `${backendBase}/webhook/:path*`,
      }
    ]
  }
};

export default nextConfig;
