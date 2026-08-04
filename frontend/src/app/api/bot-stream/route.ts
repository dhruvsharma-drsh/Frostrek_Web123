/**
 * Streaming proxy for the bot engine's /chat/stream SSE endpoint.
 *
 * Next.js rewrites buffer the response body in dev mode (Turbopack),
 * which breaks Server-Sent Events streaming.  A route handler using
 * the Web Streams API passes the body through without buffering.
 */

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json();
  const apiKey = request.headers.get("x-api-key") || "";

  const botUrl = (
    process.env.BOT_ENGINE_URL ||
    process.env.BACKEND_BOT_URL ||
    "http://127.0.0.1:8001"
  ).replace(/\/+$/, "");

  const upstream = await fetch(`${botUrl}/chat/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!upstream.ok) {
    return new Response(
      JSON.stringify({ error: "Bot engine error", status: upstream.status }),
      { status: upstream.status, headers: { "Content-Type": "application/json" } }
    );
  }

  // Pass the ReadableStream body straight through — no buffering.
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
