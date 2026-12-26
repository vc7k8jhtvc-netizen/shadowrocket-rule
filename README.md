# Shadowrocket / Clash Verge Rev 分流配置

适用于 WestData 订阅的个人分流配置。双端保持一致的业务分组与“中国大陆直连、其余未知流量默认代理”语义，不含广告黑名单或广告策略组；内部版本为 `v2.8.5`。

## Shadowrocket 快速配置

1. 保留原始 `WestData.conf`（仅在订阅上游内容变化时更新）。
2. [下载 Shadowrocket_Routing.conf](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Shadowrocket_Routing.conf) 并设为当前配置。
3. 确认 `[General]` 中 `include = WestData.conf` 生效（末尾 3 条显式终结规则自动隔离原订阅旧规则）；本地文件名不同时在“通用 → 包含配置”中手动选择。

- **规则集来源**：除 [Adult.list](Adult.list) 外，22 份规则列表与 [rules/shadowrocket-manifest.json](rules/shadowrocket-manifest.json) 由 `npm run sync:rules` 从 `MetaCubeX/meta-rules-dat` 的固定提交生成；每周工作流解析最新提交并创建/更新待审 PR，不直接推送 `main`。
- **可选 YouTube 增强**：[下载 YouTube.Enhance.Shadowrocket.sgmodule](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/YouTube.Enhance.Shadowrocket.sgmodule)，提供去广告、画中画、后台播放与默认屏蔽 Shorts（脚本跟随 Maasea `master`，仅对 YouTube 专属域名启用 MITM，不含 CA 材料）。
- **可选 Siri 大模型**：[下载 Siri.LLM.shadowrocket.sgmodule](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Siri.LLM.shadowrocket.sgmodule)，将 Siri 问答、写作、视觉智能与画图接入自选大模型（需开启 MITM 并信任证书，密钥与模型名在「设置 → 千问 → 反馈与申诉」填写，不写入仓库；要求 Shadowrocket 2.2.78+）。
- **客户端基线**：Shadowrocket 客户端：上游最新版为 `2.2.94`。

## Clash Verge Rev 快速配置

1. [下载 Clash_Verge_Rev_Script.js](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Clash_Verge_Rev_Script.js) 并设为订阅扩展脚本。
2. 运行模式选「规则」，并关闭应用层「DNS 覆写」以继承订阅 DNS / hosts / IPv6 与相关依赖。
3. 空地区节点池按 `REJECT` 失败关闭；全部 23 个外部规则集（22 个 MetaCubeX `.mrs` + `Adult.list`）经 `👆 手动选择` 拉取，避免默认地区空池导致规则集无法自举；订阅未提供 `sniffer` 时脚本默认启用 HTTP/TLS/QUIC 嗅探。

- **客户端基线**：Clash Verge Rev `v2.6.0` 正式版（CI 校验内核对齐 Mihomo `v1.19.35`；Windows 覆盖安装前先完全退出客户端）。

## 业务分组与默认出口

| 策略组 | 默认出口 | 覆盖范围与说明 |
|---|---|---|
| 🚀 默认代理 | 🇭🇰 香港 | 核心选择器，可选 5 个地区及 `👆 手动选择` |
| 🤖 AI | 🇸🇬 新加坡 | OpenAI、Gemini / Antigravity、Claude、Grok、GitHub/Microsoft Copilot、Cursor、Perplexity、OpenRouter、OpenCode、Poe、Manus、Canva 国际版、Exa / Tavily / Jina、Hugging Face 及个人中转（详见 [rules/ai-rules.json](rules/ai-rules.json)；共享 SaaS / Google 公共主机保持原分流） |
| 🎬 流媒体 | 🇸🇬 新加坡 | Netflix、Disney+、Prime Video、HBO / Max、Apple TV+（Apple TV+ 置于 `🍎 Apple` 前；上海迪士尼官网走直连） |
| 🍎 Apple / 🪟 Microsoft | DIRECT | MetaCubeX `apple`（含 `17.0.0.0/8`）与 `microsoft` 规则集，置于海外代理分组后防 CDN 误劫持 |
| 🔎 Google | 🚀 默认代理 | 非 AI 的 Google 服务 |
| 💻 开发工具 | 🚀 默认代理 | GitHub、Supabase、Docker、PyPI、GitLab、Stack Overflow、Wikipedia 等（详见 [rules/routing-pipeline.json](rules/routing-pipeline.json)） |
| 📱 社交媒体 | 🇸🇬 新加坡 | X (Twitter)、Instagram、Threads、Facebook、TikTok（避开香港地区 TikTok 限制；字节国内域名走直连） |
| ▶️ YouTube / ✈️ Telegram | 🚀 默认代理 | YouTube 与 Telegram 规则集 |
| 🔞 NSFW | 🚀 默认代理 | 自维护清单 [Adult.list](Adult.list)（仓库公开，仅代表个人偏好） |
| 🐟 漏网之鱼 | 🚀 默认代理 | 未命中流量的最终兜底 |
| 🇭🇰 香港 / 🏝️ 台湾 / 🇸🇬 新加坡 / 🇯🇵 日本 / 🇺🇸 美国 | 地区节点 | 按 `地区 \| 节点` 区分大小写匹配，另有 `👆 手动选择` 聚合全部合规节点 |

> **直连例外**：局域网（`private`）、中国大陆域名与 IP 规则集（`cn` / `geoip-cn`）、国内 AI（`deepseek.com` / `doubao.com` / `volcengine.com` / `minimaxi.com`）、Canva 中国（`canva.cn`）、字节国内（`snssdk.com` / `bytedapm.com` / `bytedance.com` / `bytedance.net`）及上海迪士尼官网（`shanghaidisneyresort.com`）均走 `DIRECT`；不依赖运行时 `GEOIP,CN` 兜底。

## 常见分流示例

| 样本 | 预期出口 |
|---|---|
| `deepseek.com`、`snssdk.com`、`canva.cn`、`shanghaidisneyresort.com`、`bilibili.com` | `DIRECT` |
| `chatgpt.com`、`gemini.google.com`、`claude.ai`、`grok.com`、`api.githubcopilot.com`、`cursor.com`、`opencode.ai`、`canva.com`、`huggingface.co` | `🤖 AI` |
| `netflix.com`、`disneyplus.com`、`primevideo.com`、`hbomax.com`、`tv.apple.com` | `🎬 流媒体` |
| `tiktok.com`、`instagram.com`、`threads.net`、`facebook.com` | `📱 社交媒体` |
| `youtube.com` | `▶️ YouTube` |
| `github.com`、`supabase.com`、`docker.io`、`pypi.org`、`wikipedia.org` | `💻 开发工具` |
| `jable.tv`、`missav.ws`、`asmr.one` | `🔞 NSFW` |
| `steampowered.com`、其他未匹配域名 | `🐟 漏网之鱼` |

## 相关文档

- [开发与维护指南](DEVELOPMENT.md)
- [变更记录](CHANGELOG.md)
- [安全说明](SECURITY.md)
