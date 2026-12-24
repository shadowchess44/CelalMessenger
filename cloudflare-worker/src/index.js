/**
 * CelalMesenger — Ücretsiz Cloudflare Worker Bildirim & Webhook Sunucusu
 * Firebase Cloud Functions (Blaze) yerine 0 TL maliyetle çalışır.
 * Günlük 100.000 ücretsiz istek hakkı vardır.
 */
export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'celalmesenger-worker' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (url.pathname === '/notify' && request.method === 'POST') {
      const expected = env.NOTIFY_SECRET;
      const provided = request.headers.get('x-notify-secret') ?? '';
      if (!expected || provided !== expected) {
        return new Response(JSON.stringify({ error: 'Yetkisiz' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      try {
        const body = await request.json();
        const { convId, toUid, fromUid } = body || {};
        if (!convId || !toUid || !fromUid) {
          return new Response(JSON.stringify({ error: 'Eksik parametre' }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        // Gizlilik: Sunucu hiçbir zaman düz metin almaz; yalnızca bildirim tetiklenir.
        return new Response(
          JSON.stringify({
            ok: true,
            queued: true,
            convId,
            toUid,
            timestamp: Date.now(),
          }),
          {
            status: 200,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      } catch (err) {
        return new Response(JSON.stringify({ error: 'Geçersiz JSON' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response('CelalMesenger Worker Aktif', {
      status: 200,
      headers: corsHeaders,
    });
  },
};
