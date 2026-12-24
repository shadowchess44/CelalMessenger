const RETENTION_DAYS = 90;

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cleanup(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "audit-cleanup" }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (url.pathname === "/cleanup" && request.method === "POST") {
      const expected = env.CLEANUP_SECRET;
      const provided = request.headers.get("x-cleanup-secret") ?? "";
      if (!expected || provided !== expected) {
        return new Response(JSON.stringify({ error: "Yetkisiz" }), { status: 403, headers: { "content-type": "application/json" } });
      }
      const result = await cleanup(env);
      return new Response(JSON.stringify(result), {
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("CelalMessenger audit cleanup worker", { status: 200 });
  },
};

async function cleanup(env) {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const stmt = env.DB_AUDIT.prepare("DELETE FROM audit_logs WHERE timestamp < ?");
  const res = await stmt.bind(cutoff).run();
  return { ok: true, deleted: res.meta?.changes ?? 0, cutoff };
}
