import { NextRequest, NextResponse } from 'next/server';

/**
 * Directly save WhatsApp credentials (bypasses auto-detection).
 * POST /api/auth/whatsapp/save
 * Body: { tenantId, whatsapp_access_token, whatsapp_business_account_id, whatsapp_phone_number_id }
 */
export async function POST(request: NextRequest) {
  try {
    const { tenantId, whatsapp_access_token, whatsapp_business_account_id, whatsapp_phone_number_id } = await request.json();

    if (!tenantId || !whatsapp_access_token || !whatsapp_business_account_id || !whatsapp_phone_number_id) {
      return NextResponse.json(
        { success: false, error: 'All four fields are required: tenantId, whatsapp_access_token, whatsapp_business_account_id, whatsapp_phone_number_id' },
        { status: 400 }
      );
    }

    const { securelySaveWhatsAppCredentials } = await import('@/lib/metaStorage');
    const saveResult = await securelySaveWhatsAppCredentials({
      tenant_id: tenantId,
      whatsapp_access_token,
      whatsapp_business_account_id,
      whatsapp_phone_number_id,
    });

    if (!saveResult.success) {
      return NextResponse.json({ success: false, error: saveResult.error }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'WhatsApp credentials saved.' });
  } catch (error: any) {
    console.error('[WhatsApp Save] Error:', error);
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 });
  }
}
