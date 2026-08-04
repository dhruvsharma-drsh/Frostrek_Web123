import { NextRequest, NextResponse } from 'next/server';

/**
 * DEBUG — WhatsApp Meta token inspector (all strategies)
 * POST /api/auth/whatsapp/debug
 */
export async function POST(request: NextRequest) {
  const { code } = await request.json();
  const appId = process.env.NEXT_PUBLIC_META_APP_ID!;
  const appSecret = process.env.META_APP_SECRET!;
  const appToken = `${appId}|${appSecret}`;
  const result: Record<string, any> = {};

  // 1. Exchange code for user token
  const tokenUrl = new URL('https://graph.facebook.com/v19.0/oauth/access_token');
  tokenUrl.searchParams.append('client_id', appId);
  tokenUrl.searchParams.append('client_secret', appSecret);
  tokenUrl.searchParams.append('code', code);
  const tokenData = await (await fetch(tokenUrl.toString())).json();
  result.token_exchange = tokenData;
  if (tokenData.error || !tokenData.access_token) return NextResponse.json(result);

  const token = tokenData.access_token;

  // 2. Debug token — check scopes + granular target_ids
  const debugUrl = new URL('https://graph.facebook.com/v19.0/debug_token');
  debugUrl.searchParams.append('input_token', token);
  debugUrl.searchParams.append('access_token', appToken);
  result.debug_token = await (await fetch(debugUrl.toString())).json();

  // 3. /me + whatsapp_business_accounts field (user token, whatsapp_business_management scope)
  const meUrl = new URL('https://graph.facebook.com/v19.0/me');
  meUrl.searchParams.append('fields', 'id,name,whatsapp_business_accounts{id,name}');
  meUrl.searchParams.append('access_token', token);
  result.me_with_waba = await (await fetch(meUrl.toString())).json();

  // 4. /me/businesses (user token — needs business_management, may fail)
  const bizUrl = new URL('https://graph.facebook.com/v19.0/me/businesses');
  bizUrl.searchParams.append('fields', 'id,name');
  bizUrl.searchParams.append('access_token', token);
  result.me_businesses = await (await fetch(bizUrl.toString())).json();

  // 5. App Token Strategy — get app's own business
  const appInfoUrl = new URL(`https://graph.facebook.com/v19.0/${appId}`);
  appInfoUrl.searchParams.append('fields', 'id,name,business');
  appInfoUrl.searchParams.append('access_token', appToken);
  const appInfo = await (await fetch(appInfoUrl.toString())).json();
  result.app_info = appInfo;

  const appBusinessId = appInfo?.business?.id;
  if (appBusinessId) {
    // Owned WABAs
    const ownedUrl = new URL(`https://graph.facebook.com/v19.0/${appBusinessId}/owned_whatsapp_business_accounts`);
    ownedUrl.searchParams.append('fields', 'id,name,currency');
    ownedUrl.searchParams.append('access_token', appToken);
    result.app_owned_wabas = await (await fetch(ownedUrl.toString())).json();

    // Client WABAs
    const clientUrl = new URL(`https://graph.facebook.com/v19.0/${appBusinessId}/client_whatsapp_business_accounts`);
    clientUrl.searchParams.append('fields', 'id,name');
    clientUrl.searchParams.append('access_token', appToken);
    result.app_client_wabas = await (await fetch(clientUrl.toString())).json();
  }

  // 6. Per-business WABA query with user token (if /me/businesses succeeded)
  result.waba_per_business = [];
  const buses = result.me_businesses?.data || [];
  for (const biz of buses) {
    const ownedUrl = new URL(`https://graph.facebook.com/v19.0/${biz.id}/owned_whatsapp_business_accounts`);
    ownedUrl.searchParams.append('fields', 'id,name,currency');
    ownedUrl.searchParams.append('access_token', token);
    const clientUrl = new URL(`https://graph.facebook.com/v19.0/${biz.id}/client_whatsapp_business_accounts`);
    clientUrl.searchParams.append('fields', 'id,name');
    clientUrl.searchParams.append('access_token', token);
    result.waba_per_business.push({
      business_id: biz.id,
      business_name: biz.name,
      owned_wabas: await (await fetch(ownedUrl.toString())).json(),
      client_wabas: await (await fetch(clientUrl.toString())).json(),
    });
  }

  return NextResponse.json(result);
}
