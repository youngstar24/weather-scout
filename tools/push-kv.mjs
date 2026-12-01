#!/usr/bin/env node
/**
 * push-kv.mjs —— 本地抓取 Open-Meteo 并生成 KV 批量导入文件（配合 wrangler kv bulk put）
 * 与 worker/wx-refresher.js 的分批完全一致（daily 90/批、hourly 45/批）。
 * 运行：node tools/push-kv.mjs
 * 产出：kv-payload.json（[{key, value}, ...]）+ meta 键
 * 导入：npx wrangler kv bulk put kv-payload.json --namespace-id <weather-cache 的 id>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const poiDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/poi.json'), 'utf8'));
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

async function fetchBatch(locs, withHourly) {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + locs.map(p => p.lat).join(',')
    + '&longitude=' + locs.map(p => p.lon).join(',')
    + '&daily=' + DAILY_VARS
    + (withHourly ? '&hourly=' + HOURLY_VARS : '')
    + '&timezone=Asia%2FShanghai&forecast_days=16';
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 120));
  return await res.text();
}

const out = [];
const dailyBatches = chunk(dailyLocs, DAILY_CHUNK);
const hourlyBatches = chunk(hourlyLocs, HOURLY_CHUNK);
for (let i = 0; i < dailyBatches.length; i++) out.push({ key: 'wx:d:' + i, value: await fetchBatch(dailyBatches[i], false) });
for (let i = 0; i < hourlyBatches.length; i++) out.push({ key: 'wx:h:' + i, value: await fetchBatch(hourlyBatches[i], true) });
out.push({
  key: 'wx:meta',
  value: JSON.stringify({
    fetchedAt: new Date().toISOString(),
    dCount: dailyBatches.length,
    hCount: hourlyBatches.length,
    tz: 'Asia/Shanghai',
    forecastDays: 16,
    source: 'local-push-kv',
  }),
});

fs.writeFileSync(path.join(ROOT, 'kv-payload.json'), JSON.stringify(out));
const kb = (fs.statSync(path.join(ROOT, 'kv-payload.json')).size / 1024).toFixed(0);
console.log(`✓ kv-payload.json: ${out.length} 个键，${kb} KB`);
