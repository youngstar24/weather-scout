# 追景地图 WeatherScout · 网页 Demo（PRD 里程碑 M1）

> 没有目的地也能出发——打开第 N 天的全国天气预报地图，按"想看的天气/景观"一键筛选，在点亮的区域里反选目的地。
> 本 Demo 对应 `PRD_全国天气预测地图_v1.md` 的 M1 里程碑，全部使用 **Open-Meteo 真实预报数据**。

## 在线访问（Cloudflare Pages）

- **Web 版**：https://weather-scout.pages.dev/
- **H5 版**：https://weather-scout.pages.dev/?mode=h5 （手机直接访问会自动适配：地图区加高、标记放大、筛选条单行滚动、双指缩放）

## 数据更新规则（Cloudflare 原生 · 双保险，GitHub 不承载数据更新）

1. **云端定时抓取（主）**：Cloudflare **Cron Worker `wx-refresher`** 每 3 小时（UTC 03:13/06:13/… 即北京 11:13/14:13/…）在 CF 边缘抓取 Open-Meteo 全量数据并写入 **KV 命名空间 `weather-cache`**（原始响应二进制直存，零 GitHub 提交）。
2. **页面打开时的加载**：保持加载层，先请求同域 **`/api/wx`**（Pages Function 读 KV 云端快照）→ 成功后才用真实日期一次性渲染，首屏不会闪现旧缓存日期；失败自动降级直连 Open-Meteo；全部失败时保持加载层并显示重试按钮（30 秒后自动重试一次）。加载超过 8 秒只提示"网络较慢"，不渲染旧数据。
3. **手动「↻ 刷新」**：随时触发同一链路（带提示，失败保留旧数据）。

数据新鲜度以页脚「数据更新：…（北京时间）· 云端快照/实时抓取」为准。

### 部署与配置（Cloudflare 侧）

- **Pages（前端 + `/api/wx` Function）**：`npx wrangler pages deploy <站点目录> --project-name weather-scout`（直传部署，项目已绑定 KV `WX_KV`）。
- **Cron Worker**：`npx wrangler deploy -c worker/wrangler.toml`（配置含 KV 绑定与定时计划；worker 源码由 `node tools/gen-worker.mjs` 生成）。
- **KV 立即填充（可选）**：`node tools/push-kv.mjs` 生成批量文件后 `npx wrangler kv bulk put kv-payload.json --namespace-id <KV_ID> --remote`。
- GitHub 仓库仅作代码备份/可选自动构建，**数据更新完全不经过 GitHub**。
- **部署管线**：push 到 GitHub `main` 分支 → Cloudflare Pages 自动构建上线（约 1 分钟）
- **底图策略**：地图右上角可切换四种底图——**高德**（中文标注栅格）、**矢量·清晰 / 矢量·浅灰**（MapLibre GL + OpenFreeMap 真矢量瓦片）、**卫星**（Esri 影像）；高德瓦片加载失败时 4 秒后自动切 Esri 备用。注意：高德底图为 GCJ-02 坐标系（演示用途）；矢量与卫星底图为 WGS84，标记对位更精确。

## 本地使用

**双击 `index.html` 即可使用**（纯静态站点，无需服务器；Leaflet 已本地化）。

- 需要网络：底图瓦片（高德）与天气数据（`/api/wx` 云端快照或直连 Open-Meteo）；静态包只含网格/位置元数据，不含天气数据。
- 「↻ 刷新」按钮：浏览器直连 `api.open-meteo.com` 实时重新抓取全部数据（约 5~15 秒）。

## 主流程（PRD 4.2）

`选日期 → 选景观 → 地图点亮 →（可选）设出发地+等时圈 → 浏览候选 → 点开详情 → 保存订阅 / 跳转导航`

默认场景：**第 7 天 + 下雪**（PRD 1.2）。

## 文件结构

```
weather-scout-demo/
├── index.html            入口（双击打开）
├── css/style.css         浅色主题样式
├── js/ws-model.js        景观概率模型（启发式，公式公开透明）
├── js/ws-app.js          UI / 地图 / 候选 / 详情 / 订阅 / 刷新
├── data/poi.json         种子数据（111 景区 + 64 城市，WGS84 近似坐标）
├── data/ws-data.js       ← build-cache.mjs 生成（种子数据注入）
├── data/ws-cache.js      ← build-cache.mjs 生成（Open-Meteo 真实抓取 + 抓取时间戳 + 请求模板）
├── tools/build-cache.mjs 数据抓取脚本：node tools/build-cache.mjs（可随时重跑刷新缓存）
├── vendor/leaflet/       Leaflet 1.9.4 本地副本
└── verification/         独立 Agent 核验报告与截图
```

## 数据说明

- **来源**：[Open-Meteo](https://open-meteo.com/)（免费非商业、CC BY 4.0 需署名），`timezone=Asia/Shanghai`，16 天逐日 + 逐小时。
- **抓取范围**：175 个 POI/城市（逐日+逐小时）+ 104 个陆地格点（3° 降采样，逐日）。陆地掩膜来自 echarts 中国边界 GeoJSON（npmmirror）。
- **缓存内含**：`generatedAt`（抓取时间）、`source.requestTemplate`（复现请求的 URL 模板）、逐位置原始 daily/hourly 数组，便于第三方核验。
- **核验方法**：任取页面上的位置/日期，用 `source.requestTemplate` 请求 Open-Meteo 官方 API 比对 weather_code、气温、降水概率、降雪量、日出日落等字段；概率可按「关于页」公开公式复算。
- **已知近似**（页面「数据说明」中亦有标注）：等时圈为直线距离×经验半径；格点用逐日近似判据（带 *）；光污染为静态 1–5 分级；月相算法误差 ±0.5 天；底图为 GCJ-02 偏移坐标系（生产阶段接合规授权底图）。可信度口径：第1–3天高 / 第4–7天中 / 第8–15天低（页面时间轴 D0–2 / D3–6 / D7–15，D0=今天）。

## 合规

依《气象法》，公众气象预报由气象台站统一发布。本页定位为**基于公开气象数据的出行参考/概率分析**，已注明数据来源，不冒充官方预报、不发布灾害预警。商用前需评估 Open-Meteo 商业授权与地图审图合规。
