# Browserless + Exa Key Balancer

一个小型 Browserless / Exa API Key 负载均衡代理。它不创建浏览器，只负责把请求轮询转发到 Browserless 或 Exa，并在临时失败时自动重试。

## 工作方式

- `BROWSERLESS_KEYS` 使用逗号或换行分隔多个 Browserless Key。
- `PROXY_AUTH_TOKEN` 是客户端访问本代理所需的 Token，不是 Browserless Key。
- 每次请求按轮询顺序选择一个可用 Key。
- 网络错误、超时以及 `408/425/429/500/502/503/504` 会触发重试。
- 失败 Key 进入 `COOLDOWN_SECONDS` 冷却时间，冷却结束后重新参与轮询。
- 客户端必须传入正确的查询参数 `token`，代理验证通过后才会注入实际 Browserless Key。

`MAX_RETRIES` 表示首次失败之后的重试次数，总尝试次数为 `MAX_RETRIES + 1`。

## 配置

创建 `.env`，至少设置以下变量：

```dotenv
BROWSERLESS_URL=https://production-sfo.browserless.io
PROXY_AUTH_TOKEN=replace_with_a_long_random_token
BROWSERLESS_KEYS=your_key_1,your_key_2,your_key_3
MAX_RETRIES=2
COOLDOWN_SECONDS=30
```

可选变量：

```dotenv
PORT=3000
UPSTREAM_TIMEOUT_SECONDS=120
MAX_REQUEST_BODY_MB=32
```

不要把真实 Key 提交到 Git；可参考 `.env.example`。

## Exa 代理

同一个进程可以同时代理 Browserless 与 Exa。`BROWSERLESS_KEYS` 和 `EXA_KEYS` 至少配置一个；只配置 Exa 时也能正常启动。

### 环境变量

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `EXA_KEYS` | 与 `BROWSERLESS_KEYS` 至少一个 | 空 | 逗号或换行分隔的 Exa Key 列表 |
| `EXA_URL` | 否 | `https://api.exa.ai` | Exa 上游基址，必须是 http/https |
| `EXA_MAX_RETRIES` | 否 | `MAX_RETRIES` | 首次失败后的重试次数 |
| `EXA_COOLDOWN_SECONDS` | 否 | `COOLDOWN_SECONDS` | 失败 Key 冷却秒数 |
| `EXA_UPSTREAM_TIMEOUT_SECONDS` | 否 | `UPSTREAM_TIMEOUT_SECONDS` | 单次上游超时秒数 |
| `EXA_DASHBOARD_COOKIE` | 否 | 空 | Exa Billing 控制台 Cookie 原文；只放 `.env`，会过期 |
| `EXA_SERVICE_KEY` | 否 | 空 | Team Management service key；需团队开通 |
| `EXA_BALANCE_TIMEOUT_SECONDS` | 否 | `USAGE_TIMEOUT_SECONDS` | 单次余额查询超时秒数 |
| `EXA_BALANCE_CACHE_SECONDS` | 否 | `60` | 余额结果缓存秒数 |

Exa 请求统一使用 `x-api-key` 请求头鉴权。客户端带来的 `authorization` 与 `x-api-key` 会先被删除，再注入代理选中的 Exa Key。

### 余额查询

`/usage`、`/api/usage` 和 `/ui` 会尽力读取 Exa 团队余额，优先级如下：

1. 配置 `EXA_DASHBOARD_COOKIE` 时，先请求 `GET https://dashboard.exa.ai/api/get-credits`，余额按 `(orbCreditsInCents - orbInvoiceDebt) / 100` 计算为美元。
2. 控制台请求失败（HTTP 错误、超时、网络错误、JSON 解析失败或字段缺失）且配置了 `EXA_SERVICE_KEY` 时，回退 `GET https://admin-api.exa.ai/team-management/credits`，请求头为 `x-api-key`。

两种凭据都配置时，控制台成功就不会请求 Team Management。`/usage` 的 `exa.balance` 会返回 `source`、`creditsUsd`、`expiringCredits`、`generatedAt`、`fetchedAt` 和 `error`。

注意事项：

- 这是“尽力而为”：`dashboard.exa.ai/api/get-credits` 是控制台内部接口，不是公开 API，可能随控制台改版变化；Cookie 会过期。
- Cookie 只放 `.env`，不要写进源码、镜像或 Git；控制台会话过期后需要手动更换。
- Team Management API 需团队开通，service key 在 Exa 控制台 API keys 页的 Service keys 标签创建；普通账号可能没有该能力。
- 团队余额可能滞后最多 5 分钟，且不是每个 Key 的独立余额。
- 余额查询失败只写入 `balance.error`，不影响 `/usage` 的 200、Browserless 用量查询或 `/exa/*` 转发。
- 余额结果按 `EXA_BALANCE_CACHE_SECONDS`（默认 60 秒）缓存在单个进程内；Vercel 多实例可能显示不同余额。

### 路径路由

| 客户端路径 | 上游 |
|---|---|
| `/exa/<rest>` | Exa 的 `/<rest>` |
| `/browserless/<rest>` | Browserless 的 `/<rest>` |
| 旧路径如 `/content`、`/scrape`、`/chrome` | Browserless，路径不变 |
| `/exa` 或 `/exa/` | 返回 404 JSON，提示改用 `/exa/search` 等 |

查询参数 `token` 只用于代理鉴权，转发前会删除；Browserless 会重新写入所选 Key 的 `token`，Exa 不会把 `token` 发给上游。

```bash
curl -X POST "http://localhost:3000/exa/search?token=YOUR_PROXY_AUTH_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "latest AI news",
    "type": "auto",
    "contents": { "text": { "maxCharacters": 1000 }, "highlights": true }
  }'
```

`POST /exa/contents`、`POST /exa/answer`、`POST /exa/chat/completions` 等端点使用同样的 `/exa/<rest>` 规则。`/exa/answer` 设置 `"stream": true` 时，代理会继续流式转发，不会整段缓冲破坏 SSE。

### 重试与限制

- Exa 可重试状态码：`408/425/429/500/502/503/504`，以及表示 Key 不可用的 `401/402/403`。失败 Key 进入冷却，换下一把 Key 重试；全部失败后透传最后一次上游响应。
- `400/404/410/422` 等不重试，状态码和响应体原样透传。已下线的 `/research/*` 返回 `410` 时同样原样返回。
- `POST /findSimilar` 已被 Exa 官方废弃，请改用 `POST /search` 的描述性 `query`。
- Exa 没有公开的按 Key 用量接口。转发计数仍是代理进程内统计，重启清零；Vercel 多实例部署时各自统计，不保证全局一致。团队余额可以通过 Billing 控制台会话或 Team Management API 查询，但不是每个 Key 独立余额。
- WebSocket 只支持 Browserless。`/exa/*` 的 Upgrade 请求返回 `501` 并关闭连接。
- Vercel 函数最大执行时间为 60 秒，长时间 Exa 请求仍受此限制。

## Docker 部署

```bash
docker compose up -d --build
```

服务监听 `3000` 端口。Browserless REST 请求示例：

```bash
curl -X POST "http://localhost:3000/scrape?token=YOUR_PROXY_AUTH_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com","elements":[{"selector":"h1"}]}'
```

常用路径：

```text
/content        返回渲染后的 HTML
/scrape         使用 CSS Selector 提取结构化 JSON
/smart-scrape   自动选择抓取策略
/screenshot     截图
/pdf            生成 PDF
/function       执行 Browserless Function
```

健康检查：

```text
GET http://localhost:3000/healthz?token=YOUR_PROXY_AUTH_TOKEN
```

配置了 `EXA_KEYS` 时，`/healthz` 会在原有 `keys` 之外追加：

```json
{ "exa": { "configured": true, "keys": [{ "id": 0, "coolingDown": false, "cooldownRemainingMs": 0 }] } }
```

未配置 Exa 时不会出现 `exa` 字段，原有 Browserless 返回形状保持不变。

## Web UI 与用量查询

浏览器打开：

```text
http://localhost:3000/ui?token=YOUR_PROXY_AUTH_TOKEN
```

页面展示每个 Key 的当前状态（是否冷却中）和账号用量，每 30 秒自动刷新。`/` 根路径也返回同一页面。

页面是 Linear 风格的监控面板：深/浅色切换、顶部三张 KPI、Browserless Key 表、Exa 余额卡与 Key 表、Token 输入卡片；窄屏自动收成单列，表格可横向滚动。动态字段（Key 掩码、错误、来源）都做 HTML 转义。

对应的 JSON 接口（可用于自己对接监控）：

```text
GET http://localhost:3000/api/usage?token=YOUR_PROXY_AUTH_TOKEN
```

返回示例：

```json
{
  "generatedAt": "2026-08-12T00:00:00.000Z",
  "keys": [
    {
      "id": 0,
      "masked": "abcd****wxyz",
      "coolingDown": false,
      "cooldownRemainingMs": 0,
      "usage": { "ok": true, "json": { "units": { "consumed": 5, "total": 100 } }, "statusCode": 200, "raw": "..." }
    }
  ],
  "exa": {
    "configured": true,
    "keys": [
      {
        "id": 0,
        "masked": "exa_****1234",
        "coolingDown": false,
        "cooldownRemainingMs": 0,
        "stats": {
          "attempts": 0, "successes": 0, "failures": 0,
          "lastStatusCode": null, "lastError": null,
          "lastUsedAt": null, "lastFailureAt": null
        }
      }
    ],
    "balance": {
      "configured": true,
      "ok": true,
      "source": "dashboard",
      "creditsUsd": 11.92,
      "expiringCredits": [
        { "amountUsd": 10, "expiresAt": "2027-01-01T00:00:00.000Z" }
      ],
      "generatedAt": null,
      "fetchedAt": "2026-08-12T00:00:00.000Z",
      "error": null
    }
  }
}
```

`masked` 是脱敏后的 Key（完整 Key 不会返回给浏览器）；`usage.json` 会过滤掉响应中的 token/secret 字段。

配置 Exa 后，`/usage` 还会返回 `exa` 分区：`{ "configured": true, "keys": [{ "id", "masked", "coolingDown", "cooldownRemainingMs", "stats" }], "balance": { "configured", "ok", "source", "creditsUsd", "expiringCredits", "generatedAt", "fetchedAt", "error" } }`。`source` 为 `dashboard` 或 `team-management`；未配置任何余额凭据时 `configured` 为 `false`。未配置 Exa 时返回 `{ "configured": false, "keys": [] }`，顶层 Browserless `keys` 形状不变。

- 用量默认查询 `https://api.browserless.io/v1/account/usage`，可用 `USAGE_API_URL` 覆盖（例如本地测试时指向假上游）。
- 每次刷新会为每个 Key 各调用一次 Usage API，结果按 `USAGE_CACHE_SECONDS`（默认 30 秒）缓存，避免频繁刷新打爆账号接口。
- **注意：Usage API 是账号级的**。如果多个 Key 属于同一个 Browserless 账号，它们显示的是同一份用量；只有不同账号的 Key 才有独立的用量和配额。
- Exa 余额查询默认 60 秒缓存；单次查询超时默认回退 `USAGE_TIMEOUT_SECONDS`（默认 10 秒）。控制台失败后最多再等一次 Team Management 超时。

## Vercel 部署

项目已包含 `api/proxy.js` 和 `vercel.json`，可直接把 `browserless-lb` 作为 Vercel 项目根目录。

`vercel.json` 使用显式的 `builds` 配置，只构建 `api/proxy.js` 这一个函数。这是 Vercel 的“只包含构建产物”安全行为：即使仓库里还残留 `src/server.js` 之类的旧文件，它们也不会被部署，因此不会再触发 Vercel 自动把 `server.js` 当作 Node 服务入口、导致 `FUNCTION_INVOCATION_FAILED`。`routes` 会把所有路径统一转发到该函数。

函数最大执行时间在 [api/proxy.js](C:/Users/Administrator/Downloads/lobehub/browserless-lb/api/proxy.js) 中通过 `export const config = { maxDuration: 60 }` 设置，不再依赖 `vercel.json` 的 `functions` 属性。

旧版本（历史遗留）中如果出现过这些文件，建议仍然从 GitHub 分支删除，保持仓库干净：

```text
src/server.js
src/local-server.js
api/[...path].js
```

如果使用 Git 更新旧仓库，可以执行：

```bash
git rm -f src/server.js src/local-server.js "api/[...path].js"
git add .
git commit -m "fix Vercel function discovery"
git push
```

如果通过网页手动上传 GitHub，请确认隐藏目录和文件也已上传：`.vercelignore`、`.github/workflows/docker.yml`。更稳妥的方式是从项目根目录执行 Git 提交和推送。

确认 Vercel Project Settings 的 **Root Directory** 指向包含 `api/proxy.js`、`vercel.json` 和 `package.json` 的目录，然后使用 **Redeploy** 并选择清除构建缓存。部署后先用错误 token 检查入口：

```bash
curl -i "https://your-project.vercel.app/healthz?token=wrong"
```

正常结果应为 `401` 和 `{"error":"Unauthorized"}`。如果仍是 `500 FUNCTION_INVOCATION_FAILED`，请查看 Vercel Function Logs；这不是 Browserless 上游返回的错误，而是部署入口或运行时加载失败。

在 Vercel Project Settings 的 Environment Variables 中设置：

```text
BROWSERLESS_URL
PROXY_AUTH_TOKEN
BROWSERLESS_KEYS
MAX_RETRIES
COOLDOWN_SECONDS
UPSTREAM_TIMEOUT_SECONDS
MAX_REQUEST_BODY_MB
USAGE_API_URL
USAGE_TIMEOUT_SECONDS
USAGE_CACHE_SECONDS
EXA_KEYS
EXA_URL
EXA_MAX_RETRIES
EXA_COOLDOWN_SECONDS
EXA_UPSTREAM_TIMEOUT_SECONDS
EXA_BALANCE_TIMEOUT_SECONDS
EXA_BALANCE_CACHE_SECONDS
EXA_DASHBOARD_COOKIE
EXA_SERVICE_KEY
```

Vercel 部署后可直接沿用 Browserless 原始路径；`/api` 前缀也兼容：

```text
https://your-project.vercel.app/content?token=YOUR_PROXY_AUTH_TOKEN
https://your-project.vercel.app/scrape?token=YOUR_PROXY_AUTH_TOKEN
https://your-project.vercel.app/smart-scrape?token=YOUR_PROXY_AUTH_TOKEN
```

用量 Web UI 和 JSON 接口在 Vercel 上同样可用：

```text
https://your-project.vercel.app/ui?token=YOUR_PROXY_AUTH_TOKEN
https://your-project.vercel.app/usage?token=YOUR_PROXY_AUTH_TOKEN
```

Vercel 函数默认最大执行时间配置为 60 秒。建议在 Vercel 中将 `UPSTREAM_TIMEOUT_SECONDS` 设置为 `50` 或更低。

### Vercel 限制

- Vercel Functions 只适合 Browserless 的 HTTP REST API，例如 `POST /content`、`POST /scrape`、`POST /smart-scrape`。
- Vercel 不支持长期 WebSocket `upgrade`；`/chrome`、`/chrome/playwright` 等 CDP WebSocket 请求，以及依赖 Browserless 浏览器会话的客户端，必须使用 Docker 部署。
- 官方 `browserless` npm SDK 通过 WebSocket/CDP 连接浏览器（`puppeteer.connect` / `browserless.crawl` 等），不能跑在 Vercel 上。使用该 SDK 的客户端必须把地址指向 Docker 版本，例如 `http://<docker-host>:3000`，而不是 Vercel 域名。
- `GET /content` 不是 Browserless REST API。`/content` 必须使用 `POST` 并传递 JSON 请求体，例如 `{ "url": "https://example.com" }`。
- Key 轮询状态和 Exa 余额缓存保存在函数实例内存中。Vercel 冷启动、多实例扩容或滚动发布后，不能保证全局严格轮询或相同余额，但每个实例会正常执行冷却、重试和余额回退。

## GitHub Actions / GHCR

`.github/workflows/docker.yml` 会自动构建 Docker 镜像：

- Pull Request：只构建，不推送。
- 推送到 `main` 或 `master`：推送 `latest`、分支标签和提交 SHA 标签。
- 推送版本标签（例如 `v1.0.0`）：推送对应版本标签和提交 SHA 标签。

镜像发布到：

```text
ghcr.io/你的 GitHub 用户名/你的仓库名:latest
```

拉取并运行：

```bash
docker pull ghcr.io/OWNER/REPOSITORY:latest
docker run -d \
  --name browserless-key-balancer \
  --env-file .env \
  -p 3000:3000 \
  ghcr.io/OWNER/REPOSITORY:latest
```

工作流使用 GitHub Actions 自带的 `GITHUB_TOKEN` 登录 GHCR，不需要配置 Docker Hub 密码。首次发布后，可在仓库的 **Packages** 页面调整镜像的公开或私有状态。

## 本地测试

```bash
npm test
```

运行时依赖只有 Node.js 内置模块，无需安装额外 npm 包。

本地直接启动 Docker 版本：

```bash
npm run start:local
```
