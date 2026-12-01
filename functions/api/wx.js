// functions/api/wx.js —— Cloudflare Pages Function：从 KV 读取云端定时快照（二进制直通，零 CPU 解析）
// 路由:
//   GET /api/wx?meta=1  → 云端快照元信息（fetchedAt 等）
//   GET /api/wx?d=<i>   → 第 i 个 daily 批（Open-Meteo 原始 JSON 数组）
//   GET /api/wx?h=<i>   → 第 i 个 daily+hourly 批
// 依赖 KV 绑定：WX_KV（在 Pages 项目 Settings → Bindings 中配置）
export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const p = u.searchParams;
  let key = null;
  if (p.has('meta')) key = 'wx:meta';
  else if (p.has('d')) key = 'wx:d:' + p.get('d');
  else if (p.has('h')) key = 'wx:h:' + p.get('h');
  if (!key) return new Response('bad request', { status: 400 });

  const kv = env.WX_KV;
  if (!kv) return new Response('KV binding missing: WX_KV', { status: 500 });

  if (key === 'wx:meta') {
    const txt = await kv.get('wx:meta');
    if (!txt) return new Response('no cloud snapshot yet', { status: 404 });
    return new Response(txt, {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  const buf = await kv.get(key, 'arrayBuffer');
  if (!buf) return new Response('no cloud snapshot yet: ' + key, { status: 404 });
  return new Response(buf, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
