# 维护约定

文档职责：用户安装与分组说明见 [README](README.md)，本地开发和发布流程见 [DEVELOPMENT](DEVELOPMENT.md)，常见错误见 [TROUBLESHOOTING](TROUBLESHOOTING.md)。本文只记录维护契约、行为红线和长期实机结论，不重复入门操作。

## 架构

Shadowrocket 以 `Shadowrocket_Routing.conf` 为唯一主配置：

- `WestData.conf`：节点、General / DNS / TUN、Host、URL Rewrite、MITM 与供应商基础设置；私人文件不得提交仓库。
- `Shadowrocket_Routing.conf`：仅 Proxy Group 与 Rule，不含通用广告策略组或 Advertising 黑名单；AI 规则区块由 `rules/ai-rules.json` 同步生成。
- `rules/ai-rules.json`：双端手工 AI 分流规则（OpenAI / 个人中转 / Exa / Tavily / Jina / Supabase / Hugging Face / Gemini / Grok / Claude / Canva）的单一数据源；通过 `node scripts/sync-ai-rules.js` 回写双端标记区块，由 `scripts/run-checks.js` 按 `scripts/lib/check-plan.js` 中的任务清单强制校验同步一致性。
- `rules/proxy-groups.json`：双端 18 个策略组、候选顺序和地区节点筛选规则的单一数据源，通过 `node scripts/sync-proxy-groups.js` 生成 Shadowrocket 分组区块与 Clash 策略组和筛选器，由 `scripts/run-checks.js` 强制校验。
- `rules/routing-pipeline.json`：双端非 AI 分流管线、外部规则集来源（含 `blackmatrixBase`）和显式终结规则的单一数据源，通过 `node scripts/sync-routing-pipeline.js` 回写双端对应区块，由 `scripts/run-checks.js` 强制校验。
- `Adult.list`：两端“🔞 NSFW”分组共用的成人网站显式分流规则。
- `YouTube.Enhance.Shadowrocket.sgmodule`：仅 YouTube 增强脚本、专属规则与两个专属 MITM 主机；不包含 CA 材料及通用 Advertising MITM 范围；脚本直接跟随 `Maasea/sgmodule` 的 `master` 分支。
- Clash Verge Rev：保留订阅基础参数，通过扩展脚本重建策略组与规则，无通用广告 Providers；AI 规则区块由 `rules/ai-rules.json` 同步生成。

## 外部配置文档

- 本项目的 `.conf`、`.yaml` 配置文档保存在 Google Drive；必要时可通过 ChatGPT 的 Google Drive 插件调用，用于读取、核验、比对或维护。
- 私人订阅及其他敏感配置仍不得提交 GitHub。
- `WestData.conf` 是供应商维护的只读订阅输入；项目不得要求修改其 General、Host、URL Rewrite、MITM、节点服务器或 TLS 参数来满足仓库检查。
- 本地 WestData 检查只验证项目实际依赖的节点选择契约：存在受支持的 `[Proxy]` 节点、节点命名与筛选器兼容、香港/台湾/新加坡/日本/美国核心节点池非空；不固定供应商内部实现细节。
- `WestData.conf` 是否需要更新以订阅上游实际内容变化为准，不以文件生成时间或 Drive 修改时间单独判断；确认内容无变化时无需仅为刷新时间戳而更新。
- 私有 Drive 文件通过文件名与当前元数据定位，不在仓库文档中固化 Google Drive file ID，避免文件替换后形成失效引用。

## 修改范围

| 修改内容 | 维护要求 |
|---|---|
| 成人网站域名（NSFW） | 只修改 `Adult.list`；指向双端“🔞 NSFW”分组 |
| 开发工具与常用资料域名（GitHub / Docker / Stack Overflow / GitLab / PyPI / 维基等） | 编辑 `rules/routing-pipeline.json` 中“开发工具与常用资料”内联域名并运行 `node scripts/sync-routing-pipeline.js` 同步双端；同步确认 `check-dual-client.js` |
| 个人 AI 中转（非 OpenAI 自有域名） | 仅限归属明确的个人中转，编辑 `rules/ai-rules.json` 并运行 `node scripts/sync-ai-rules.js`；同步 `check-routing-hardening.js` 断言与 CHANGELOG，不得扩大为共享域名后缀 |
| Canva 等专项 AI 自有域名 | 编辑 `rules/ai-rules.json` 并运行 `node scripts/sync-ai-rules.js`；同步 `check-routing-hardening.js` 与 CHANGELOG，不引入共享 CDN 或第三方统计域 |
| Gemini / Google AI 专属域名 | 编辑 `rules/ai-rules.json` 并运行 `node scripts/sync-ai-rules.js`；覆盖 Gemini、AI Studio、Gemini Notebook、Generative Language、Vertex、Code Assist、Antigravity、Labs / Flow / Opal / Stitch 与 Gemini Enterprise 的专属入口，保留 `accounts.google.com`、`www.googleapis.com`、`apis.google.com`、`jnn-pa.googleapis.com`、`waa-pa.clients6.google.com` 等共享 Google 主机原分流；同步 hardening 与 CHANGELOG |
| Exa / Tavily / Jina 等 AI 搜索与解析服务 | 在 `rules/ai-rules.json` 中显式归入 `🤖 AI` 并同步双端；同步 hardening 断言与 CHANGELOG |
| Supabase / Hugging Face | 按用户偏好在 `rules/ai-rules.json` 中固定 `🤖 AI` 并同步双端；同步 hardening 断言与 CHANGELOG |
| 未分类流量 | 不维护域名清单；由 🐟 漏网之鱼最终接管 |
| 国内明确应直连服务 | 若中国规则未覆盖且实机落入漏网之鱼，增加最小必要官方域名直连例外 |
| 专项规则、策略组、节点筛选或规则顺序 | 同步修改并检查 Shadowrocket Routing 与 Clash |
| 通用广告拦截 | 自 v2.7.18 移除；不得重新引入 Advertising 规则、策略组或第三方广告 MITM 主机；仅保留 YouTube 专项增强 |
| Shadowrocket 基础网络参数 | Routing 不复制，由被包含的 WestData.conf 负责 |

## 必须保留的行为

- Routing 的 `[General]` 只能保留 `include = WestData.conf`。
- DeepSeek 官方 `deepseek.com` 固定 DIRECT。
- “💻 开发工具”与“🔞 NSFW”均默认“🚀 默认代理”，候选为默认代理、香港、台湾、新加坡、日本、美国与“👆 手动选择”；`Adult.list` 位于 Google 后、中国规则前；`Custom.list` 与“🧩 自定义”已于 v2.7.40 移除，不得静默重新引入。
- “🎬 Netflix”位于“▶️ YouTube”之后，独立默认“🇸🇬 新加坡”，候选为新加坡、香港、台湾、日本、美国、“🚀 默认代理”与“👆 手动选择”；Shadowrocket 使用 blackmatrix7 `Netflix.list`，Clash 使用含 IP 段的 `Netflix_Classical.yaml` 并附加 `no-resolve`，规则位于 YouTube 后、Google 前。
- “📺 Apple TV”专项分组及 AppleTV 规则集已于 v2.7.43 移除，不得重新引入；相关域名按后续 `🍎 Apple` / 兜底规则处理。
- “🐟 漏网之鱼”默认“🚀 默认代理”，保留 DIRECT 与“👆 手动选择”。
- 分流顺序：LAN → DeepSeek → AI → Apple/Microsoft/开发工具（GitHub + 13 条内联域名）/Telegram 等专项 → 社交媒体/YouTube/Netflix/Google → Adult（NSFW）→ China/China_Domain/GEOIP → 漏网之鱼。
- Gemini / Google AI 专属入口固定“🤖 AI”并位于 Google 规则集之前；共享 Google 主机不得仅为 Gemini 被全局接管。
- Shadowrocket 不使用 FINAL；末尾固定为 DOMAIN-WILDCARD、IPv4 和 IPv6 三条显式终结规则；Clash 最终使用 MATCH。
- 代理分组显示顺序：总控 → 业务（含开发工具、Netflix 与 NSFW）→ 漏网之鱼 → 地区节点池，不得出现“🛑 广告拦截”、“🧩 自定义”或旧名“💻 GitHub”。
- 两端节点筛选使用相同、区分大小写的 WestData 命名规则。
- 所有业务组及“🐟 漏网之鱼”均须包含香港、台湾、新加坡、日本、美国五个地区选项与“👆 手动选择”；新增地区组时同步两端、候选断言和文档，首个默认出口不得改变。
- Clash 保留订阅 DNS/hosts/IPv6/节点入口；Apple / 中国域名 Provider 统一使用上游 Clash 专用 `Apple_Domain.yaml` / `China_Domain.yaml`（`+.` 语法，避免根域名漏匹配）；Netflix Provider 使用上游 `Netflix_Classical.yaml`（含域名与 IP 段，与小火箭 `Netflix.list` 语义对齐）；`GEOIP,CN,DIRECT` 之前的所有古典规则集统一使用 `no-resolve` 避免提前 DNS 解析，`GEOIP,CN,DIRECT` 本身不使用 `no-resolve`。
- Clash 空地区节点池无论来自静态 `proxies` 还是 `proxy-providers`，一律以 `REJECT` 失败关闭，不得静默回退至“👆 手动选择”导致跨区误路由。
- Clash 额外保留节点 `dialer-proxy`、被保留策略组自身的 `dialer-proxy` / `empty-fallback`、Provider 下载策略、`ntp.dialer-proxy`、`listeners` / `tunnels` 出口策略、DNS 服务器 `#策略组` 标签以及 DNS `rule-set:` 引用（含 `geosite:...,rule-set:...`、`rule-set:...,domain` 等混合 `nameserver-policy` 键及 `fake-ip-filter-mode: rule` 下的 `RULE-SET,<名称>,fake-ip|real-ip`）所需的订阅依赖，Mihomo 保留的 DNS `#RULES` 标签原样透传（DNS `#网卡名` 在静态阶段无法与拼错的策略名区分，按 fail-closed 拒绝）；依赖组追加在业务/地区组之后，依赖组与规则集采用独立名称及非冲突缓存 `path`（含 Windows 反斜杠与大小写规范化）并同步更新引用，避免覆盖业务配置。孤立 `sub-rules` 随规则重建一并移除（若 `listeners` 引用了 `sub-rules` 则直接拒绝）；检查依赖失败时不得部分改写订阅。
- Clash 必须拒绝无效节点/策略组对象（含非数组 `proxies`）、重复节点名、节点名与项目策略组冲突、缺失策略引用及缺失 proxy-provider；这些异常不得延迟到 Mihomo 加载阶段才暴露。
- OpenAI 官方允许列表中的共享 WorkOS / Intercom / Stripe / Cloudflare / Apple / Datadog 主机以及 Statsig 共享 CDN `featureassets.org` 不得被全局强制归入 AI；仅自有或实例专属主机使用手工 AI 规则。个人 AI 中转 `a6api.vip` / `a6api.com` 是显式声明的例外，由 hardening 断言锁定，不得再扩大范围。
- OpenAI / ChatGPT Voice 专项分流（`OpenAI_Voice.list` 与 `chatgpt.livekit.cloud` / `host.livekit.cloud` / `turn.livekit.cloud`）已于 v2.7.40 移除，不再维护且不得静默重新引入。
- Exa、Tavily、Jina 固定使用双端 `DOMAIN-SUFFIX,exa.ai,🤖 AI`、`DOMAIN-SUFFIX,tavily.com,🤖 AI` 与 `DOMAIN-SUFFIX,jina.ai,🤖 AI`，顺序位于 Apple 之前。
- Supabase 的 `supabase.com` / `supabase.co` / `supabase.in` 与 Hugging Face 的 `huggingface.co` / `hf.co` / `hf.space` 固定使用双端 `🤖 AI`，顺序位于 Apple 之前。
- Canva 可画中国大陆域名（`canva.cn`、`canva-apps.cn`、`canva-code.cn`、`my.canvasite.cn`）保持双端 `DIRECT`，其余 Canva 自有域名（`canva.com`、`canva.ai`、`canva.app`、`canva.dev`、`canva.me`、`canva.site`、`canva.link`、`canva.run`、`canva-apps.com`、`canva-hosted-embed.com`、`canvacode.com`、`canvastatus.com`）保持双端“🤖 AI”，整体顺序位于 Claude 后、Apple 前；不得扩展至共享 CDN，用户绑定的自定义域名无法仅按后缀自动识别。
- YouTube 专属 UDP 拒绝规则仅匹配 googlevideo.com / youtubei.googleapis.com，MITM 主机仅为 `*.googlevideo.com`、`youtubei.googleapis.com`。
- YouTube `youtube.response.js` / `youtube.request.js` 必须直接引用 `Maasea/sgmodule/master`，不得重新锁定 commit SHA；这样上游更新可自动生效，无需人工同步版本。

## 检查与发布

```bash
npm run check
```

安装了 Mihomo 二进制时，可传入路径额外执行运行时验证。

```bash
MIHOMO_BIN=/path/to/mihomo npm run check
```

需要本地订阅检查时：

```bash
WESTDATA_CONFIG=/path/to/WestData.conf npm run check
```

PowerShell 示例：

```powershell
$env:MIHOMO_BIN = "C:\path\to\mihomo.exe"
$env:WESTDATA_CONFIG = "C:\private\WestData.conf"
npm run check
```

检查覆盖：Routing 仅包含 include/Proxy Group/Rule；`rules/ai-rules.json`、`rules/proxy-groups.json` 与 `rules/routing-pipeline.json` 单一数据源语法、防冲突及双端同步（`check-routing-hardening.js` 与 `ai-routing-checker.js` 直接从数据源推导规则清单，同时独立强制安全红线、顺序与代表性正负匹配样本）；`Adult.list` 严格域名语法、内部去重、与主规则防重和双端引用；共享 CDN `cdn.auth0.com` 不得被全局捕获至 AI；无旧 Global、Advertising、Custom 与 OpenAI Voice 运行时配置回归；DeepSeek/OpenAI/Gemini/Grok/Claude/Canva/Exa/Tavily/Jina/Supabase/Hugging Face 及全部非 AI 规则序列（含“💻 开发工具”13 条内联域名与“🎬 Netflix”）双端一致；兜底完整；组名称、默认出口及顺序；YouTube 专属 MITM 最小范围、`master` 上游脚本路径及参数；当前树及未忽略未跟踪文件的敏感信息（支持无 `.git` 回退）；Routing / Clash 脚本 / README / CHANGELOG 版本一致；Clash 域名 Provider（`Apple_Domain.yaml` / `China_Domain.yaml`）、Netflix 古典 Provider（`Netflix_Classical.yaml`）、古典规则集（含 `Netflix` 与 `Adult`）`no-resolve` 与 `GEOIP` 语义、YAML 空值容忍及 Windows 缓存路径碰撞隔离；以及离线外部依赖回归测试。CI 另用 Mihomo 核心验证合成配置、本地文本规则集加载、真实规则匹配（含 `DOMAIN-WILDCARD`、`Netflix`、`fake-ip-filter-mode: rule` 与 `ntp.dialer-proxy`）、全链路 `GEOIP` 前无提前 DNS 查询及空节点组安全性。静态/CI 通过并不等于真实设备播放或误杀复测完成。

项目门禁不依赖 Bash；快速、完整、并行和外部依赖回归均由 Node.js 统一编排。

本地门禁同时覆盖语法与换行：`node --check` 遍历根目录主脚本与 `scripts/` 下全部 JS 文件（含仅由 CI 执行的 `check-mihomo-runtime.js`），以文件遍历代替逐项列举，避免新增校验器被遗漏；外部依赖巡检器由 Node.js 离线负例覆盖；负例回归在 LF 与 CRLF 两种换行下各跑一遍，注入未生效即判定失败。仓库用 `.gitattributes` 固定 `eol=lf`，避免 Windows / macOS 检出产生假阴性。`check-mihomo-runtime.js` 依赖 CI 下载并校验的 Mihomo 二进制，默认本地门禁只做语法检查。设置 MIHOMO_BIN 后，会生成测试配置并运行 Mihomo 核心验证和端到端路由回归。

修改内部版本时只编辑 `config.json` 的 `scriptVersion`，运行 `npm run version:sync` 同步 `package.json`、Routing / Clash 头部、Clash 运行常量和 README，再补充当前 CHANGELOG 版本段；`check-version.js` 与 `sync-version.js --check` 共同强制所有派生位置一致。

回归还覆盖订阅依赖的名称冲突、传递引用、`listeners` / `tunnels` 出口引用、孤立 `sub-rules` 清理、YAML 空值 `null` 容忍、非数组 `proxies` 拒绝、DNS `#策略组` 与 `#RULES` 标签、混合 `nameserver-policy` 键、Windows 大小写/反斜杠缓存路径隔离与 `fake-ip-filter` 引用，以及 Vertex 区域规则锚定（拒绝 `DOMAIN-KEYWORD`）与共享 Google 主机排除；Mihomo 验证依赖配置转换前后及本地文本规则集均可加载并准确命中目标策略组。敏感信息白名单仅豁免匹配到的占位值，且空 CA 字段不跳过同行扫描；YouTube response/init 缺失 argument 时拒绝通过；YouTube 脚本若重新固定到 40 位 commit SHA 也必须被拒绝。

负例回归的 fixtures 由 `git ls-files -z --cached --others --exclude-standard` 动态生成，涵盖仓库跟踪文件及未忽略的新文件，避免新增校验器被手写清单遗漏；LF 与 CRLF 两种换行下均对全部 JS 校验器执行 `node --check`；纯 Node.js 门禁在 LF 与 CRLF 两种检出一致运行；仓库仍以 `.gitattributes` 固定 `eol=lf`，避免未来引入的脚本或文本夹具产生平台差异。`check-routing-hardening.js` 有独立漂移与注释绕过负例；`check-mihomo-runtime.js`（依赖 CI 下载并校验的 Mihomo 二进制）与 `run-checks.js`（在本套件内执行会递归）不实际运行，改以源码级断言锁定关键运行时断言、任务注册表和 M4 的遍历式语法门禁，防止被静默削弱。该源码级断言不能替代 CI 的实际运行时回归。

GitHub Actions 的 `Check external dependencies` 每日独立运行在线巡检：实际下载当前模块引用的 Maasea `master` YouTube 脚本，并检查 Shadowrocket / Clash 当前引用的 Blackmatrix 规则源可达性与基础结构（含 Clash 域名规则集 `+.` 语法校验）；PR 与 `main` 推送仅运行离线 mock 回归，避免临时网络故障阻塞正常提交。该巡检不能替代真实客户端行为验证。

## 2026-11-08 实机验证结论

- `v2.7.24` 的规则调整（个人 AI 中转正式化）与校验器修复已通过全部静态回归、LF/CRLF 双换行负例回归及 Mihomo `v1.19.33` 加载验证。
- 设备端回归已于 2026-11-08 在 Clash Verge Rev `v2.5.10` 上完成并通过，覆盖 `v2.7.23` 与 `v2.7.24` 的累计改动；`a6api.vip` / `a6api.com` 按预期进入“🤖 AI”。
- 客户端版本基线由 `v2.5.8` 刷新为 `v2.5.10`；`v2.5.8` 保留为 `v2.7.22` 及此前配置的历史基线。
- 环境核对（Windows，系统代理模式）：内置 Mihomo `v1.19.33`，与 CI 基线一致；`enable_dns_settings: false`，`preserveDns()` 保留的订阅 DNS 实际生效；`mode: rule`；`tun.enable: false`、`tun.stack: gvisor` 为订阅原值，扩展脚本未改写。
- 上游版本核对（同日）：Clash Verge Rev 最新正式版为 `v2.5.10`（2026-11-03）；Shadowrocket 最新版为 `2.2.93`（2026-10-29），未改变本项目依赖的规则语义、策略组、模块格式或 `include` 行为，因此本轮不修改配置，内部版本保持 `v2.7.24`。
- 未纳入本次复测：Shadowrocket `2.2.93` 的通配 MITM 路径（`*.googlevideo.com` / `youtubei.googleapis.com`）仍建议在实际播放场景中观察，本次结论不覆盖该项。

## 2026-10-10 实机验证结论

- Clash Verge Rev `v2.5.8` 正式版已完成客户端版本验证；该实机结果对应 `v2.7.22` 及此前配置。
- `v2.7.23` 的新路由和 fail-closed 改动已通过静态回归与 Mihomo `v1.19.32` 加载验证，但尚未完成新的设备端回归；在实机复测完成前不得把 `v2.7.23` 标记为实机验证通过。（该验证欠账已于 2026-11-08 随 Clash Verge Rev `v2.5.10` 回归关闭，见上方结论。）
- `v2.5.7` 保留为此前已验证历史客户端基线。

## 2026-10-06 实机验证结论

- `WestData.conf` 已核对，上游实际内容没有变化，因此无需仅因文件时间较旧而更新。
- 当时扩展脚本已在 Clash Verge Rev `v2.5.7` 正式版测试，运行正常。
- Claude / Anthropic 分流已完成设备端验证；网页、应用、API 与 Artifacts 路径结果正常。
- YouTube 专项增强及 Shorts 屏蔽行为已完成设备端验证，结果正常；该结论对应当时上游脚本版本。自 v2.7.22 起 YouTube 脚本自动跟随 `master`，上游行为发生变化时再重新验证。
- 以上结论仅适用于当时配置基线；后续相关规则、上游脚本或客户端行为变化时再重新验证。

## v2.7.18 修正

- 删除 Shadowrocket / Clash 通用 Advertising 规则、Providers 和广告策略组。
- YouTube 模块移除第三方 Advertising MITM 主机，仅保留两个 YouTube 主机及原脚本/UDP 回退规则。
- 同步维护测试与文档；不修改 WestData.conf / Custom.list。

## v2.7.9 实机验证结论

此前已通过 Shadowrocket 日志验证，当前 Routing 的显式终结规则能够隔离 WestData 的旧规则。v2.7.15 恢复 Custom 后，该列表域名应优先命中“🧩 自定义”。当前基线的后续设备验证状态见上方记录。

普通维护可直接更新 main；较大改动按需使用分支/PR。
