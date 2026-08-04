import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function getSupabaseAdmin() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (!supabaseUrl || !supabaseServiceKey) {
    return { client: null, error: 'Missing Supabase env vars (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)' };
  }

  return {
    client: createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
    error: null,
  };
}

export async function POST(req: NextRequest) {
  try {
    const { client: supabaseAdmin, error: configError } = getSupabaseAdmin();
    if (!supabaseAdmin) {
      return NextResponse.json({ success: false, error: configError }, { status: 500 });
    }

    const { tenantId, waMode, waWelcome } = await req.json();

    if (!tenantId) {
      return NextResponse.json({ success: false, error: 'Missing tenantId' }, { status: 400 });
    }

    // Only update these specific bot behavioral preference columns,
    // preserving the existing OAuth tokens strictly.
    const { error } = await supabaseAdmin
      .from('tenant_settings')
      .update({
        wa_operating_mode: waMode,
        wa_welcome_message: waWelcome,
        updated_at: new Date().toISOString()
      })
      .eq('tenant_id', tenantId);

    if (error) {
      console.error('Error saving WhatsApp agent preferences:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('API Route Error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
