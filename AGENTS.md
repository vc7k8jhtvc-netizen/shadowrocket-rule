# AGENTS.md

本文件面向在本仓库协作的 AI 代理，约定**自动文档维护**、单一数据源（SSOT）与自动化验证规则。

## 自动文档维护

每次修改配置、规则、脚本、版本基线或 CI 流程时，必须在**同一次变更中自动检查并按影响同步文档**，不得等待用户提醒或遗留文档漂移。

### 文档边界

核心说明文档仅保留以下 4 份（另有本文件与 `LICENSE`），禁止新增冗余说明文件（如已移除的 `EXPERIENCE.md`、`TROUBLESHOOTING.md` 等）：

| 文档 | 职责 | 关键约束 |
|---|---|---|
| `README.md` | 面向使用者的快速配置、客户端基线、业务分组与默认出口、直连例外、常见分流示例 | 严禁破坏 `scripts/check-version.js` 校验的 3 个锚点：`内部版本为 \`vX.Y.Z\``、`Shadowrocket 客户端：上游最新版为 \`X.Y.Z\``、`Clash Verge Rev \`vX.Y.Z\` 正式版` |
| `DEVELOPMENT.md` | 面向维护者的环境与命令矩阵、环境变量、SSOT 与共享模块、发布流程、维护红线与报错速查 | 保持与 `package.json`、`scripts/`、`rules/` 及 `.github/` 实际实现一致 |
| `CHANGELOG.md` | 面向版本演进的精炼变更记录 | 顶部日期段必须包含 `内部版本升至 \`vX.Y.Z\``（或 `内部版本为 \`vX.Y.Z\``），仅记录实质性变更，避免流水账 |
| `SECURITY.md` | 公开仓库安全红线、凭据/MITM CA 限制与泄露应急处理 | 与 `scripts/check-sensitive-data.js` 的检查范围和策略保持一致 |

### 变更到文档的同步映射

| 变更位置 | 必须同步的生成/文档动作 |
|---|---|
| `rules/ai-rules.json` | 运行 `npm run sync:ai`（或 `npm run sync`）；按影响同步 `README.md` 的 `🤖 AI` 分组说明、直连例外与「常见分流示例」；若涉及共享 SaaS / 公共主机红线变化，同步更新 `DEVELOPMENT.md`「维护红线」 |
| `rules/proxy-groups.json` | 运行 `npm run sync:groups`（或 `npm run sync`）；按影响同步 `README.md`「业务分组与默认出口」表与「常见分流示例」，以及 `DEVELOPMENT.md` 中的策略组数量与职责描述 |
| `rules/routing-pipeline.json` | 运行 `npm run sync:routing`（或 `npm run sync`）；若增删 MetaCubeX geosite / geoip 规则集，同时运行 `npm run sync:rules`；按影响同步 `README.md` 规则集数量、分组覆盖、直连例外与示例，以及 `DEVELOPMENT.md` 的 SSOT 与红线说明 |
| `Adult.list` | 内容变更无需生成同步；运行检查并按影响同步 `README.md` 的 `🔞 NSFW` 分组与示例，以及 `DEVELOPMENT.md` 的规则红线 |
| `rules/shadowrocket/*.list` | 由 `npm run sync:rules` 生成的 20 份规则列表，禁止手改；增删上游规则集时运行同步，并按影响更新 `README.md` 规则集数量与 `DEVELOPMENT.md` 的 SSOT / 转换契约 |
| `YouTube.Enhance.Shadowrocket.sgmodule` | 若改动 MITM 范围、功能开关或脚本跟随策略，同步更新 `README.md` 可选 YouTube 增强说明与 `DEVELOPMENT.md`「维护红线」中的 YouTube 模块契约 |
| `Siri.LLM.shadowrocket.sgmodule` | 若改动 MITM 范围、脚本 hook 或上游跟随策略，同步更新 `README.md` 可选 Siri 大模型说明与 `DEVELOPMENT.md`「维护红线」中的 Siri 大模型模块契约 |
| `Clash_Verge_Rev_Script.js` / `Shadowrocket_Routing.conf`（非生成区块） | 若改动运行契约、依赖保留、失败关闭策略或终结规则，同步更新 `README.md` 快速配置说明与 `DEVELOPMENT.md`「维护红线」 |
| `config.json` | 运行 `npm run version:sync`（自动更新 `package.json` 版本、双端配置版本与 `README.md` 内部版本号）。升级 `scriptVersion` 时在 `CHANGELOG.md` 顶部补充对应日期与版本段；改动 `shadowrocketMinVersion` / `clashVergeRevMinVersion` 时同步 `README.md` 客户端基线；改动 `mihomoVersion` 时成套同步 `mihomoChecksum`、`mihomoDownloadUrl` 与 `README.md` Mihomo 基线；改动 `nodeMinVersion` 时同步 `package.json` 的 `engines.node`、`DEVELOPMENT.md` 与 `.github/workflows/check-config.yml` |
| `scripts/`、`package.json` 或 `.github/` | 按影响同步 `DEVELOPMENT.md` 的命令矩阵、环境变量、SSOT / 共享模块、CI / 发布流程与常见报错速查；若涉及敏感信息扫描规则，同步检查 `SECURITY.md`；若涉及协作门禁或验证命令，同步检查 `.github/pull_request_template.md` 与 `AGENTS.md` |
| 验证入口、文档结构或本文件 | 同步检查 `AGENTS.md` 与 `.github/pull_request_template.md`，并按影响更新 `DEVELOPMENT.md`、`SECURITY.md` |

### 文档编写准则

- **不重复、不漂移**：同一事实只放在最合适的权威文档中；文档同步按实际影响进行，避免无关机械改动。
- **随删随清**：删除规则、分组、脚本、命令或特性时，同步清除文档中的过时描述与失效链接。
- **简洁紧凑**：优先使用表格与要点，避免冗长叙述。
- **禁止实机核验清单**：不得在文档或 PR 模板中新增“待实机核验清单”、设备端复测欠账或人工实机核验要求。
- **纯内部重构不强制升版**：未修改对外行为或发布新版本时，可仅更新对应技术文档；凡升级 `config.json` 的 `scriptVersion`，必须同步更新 `CHANGELOG.md`。

## 单一数据源（SSOT）与代码规范

- **禁止手改生成区块**：`Shadowrocket_Routing.conf` 与 `Clash_Verge_Rev_Script.js` 中的规则、策略组、路由管线与版本区块均由 `config.json` 与 `rules/*.json` 生成，修改后必须运行 `npm run sync`（或对应子命令）；`rules/shadowrocket/*.list` 由 `npm run sync:rules` 生成，同样禁止手改。
- **换行符**：仓库受 `.gitattributes` 约束，所有文本文件（含新建与修改的 Markdown 文档）必须使用 LF 换行符。
- **安全与隐私红线**：严禁写入或提交私人订阅（`WestData*.conf`）、真实节点凭据、Token、私钥或 Shadowrocket MITM CA 材料（测试占位符仅限 `test-only` 等白名单值）。

## 验证标准

- 变更以本地与 CI **自动化检查及测试通过**为唯一验收标准，**不再要求设备端实机核验**。
- 日常迭代运行 `npm run check:quick`；任务完成前运行 `npm run check:parallel`（与 CI 同款门禁，已覆盖 `npm test` 的全部测试项）。需要单独定位测试失败时，可运行 `npm test` 或对应测试脚本。
