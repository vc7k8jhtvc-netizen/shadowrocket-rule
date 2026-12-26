# 安全说明

仓库公开。私人订阅地址、节点凭据、UUID、密码、Token 和生成后的私人配置不得提交。Siri 大模型等第三方模块的 API 密钥仅在设备设置面板填写，不得写入仓库中的模块、配置、测试或 Issue。Shadowrocket MITM 的设备 CA、`ca-passphrase`、`ca-p12`、私钥或其他证书导出材料同样不得提交；仓库只保存公开的 MITM hostname / 开关配置。

发布前运行 `npm run check:parallel`。凭据扫描覆盖当前 Git 跟踪文件、工作区未忽略的新增文件及扫描器自身，读取大文件与 UTF-8/UTF-16 文本，并检查常见 JSON/YAML 引号键、CA `:`/`=` 字段、加密私钥头、代理 URI、Webhook 与常见 Token 格式；仅当 `rules/shadowrocket/geosite-*.list` 的哈希与 `rules/shadowrocket-manifest.json` 一致时，才豁免其中纯公开域名行的 UUID 标签误报。`.p12`/`.pfx`/`.jks`/`.keystore` 等二进制密钥容器会被直接拒绝。该检查仍是启发式且不扫描 Git 历史，不能保证发现所有秘密；私人配置检查方法见 [开发与维护指南](DEVELOPMENT.md)。

凭据一旦公开，先在服务商处撤销或轮换，再移除仓库中的敏感内容；必要时清理 Git 历史。旧提交、日志、PR、fork 和缓存仍可能留有副本，无法自行清理的残留可联系 GitHub。删除文件或重写历史不能代替凭据失效。
