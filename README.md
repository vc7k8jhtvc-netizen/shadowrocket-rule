# Shadowrocket / Clash Verge Rev 分流配置

适用于 WestData 订阅的个人分流配置。Shadowrocket 与 Clash 保持一致的业务分组及“中国大陆直连、其余未知流量默认代理”语义，不含通用 Advertising 黑名单或广告策略组；内部版本为 `v2.8.3`。

- **上游巡检**：GitHub Actions 每周一约 10:23（Asia/Shanghai）检测 Shadowrocket、Clash Verge Rev 与 Mihomo 版本，以及 `MetaCubeX/meta-rules-dat`、`Maasea/sgmodule` 与 `SirilLM/siri-llm` 仓库归档状态；发现版本更新、基线偏高或上游仓库归档时会创建或更新固定 Issue，无异常时不打扰；手动关闭 Issue 可忽略当前状态组合直至上游再次变化，对齐或迁移后自动关闭。

## Shadowrocket 快速配置

1. 保留原始 `WestData.conf`（仅在订阅上游实际内容变化时更新）。
2. [下载 Shadowrocket_Routing.conf](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Shadowrocket_Routing.conf) 并设为当前配置。
3. 确认 `[General]` 中的 `include = WestData.conf` 有效（末尾 3 条显式终结规则自动隔离原订阅旧规则）；若本地文件名不同，在配置详情的“通用 → 包含配置”中手动选择原订阅。

- **规则集来源**：除 [Adult.list](Adult.list) 外，22 份 `DOMAIN-SET` / `RULE-SET` 列表托管于本仓库 [rules/shadowrocket](rules/shadowrocket)，由 GitHub Actions 每周从 `MetaCubeX/meta-rules-dat` 自动转换同步。
- **可选 YouTube 增强**：[下载 YouTube.Enhance.Shadowrocket.sgmodule](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/YouTube.Enhance.Shadowrocket.sgmodule)，提供 YouTube / YouTube Music 去广告、画中画、后台播放与默认屏蔽 Shorts 入口；脚本路径自动跟随 Maasea `master` 分支，MITM 仅限 `*.googlevideo.com` 与 `youtubei.googleapis.com`（不含 CA 证书材料）。
- **可选 Siri 大模型**：[下载 Siri.LLM.shadowrocket.sgmodule](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Siri.LLM.shadowrocket.sgmodule)，将 Siri 通用问答、写作工具、视觉智能与画图接管到自选大模型（Grok / Claude / ChatGPT / Gemini / DeepSeek 及 OpenAI 兼容中转）；需先开启 MITM 并信任证书，脚本跟随 `SirilLM/siri-llm/main`，MITM 仅限 `prod-yabuli.qianwen.com`、`oauth2-open.qianwen.com` 与 `yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com`（不含 CA 材料）；密钥与模型名在「设置 → 千问 → 反馈与申诉」填写，不写入模块或仓库；要求 Shadowrocket 2.2.78+（当前基线已满足）。
- **客户端基线**：Shadowrocket 客户端：上游最新版为 `2.2.93`（支持 `DOMAIN-WILDCARD`、`policy-regex-filter` 与 `include`）。

## Clash Verge Rev 快速配置

1. [下载 Clash_Verge_Rev_Script.js](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Clash_Verge_Rev_Script.js) 并设为订阅扩展脚本。
2. 在客户端设置中将运行模式选为「规则」，并关闭应用层「DNS 覆写」以继承订阅 DNS / hosts / IPv6 与必要依赖。
3. 空地区节点池按 `REJECT` 失败关闭，避免跨区静默回退；全部 23 个外部规则集（22 个 `MetaCubeX/meta-rules-dat` 二进制 `.mrs` 规则集与自维护 `Adult.list`）经 `🚀 默认代理` 拉取（若 `🇭🇰 香港` 空池触发 `REJECT`，先将 `🚀 默认代理` 切换至其他有节点的地区再刷新规则集）。

- **客户端基线**：Clash Verge Rev `v2.5.10` 正式版（CI 校验内核已对齐上游 Mihomo `v1.19.35`；Windows 覆盖安装前先完全退出客户端）。

## 业务分组与默认出口

| 策略组 | 默认出口 | 覆盖范围与说明 |
|---|---|---|
| 🚀 默认代理 | 🇭🇰 香港 | 核心选择器，可选五个地区及 `👆 手动选择` |
| 🤖 AI | 🇸🇬 新加坡 | OpenAI（含专属 Arkose 验证主机）、Gemini / Antigravity、Claude、Grok、GitHub Copilot（`githubcopilot.com` / `copilot-proxy.githubusercontent.com`）、Microsoft Copilot（`copilot.microsoft.com` / `copilot.com` / `copilot.cloud.microsoft`）、Cursor / Perplexity / OpenRouter / Poe / Manus、Canva 国际版、Exa / Tavily / Jina、Hugging Face 及个人中转（详见 [rules/ai-rules.json](rules/ai-rules.json)）；共享 SaaS/Google 主机保持原分流 |
| 🎬 流媒体 | 🇸🇬 新加坡 | Netflix / Disney+ / Prime Video / HBO / Apple TV+ 合并分组：MetaCubeX `geosite/netflix`、`geoip/netflix`、`geosite/disney`、`geosite/primevideo`、`geosite/hbo`、`geosite/apple-tvplus` 规则集及 Prime Video 专属播放/分发域名（`aiv-delivery.net` / `atv-ps*.amazon.*` / `atv-ext*.amazon.com` / `avodmp4s3ww-a.akamaihd.net`）；Apple TV+ 规则置于 `🍎 Apple` 前；上海迪士尼官网 `shanghaidisneyresort.com` 前置 `DIRECT`（不含 AWS 美西或 OneTrust 误伤域名） |
| 🍎 Apple / 🪟 Microsoft | DIRECT | MetaCubeX `geosite/apple`（含内联 `17.0.0.0/8`）与 `geosite/microsoft` 规则集；置于海外代理分组之后以防公共 CDN 规则劫持 |
| 🔎 Google | 🚀 默认代理 | 非 AI 的 Google 服务（MetaCubeX `geosite/google` 与 `geoip/google`） |
| 💻 开发工具 | 🚀 默认代理 | MetaCubeX `geosite/github` + Supabase（`supabase.com` / `supabase.co` / `supabase.in`）/ Docker / PyPI / GitLab / Stack Overflow / Wikipedia 等（详见 [rules/routing-pipeline.json](rules/routing-pipeline.json)） |
| 📱 社交媒体 | 🇸🇬 新加坡 | X (Twitter) / Instagram / Threads / Facebook / TikTok（MetaCubeX 规则集 + 内联 `instagr.am` / `fbcdn.net` / `fbcdn.com` / `threads.net` / `threads.com` / `facebook.com` / `fbsbx.com`；避开香港地区 TikTok 限制；字节跳动国内域名 `snssdk.com`、`bytedapm.com`、`bytedance.com`、`bytedance.net` 前置 `DIRECT`） |
| ▶️ YouTube / ✈️ Telegram | 🚀 默认代理 | MetaCubeX `geosite/youtube` 与 `geosite/telegram` / `geoip/telegram` 规则集 |
| 🔞 NSFW | 🚀 默认代理 | 个人维护的成人站点清单 [Adult.list](Adult.list)（仓库公开，仅代表个人偏好） |
| 🐟 漏网之鱼 | 🚀 默认代理 | 未命中域名与 IP 的最终兜底（可切换 `DIRECT` / 各地区 / `👆 手动选择`） |
| 🇭🇰 香港 / 🏝️ 台湾 / 🇸🇬 新加坡 / 🇯🇵 日本 / 🇺🇸 美国 | 地区节点 | 按 `地区 \| 节点` 区分大小写匹配，另有 `👆 手动选择` 聚合全部合规节点 |

> **直连例外**：`Lan`（MetaCubeX `geosite/private` + `geoip/private`）、国内 AI（`deepseek.com` / `doubao.com` / `volcengine.com` / `minimaxi.com`）、Canva 可画中国大陆域名（`canva.cn` 等）、字节跳动国内域名（`snssdk.com` / `bytedapm.com` / `bytedance.com` / `bytedance.net`）、上海迪士尼官网（`shanghaidisneyresort.com`）及中国大陆规则（MetaCubeX `geosite/cn` / `geoip/cn` / `GEOIP,CN`）均走 `DIRECT`。

## 常见分流示例

| 样本 | 预期出口 |
|---|---|
| `deepseek.com`、`doubao.com`、`snssdk.com`、`bytedance.com`、`canva.cn`、`shanghaidisneyresort.com`、`bilibili.com` | `DIRECT` |
| `chatgpt.com`、`gemini.google.com`、`antigravity.google`、`claude.ai`、`grok.com`、`api.githubcopilot.com`、`copilot.microsoft.com`、`cursor.com`、`perplexity.ai`、`openrouter.ai`、`poe.com`、`manus.im`、`canva.com`、`exa.ai`、`jina.ai`、`huggingface.co` | `🤖 AI` |
| `tiktok.com`、`instagram.com`、`threads.net`、`facebook.com`、`scontent.fbcdn.net` | `📱 社交媒体` |
| `youtube.com` | `▶️ YouTube` |
| `netflix.com`、`nflxvideo.net`、`fast.com`、`disneyplus.com`、`bamgrid.com`、`primevideo.com`、`aiv-delivery.net`、`hbo.com`、`hbomax.com`、`tv.apple.com`、`hls.itunes.apple.com` | `🎬 流媒体` |
| `github.com`、`supabase.com`、`supabase.co`、`supabase.in`、`docker.io`、`pypi.org`、`gitlab.com`、`wikipedia.org` | `💻 开发工具` |
| `jable.tv`、`missav.ws`、`asmr.one` | `🔞 NSFW` |
| `steampowered.com`、其他未匹配域名 | `🐟 漏网之鱼` |

## 相关文档

- [开发与维护指南](DEVELOPMENT.md)
- [变更记录](CHANGELOG.md)
- [安全说明](SECURITY.md)
- [开源许可证](LICENSE)
