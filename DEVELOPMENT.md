# 开发与维护指南

面向维护者与贡献者，涵盖环境命令、单一数据源（SSOT）、发布流程、维护红线与常见报错。

## 环境与常用命令

运行环境：Node.js >= 20.0.0（零第三方依赖，无需 `npm install`），支持 Windows、macOS 与 Linux。

| 命令 | 用途 | 联网 | Mihomo |
|---|---|---:|---:|
| `npm run sync` | 同步版本、AI 规则、策略组与路由管线（不含规则列表） | 否 | 否 |
| `npm run sync:rules` | 从 `MetaCubeX/meta-rules-dat` 固定提交生成 `rules/shadowrocket/*.list` 与 manifest（支持 `--validate-local` / `--check`） | 是（`--validate-local` 否） | 否 |
| `npm run check:quick` | 快速语法、同步、规则离线校验、单测与核心路由门禁（约 2s） | 否 | 否 |
| `npm run check:parallel` | 全量并行门禁（CI 同款，含敏感信息、manifest 哈希、双换行与全部 `npm test` 套件，约 28s） | 否 | 可选 |
| `npm run check` | 与 `check:parallel` 等价的串行模式 | 否 | 可选 |
| `npm test` | 单独运行全部测试套件（可按需跑 `test:unit` / `test:edge` / `test:external` / `test:upstream` / `test:rules`） | 否 | 否 |
| `npm run upstream:check` | 检测 Shadowrocket / Clash Verge Rev / Mihomo 上游版本及上游仓库归档状态 | 是 | 否 |
| `npm run meta:pin` | 解析 `MetaCubeX/meta-rules-dat` 最新 `meta` 提交并更新 `rules/routing-pipeline.json` 固定 SHA（定时工作流用于创建待审 PR） | 是 | 否 |
| `node scripts/check-external-dependencies.js` | 巡检真实上游依赖（Maasea / SirilLM / MetaCubeX `.mrs` / 仓库归档 / `Adult.list`） | 是 | 必须（`.mrs`） |

### 可选环境变量

| 变量 | 用途 |
|---|---|
| `MIHOMO_BIN` | 指定 `mihomo` 可执行文件路径；启用隔离的离线配置校验、端到端路由回归，并用于真实 `.mrs` 解码校验 |
| `WESTDATA_CONFIG` | 指定本地 `WestData.conf`，校验私人订阅节点命名与地区池非空 |
| `MIHOMO_CONFIG_OUTPUT` | 导出生成后的 Clash 配置 JSON 供调试 |
| `DEBUG=1` | 输出详细调试日志 |
| `GITHUB_TOKEN` | 手工运行上游/依赖巡检时提高 GitHub API 配额（也支持 `GH_TOKEN`） |

## 单一数据源（SSOT）与脚本架构

| 文件 | 职责与同步命令 |
|---|---|
| `config.json` | 内部版本、Mihomo 与客户端/Node 基线 → `npm run version:sync` |
| `rules/ai-rules.json` | 双端手工 AI 规则 → `npm run sync:ai` |
| `rules/proxy-groups.json` | 双端 18 个策略组与地区筛选正则 → `npm run sync:groups` |
| `rules/routing-pipeline.json` | 双端非 AI 管线、规则集来源、固定 `meta-rules-dat` commit SHA 与终结规则 → `npm run meta:pin`（更新 SHA）/ `npm run sync:routing` |
| `rules/shadowrocket/*.list` | 由固定 `MetaCubeX/meta-rules-dat` 提交转换的 22 份列表（禁止手改，拒绝未列入白名单的单标签 TLD 后缀）→ `npm run sync:rules` |
| `rules/shadowrocket-manifest.json` | 22 份列表的固定上游 SHA 与逐文件哈希清单（禁止手改）→ `npm run sync:rules` |
| `Adult.list` | 双端 `🔞 NSFW` 共用列表（仅 `DOMAIN` / `DOMAIN-SUFFIX`，不与主规则重叠，无需同步） |
| `*.sgmodule` | Shadowrocket 专属 YouTube 增强与 Siri 大模型模块（上游 `Maasea/sgmodule`、`SirilLM/siri-llm`） |
| `Shadowrocket_Routing.conf` / `Clash_Verge_Rev_Script.js` | 双端主配置（禁止手改生成区块） |

- **校验入口**：`scripts/run-checks.js` 统一执行 `scripts/lib/check-plan.js` 注册的任务；共享解析与校验模块位于 `scripts/lib/`。
- **定时同步**：`.github/workflows/sync-shadowrocket-rules.yml` 每周一约 11:15（Asia/Shanghai）解析 `meta` 最新提交、更新固定 SHA 并重建列表/manifest，验证后仅创建或更新待审 PR，不直接推送 `main`。
- **上游与依赖巡检**：每日依赖巡检与每周上游巡检（周一约 10:23 Asia/Shanghai）共同监控版本基线与 `MetaCubeX/meta-rules-dat`、`Maasea/sgmodule`、`SirilLM/siri-llm` 归档状态；`scripts/manage-upstream-update-issue.js` 仅通过固定 Issue 提醒（含 `ahead` 与归档告警、手动关闭静默、对齐后自动关闭、`--dry-run`），不自动改配置；部分来源失败仅在 Step Summary 输出诊断而不误关 Issue，发布说明以纯文本代码块封装防 `@mention`。注意 GitHub Actions 仓库连续 60 天无提交会自动暂停定时任务。
- **模块契约**：`scripts/check-youtube-module.js` 与 `scripts/check-siri-llm-module.js` 分别校验两个 `.sgmodule`。

## 修改与发布流程

1. **改规则/策略组**：编辑 `rules/*.json` → 运行对应 `npm run sync:*`（改规则集或固定提交时加跑 `npm run sync:rules`；更新上游固定提交可先跑 `npm run meta:pin`）→ `npm run check:quick`。
2. **改 Shadowrocket 模块**：编辑 `.sgmodule` → 运行对应 `check-*-module.js` 与 `npm run check:parallel`。
3. **发版或更新基线**：更新 `config.json`（`scriptVersion`、客户端版本，或成套更新 `mihomoVersion` / `mihomoChecksum` / `mihomoDownloadUrl`）→ 运行 `npm run version:sync` → 同步 `README.md` 与 `CHANGELOG.md`（升级 `scriptVersion` 时顶部须含 ``内部版本升至 `vX.Y.Z` ``）→ `npm run check:parallel`。调整 `nodeMinVersion` 时同步 `package.json` `engines.node`、`.github/workflows/check-config.yml` 与本文件。
4. **跟进上游 Issue**：运行 `npm run upstream:check` 核实；更新基线按步骤 3 处理，仓库归档则评估迁移替代源；暂不跟随可保持或手动关闭 Issue（支持 `workflow_dispatch` + `dry_run` 演练）。

## 维护红线

- **私人订阅与终结规则**：`WestData.conf` 为供应商只读输入（私有存 Google Drive，不固化 file ID、严禁入库）；`Shadowrocket_Routing.conf` 的 `[General]` 仅保留 `include = WestData.conf`，末尾固定 3 条显式终结规则（不用 `FINAL`）。
- **分组与规则约束**：禁止重新引入 `blackmatrix7/ios_rule_script`、广告黑名单、`Custom.list`、`OpenAI_Voice` 或独立 `📺 Apple TV`（Apple TV+ 归入 `🎬 流媒体` 且置于 `🍎 Apple` 前）；禁止将共享 SaaS / Google 公共主机（详见 `scripts/lib/shared-saas-checker.js`）归入 `🤖 AI`；个人 AI 中转仅限 `a6api.vip` / `a6api.com`；AI 规则禁用 `DOMAIN-KEYWORD` 与裸 TLD 通配。
- **Clash 扩展脚本**：继承订阅 DNS / hosts / IPv6，递归保留 dialer / provider / ntp / listener / tunnel / `sniffer` / `tun` 依赖且不改写 `type:file` 源路径（详见 `scripts/lib/subscription-dependency-checker.js`），校验失败不部分改写；不强制覆写 `mode`；空地区池按 `REJECT` 失败关闭；`ipcidr`/`classical` 规则集加 `no-resolve`；未提供 `sniffer` 时默认启用 HTTP/TLS/QUIC 嗅探；规则集经 `👆 手动选择` 拉取，不依赖运行时 `GEOIP,CN`。
- **Shadowrocket 规则产物**：`rules/shadowrocket/*.list` 必须由固定上游提交生成并登记到 `rules/shadowrocket-manifest.json`，禁止动态时间戳与手改；`geosite-*.list` 用 `.host` 前缀（禁用 Clash `+.host`），单标签后缀仅允许脚本白名单；`geoip-*.list` 统一用 `IP-CIDR,<cidr>,no-resolve`（含 IPv6）。
- **模块契约**：YouTube 模块 MITM 与 UDP 拒绝仅限 `*.googlevideo.com` / `youtubei.googleapis.com`，跟随 `Maasea/sgmodule/master`；Siri 大模型模块保留 4 个 `SiriLLM.*` `http-request` hook，MITM 仅限 `prod-yabuli.qianwen.com` / `oauth2-open.qianwen.com` / `yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com`，跟随 `SirilLM/siri-llm/main`。两者均禁止锁死 40 位 commit SHA、禁止含 CA 材料或 API 密钥。
- **验收标准**：以本地与 CI `npm run check:parallel` 通过为唯一验收标准，不要求设备端实机核验。

## 常见报错速查

| 报错关键词 | 原因与处理 |
|---|---|
| `out of sync` / `checksum mismatch` | 版本漂移跑 `npm run version:sync`；规则/配置漂移跑 `npm run sync`；Shadowrocket 列表或 manifest 漂移跑 `npm run sync:rules` |
| `uses Clash '+.'` / `missing ',no-resolve'` | `rules/shadowrocket/*.list` 被误改或损坏，运行 `npm run sync:rules` 重生成 |
| `unsupported AI rule syntax` / `duplicate` / `shadowed` | `rules/ai-rules.json` 仅支持 `DOMAIN` / `DOMAIN-SUFFIX` / `DOMAIN-WILDCARD` 及 `🤖 AI` / `DIRECT`，禁用裸 TLD 通配与重复/遮蔽条目 |
| `effective route for` | 前置规则或规则集在实际首命中时遮蔽了 AI/策略规则；修正 `rules/routing-pipeline.json`、规则顺序或规则集源 |
| `unsafe single-label` | 上游列表出现未列入白名单的单标签后缀（如 `.com`/`.ms`）；核对上游并更新 `scripts/sync-shadowrocket-rules.js` 白名单或拒绝该提交 |
| `version mismatch` / `version consistency` | `config.json` 与派生文件或 `README.md` / `CHANGELOG.md` 不一致；跑 `npm run version:sync` 并补齐 `CHANGELOG.md` 顶部版本段 |
| `MIHOMO_BIN is not executable` / `MIHOMO_BIN is required` | 路径不可执行时检查路径；真实 `.mrs` 巡检需设置 `MIHOMO_BIN`（CI 自动安装固定版本），日常静态门禁无需设置 |
| `computed checksum did NOT match` | Mihomo `.gz` 归档（非解压二进制）未通过 `mihomoChecksum` 校验；核对 `config.json` 或清理 Actions 缓存重试 |
| `sensitive-data` | 检测到凭据、私人链接或非空 CA 字段；移除真实凭据（测试占位符仅限 `test-only` 等白名单，扫描覆盖大文件、UTF-16 与 JSON/CA 冒号字段） |
| `GitHub API rate limit` / `HTTP 403` | 手工巡检触发未认证限流；设置 `GITHUB_TOKEN`/`GH_TOKEN` 重试（CI 自动注入） |
| `App Store lookup returned no app record` | Shadowrocket App Store Lookup 异常；检查 `scripts/check-upstream-updates.js` 的 App Store ID 与 storefront |
| `Siri LLM module` / `SiriLLM` | 模块 hook、`main` 分支路径或 MITM 范围偏离契约；修复后运行 `node scripts/check-siri-llm-module.js` |
| `upstream updates detected` / `upstream repository is archived` | 上游有更新、基线偏高或仓库归档；按 Issue 指引跟进或迁移 |
| 大量换行 diff | `.gitattributes` 强制 LF；运行 `git checkout HEAD -- .` 重新检出 |
