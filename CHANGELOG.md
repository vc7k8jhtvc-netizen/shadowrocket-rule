# 变更记录

## 2026-12-13

- 内部版本升至 `v2.8.1`：
  - **合并流媒体分组为 `🎬 流媒体`**：将原 `🎬 Netflix` 重命名为 `🎬 流媒体`（默认出口仍为 `🇸🇬 新加坡`，保持 18 个策略组），统一承载 Netflix、Disney+ 与 Amazon Prime Video 分流。
  - **接入 Disney+ 与 Prime Video 规则集**：新增 MetaCubeX `geosite/disney` 与 `geosite/primevideo`（Clash 端增至 21 个规则集，Shadowrocket 端同步转换生成 20 份列表），补充 Prime Video 专属播放/分发域名（`aiv-delivery.net`、`atv-ps*.amazon.*`、`atv-ext*.amazon.com`、`avodmp4s3ww-a.akamaihd.net`），并将上海迪士尼官网 `shanghaidisneyresort.com` 前置于 `Disney` 走 `DIRECT`。
- 内部版本升至 `v2.8.0`：
  - **外部规则源迁移至 `MetaCubeX/meta-rules-dat`**：彻底移除已归档的 `blackmatrix7/ios_rule_script` 依赖。Clash 端改用原生二进制 `.mrs` 规则集（`domain` + `ipcidr` 共 18 个，搭配自维护 `Adult.list` 共 19 个）；Shadowrocket 端通过 `scripts/sync-shadowrocket-rules.js` 将上游列表确定性转换为 `DOMAIN-SET` / `RULE-SET` 存放于 `main` 分支 `rules/shadowrocket/`，并新增每周 GitHub Actions 自动同步工作流。
  - **规则清理与分流补齐**：采用 MetaCubeX `netflix` 规则集天然剔除 `us-west-2.amazonaws.com` / `onetrust.com` / `cookielaw.org` 误伤及 TikTok 开发域名误入，并将中国大陆域名库扩展至 11 万+ 条；为 `📱 社交媒体` 补充 `instagr.am`、`fbcdn.net`、`fbcdn.com`、`threads.net`、`threads.com`、`facebook.com`、`fbsbx.com` 修复 Instagram / Threads / OAuth 登录分流割裂，并内联保留 `IP-CIDR,17.0.0.0/8,🍎 Apple,no-resolve`；`🤖 AI` 新增 Microsoft Copilot（`copilot.microsoft.com` / `copilot.com` / `copilot.cloud.microsoft`）及 Cursor、Perplexity、OpenRouter、Poe、Manus 专属域名。
  - **上游监控与门禁基线升级**：在每日 `check-external-dependencies.js` 与每周 `check-upstream-updates.js` 中新增 `MetaCubeX/meta-rules-dat` 与 `Maasea/sgmodule` 的归档/停用状态检测，仓库归档时自动创建/更新固定提醒 Issue；Mihomo CI 校验基线升级至 `v1.19.35`，`check-sensitive-data.js` 改用整文件匹配优化扫描速度（`check:parallel` 耗时由约 45s 降至约 28s）。
- 内部版本升至 `v2.7.47`：
  - **上游版本巡检**：新增每周 GitHub Actions 检测 Shadowrocket、Clash Verge Rev 与 Mihomo 上游版本；发现更新或基线偏高时安全创建/更新固定 Issue（纯文本代码块隔离发布说明、幂等防重复、支持手动关闭静默），基线跟进后自动关闭，无异常时保持静默。
  - **规则管线顺序与直连修复**：将 `Apple` / `Apple_Domain` / `Microsoft` 移至海外代理分组之后、`中国大陆` 之前（解决 `Microsoft` `edgesuite.net` 劫持 `Netflix` 及公共 CDN 规则误拦问题）；调换 `Apple_Domain` / `China_Domain` 至对应 classical 规则集之前以优先前缀树匹配；补充 `snssdk.com`、`bytedapm.com` 前置直连以阻止上游 `TikTok` 规则劫持字节国内服务，并新增 `doubao.com`、`volcengine.com`、`minimaxi.com` 国内 AI 直连。
  - **策略组默认出口与 AI 规则补齐**：`📱 社交媒体` 默认出口调整为 `🇸🇬 新加坡`（避开香港地区 TikTok 限制），`🤖 AI` 候选顺序将 `🇭🇰 香港` 延后；新增 OpenAI 专属 `openai-api.arkoselabs.com` 与 GitHub Copilot（`githubcopilot.com`、`copilot-proxy.githubusercontent.com`）至 `🤖 AI`（置于 `GitHub` 规则集之前）。
- 内部版本升至 `v2.7.46`：
  - **SSOT 与共享层完善**：补齐 `rules/routing-pipeline.json` 的 `blackmatrixBase` 双端同步；新增 `proxy-groups-loader.js`（含策略组环路检测）与 `clash-sandbox.js`；复用 `conf-parser.js`、收紧 `block-sync.js` 整行标记匹配、`Logger` 支持 `DEBUG=1`。
  - **校验强化与边界加固**：`routing-pipeline-loader.js` 新增内联规则语法、provider/entry 类型、未使用 provider 及安全转义校验；`domain-format-validator.js` 拒绝裸 TLD 通配，`ai-rules-loader.js` 将 `DOMAIN-WILDCARD` 纳入遮蔽检测；`Clash_Verge_Rev_Script.js` 消解 `.` / `..` 路径并拦截数组与空字符串依赖；`check-version.js` 校验客户端版本基线。
  - **巡检、运行时与门禁提速**：`check-external-dependencies.js` 去重共用 URL 并聚合全部失败诊断，`check-sensitive-data.js` 预编译正则，`sync-version.js` 按需写入，`check-mihomo-runtime.js` 补全 `+.` 根域/子域与 `listeners` 验证及超时强杀；`run-checks.js` 与 `check-validator-regressions.js` 并发分片提速（`check:quick` 降至 1.72s，`check:parallel` 降至 14.54s），`test-unit.js` 扩充至 14 项测试。
  - **文档重构**：将原有 6 份文档精简合并为 4 份核心文档（`README.md`、`DEVELOPMENT.md`、`CHANGELOG.md`、`SECURITY.md`），移除冗余的 `EXPERIENCE.md` 与 `TROUBLESHOOTING.md` 并大幅瘦身历史变更记录。

## 2026-12-12

- 内部版本升至 `v2.7.45`：将快速/完整/并行门禁与外部依赖巡检统一迁移至 Node.js（新增 `run-checks.js`、`check-plan.js`、`sync-all.js` 与 `routing-pipeline.json`），移除 Shell 依赖；新增 `.editorconfig`、MIT `LICENSE`、Dependabot 与 PR 模板；CI 扩展至 Ubuntu/Windows 矩阵。
- 内部版本升至 `v2.7.44`：新增 `rules/proxy-groups.json`、`config.json` 与 `scripts/lib/` 共享层，抽离 `setup-mihomo` 复合动作，并实现 LF/CRLF 负例回归并发执行。
- 内部版本升至 `v2.7.43`：撤回 `v2.7.42` 的 `📺 Apple TV` 专用分组与规则集，恢复 18 个策略组与 15 个 Clash 规则集。

## 2026-12-08

- 内部版本升至 `v2.7.42`：双端临时新增 `📺 Apple TV` 分组及 blackmatrix7 `AppleTV` 规则集（已于 `v2.7.43` 撤回）。

## 2026-12-01

- 内部版本升至 `v2.7.41`：双端新增 `🎬 Netflix` 分组（独立默认 `🇸🇬 新加坡`），接入 `Netflix.list` / `Netflix_Classical.yaml`（附加 `no-resolve`）。

## 2026-11-27

- 内部版本升至 `v2.7.40`：移除 `OpenAI_Voice` 专项分流及 `Custom.list` / `🧩 自定义`；将 `💻 GitHub` 更名为 `💻 开发工具` 并内联收纳原 `Custom.list` 全部 13 条开发/资料域名。

## 2026-11-24

- 内部版本升至 `v2.7.39`：`jina.ai` 迁移至 `🤖 AI`；精简 hardening 检查改为直接从 `rules/ai-rules.json` 推导清单。
- 内部版本升至 `v2.7.38`：移除 Google 共享反滥用域名 `jnn-pa.googleapis.com` / `waa-pa.clients6.google.com`；加固 Clash 空值容忍、Windows 缓存路径碰撞隔离、`fake-ip-filter-mode: rule` 与 `ntp.dialer-proxy` 依赖保留。
- 内部版本升至 `v2.7.37`：支持 `nameserver-policy` 混合键与递归保留策略组自身 `dialer-proxy`/`empty-fallback`；移除共享认证域名 `cdn.auth0.com`；凭据扫描支持无 `.git` 回退并新增 Google API Key / JWT 检测。
- 内部版本升至 `v2.7.36`：扩充 OpenAI / Claude / Grok 专属域名，并曾短暂接入 `OpenAI_Voice.list`（已于 `v2.7.40` 移除）。
- 内部版本升至 `v2.7.35`：拆出 `Adult.list` 并新设双端 `🔞 NSFW` 分组；精简移除 Notion / Dropbox / Slack / Atlassian 等效率工具规则。
- 内部版本升至 `v2.7.34`：新增 `rules/ai-rules.json` 与 `sync-ai-rules.js` 作为双端手工 AI 规则单一数据源。
- 内部版本升至 `v2.7.33`：Clash 支持 DNS `#RULES` 标签与 `listeners`/`tunnels` 依赖保留、清理孤立 `sub-rules`；移除 `featureassets.org`，Canva `.cn` 改走 `DIRECT`，Vertex 收窄为 `DOMAIN-WILDCARD,*-aiplatform.googleapis.com`。
- 内部版本升至 `v2.7.32`：Clash 改用 `Apple_Domain.yaml` / `China_Domain.yaml`（`+.` 根域匹配）并为 `GEOIP,CN,DIRECT` 前所有古典规则集附加 `no-resolve`；空地区池静态模式亦按 `REJECT` 失败关闭。
- 内部版本升至 `v2.7.31`：补齐 Google Antigravity、Labs / Flow / Opal / Stitch / Gemini Enterprise 等专属入口至 `🤖 AI`。
- 内部版本升至 `v2.7.30`：将 Gemini / AI Studio / NotebookLM / DeepMind / Vertex / Code Assist 专属域名归入 `🤖 AI`，保留共享 Google 主机原分流。

## 2026-11-19

- 内部版本升至 `v2.7.29`：统一各业务组与兜底的 5 地区及手动选择候选。
- 内部版本升至 `v2.7.28`：整理 `Shadowrocket_Routing.conf` 注释层级。
- 内部版本升至 `v2.7.27`：Supabase 与 Hugging Face 迁移至 `🤖 AI`。
- 内部版本升至 `v2.7.26`：Exa 与 Tavily 迁移至 `🤖 AI`。
- 内部版本升至 `v2.7.25`：新增 Canva 自有域名分流至 `🤖 AI`。

## 2026-11-08

- 内部版本升至 `v2.7.24`：将个人 AI 中转 `a6api.vip` / `a6api.com` 纳入 `🤖 AI`；Clash Verge Rev `v2.5.10`（Mihomo `v1.19.33`）实机回归通过；新增 `.gitattributes` 固定 `eol=lf` 并补齐语法与负例覆盖。

## 2026-10-10

- 内部版本升至 `v2.7.23`：收窄 OpenAI 规则仅保留自有/专属域名，共享 SaaS 恢复正常分流；Clash 依赖校验与重复节点 fail-closed；扩展外部依赖巡检至 Blackmatrix 规则源。

## 2026-10-06

- 内部版本升至 `v2.7.22`：YouTube 增强脚本改为直接跟随 `Maasea/sgmodule` 的 `master` 分支；完成 Claude 与 YouTube 增强实机验证。

## 2026-09-30

- 内部版本升至 `v2.7.21`：Clash 重建分流时独立保留节点 `dialer-proxy`、Provider 下载策略及 DNS `rule-set` 依赖。

## 2026-09-23

- 内部版本升至 `v2.7.20`：移除 Clash 脚本对 `mode` 的强制赋值，遵循应用设置。

## 2026-09-18

- 内部版本升至 `v2.7.19`：新增 Claude / Anthropic 分流；YouTube 模块默认开启 `blockShorts:true`。
- 内部版本升至 `v2.7.18`：彻底移除通用 Advertising 规则、Providers 及广告策略组，YouTube 模块收敛为仅 YouTube 专属 MITM。

## 2026-09-15

- 内部版本升至 `v2.7.17`：合并 YouTube 增强与 Advertising MITM 模块（通用广告部分已于 `v2.7.18` 移除）。
- 内部版本升至 `v2.7.16`：修复 Clash `China_Domain` 语法并移除 `GEOIP,CN,DIRECT` 的 `no-resolve`。

## 2026-09-10

- 内部版本升至 `v2.7.15`：恢复个人规则为 `Custom.list`（已于 `v2.7.40` 并入 `💻 开发工具`）；支持 `WESTDATA_CONFIG` 本地校验。
- 内部版本升至 `v2.7.14`：补齐 Grok / xAI 域名。

## 2026-09-09

- 内部版本升至 `v2.7.6`–`v2.7.13`：确立“中国大陆直连、其余未知流量默认代理”语义；新增 `deepseek.com` 直连、重命名 `🐟 漏网之鱼`（含 `DIRECT` 与 `👆 手动选择`），并以 3 条显式终结规则隔离 `WestData.conf` 旧规则（实机日志验证通过）。

## 2026-09-04–2026-09-08

- 内部版本 `v2.7.0`：建立 `Shadowrocket_Routing.conf` 与 Clash Verge Rev 扩展脚本双端同步架构及自动化校验体系。

完整历史提交见 [Git 提交历史](https://github.com/vc7k8jhtvc-netizen/shadowrocket-rule/commits/main/)。
