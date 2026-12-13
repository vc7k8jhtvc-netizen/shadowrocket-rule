# Shadowrocket / Clash Verge Rev 分流配置

适用于 WestData 订阅的个人分流配置。Shadowrocket 与 Clash 保持一致的业务分组及“中国大陆直连、其余未知流量默认代理”语义，不含通用 Advertising 黑名单或广告策略组；内部版本为 `v2.7.46`。

## Shadowrocket 快速配置

1. 保留原始 `WestData.conf`（仅在订阅上游实际内容变化时更新）。
2. [下载 Shadowrocket_Routing.conf](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Shadowrocket_Routing.conf) 并设为当前配置。
3. 确认 `[General]` 中的 `include = WestData.conf` 有效（末尾 3 条显式终结规则自动隔离原订阅旧规则）；若本地文件名不同，在配置详情的“通用 → 包含配置”中手动选择原订阅。

- **可选 YouTube 增强**：[下载 YouTube.Enhance.Shadowrocket.sgmodule](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/YouTube.Enhance.Shadowrocket.sgmodule)，提供 YouTube / YouTube Music 去广告、画中画、后台播放与默认屏蔽 Shorts 入口；脚本路径自动跟随 Maasea `master` 分支，MITM 仅限 `*.googlevideo.com` 与 `youtubei.googleapis.com`（不含 CA 证书材料）。
- **客户端基线**：Shadowrocket 客户端：上游最新版为 `2.2.93`（支持 `DOMAIN-WILDCARD`、`policy-regex-filter` 与 `include`）。

## Clash Verge Rev 快速配置

1. [下载 Clash_Verge_Rev_Script.js](https://raw.githubusercontent.com/vc7k8jhtvc-netizen/shadowrocket-rule/main/Clash_Verge_Rev_Script.js) 并设为订阅扩展脚本。
2. 在客户端设置中将运行模式选为「规则」，并关闭应用层「DNS 覆写」以继承订阅 DNS / hosts / IPv6 与必要依赖。
3. 空地区节点池按 `REJECT` 失败关闭，避免跨区静默回退；全部 15 个外部规则集经 `🚀 默认代理` 拉取（若 `🇭🇰 香港` 空池触发 `REJECT`，先将 `🚀 默认代理` 切换至其他有节点的地区再刷新规则集）。

- **客户端基线**：Clash Verge Rev `v2.5.10` 正式版（内置 Mihomo `v1.19.33`，与 CI 基线一致；Windows 覆盖安装前先完全退出客户端）。

## 业务分组与默认出口

| 策略组 | 默认出口 | 覆盖范围与说明 |
|---|---|---|
| 🚀 默认代理 | 🇭🇰 香港 | 核心选择器，可选五个地区及 `👆 手动选择` |
| 🤖 AI | 🇸🇬 新加坡 | OpenAI、Gemini / Antigravity、Claude、Grok、Canva 国际版、Exa / Tavily / Jina、Supabase、Hugging Face 及个人中转（详见 [rules/ai-rules.json](rules/ai-rules.json)）；共享 SaaS/Google 主机保持原分流 |
| 🎬 Netflix | 🇸🇬 新加坡 | 上游 Netflix 规则集（Clash 使用含 IP 段的 `Netflix_Classical.yaml`） |
| 🍎 Apple / 🪟 Microsoft | DIRECT | 上游 Apple（含 `Apple_Domain` `+.` 根域匹配）与 Microsoft 规则集 |
| 🔎 Google | 🚀 默认代理 | 非 AI 的 Google 服务 |
| 💻 开发工具 | 🚀 默认代理 | 上游 GitHub 规则集 + Docker / PyPI / GitLab / Stack Overflow / Wikipedia 等（详见 [rules/routing-pipeline.json](rules/routing-pipeline.json)） |
| 📱 社交媒体 | 🚀 默认代理 | X (Twitter) / Instagram / TikTok（字节跳动国内域名 `bytedance.com` / `bytedance.net` 置于前序 `DIRECT`） |
| ▶️ YouTube / ✈️ Telegram | 🚀 默认代理 | 上游 YouTube 与 Telegram 规则集 |
| 🔞 NSFW | 🚀 默认代理 | 个人维护的成人站点清单 [Adult.list](Adult.list)（仓库公开，仅代表个人偏好） |
| 🐟 漏网之鱼 | 🚀 默认代理 | 未命中域名与 IP 的最终兜底（可切换 `DIRECT` / 各地区 / `👆 手动选择`） |
| 🇭🇰 香港 / 🏝️ 台湾 / 🇸🇬 新加坡 / 🇯🇵 日本 / 🇺🇸 美国 | 地区节点 | 按 `地区 \| 节点` 区分大小写匹配，另有 `👆 手动选择` 聚合全部合规节点 |

> **直连例外**：`Lan`、`deepseek.com`、Canva 可画中国大陆域名（`canva.cn` 等）、`bytedance.com` / `bytedance.net` 及中国大陆规则（`China` / `China_Domain` / `GEOIP,CN`）均走 `DIRECT`。

## 连接日志核验

| 样本 | 预期出口 |
|---|---|
| `deepseek.com`、`bytedance.com`、`canva.cn`、`bilibili.com` | `DIRECT` |
| `chatgpt.com`、`gemini.google.com`、`antigravity.google`、`claude.ai`、`grok.com`、`canva.com`、`exa.ai`、`jina.ai`、`supabase.com`、`huggingface.co` | `🤖 AI` |
| `youtube.com` | `▶️ YouTube` |
| `netflix.com`、`nflxvideo.net`、`fast.com` | `🎬 Netflix` |
| `github.com`、`docker.io`、`pypi.org`、`gitlab.com`、`wikipedia.org` | `💻 开发工具` |
| `jable.tv`、`missav.ws`、`asmr.one` | `🔞 NSFW` |
| `steampowered.com`、其他未匹配域名 | `🐟 漏网之鱼` |

### 待实机核验清单（v2.7.25–v2.7.46）

以下改动均已通过静态校验、双端一致性与 Mihomo 回归，待下次更新客户端配置时一次性完成设备端连接日志复测（`v2.7.44–v2.7.46` 仅涉及数据源与校验加固，未改变分流策略语义）：

| 版本范围 | 待核验项 | 目标客户端 |
|---|---|---|
| v2.7.25–v2.7.31 / v2.7.33 | Canva（`.cn` 直连 / 国际走 AI）、Exa / Tavily / Supabase / Hugging Face、Gemini / Antigravity 与 `*-aiplatform.googleapis.com` 命中 `🤖 AI` | Shadowrocket + Clash |
| v2.7.32–v2.7.33 | Clash `apple.com` / `bilibili.com` 根域名命中（`+.` 语法）与 `GEOIP` 前零提前 DNS 解析 | Clash Verge Rev |
| v2.7.35–v2.7.40 | `Adult.list` 命中 `🔞 NSFW`；Claude/Grok 扩展与 `jina.ai` 生效；`💻 开发工具` 13 条内联域名命中；移除 `Custom.list`、OpenAI Voice 与 `jnn-pa`/`waa-pa` 后正常 | Shadowrocket + Clash |
| v2.7.41–v2.7.43 | `netflix.com` / `nflxvideo.net` / `fast.com` 命中 `🎬 Netflix`（默认 `🇸🇬 新加坡`）；撤回 `📺 Apple TV` 后回落至 `🍎 Apple` / 兜底 | Shadowrocket + Clash |

## 相关文档

- [开发与维护指南](DEVELOPMENT.md)
- [变更记录](CHANGELOG.md)
- [安全说明](SECURITY.md)
- [开源许可证](LICENSE)
