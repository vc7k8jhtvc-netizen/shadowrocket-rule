# 变更记录

## 2026-12-26

- 内部版本升至 `v2.8.5`：规则集固定到 `MetaCubeX/meta-rules-dat` commit，Shadowrocket 列表与 `rules/shadowrocket-manifest.json` 同步生成；每周工作流改为创建/更新待审 PR，不再直接推送 `main`，并拒绝未列入白名单的单标签 TLD 后缀。
- 中国大陆分流改由 `cn` 域名集与 `China_IP` 规则集覆盖，移除 `GEOIP,CN` 运行时兜底以消除 Shadowrocket 编译优先级与 Clash DNS 解析偏差；Clash 默认启用 HTTP/TLS/QUIC 嗅探，保留 `sniffer`/`tun`/`type:file` 依赖并改由 `👆 手动选择` 拉取规则集。
- 补齐 OpenCode（`opencode.ai` → `🤖 AI`）路由回归与变更记录，新增跨 SSOT 首命中校验、CIDR/Provider ID 校验、敏感信息扫描盲区修复、真实 Mihomo `.mrs` 校验、原子同步和离线 `MIHOMO_BIN` 验证。

## 2026-12-23

- 内部版本升至 `v2.8.4`：跟随上游基线，Clash Verge Rev 最低版本升至 `v2.6.0`（内置内核已对齐 Mihomo `v1.19.35`），Shadowrocket 基线升至 `2.2.94`。

## 2026-12-17

- 内部版本升至 `v2.8.3`：`🎬 流媒体` 新增 HBO / Max 与 Apple TV+ 规则集（Apple TV+ 规则置于 `🍎 Apple` 前避免被直连截流）；将 Supabase 相关域名（`supabase.com` / `supabase.co` / `supabase.in`）从 `🤖 AI` 移入 `💻 开发工具`。
- 内部版本升至 `v2.8.2`：新增 Shadowrocket 专属 `Siri.LLM.shadowrocket.sgmodule`，将 Siri 通用问答、写作工具、视觉智能与画图接入自选大模型；补充模块契约校验、上游脚本可达性检查与 `SirilLM/siri-llm` 仓库归档监控。

## 2026-12-13

- 内部版本升至 `v2.8.1`：将 `🎬 Netflix` 合并为 `🎬 流媒体`，统一承载 Netflix、Disney+ 与 Prime Video；新增 Disney+ / Prime Video 规则集及上海迪士尼官网直连例外。
- 内部版本升至 `v2.8.0`：外部规则源迁移至 `MetaCubeX/meta-rules-dat`，Clash 改用 `.mrs` 规则集，Shadowrocket 自动转换并每周同步；扩充中国大陆、社交媒体与 AI 分流，升级 Mihomo 基线至 `v1.19.35`，并新增上游仓库归档/停用监控。
- 内部版本升至 `v2.7.47`：新增每周上游版本巡检；调整规则管线顺序与国内 AI/字节服务直连；社交媒体默认出口改为 `🇸🇬 新加坡`，补齐 OpenAI 与 GitHub Copilot 专属规则。
- 内部版本升至 `v2.7.46`：补齐 `config.json` / `rules/*.json` SSOT 与共享校验层，强化 Clash 依赖、规则语法和边界校验；优化检查脚本并行性能，并将核心文档收敛为 4 份。

## 2026-12-12

- 内部版本升至 `v2.7.44`–`v2.7.45`：校验与同步流程统一迁移至 Node.js，新增 `config.json`、`rules/proxy-groups.json`、`rules/routing-pipeline.json` 与共享模块；抽离 Mihomo 缓存动作，CI 覆盖 Ubuntu/Windows 与 LF/CRLF 回归。
- 内部版本升至 `v2.7.43`：撤回实验性的 `📺 Apple TV` 分组，恢复 18 个策略组。

## 2026-12-01

- 内部版本升至 `v2.7.41`：新增 `🎬 Netflix` 分组（后于 `v2.8.1` 合并为 `🎬 流媒体`）。

## 2026-11-27

- 内部版本升至 `v2.7.40`：移除 `OpenAI_Voice` 与 `Custom.list` / `🧩 自定义`；将 `💻 GitHub` 更名为 `💻 开发工具` 并内联收纳开发/资料域名。

## 2026-11-24

- 内部版本升至 `v2.7.30`–`v2.7.39`：建立 AI 规则 SSOT，补全 Gemini / Vertex / OpenAI / Claude / Grok 等专属分流并清理共享 SaaS 误伤；新增 `Adult.list` / `🔞 NSFW`；强化 Clash DNS、依赖保留与空地区池失败关闭；增强凭据扫描与 AI 检查。

## 2026-11-19

- 内部版本升至 `v2.7.25`–`v2.7.29`：将 Canva、Exa、Tavily、Supabase、Hugging Face 等迁移至 `🤖 AI`；统一各业务组与兜底的地区候选。

## 2026-11-08

- 内部版本升至 `v2.7.24`：接入个人 AI 中转域名，新增 `.gitattributes` 固定 LF，并补齐语法与负例回归。

## 2026-10-06

- 内部版本升至 `v2.7.22`–`v2.7.23`：收窄 OpenAI 规则、恢复共享 SaaS 分流，Clash 依赖校验与重复节点 fail-closed；YouTube 脚本改为跟随 `Maasea/sgmodule` 的 `master`。

## 2026-09-18

- 内部版本升至 `v2.7.16`–`v2.7.21`：移除通用 Advertising 规则与广告策略组，YouTube 增强收敛为专属 MITM 并默认拦截 Shorts；Clash 保留 `dialer-proxy`、Provider、DNS `rule-set` 等依赖，取消强制覆盖 `mode`。

## 2026-09-09

- 内部版本升至 `v2.7.6`–`v2.7.15`：确立“中国大陆直连、其余未知流量默认代理”，以显式终结规则隔离 `WestData.conf`；补齐 DeepSeek / Grok 分流与 `WESTDATA_CONFIG` 本地校验。

## 2026-09-04–2026-09-08

- 内部版本 `v2.7.0`：建立 `Shadowrocket_Routing.conf` 与 Clash Verge Rev 扩展脚本的双端同步架构及自动化校验体系。

完整历史提交见 [Git 提交历史](https://github.com/vc7k8jhtvc-netizen/shadowrocket-rule/commits/main/)。
