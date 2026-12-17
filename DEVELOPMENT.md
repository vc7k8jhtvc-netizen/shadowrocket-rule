# 开发与维护指南

本文档面向项目维护者与贡献者，涵盖本地环境、单一数据源（SSOT）、修改与发布流程、行为红线以及常见报错排查。

## 环境与常用命令

- **运行环境**：Node.js >= 20.0.0（零第三方依赖，无需 `npm install`），支持 Windows PowerShell、macOS 与 Linux。

| 命令 | 用途 | 需要网络 | 需要 Mihomo |
|---|---|---:|---:|
| `npm run sync` | 同步版本元数据、AI 规则、策略组与路由管线 | 否 | 否 |
| `npm run sync:rules` | 从 `MetaCubeX/meta-rules-dat` 下载并转换 `rules/shadowrocket/*.list`（支持 `--validate-local` 离线校验与 `--check` 漂移检测） | 是（`--validate-local` 否） | 否 |
| `npm run check:quick` | 并发语法检查、同步校验、`rules/shadowrocket/*.list` 离线格式校验、单元测试与核心路由门禁（约 2s） | 否 | 否 |
| `npm run check:parallel` | 全量静态、敏感信息、外部依赖/上游检测/规则转换离线回归、LF/CRLF 双换行回归（约 28s；CI 同款门禁，已覆盖 `npm test` 全部测试项） | 否 | 可选 |
| `npm run check` | 与 `check:parallel` 相同的串行执行模式 | 否 | 可选 |
| `npm test` | 单独运行全部测试套件，便于定位失败（测试项已包含在 `check:parallel` 中） | 否 | 否 |
| `npm run test:external` | 仅运行外部依赖巡检器离线回归 | 否 | 否 |
| `npm run test:upstream` | 仅运行上游版本检测器与 Issue 管理离线回归 | 否 | 否 |
| `npm run test:rules` | 仅运行 Shadowrocket 规则转换器与离线校验器回归 | 否 | 否 |
| `npm run upstream:check` | 手工检测 Shadowrocket、Clash Verge Rev、Mihomo 上游版本及上游仓库归档状态 | 是 | 否 |
| `node scripts/check-external-dependencies.js` | 手工巡检真实上游（Maasea / SirilLM / MetaCubeX `.mrs` / 仓库归档状态 / 自维护列表） | 是 | 否 |

### 可选环境变量

```powershell
# Windows PowerShell
$env:MIHOMO_BIN = "C:\path\to\mihomo.exe"          # 启用 Mihomo 内核加载与端到端路由回归
$env:WESTDATA_CONFIG = "C:\private\WestData.conf" # 校验本地私人订阅契约
$env:MIHOMO_CONFIG_OUTPUT = "$env:TEMP\clash.json" # 导出生成后的 Clash 配置便于调试
$env:DEBUG = "1"                                   # 启用 Logger 详细调试日志
$env:GITHUB_TOKEN = "github_pat_xxx"          # 手工运行上游检测时提高 GitHub Releases/Repos API 配额
```

```bash
# bash / zsh
MIHOMO_BIN=/path/to/mihomo WESTDATA_CONFIG=/path/to/WestData.conf DEBUG=1 npm run check:parallel
GITHUB_TOKEN=github_pat_xxx npm run upstream:check
```

## 文件职责与单一数据源（SSOT）

| 文件 | 职责与同步命令 |
|---|---|
| `config.json` | 内部版本、Mihomo 基线与客户端最低版本唯一数据源 → `npm run version:sync` |
| `rules/ai-rules.json` | 双端手工 AI 分流规则 → `npm run sync:ai` |
| `rules/proxy-groups.json` | 双端 18 个策略组、候选顺序与节点筛选正则 → `npm run sync:groups` |
| `rules/routing-pipeline.json` | 双端非 AI 分流管线、规则集来源（含 `metaRulesBase`、`selfRawBase` 与 `shadowrocketRulesDir`）与终结规则 → `npm run sync:routing` |
| `rules/shadowrocket/*.list` | 由 `MetaCubeX/meta-rules-dat` 转换生成的 22 份 Shadowrocket `DOMAIN-SET` / `RULE-SET` 文件（禁止手工编辑） → `npm run sync:rules` |
| `Adult.list` | 双端 `🔞 NSFW` 共用成人站点清单（严格 `DOMAIN` / `DOMAIN-SUFFIX` 语法，不可与主规则重叠；修改内容无需生成同步） |
| `YouTube.Enhance.Shadowrocket.sgmodule` | Shadowrocket 专属 YouTube 增强模块 |
| `Siri.LLM.shadowrocket.sgmodule` | Shadowrocket 专属 Siri 大模型模块（上游 `SirilLM/siri-llm`） |
| `Shadowrocket_Routing.conf` / `Clash_Verge_Rev_Script.js` | 由上述数据源同步生成的双端配置（禁止直接手改生成区块） |

`scripts/run-checks.js` 是本地与 CI 门禁的统一入口，任务清单由 `scripts/lib/check-plan.js` 集中注册；`scripts/lib/` 提供了 `project-config`、`proxy-groups-loader`、`ai-rules-loader`、`routing-pipeline-loader`、`clash-sandbox`、`block-sync`、`conf-parser`、`domain-format-validator`、`ai-routing-checker`、`shared-saas-checker`、`subscription-dependency-checker` 与 `logger` 等共享模块。`scripts/sync-shadowrocket-rules.js` 负责从 `MetaCubeX/meta-rules-dat` 确定性转换并离线校验 `rules/shadowrocket/*.list`（`.github/workflows/sync-shadowrocket-rules.yml` 每周一约 11:15 Asia/Shanghai 自动同步变更并提交）。上游版本与仓库健康巡检由 `scripts/check-upstream-updates.js` 读取 `config.json` 基线并检测 `MetaCubeX/meta-rules-dat`、`Maasea/sgmodule` 与 `SirilLM/siri-llm` 归档状态；`scripts/check-youtube-module.js` 与 `scripts/check-siri-llm-module.js` 分别校验两个 Shadowrocket 模块契约；`scripts/manage-upstream-update-issue.js` 负责受信任固定 Issue 的创建、更新与自动关闭（含 `ahead` 基线告警、仓库归档告警、手动关闭去重与 `--dry-run`）；全部脚本均不使用第三方依赖。

## 修改与发布流程

1. **修改 AI 规则**：编辑 `rules/ai-rules.json`，运行 `npm run sync:ai && npm run check:quick`。规则段格式示例：
   ```json
   {
     "id": "custom-ai",
     "title": "My Custom AI",
     "rules": [
       "DOMAIN,my-ai.example.com,🤖 AI",
       "DOMAIN-SUFFIX,custom-ai-domain.com,🤖 AI"
     ]
   }
   ```
2. **修改策略组**：编辑 `rules/proxy-groups.json`，运行 `npm run sync:groups && npm run check:quick`。
3. **修改非 AI 规则或上游规则集**：编辑 `rules/routing-pipeline.json`，运行 `npm run sync:routing`；若增删 `metacubex-geosite` / `metacubex-geoip` 规则集，同时运行 `npm run sync:rules` 同步 `rules/shadowrocket/*.list`，再运行 `npm run check:quick`。
4. **发布新版本或更新 Mihomo 基线**：修改 `config.json`（升级 `scriptVersion`，或成套更新 `mihomoVersion` / `mihomoChecksum` / `mihomoDownloadUrl`），运行 `npm run version:sync`；按影响同步 `README.md` 的版本与 Mihomo 基线，并在 `CHANGELOG.md` 顶部补充版本段（升级 `scriptVersion` 时必需，含 ``内部版本升至 `vX.Y.Z` ``），最后运行 `npm run check:parallel`。若调整 `nodeMinVersion`，同时更新 `package.json` 的 `engines.node`、`.github/workflows/check-config.yml` 与本文件。
5. **修改 Shadowrocket 模块**：编辑对应 `.sgmodule` 后运行 `node scripts/check-youtube-module.js` 或 `node scripts/check-siri-llm-module.js`，并按影响同步 `README.md` 与维护红线；若上游仓库或脚本路径变化，运行 `npm run check:parallel` 验证。
6. **跟进上游客户端基线或处理上游归档**：运行 `npm run upstream:check`；确认客户端更新后，更新 `config.json` 中对应版本基线与 Mihomo 元数据，同步 `README.md`、`CHANGELOG.md` 并运行 `npm run version:sync`；若受监控上游仓库已归档，则评估迁移替代源。自动化检测只创建/更新 Issue，不自动改配置；若暂不跟随可保持 Issue 开启或手动关闭以静默当前状态组合，待下次定时巡检或手动触发 `workflow_dispatch`（支持 `dry_run` 演练）时自动收口。

## 维护红线

- **私人订阅与外部配置**：`WestData.conf` 为供应商维护的只读输入（私有配置存 Google Drive，不在仓库固化 file ID，严禁提交 GitHub）；本地校验仅检查 `[Proxy]` 命名与 5 个地区节点池非空。`Shadowrocket_Routing.conf` 的 `[General]` 仅保留 `include = WestData.conf`，末尾固定 3 条显式终结规则（不使用 `FINAL`）。
- **策略与规则红线**：不得重新引入已归档的 `blackmatrix7/ios_rule_script`、通用 Advertising 黑名单、`Custom.list`、`OpenAI_Voice` 或独立的 `📺 Apple TV` 策略组（Apple TV+ 统一归入 `🎬 流媒体` 并置于 `🍎 Apple` 前）；不得将共享 SaaS / Google 公共主机（WorkOS、Intercom、Stripe、Cloudflare、Auth0、Statsig、`www.googleapis.com`、`accounts.google.com`、`jnn-pa.googleapis.com`、`waa-pa.clients6.google.com` 等）全局归入 `🤖 AI`；个人 AI 中转仅限 `a6api.vip` / `a6api.com`；AI 规则禁止使用 `DOMAIN-KEYWORD` 与裸 TLD 通配（如 `*.com`）。
- **Clash 扩展脚本契约**：继承订阅 DNS / hosts / IPv6，递归保留被引用依赖（`dialer-proxy`、`empty-fallback`、Provider、`ntp`、`listeners`、`tunnels`、DNS `#策略组` / `#RULES` / `rule-set:`），校验失败不部分改写输入；不强制改写应用层 `mode`；空地区节点池按 `REJECT` 失败关闭；`GEOIP,CN,DIRECT` 前的 `ipcidr` 与 `classical` 规则集统一附加 `no-resolve`，`domain` 类 `.mrs` 规则集与 `GEOIP` 本身不加 `no-resolve`。
- **Shadowrocket 转换产物契约**：`rules/shadowrocket/*.list` 不得包含动态时间戳以保持幂等；`geosite-*.list` 必须使用 `.host` 前缀（禁止 Clash `+.host`）；`geoip-*.list` 必须使用 `IP-CIDR,<cidr>,no-resolve`（IPv6 同样使用 `IP-CIDR`）。
- **YouTube 模块契约**：MITM 仅限 `*.googlevideo.com` 与 `youtubei.googleapis.com`，UDP 拒绝规则仅匹配上述两域，脚本路径必须跟随 `Maasea/sgmodule/master`（禁止锁死 40 位 commit SHA），不含 CA 材料。
- **Siri 大模型模块契约**：保留上游 4 个 `SiriLLM.*` `http-request` 脚本 hook，脚本路径必须跟随 `SirilLM/siri-llm/main`（禁止锁死 40 位 commit SHA），MITM 仅限 `prod-yabuli.qianwen.com`、`oauth2-open.qianwen.com` 与 `yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com`，不含 CA 材料；密钥与模型配置仅在设备端设置面板填写。
- **上游版本与仓库巡检**：每日外部巡检与每周上游巡检共同监控 `MetaCubeX/meta-rules-dat`、`Maasea/sgmodule` 与 `SirilLM/siri-llm` 的 `archived`/`disabled` 状态；定时检测仅报告变化与建议，不自动修改 `config.json`；发现更新、基线高于上游（`ahead`）或仓库归档时触发提醒，部分来源失败时仅在 Step Summary 输出诊断而不误关现有 Issue；发布说明摘录统一封装为纯文本代码块以防 `@mention` 外部贡献者。注意 GitHub Actions 仓库连续 60 天无新提交时会自动暂停 `schedule` 定时任务。
- **验证标准**：变更以本地与 CI 自动化检查及测试（`npm run check:parallel`，已覆盖 `npm test` 全部测试项）通过为准，不再要求额外设备端实机核验。

## 常见报错速查

| 报错关键词 | 原因与处理 |
|---|---|
| `out of sync` | `config.json` 版本锚点漂移运行 `npm run version:sync`；`rules/*.json` 或生成配置漂移运行 `npm run sync`；`rules/shadowrocket/*.list` 漂移运行 `npm run sync:rules` |
| `Shadowrocket DOMAIN-SET uses Clash '+.'` / `missing ',no-resolve'` | `rules/shadowrocket/*.list` 被手工误改或格式损坏，运行 `npm run sync:rules` 重新生成 |
| `unsupported AI rule syntax` / `duplicate` / `shadowed` | 检查 `rules/ai-rules.json`：仅支持 `DOMAIN` / `DOMAIN-SUFFIX` / `DOMAIN-WILDCARD`，策略仅限 `🤖 AI` / `DIRECT`，禁止裸 TLD 通配及重复或被父后缀遮蔽的条目 |
| `version mismatch` / `version consistency` | `config.json` 与派生文件或 `README.md` / `CHANGELOG.md` 不一致；运行 `npm run version:sync` 并补齐 `CHANGELOG.md` 顶部版本段 |
| `MIHOMO_BIN is not executable` | 仅在设置 `MIHOMO_BIN` 时触发；日常静态校验无需设置该变量 |
| `computed checksum did NOT match` | Mihomo `.gz` 归档未通过 `config.json` 的 `mihomoChecksum` 校验（校验对象是压缩归档，不是解压后的二进制）；核对基线元数据或清理损坏的 Actions 缓存后重跑 CI |
| `sensitive-data` 检查失败 | 检测到凭据、私人链接或非空 CA 字段；移除真实凭据（测试占位符仅限 `test-only`） |
| `GitHub API rate limit` / `HTTP 403` | 手工运行上游或依赖检测时 GitHub API 未认证或配额耗尽；设置 `GITHUB_TOKEN`/`GH_TOKEN` 后重试，CI 已自动使用内置 Token |
| `App Store lookup returned no app record` | Shadowrocket App Store Lookup 未返回应用记录；检查 `scripts/check-upstream-updates.js` 中的 App Store ID 与 storefront |
| `Siri LLM module` / `SiriLLM` | 模块元数据、脚本 hook、`main` 分支路径或 MITM 范围被改动；按 Siri 大模型模块契约恢复并运行 `node scripts/check-siri-llm-module.js` |
| `upstream updates detected` / `upstream repository is archived` | 检测到客户端更新、基线偏高或受监控上游仓库归档/停用；按 Issue 指引评估跟进或迁移替代源 |
| 工作区出现大量换行 diff | `.gitattributes` 强制 LF；运行 `git checkout HEAD -- .` 重新检出 |
