# 常见问题排查

## 本地验证问题

### Q: `npm run check:quick` 失败，提示"node: command not found"
**A:** Node.js 未安装或不在 PATH 中
- 检查 Node.js 安装：`node --version`
- 确保版本 >= 20.0.0
- Windows 用户：重启终端或 IDE 以刷新 PATH

---

### Q: `npm run check` 显示"MIHOMO_BIN 不可执行"
**A:** 这是正常的，不是错误
- 快速检查不需要 Mihomo，仅当设置 `MIHOMO_BIN` 环境变量时才进行运行时测试
- 如果没有 Mihomo，可以安全忽略这个提示

**如果需要 Mihomo 检查：**
```bash
# Linux/macOS
export MIHOMO_BIN=/path/to/mihomo
npm run check

# Windows (PowerShell)
$env:MIHOMO_BIN = "C:\path\to\mihomo.exe"
npm run check
```

---

### Q: "sync-ai-rules.js: command not found"
**A:** 在错误的目录中运行命令
```bash
# ✗ 错误
cd scripts
npm run sync:ai

# ✓ 正确
cd ..  # 回到项目根目录
npm run sync:ai
```

---

## AI 规则相关

### Q: 修改 `rules/ai-rules.json` 后，配置中没有看到变化
**A:** 忘记运行同步脚本
```bash
# 必须运行这个命令来生成配置
npm run sync:ai

# 然后验证
npm run check:quick
```

---

### Q: "unsupported AI rule syntax"
**A:** 规则格式错误。正确格式应该是：
```json
{
  "id": "section-id",
  "title": "Section Title",
  "rules": [
    "DOMAIN,example.com,🤖 AI",
    "DOMAIN-SUFFIX,example.com,🤖 AI",
    "DOMAIN-WILDCARD,*.example.com,🤖 AI"
  ]
}
```

**常见错误：**
- ❌ `"DOMAIN-KEYWORD,example,🤖 AI"` - 不支持 KEYWORD
- ❌ `"DOMAIN,example.com,REJECT"` - AI 规则策略只能是 `🤖 AI` 或 `DIRECT`
- ❌ `"DOMAIN,example.com"` - 缺少策略

---

### Q: "duplicate AI rule in rules/ai-rules.json"
**A:** `rules/ai-rules.json` 中存在重复或被遮蔽的域名规则
```bash
# 运行同步检查定位具体重复规则
node scripts/sync-ai-rules.js --check

# 删除重复项后重新运行
npm run sync:ai
npm run check:quick
```

---

## 策略组相关

### Q: 修改 `rules/proxy-groups.json` 后，Clash 配置未更新
**A:** 忘记运行同步脚本
```bash
npm run sync:groups
npm run check:quick
```

---

### Q: "proxy group drift between clients"
**A:** Shadowrocket 和 Clash 中的策略组配置不一致
```bash
# 查看生成日志
node scripts/check-dual-client.js

# 通常原因：
# 1. 修改了 rules/proxy-groups.json 但未运行同步
# 2. 手动编辑了 Shadowrocket_Routing.conf 中的策略组
# 3. 手动编辑了 Clash_Verge_Rev_Script.js 中的策略组

# 解决方案：重新运行同步脚本
npm run sync:groups
npm run check:quick
```

---

## Clash 配置相关

### Q: "订阅中没有可用的 proxies 或 proxy-providers"
**A:** 生成的 Clash 配置中没有节点
这通常在测试时发生（测试使用模拟节点）。在实际使用中，订阅应该包含真实节点。

---

### Q: "节点名称与项目策略组名称冲突"
**A:** 订阅中的某个节点名称与内置策略组名称相同
**示例：** 节点名为 "🚀 默认代理"（这是保留的策略组名）

**解决方案：**
- 修改订阅中的节点名称
- 或在 Clash 客户端中重命名节点

---

## Shadowrocket 配置相关

### Q: Shadowrocket 导入配置后某些规则未生效
**A:** 可能的原因：
1. 配置包含未支持的规则类型
2. 配置中的策略组引用了不存在的节点
3. 客户端版本过旧，不支持某些语法

**排查步骤：**
```bash
# 1. 验证配置格式与双端同步
npm run check:quick

# 2. 检查 Shadowrocket 策略组、规则语法与兜底完整性
node scripts/check-shadowrocket-routing.js

# 3. 确保本地 include 的 WestData.conf 存在且格式正确
# （Shadowrocket 的 include 功能需要文件在本地）
```

---

## 外部依赖问题

### Q: "external dependency check failed"
**A:** 本地 `npm run check` 默认只运行离线 mock 回归，不会访问外部网络；每日在线巡检由 GitHub Actions 执行。需要手工验证上游可达性时：
```powershell
node scripts/check-external-dependencies.js
```
如果在线巡检失败，先检查网络与上游仓库状态，再查看
`.github/workflows/check-external-dependencies.yml` 的日志。

---

## 敏感数据问题

### Q: "敏感数据检查失败"
**A:** 检测到可能的敏感信息（API 密钥、私人链接等）
```bash
# 查看详细信息
node scripts/check-sensitive-data.js

# 确认并移除敏感信息
# 常见的敏感信息：
# - API 密钥或 token
# - 私人订阅链接
# - 个人 ID 或账户信息
```

---

## 版本相关问题

### Q: "version consistency check failed"
**A:** `config.json` 与生成位置或 CHANGELOG 不一致。

`config.json` 的 `scriptVersion` 是唯一版本源。不要手工逐个修改版本号：

```bash
# 1. 编辑 config.json 的 scriptVersion
# 2. 同步所有派生位置
npm run version:sync

# 3. 补充 CHANGELOG.md 当前日期段
# 4. 验证
npm run version:check
npm run check:quick
```

如果 `CHANGELOG.md` 尚未更新，`version:check` 会继续失败，这是预期的 fail-closed 行为。

---

## Windows 特定问题

### Q: bash: command not found
**A:** 当前项目的本地门禁已统一为 Node.js，不再要求 Bash、Git Bash 或 WSL。
- 确认 Node.js >= 20.0.0：`node --version`
- 拉取最新 `main` 后重新运行 `npm run check`
- 只有使用历史版本或自行新增的 shell 脚本时才需要额外 shell 环境

---

### Q: LF/CRLF 换行符问题
**A:** 本项目配置了 `.gitattributes` 强制使用 LF
```bash
# 如果看到大量文件标记为修改，可能是换行符问题
# 重新检出文件（会应用 .gitattributes 规则）
git checkout HEAD -- .
```

---

## 高级排查

### 启用详细日志
可通过 `DEBUG=1` 环境变量启用 `Logger` 的调试输出（支持 PowerShell、CMD、bash 等）：

PowerShell：
```powershell
$env:DEBUG = "1"
npm run check:quick
Remove-Item Env:DEBUG
```

bash / zsh：
```bash
DEBUG=1 npm run check:quick
```

### 在 CI 中本地重现问题
查看 `.github/workflows/check-config.yml` 了解 CI 执行的完整检查流程：
```bash
# 使用相同的 Node.js 版本
node --version  # 应该 >= 20.0.0

# 运行完整检查
npm run check
```

### 获取更多帮助
如果以上解决方案都不适用：
1. 收集完整的错误输出
2. 提供你的操作步骤
3. 在 GitHub Issues 中报告问题
