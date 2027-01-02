# ModelDoctor 离线打包

在有网主机登录应用镜像仓库，安装 Docker 和 Helm。指定发布的 APP_TAG 和现场架构。

```sh
bash deploy/offline/pull-and-save.sh --app-tag "${APP_TAG:?}" --platform linux/amd64 --dry-run
bash deploy/offline/pull-and-save.sh --app-tag "$APP_TAG" --platform linux/amd64 --out ./dist/offline
```

ARM 主机使用 linux/arm64。默认交付包包含平台、PostgreSQL、Helm 健康检查镜像以及安装文件。
将整个目录复制到现场，按照 [现场说明](field-README.md) 校验、推送并安装。
独立压测环境由 Benchmark Runner 项目单独交付。
