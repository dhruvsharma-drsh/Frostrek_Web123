import { NextResponse, NextRequest } from 'next/server';
import JSZip from 'jszip';
import fs from 'fs';
import path from 'path';

export const runtime = 'nodejs';

// Convert a hex color to RGB components
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return [r, g, b];
}

// Blend color with white at given ratio (0=original, 1=white)
function lightenHex(hex: string, ratio: number): string {
  const [r, g, b] = hexToRgb(hex);
  const mix = (v: number) => Math.round(v + (255 - v) * ratio);
  return `#${[mix(r), mix(g), mix(b)].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

// Darken hex by mixing with black
function darkenHex(hex: string, ratio: number): string {
  const [r, g, b] = hexToRgb(hex);
  const mix = (v: number) => Math.round(v * (1 - ratio));
  return `#${[mix(r), mix(g), mix(b)].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Reads a file from the project by trying multiple strategies:
 * 1. Direct fs read (works in Docker when files exist at cwd)
 * 2. fetch() from the public/ directory as a fallback
 */
async function resolveFile(filename: string, reqUrl: string): Promise<string> {
  // Strategy 1: Direct filesystem read (works in Docker when files exist at cwd)
  try {
    const candidates = [
      path.join(process.cwd(), filename),
      path.join(process.cwd(), 'public', filename),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return fs.readFileSync(candidate, 'utf-8');
      }
    }
  } catch (err) {
    // fs not available or file not found — fall through to fetch strategy
    console.error(`[download-widget] fs strategy failed for ${filename}:`, err);
  }

  // Strategy 2: Fetch from public/ via HTTP (always works as long as public/ has the file)
  try {
    const origin = new URL(reqUrl).origin;
    const res = await fetch(`${origin}/${filename}`);
    if (res.ok) {
      return await res.text();
    }
  } catch {
    // fetch failed — fall through
  }

  throw new Error(`Could not resolve ${filename} via filesystem or HTTP`);
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const apiKey  = searchParams.get('key')    || '<YOUR_API_KEY>';
    const accent  = searchParams.get('accent') || '#B07552';
    const gold    = searchParams.get('gold')   || '#D4BB75';
    const bg      = searchParams.get('bg')     || '#2D241E';

    // Computed variants
    const accentDark  = darkenHex(accent, 0.25);
    const accentLight = lightenHex(accent, 0.2);
    const goldDark    = darkenHex(gold, 0.25);
    const goldLight   = lightenHex(gold, 0.15);
    const lightVoid   = lightenHex(accent, 0.93);

    // ── Read & transform Chatbot.tsx ──
    let code = await resolveFile('Chatbot.tsx', req.url);

    // 1. Inject API key
    code = code.replace(
      /const API_KEY\s*=\s*["'][^"']*["'];/,
      `const API_KEY = "${apiKey}";`
    );

    // 2. DARK void (background) — first occurrence
    code = code.replace(
      /void:\s*["']#[0-9a-fA-F]{3,8}["']/,
      `void: "${bg}"`
    );
    // 3. LIGHT void — second occurrence (now first remaining)
    code = code.replace(
      /void:\s*["']#[0-9a-fA-F]{3,8}["']/,
      `void: "${lightVoid}"`
    );

    // 4. bronze / bronzeDark / bronzeLight / accent (BOTH themes via /g)
    code = code.replace(/bronze:\s*["']#[0-9a-fA-F]{6}["']/g,      `bronze: "${accent}"`);
    code = code.replace(/bronzeDark:\s*["']#[0-9a-fA-F]{6}["']/g,  `bronzeDark: "${accentDark}"`);
    code = code.replace(/bronzeLight:\s*["']#[0-9a-fA-F]{6}["']/g, `bronzeLight: "${accentLight}"`);
    code = code.replace(/accent:\s*["']#[0-9a-fA-F]{6}["']/g,      `accent: "${accent}"`);

    // 5. gold / goldDark / goldLight (BOTH themes via /g)
    code = code.replace(/gold:\s*["']#[0-9a-fA-F]{6}["']/g,      `gold: "${gold}"`);
    code = code.replace(/goldDark:\s*["']#[0-9a-fA-F]{6}["']/g,  `goldDark: "${goldDark}"`);
    code = code.replace(/goldLight:\s*["']#[0-9a-fA-F]{6}["']/g, `goldLight: "${goldLight}"`);

    // 6. Gradient strings (both themes)
    code = code.replace(
      /userBubbleBg:\s*`linear-gradient\(135deg,[^`]+`/g,
      `userBubbleBg: \`linear-gradient(135deg, ${accent}, ${accentDark})\``
    );
    code = code.replace(
      /scrollThumb:\s*`linear-gradient\(180deg,[^`]+`/g,
      `scrollThumb: \`linear-gradient(180deg, ${accent} 0%, ${accentDark} 100%)\``
    );
    code = code.replace(
      /scrollThumbHover:\s*`linear-gradient\(180deg,[^`]+`/g,
      `scrollThumbHover: \`linear-gradient(180deg, ${accentDark} 0%, ${darkenHex(accentDark, 0.2)} 100%)\``
    );

    // 7. Inject hardcoded API URL so the downloaded widget works in production out of the box
    code = code.replace(
      /return "https:\/\/bot\.frostrek\.com\/bot-api";/g,
      `return "http://localhost:8001";`
    );

    // ── Read the setup guide ──
    const guide = await resolveFile('SETUP_GUIDE.html', req.url);

    // ── Create ZIP containing both files ──
    const zip = new JSZip();
    const folder = zip.folder('frosty-chatbot')!;
    folder.file('Chatbot.tsx', code);
    folder.file('SETUP_GUIDE.html', guide);

    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });

    return new NextResponse(zipBlob, {
      headers: {
        'Content-Disposition': 'attachment; filename="frosty-chatbot.zip"',
        'Content-Type': 'application/zip',
      },
    });
  } catch (error: any) {
    console.error('Error downloading widget:', error?.message || error);
    return NextResponse.json(
      { error: 'Widget download failed', detail: error?.message || 'Unknown error' },
      { status: 500 }
    );
  }
}
