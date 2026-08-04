import { NextRequest, NextResponse } from 'next/server';
import { securelySaveWhatsAppCredentials } from '@/lib/metaStorage';

/**
 * Handle WhatsApp Embedded Signup JS SDK Token Exchange
 * Route: POST /api/auth/whatsapp/callback
 */
export async function POST(request: NextRequest) {
  try {
    const { code, tenantId, currentUrl } = await request.json();

    if (!code || !tenantId) {
      return NextResponse.json(
        { success: false, error: 'Missing authorization code or tenant_id from client.' },
        { status: 400 }
      );
    }

    const appId = process.env.NEXT_PUBLIC_META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;

    if (!appId || !appSecret) {
      return NextResponse.json(
        { success: false, error: 'Server configuration error. Missing Meta app credentials.' },
        { status: 500 }
      );
    }

    // =========================================================
    // 1. Exchange the Authorization Code for a Long-Lived System User Access Token
    // =========================================================
    const longLivedExchangeUrl = new URL('https://graph.facebook.com/v19.0/oauth/access_token');
    longLivedExchangeUrl.searchParams.append('client_id', appId);
    longLivedExchangeUrl.searchParams.append('client_secret', appSecret);
    longLivedExchangeUrl.searchParams.append('code', code);
    
    // The python backend successfully exchanged without redirect_uri since FB.login handles it internally.
    // longLivedExchangeUrl.searchParams.append('redirect_uri', redirectUri);

    const longLivedRes = await fetch(longLivedExchangeUrl.toString());
    const longLivedData = await longLivedRes.json();

    if (longLivedData.error) {
      console.error('[WhatsApp Embedded Signup] Token Exchange Error:', longLivedData.error);
      return NextResponse.json({ success: false, error: longLivedData.error.message }, { status: 400 });
    }

    const systemUserAccessToken = longLivedData.access_token;

    // =========================================================
    // 2. Extract WABA ID from the Token's Granular Scopes
    // =========================================================
    // Official Embedded Signup documentation strictly instructs checking the debug_token endpoint
    // to find the injected WABA ID inside the `granular_scopes` target_ids.
    const debugUrl = new URL('https://graph.facebook.com/v19.0/debug_token');
    debugUrl.searchParams.append('input_token', systemUserAccessToken);
    debugUrl.searchParams.append('access_token', `${appId}|${appSecret}`);

    const debugRes = await fetch(debugUrl.toString());
    const debugData = await debugRes.json();

    if (debugData.error || !debugData.data || !debugData.data.is_valid) {
      console.error('[WhatsApp Embedded Signup] Debug Token Error:', debugData);
      return NextResponse.json({ success: false, error: 'Invalid token generated from Meta.' }, { status: 400 });
    }

    const granularScopes = debugData.data.granular_scopes || [];
    
    // Primary: Greedy search for WABA ID inside granular_scopes target_ids.
    // Meta populates this on fresh signups (whatsapp_business_messaging scope).
    let wabaId: string | null = null;
    for (const scope of granularScopes) {
      if (scope.target_ids && scope.target_ids.length > 0) {
        wabaId = scope.target_ids[0];
        console.log(`[WhatsApp Embedded Signup] Found WABA ID (${wabaId}) in scope: ${scope.scope}`);
        break;
      }
    }
    
    // Fallback: On RECONNECT flows, Meta does NOT re-populate granular_scopes target_ids.
    // We do a two-step lookup: list businesses, then query owned_whatsapp_business_accounts per business.
    if (!wabaId) {
      console.warn('[WhatsApp Embedded Signup] No WABA in granular_scopes — trying Graph API fallback (reconnect flow)...');
      try {
        // Step 1: List all businesses the user is an admin/member of
        const bizUrl = new URL('https://graph.facebook.com/v19.0/me/businesses');
        bizUrl.searchParams.append('fields', 'id,name');
        bizUrl.searchParams.append('access_token', systemUserAccessToken);

        const bizRes = await fetch(bizUrl.toString());
        const bizData = await bizRes.json();
        console.log('[WhatsApp Embedded Signup] Businesses list:', JSON.stringify(bizData));

        if (!bizData.error && bizData.data && bizData.data.length > 0) {
          // Step 2: For each business, query its owned WhatsApp Business Accounts explicitly
          for (const biz of bizData.data) {
            const wabaUrl = new URL(`https://graph.facebook.com/v19.0/${biz.id}/owned_whatsapp_business_accounts`);
            wabaUrl.searchParams.append('fields', 'id,name,currency');
            wabaUrl.searchParams.append('access_token', systemUserAccessToken);

            const wabaRes = await fetch(wabaUrl.toString());
            const wabaData = await wabaRes.json();
            console.log(`[WhatsApp Embedded Signup] WABAs for business ${biz.id}:`, JSON.stringify(wabaData));

            if (!wabaData.error && wabaData.data && wabaData.data.length > 0) {
              wabaId = wabaData.data[0].id;
              console.log(`[WhatsApp Embedded Signup] Fallback found WABA ID (${wabaId}) under business: ${biz.name} (${biz.id})`);
              break;
            }

            // Also try client WABAs (if the WABA is owned by a different business but shared)
            if (!wabaId) {
              const clientWabaUrl = new URL(`https://graph.facebook.com/v19.0/${biz.id}/client_whatsapp_business_accounts`);
              clientWabaUrl.searchParams.append('fields', 'id,name');
              clientWabaUrl.searchParams.append('access_token', systemUserAccessToken);
              const clientWabaRes = await fetch(clientWabaUrl.toString());
              const clientWabaData = await clientWabaRes.json();
              if (!clientWabaData.error && clientWabaData.data && clientWabaData.data.length > 0) {
                wabaId = clientWabaData.data[0].id;
                console.log(`[WhatsApp Embedded Signup] Fallback found client WABA ID (${wabaId}) under business: ${biz.name}`);
                break;
              }
            }
          }
        }
      } catch (bizErr) {
        console.error('[WhatsApp Embedded Signup] Graph API fallback failed:', bizErr);
      }
    }

    // =========================================================
    // Fallback 3: App Token strategy — doesn't need user business_management
    // The App Access Token (app_id|app_secret) can query the app's own business
    // and its associated WhatsApp Business Accounts independently of user scopes.
    // =========================================================
    if (!wabaId) {
      console.warn('[WhatsApp Embedded Signup] Trying App Token strategy...');
      try {
        const appToken = `${appId}|${appSecret}`;

        // 3a. Get the app's associated business
        const appInfoUrl = new URL(`https://graph.facebook.com/v19.0/${appId}`);
        appInfoUrl.searchParams.append('fields', 'id,name,business');
        appInfoUrl.searchParams.append('access_token', appToken);
        const appInfo = await (await fetch(appInfoUrl.toString())).json();
        console.log('[WhatsApp Embedded Signup] App info:', JSON.stringify(appInfo));

        const appBusinessId = appInfo?.business?.id;
        if (appBusinessId) {
          // 3b. Query the app business's owned WABAs
          const appWabaUrl = new URL(`https://graph.facebook.com/v19.0/${appBusinessId}/owned_whatsapp_business_accounts`);
          appWabaUrl.searchParams.append('fields', 'id,name,currency');
          appWabaUrl.searchParams.append('access_token', appToken);
          const appWabaData = await (await fetch(appWabaUrl.toString())).json();
          console.log('[WhatsApp Embedded Signup] App business WABAs:', JSON.stringify(appWabaData));

          if (!appWabaData.error && appWabaData.data?.length > 0) {
            wabaId = appWabaData.data[0].id;
            console.log(`[WhatsApp Embedded Signup] App Token found WABA ID: ${wabaId}`);
          }

          // 3c. Also try client WABAs (WABAs shared with the app's business)
          if (!wabaId) {
            const clientUrl = new URL(`https://graph.facebook.com/v19.0/${appBusinessId}/client_whatsapp_business_accounts`);
            clientUrl.searchParams.append('fields', 'id,name');
            clientUrl.searchParams.append('access_token', appToken);
            const clientData = await (await fetch(clientUrl.toString())).json();
            console.log('[WhatsApp Embedded Signup] App business client WABAs:', JSON.stringify(clientData));

            if (!clientData.error && clientData.data?.length > 0) {
              wabaId = clientData.data[0].id;
              console.log(`[WhatsApp Embedded Signup] App Token found client WABA ID: ${wabaId}`);
            }
          }
        }

        // 3d. Last resort: query all WABAs the user token can access via whatsapp_business_management
        // With this scope we can sometimes access /me?fields=whatsapp_business_accounts
        if (!wabaId) {
          const meWabaUrl = new URL('https://graph.facebook.com/v19.0/me');
          meWabaUrl.searchParams.append('fields', 'id,whatsapp_business_accounts{id,name}');
          meWabaUrl.searchParams.append('access_token', systemUserAccessToken);
          const meWabaData = await (await fetch(meWabaUrl.toString())).json();
          console.log('[WhatsApp Embedded Signup] /me whatsapp_business_accounts:', JSON.stringify(meWabaData));

          if (!meWabaData.error && meWabaData.whatsapp_business_accounts?.data?.length > 0) {
            wabaId = meWabaData.whatsapp_business_accounts.data[0].id;
            console.log(`[WhatsApp Embedded Signup] /me field found WABA ID: ${wabaId}`);
          }
        }
      } catch (appTokenErr) {
        console.error('[WhatsApp Embedded Signup] App Token strategy failed:', appTokenErr);
      }
    }

    if (!wabaId) {
      console.error('[WhatsApp Embedded Signup] All strategies exhausted. No WABA ID found.', { granularScopes });
      return NextResponse.json(
        { 
          success: false, 
          error: 'Could not automatically detect your WhatsApp Business Account. Please use the manual entry form.',
          partialToken: systemUserAccessToken
        },
        { status: 400 }
      );
    }

    // =========================================================
    // 3. Query the specific Phone Number ID from this WABA
    // =========================================================
    const phoneUrl = new URL(`https://graph.facebook.com/v19.0/${wabaId}/phone_numbers`);
    phoneUrl.searchParams.append('fields', 'id,display_phone_number,verified_name,quality_rating');
    phoneUrl.searchParams.append('access_token', systemUserAccessToken);

    const phoneRes = await fetch(phoneUrl.toString());
    const phoneData = await phoneRes.json();

    if (phoneData.error || !phoneData.data || phoneData.data.length === 0) {
      console.error('[WhatsApp Embedded Signup] Missing Phone Numbers:', phoneData.error);
      return NextResponse.json(
        { success: false, error: 'Failed to retrieve registered Phone Number ID.' }, 
        { status: 400 }
      );
    }

    // Assuming they registered one main phone number through the flow
    const phoneInfo = phoneData.data[0];
    const phoneNumberId = phoneInfo.id;
    const displayPhoneNumber = phoneInfo.display_phone_number || '';
    
    console.log(`[WhatsApp Embedded Signup] Phone info: id=${phoneNumberId}, display=${displayPhoneNumber}`);

    // =========================================================
    // 4. Securely Save Credentials to Supabase
    // =========================================================
    const { securelySaveWhatsAppCredentials } = await import('@/lib/metaStorage');
    const saveResult = await securelySaveWhatsAppCredentials({
      tenant_id: tenantId,
      // For WhatsApp, the long-lived user access token IS the token used to send messages.
      whatsapp_access_token: systemUserAccessToken, 
      whatsapp_business_account_id: wabaId,       
      whatsapp_phone_number_id: phoneNumberId,
      display_phone_number: displayPhoneNumber
    });

    if (!saveResult.success) {
      return NextResponse.json({ success: false, error: saveResult.error }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'WhatsApp Embedded Signup complete & credentials securely stored.',
      displayPhone: displayPhoneNumber,
      wabaId: wabaId,
      phoneId: phoneNumberId
    });

  } catch (error: any) {
    console.error('[WhatsApp Embedded Signup] Server Callback Error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal Server Error during token exchange.' },
      { status: 500 }
    );
  }
}
