# AGENTS.md

本文件面向本仓库协作的 AI 代理，约定**自动文档维护**、单一数据源（SSOT）与自动化验证规则。

## 自动文档维护

每次修改配置、规则、脚本、版本基线或 CI 时，必须在**同一次变更中按影响同步文档**，不得遗留漂移。

### 文档边界

核心说明文档仅保留以下 4 份（另有本文件），禁止新增冗余说明文件（如 `EXPERIENCE.md`、`TROUBLESHOOTING.md` 等）：

| 文档 | 职责 | 关键约束 |
|---|---|---|
| `README.md` | 面向使用者的快速配置、客户端基线、分组出口、直连例外与示例 | 严禁破坏 `scripts/check-version.js` 的 3 个锚点：`内部版本为 \`vX.Y.Z\``、`Shadowrocket 客户端：上游最新版为 \`X.Y.Z\``、`Clash Verge Rev \`vX.Y.Z\` 正式版` |
| `DEVELOPMENT.md` | 面向维护者的环境命令、SSOT、发布流程、维护红线与报错速查 | 与 `package.json`、`scripts/`、`rules/`、`.github/` 实际实现一致 |
| `CHANGELOG.md` | 精炼的版本演进记录 | 顶部日期段须含 `内部版本升至 \`vX.Y.Z\``（或 `内部版本为 \`vX.Y.Z\``），仅记实质变更 |
| `SECURITY.md` | 公开仓库安全红线、凭据/MITM CA 限制与泄露处理 | 与 `scripts/check-sensitive-data.js` 策略一致 |

### 变更同步映射

| 变更位置 | 必须同步的生成与文档动作 |
|---|---|
| `rules/ai-rules.json` / `rules/proxy-groups.json` / `rules/routing-pipeline.json` | 运行对应 `npm run sync:*`（或 `npm run sync`）；更新 `MetaCubeX/meta-rules-dat` 固定提交时运行 `npm run meta:pin` 并重跑 `sync:routing`、`sync:rules`；按影响同步 `README.md`（规则集数、分组、直连例外、示例）与 `DEVELOPMENT.md`（SSOT 与红线） |
| `Adult.list` | 无需生成同步；按影响同步 `README.md`（`🔞 NSFW` 与示例）及 `DEVELOPMENT.md` 红线 |
| `rules/shadowrocket/*.list` / `rules/shadowrocket-manifest.json` | 由 `npm run sync:rules` 从固定上游提交生成的 22 份列表与哈希清单；拒绝未列入白名单的单标签后缀，增删规则集时同步更新 `README.md` 与 `DEVELOPMENT.md` |
| `*.sgmodule` | 改动 MITM 范围、开关、hook 或上游策略时，同步 `README.md` 可选模块说明与 `DEVELOPMENT.md` 模块契约 |
| `Shadowrocket_Routing.conf` / `Clash_Verge_Rev_Script.js`（非生成区块） | 改动运行契约、依赖保留、失败关闭或终结规则时，同步 `README.md` 快速配置与 `DEVELOPMENT.md` 红线 |
| `config.json` | 运行 `npm run version:sync`；升 `scriptVersion` 时补齐 `CHANGELOG.md` 顶部版本段；改客户端或 Mihomo 基线时同步 `README.md`（Mihomo 需成套同步 checksum/URL）；改 `nodeMinVersion` 时同步 `package.json`、`DEVELOPMENT.md` 与 `.github/workflows/check-config.yml` |
| `scripts/`、`package.json`、`.github/` 或本文件 | 按影响同步 `DEVELOPMENT.md`、`SECURITY.md`、`.github/pull_request_template.md` 与本文件 |

### 编写准则

- **不重复、随删随清、简洁紧凑**：同一事实只放最合适的权威文档，删除特性时同步清除过时描述与失效链接，优先用表格与短要点。
- **纯内部重构不强制升版**：未改对外行为时仅同步技术文档；凡升级 `config.json` `scriptVersion` 必须更新 `CHANGELOG.md`。

## SSOT、规范与验收

- **禁止手改生成文件/区块**：`Shadowrocket_Routing.conf` 与 `Clash_Verge_Rev_Script.js` 的生成区块由 `npm run sync` 维护，`rules/shadowrocket/*.list` 与 `rules/shadowrocket-manifest.json` 由 `npm run sync:rules` 维护；规则集固定上游提交，定时工作流只创建/更新待审 PR。
- **换行符**：所有文本文件（含 Markdown）统一使用 LF（受 `.gitattributes` 约束）。
- **安全红线**：严禁提交私人订阅（`WestData*.conf`）、真实凭据、Token、私钥或 MITM CA 材料（敏感扫描覆盖当前工作区与生成清单，测试占位符仅限 `test-only` 等白名单）。
- **唯一验收标准**：以本地与 CI 自动化检查及测试通过为准，**禁止在文档或 PR 模板中新增实机核验清单或要求**。日常迭代跑 `npm run check:quick`，完成前跑 `npm run check:parallel`（CI 同款，已覆盖 `npm test`）。
