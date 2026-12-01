#!/usr/bin/env node
/**
 * gen-worker.mjs —— 生成 Cloudflare Cron Worker 源码（worker/wx-refresher.js）
 * 位置列表与分批顺序必须与前端 ws-app.js 的 refresh 逻辑严格一致：
 *   daily  : [...pois, ...cities, ...gridLand] 按 90/批（无 hourly）
 *   hourly : [...pois, ...cities]              按 45/批（daily+hourly）
 * 运行：node tools/gen-worker.mjs（poi 数据或格点变化时重跑，然后重新部署 Worker）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const poiDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/poi.json'), 'utf8'));
// 从冻结快照中读格点（land 标记为准）
const cacheSrc = fs.readFileSync(path.join(ROOT, 'data/ws-cache.js'), 'utf8');
const cache = JSON.parse(cacheSrc.slice(cacheSrc.indexOf('=') + 1).replace(/;\s*$/, ''));
const gridLand = cache.grid.filter(g => g.land).map(g => ({ id: g.id, lat: g.lat, lon: g.lon }));

const hourlyLocs = [
  ...poiDoc.pois.map(p => ({ id: p.id, lat: p.lat, lon: p.lon })),
  ...poiDoc.cities.map(c => ({ id: c.id, lat: c.lat, lon: c.lon })),
];
const dailyLocs = [...hourlyLocs, ...gridLand];

const DAILY_VARS = 'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_probability_max,precipitation_sum,snowfall_sum,sunrise,sunset,uv_index_max';
const HOURLY_VARS = 'temperature_2m,relative_humidity_2m,precipitation_probability,snowfall,cloud_cover,cloud_cover_low,cloud_cover_mid,visibility';
const HOURLY_CHUNK = 45, DAILY_CHUNK = 90;

const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

const code = `// wx-refresher.js —— 自动生成自 tools/gen-worker.mjs，请勿手改
// Cloudflare Cron Worker：每 3 小时抓取 Open-Meteo 原始响应并以二进制写入 KV（零 CPU 解析）
// KV keys: wx:d:{i}（daily 批）, wx:h:{i}（daily+hourly 批）, wx:meta
const DAILY_LOCS = ${JSON.stringify(dailyLocs)};
const HOURLY_LOCS = ${JSON.stringify(hourlyLocs)};
const DAILY_VARS = ${JSON.stringify(DAILY_VARS)};
const HOURLY_VARS = ${JSON.stringify(HOURLY_VARS)};
const HOURLY_CHUNK = ${HOURLY_CHUNK};
const DAILY_CHUNK = ${DAILY_CHUNK};

const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

async function fetchBatch(locs, withHourly) {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + locs.map(p => p.lat).join(',')
    + '&longitude=' + locs.map(p => p.lon).join(',')
    + '&daily=' + DAILY_VARS
    + (withHourly ? '&hourly=' + HOURLY_VARS : '')
    + '&timezone=Asia%2FShanghai&forecast_days=16';
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 120));
  return await res.arrayBuffer();
}

async function refresh(env) {
  if (!env.WX_KV) throw new Error('WX_KV binding missing');
  const dailyBatches = chunk(DAILY_LOCS, DAILY_CHUNK);
  const hourlyBatches = chunk(HOURLY_LOCS, HOURLY_CHUNK);
  for (let i = 0; i < dailyBatches.length; i++) {
    await env.WX_KV.put('wx:d:' + i, await fetchBatch(dailyBatches[i], false));
  }
  for (let i = 0; i < hourlyBatches.length; i++) {
    await env.WX_KV.put('wx:h:' + i, await fetchBatch(hourlyBatches[i], true));
  }
  await env.WX_KV.put('wx:meta', JSON.stringify({
    fetchedAt: new Date().toISOString(),
    dCount: dailyBatches.length,
    hCount: hourlyBatches.length,
    tz: 'Asia/Shanghai',
    forecastDays: 16,
  }));
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refresh(env));
  },
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === '/run') {
      // 鉴权：密钥存 KV（wx:runkey），不进代码仓库；仅持有者可手动触发
      const secret = await env.WX_KV.get('wx:runkey');
      if (!secret || u.searchParams.get('key') !== secret) {
        return new Response('forbidden', { status: 403 });
      }
      try {
        await refresh(env);
        return new Response('refreshed at ' + new Date().toISOString());
      } catch (e) {
        return new Response('refresh failed', { status: 500 });
      }
    }
    return new Response('ok');
  },
};
`;

fs.mkdirSync(path.join(ROOT, 'worker'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'worker/wx-refresher.js'), code);
console.log('✓ worker/wx-refresher.js 生成:', (code.length / 1024).toFixed(0) + 'KB,', 'daily', dailyLocs.length, '点 /', chunk(dailyLocs, DAILY_CHUNK).length, '批; hourly', hourlyLocs.length, '点 /', chunk(hourlyLocs, HOURLY_CHUNK).length, '批');
