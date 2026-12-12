# 开发指南

本文档面向贡献者，说明本地开发、数据修改、验证和发布流程。文档职责如下：

- `README.md`：用户安装、客户端配置与业务分组说明。
- `EXPERIENCE.md`：项目维护契约、行为红线和实机验证记录。
- `DEVELOPMENT.md`：本地开发、数据源修改与发布流程。
- `TROUBLESHOOTING.md`：常见错误和排障步骤。

## 快速开始

### 环境要求
- Node.js >= 20.0.0
- bash（对于 Windows 用户，推荐使用 Git Bash 或 WSL）
- 可选：Mihomo 二进制文件（用于完整验证）

### 安装
```bash
# 克隆仓库
git clone https://github.com/vc7k8jhtvc-netizen/shadowrocket-rule.git
cd shadowrocket-rule

# 安装依赖（实际上这个项目只用内置模块，但有 npm scripts）
npm install  # 可选，仅用于获得 npm scripts 提示
```

### 快速验证（本地，10 秒）
验证规则语法和基本一致性，不需要 Mihomo：
```bash
npm run check:quick
```

### 完整验证（本地，30+ 秒）
包括 Shadowrocket 和 Clash 的配置校验：
```bash
npm run check
```

### 完整验证（含 Mihomo 运行时）
如果安装了 Mihomo，可以进行端到端路由测试：
```bash
export MIHOMO_BIN=/path/to/mihomo
npm run check
```

### 并行化验证（快速）
使用并行执行加速本地检查：
```bash
npm run check:parallel
```

---

## 共享检查模块

`scripts/lib/` 提供所有检查脚本共用的基础能力：

- `project-config.js`：读取 `config.json`，统一脚本、Mihomo 和最低环境版本。
- `domain-format-validator.js`：AI 域名语法解析、域名匹配和代表性样本生成。
- `ai-rules-loader.js`：加载并校验 `rules/ai-rules.json`，是同步器和检查器共用的唯一加载入口。
- `shared-saas-checker.js`：共享 SaaS / Google 主机与 Canva 安全红线。
- `routing-hardening.js`：加载双端配置、解析规则区块并生成隔离的 VM 测试上下文。
- `ai-routing-checker.js` 与 `subscription-dependency-checker.js`：分别负责 AI 策略红线和订阅依赖回归。
- `logger.js`：统一 PASS / WARN / FAIL 输出和未捕获异常处理。

新增校验逻辑应优先放入对应共享模块，入口脚本只负责编排，避免再次出现大文件和多处重复清单。

---

## 修改工作流

### 修改 AI 规则

**文件：** `rules/ai-rules.json`

**步骤：**
1. 编辑 `rules/ai-rules.json`，修改或添加 AI 相关的域名规则
2. 运行同步脚本生成配置：
   ```bash
   npm run sync:ai
   ```
   这会自动更新：
   - `Shadowrocket_Routing.conf` 中的 AI 规则区块
   - `Clash_Verge_Rev_Script.js` 中的 AI 规则区块
3. 验证修改：
   ```bash
   npm run check:quick
   ```

**示例：** 添加新的 AI 服务域名
```json
{
  "sectionId": "custom-ai",
  "title": "My Custom AI",
  "rules": [
    "DOMAIN,my-ai.example.com,🤖 AI",
    "DOMAIN-SUFFIX,custom-ai-domain.com,🤖 AI"
  ]
}
```

---

### 修改策略组

**文件：** `rules/proxy-groups.json`

**步骤：**
1. 编辑 `rules/proxy-groups.json`，修改或添加策略组定义
2. 运行同步脚本生成配置：
   ```bash
   npm run sync:groups
   ```
   这会自动更新：
   - `Shadowrocket_Routing.conf` 中的策略组配置
   - `Clash_Verge_Rev_Script.js` 中的策略组生成逻辑
3. 验证修改：
   ```bash
   npm run check:quick
   ```

**策略组配置示例：**
```json
{
  "name": "🎮 Gaming",
  "kind": "fixed",
  "proxies": ["🚀 默认代理", "🇭🇰 香港", "👆 手动选择"]
}
```

---

### 修改路由规则

**文件：** `Shadowrocket_Routing.conf` 或 `Clash_Verge_Rev_Script.js`

**注意：** 除了 AI 和策略组自动生成的区块，其他手工编辑的区块应标记清晰

**步骤：**
1. 编辑相应配置文件
2. 运行验证：
   ```bash
   npm run check:quick
   ```

---

## 检查脚本说明

### 快速检查（`check:quick`）
- ✅ 语法校验（JavaScript 和 bash）
- ✅ AI 规则同步检查
- ✅ 策略组同步检查
- ✅ Shadowrocket 配置格式检查
- ⏱️ 耗时：10-15 秒

### 完整检查（`check`）
包括快速检查的全部内容，加上：
- ✅ Clash 脚本校验
- ✅ 双端一致性检查
- ✅ 敏感数据检查
- ✅ 外部依赖巡检
- ✅ 负例回归测试（LF/CRLF）
- ⏱️ 耗时：30-50 秒

### 并行化检查（`check:parallel`）
与完整检查相同，但会并行执行相互独立的检查；负例回归的 LF/CRLF 两套夹具也使用两个工作进程：
- ⏱️ 耗时：约 30-50 秒；Linux CI 通常收益更明显，Windows Git Bash 受进程启动开销影响可能接近串行

### Mihomo 运行时检查
需要 Mihomo 二进制文件，进行端到端路由验证：
```bash
export MIHOMO_BIN=/path/to/mihomo
npm run check
```

---

## 常见任务

### 添加新的 AI 服务
1. 在 `rules/ai-rules.json` 中添加规则
2. 运行 `npm run sync:ai`
3. 运行 `npm run check:quick` 验证
4. 在 commit 中描述新增的 AI 服务

### 添加新的策略组
1. 在 `rules/proxy-groups.json` 中添加配置
2. 运行 `npm run sync:groups`
3. 运行 `npm run check:quick` 验证
4. 确保新策略组在两端（Shadowrocket 和 Clash）都正确生成

### 更新 Mihomo 版本
1. 编辑 `config.json` 中的 `mihomoVersion`、`mihomoChecksum` 和 `mihomoDownloadUrl`。
2. 无需修改工作流；`.github/actions/setup-mihomo` 会自动读取上述字段并缓存二进制。
3. 运行 `npm run version:check` 校验 URL 与版本匹配。
4. 运行 `npm run check` 或带 `MIHOMO_BIN` 的完整验证。
5. 在 `CHANGELOG.md` 中记录变更。

### 更新内部脚本版本
1. 只修改 `config.json` 的 `scriptVersion` 作为唯一版本源。
2. 运行 `npm run version:sync`，同步 `package.json`、Routing 头部、Clash 头部 / 运行常量和 README。
3. 手工补充 `CHANGELOG.md` 当前日期段。
4. 运行 `npm run version:check` 和 `npm run check:quick`。

### 本地测试 Clash 脚本
如果修改了 `Clash_Verge_Rev_Script.js`：
```bash
node scripts/check-clash-script.js Clash_Verge_Rev_Script.js

# 如果生成了临时配置，可以查看：
export MIHOMO_CONFIG_OUTPUT=/tmp/test-config.json
node scripts/check-clash-script.js Clash_Verge_Rev_Script.js
cat /tmp/test-config.json | jq '.["proxy-groups"]'
```

---

## 调试技巧

### 查看生成的 Clash 配置
```bash
export MIHOMO_CONFIG_OUTPUT=/tmp/debug-config.json
node scripts/check-clash-script.js Clash_Verge_Rev_Script.js
# 查看生成的配置
cat /tmp/debug-config.json
```

### 运行单个检查脚本
```bash
# 检查 AI 规则同步
node scripts/sync-ai-rules.js --check

# 检查策略组同步
node scripts/sync-proxy-groups.js --check

# 检查 Shadowrocket 配置
node scripts/check-shadowrocket-routing.js

# 检查双端一致性
node scripts/check-dual-client.js

# 检查路由硬化
node scripts/check-routing-hardening.js
```

### 查看详细日志
大多数检查脚本都会输出详细日志。如果需要更多调试信息，可以修改脚本中的日志级别。

---

## 提交前检查清单

在提交 Pull Request 前，确保：

- [ ] 运行 `npm run check` 通过所有检查
- [ ] 修改了 `rules/ai-rules.json` 或 `rules/proxy-groups.json` 后，已运行相应的 `npm run sync:*` 脚本
- [ ] 更新了 `CHANGELOG.md`
- [ ] 没有引入新的硬编码版本号（如果修改了版本，更新 `config.json`）
- [ ] 确保没有提交敏感信息（私人订阅链接、API 密钥等）

---

## 获取帮助

### 常见问题
- 如果 `npm run check` 失败，查看 `TROUBLESHOOTING.md`
- 如果需要理解配置架构，查看 `README.md` 中的"来源与职责"部分

### 提出 Issue
如果遇到问题，请提供：
1. 完整的错误输出
2. 你的操作步骤
3. 操作系统和 Node.js 版本

---

## 贡献指南

感谢您考虑贡献！我们欢迎：
- 新的 AI 服务规则
- Bug 修复
- 文档改进
- 测试增强

请通过 Pull Request 提交贡献。
