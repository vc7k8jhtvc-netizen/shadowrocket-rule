# 安全说明

仓库公开。私人订阅地址、节点凭据、UUID、密码、Token 和生成后的私人配置不得提交。Siri 大模型等第三方模块的 API 密钥仅在设备设置面板填写，不得写入仓库中的模块、配置、测试或 Issue。Shadowrocket MITM 的设备 CA、`ca-passphrase`、`ca-p12`、私钥或其他证书导出材料同样不得提交；仓库只保存公开的 MITM hostname / 开关配置。

发布前运行 `npm run check:parallel`。其中的凭据扫描检查当前 Git 跟踪文件及工作区中未忽略的新增文件（无 `.git` 目录时回退为目录遍历；仅对自动生成的 `rules/shadowrocket/geosite-*.list` 中纯公开域名行豁免 UUID 标签误报，其余文件与裸 UUID 仍严格拦截），但仍属于启发式检查，不能保证发现所有秘密或历史泄露；私人配置检查方法见 [开发与维护指南](DEVELOPMENT.md)。

凭据一旦公开，先在服务商处撤销或轮换，再移除仓库中的敏感内容；必要时清理 Git 历史。旧提交、日志、PR、fork 和缓存仍可能留有副本，无法自行清理的残留可联系 GitHub。删除文件或重写历史不能代替凭据失效。
