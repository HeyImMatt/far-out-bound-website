const META_GRAPH_VERSION = 'v22.0';
const ALLOWED_EVENTS = new Set(['PageView', 'ViewContent', 'StreamClick', 'Lead', 'Subscribe']);

async function sendToMetaCapi(env, eventPayload) {
    const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_ACCESS_TOKEN)}`;
    const body = { data: [eventPayload] };
    if (env.META_TEST_EVENT_CODE) {
        body.test_event_code = env.META_TEST_EVENT_CODE;
    }

    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });

    if (!response.ok) {
        const errorText = await response.text();
        console.error(JSON.stringify({
            type: 'meta_capi_error',
            status: response.status,
            error: errorText.slice(0, 500),
        }));
    }
}

async function handleTrack(request, env, ctx) {
    if (request.method !== 'POST') {
        return new Response('Method Not Allowed', {
            status: 405,
            headers: { Allow: 'POST' },
        });
    }

    let body;
    try {
        body = await request.json();
    } catch {
        return new Response('Invalid JSON', { status: 400 });
    }

    const eventName = ALLOWED_EVENTS.has(body?.event_name) ? body.event_name : 'StreamClick';
    const eventId = typeof body?.event_id === 'string' ? body.event_id.slice(0, 128) : undefined;
    const platform = typeof body?.platform === 'string' ? body.platform.slice(0, 64) : undefined;
    const track = typeof body?.track === 'string' ? body.track.slice(0, 128) : undefined;
    const trackTitle = typeof body?.track_title === 'string' ? body.track_title.slice(0, 128) : undefined;
    const sourceUrl = typeof body?.source_url === 'string' ? body.source_url.slice(0, 1024) : request.headers.get('referer') || undefined;
    const pageReferrer = typeof body?.page_referrer === 'string' && body.page_referrer ? body.page_referrer.slice(0, 1024) : null;
    const utmSource = typeof body?.utm_source === 'string' && body.utm_source ? body.utm_source.slice(0, 128) : null;
    const utmMedium = typeof body?.utm_medium === 'string' && body.utm_medium ? body.utm_medium.slice(0, 128) : null;
    const utmCampaign = typeof body?.utm_campaign === 'string' && body.utm_campaign ? body.utm_campaign.slice(0, 128) : null;
    const fbp = typeof body?.fbp === 'string' ? body.fbp.slice(0, 128) : undefined;
    const fbc = typeof body?.fbc === 'string' ? body.fbc.slice(0, 256) : undefined;

    // Structured log for Cloudflare Workers Observability (gives immediate per-platform & referrer breakdowns)
    console.log(JSON.stringify({
        type: 'smart_link_event',
        event_name: eventName,
        track,
        platform: platform || null,
        country: request.cf?.country || null,
        page_referrer: pageReferrer,
        utm_source: utmSource,
        utm_medium: utmMedium,
        utm_campaign: utmCampaign,
        capi_enabled: Boolean(env.META_PIXEL_ID && env.META_CAPI_ACCESS_TOKEN),
    }));

    // Forward to Meta Conversions API once META_PIXEL_ID & META_CAPI_ACCESS_TOKEN secrets are configured
    if (env.META_PIXEL_ID && env.META_CAPI_ACCESS_TOKEN) {
        const clientIp = request.headers.get('cf-connecting-ip') || undefined;
        const clientUa = request.headers.get('user-agent') || undefined;

        const userData = {};
        if (clientIp) userData.client_ip_address = clientIp;
        if (clientUa) userData.client_user_agent = clientUa;
        if (fbp) userData.fbp = fbp;
        if (fbc) userData.fbc = fbc;

        const customData = {};
        if (trackTitle) customData.content_name = trackTitle;
        if (platform) {
            customData.content_category = platform;
            customData.platform = platform;
        }
        if (track) customData.track = track;

        const eventPayload = {
            event_name: eventName,
            event_time: Math.floor(Date.now() / 1000),
            action_source: 'website',
            user_data: userData,
        };
        if (eventId) eventPayload.event_id = eventId;
        if (sourceUrl) eventPayload.event_source_url = sourceUrl;
        if (Object.keys(customData).length > 0) eventPayload.custom_data = customData;

        ctx.waitUntil(sendToMetaCapi(env, eventPayload));
    }

    return new Response(null, {
        status: 204,
        headers: { 'Cache-Control': 'no-store' },
    });
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);

        if (url.pathname === '/api/track') {
            return handleTrack(request, env, ctx);
        }

        if (url.pathname.startsWith('/api/')) {
            return new Response('Not Found', { status: 404 });
        }

        return env.ASSETS.fetch(request);
    },
};
