# ModelDoctor 一键交付

在发行包解压目录或仓库根目录运行命令。Docker 版支持单个可信团队、单 API 实例。多租户、作业隔离和并行调度请使用 Helm。单机版各工具有独立的常驻 Worker，每个 Worker 一次只执行一项任务。应用无需挂载宿主 Docker Socket。

## 使用 SWR 双架构镜像

在源码目录执行以下命令，或把三个变量写入发行包的 `release.env`。Docker 和 Kubernetes 均按节点架构选择镜像。私有仓库需要先登录，Kubernetes 另需在目标命名空间配置 `imagePullSecrets`。

```bash
export MD_REGISTRY=swr.cn-north-4.myhuaweicloud.com/runner
export MD_VERSION=375-eed62231
export RUNNER_TAG=375-eed62231
```

首次安装默认启用 GuideLLM 和 Vegeta。该版本另提供 AIPerf、EvalScope 和 Tau3。Docker 可设置 `MD_TOOLS=guidellm,vegeta,aiperf,evalscope,tau3`，Helm 可在 values 文件设置 `benchmarks.enabledTools`。Omni 需要另行提供镜像。

### 从源码发布

在干净的 Git 提交上设置上述变量，换用未占用的版本号，登录仓库后执行以下命令。构建机需有 Docker Buildx、Python 3 和两种 Linux 架构的执行能力。打包脚本读取 HEAD 中已提交的安装文件。

```bash
./tools/build-app-image.sh --tag "$MD_VERSION" --push
./tools/build-runner-images.sh --push
./tools/package-installer.sh
```

## 安装 Docker 版

准备 Bash、Docker Engine 或 Docker Desktop、Compose v2.20 及以上、OpenSSL、tar 和 sha256sum 或 shasum。使用 Linux 容器，架构为 amd64 或 arm64。目标平台必须具备所选工具的原生镜像。

```bash
./install.sh --mode docker
./install.sh check
```

打开 <http://localhost:3001>，立即注册第一个用户作为管理员。默认仅监听回环地址。远程服务器可先用 SSH 转发 3001 端口完成初始化。对外开放前设置 HTTPS 反向代理和 APP_BASE_URL，生产环境刷新令牌使用 Secure Cookie。不要向宿主开放 Worker 内部端口 3002。

- 默认工具为 guidellm、vegeta。首次安装可用 `MD_TOOLS=vegeta MD_PORT=13001 ./install.sh` 只启用网关工具。可选工具还有 evalscope、aiperf、tau3、vllm-omni-bench，依赖各自的镜像、数据集及运行环境。未安装工具提交时会被拒绝。
- 发行包从 release.env 读取应用版本和 Runner 标签。镜像仓库需要鉴权时先执行 docker login。源码目录无版本文件时首次安装会从源码构建，重建使用 `./install.sh --build`。镜像拉取需要访问对应的基础镜像仓库和依赖源。
- 默认项目名为 modeldoctor。用 MD_PROJECT 指定独立实例，后续命令保持同名。默认配置目录为 `~/.modeldoctor/<项目名>`，可通过 MD_STATE 调整。settings.env 记录选用的镜像、工具、端口和存储，keys.env 保存随机生成的持久密钥。不要提交、分享或丢弃该目录。重装复用配置和数据卷。
- 默认使用 PostgreSQL 16 和报告卷。Worker 通过私有网络领取任务，在临时目录执行，API 只读挂载报告卷。任务运行中断后，API 等待一分钟心跳恢复，有完整结果则回读，缺结果则标为失败，避免重复施压。取消在下一次心跳生效。Worker 长期离线时排队中的任务需人工取消或修复 Worker。
- API 和 Worker 都需能访问模型端点。容器内 localhost 指向容器自身。不要将私有令牌放入端点 URL。单机环境请监控报告卷容量并制定留存策略。

## 存储选项

首次安装前选择 MD_STORAGE。默认 local。设置 `MD_STORAGE=minio` 启用内置 MinIO 和建桶任务，需能拉取 MinIO 与 mc 镜像。如果上游拒绝拉取，可在配置目录 external.env 指定 MINIO_IMAGE、MC_IMAGE 指向已核验的内网镜像。

外接依赖时，预先建立权限为 0700 的配置目录，将以下配置按需写入权限为 0600 的 external.env。该文件使用 Compose env 格式，特殊字符请用单引号保护。显式指定 DATABASE_URL 时不会启动内置数据库，安装程序会对该库运行迁移与种子初始化。请先核对目标并备份。外接对象存储使用 `MD_STORAGE=s3` 并预建桶。

| 用途 | 配置项 |
|---|---|
| PostgreSQL | DATABASE_URL |
| 外接对象存储 | S3_ENDPOINT、S3_BUCKET、S3_ACCESS_KEY、S3_SECRET_KEY、S3_REGION、S3_FORCE_PATH_STYLE |
| 自定义分词器位置 | TOKENIZERS_DIR，宿主机绝对目录只读挂载到 /tokenizers |
| 入口 | BIND_ADDRESS、APP_BASE_URL |

## Docker 离线包

在与客户机相同架构的联网主机，从发行安装器目录执行。以下示例打包两个默认工具。打包会沿用当前项目的配置，建议使用单独的项目名。

```bash
MD_PROJECT=mdpack ./install.sh package --output ./modeldoctor-offline
tar -czf modeldoctor-offline.tar.gz modeldoctor-offline
```

将归档安全传到目标机，确认来源可信。归档含镜像、版本清单、校验文件、脚本及编排文件，不含数据库、工作凭据或客户模型文件。客户机执行以下命令。

```bash
tar -xzf modeldoctor-offline.tar.gz
cd modeldoctor-offline
./install.sh --offline
./install.sh check
```

安装器核对镜像校验和与架构，执行 docker load 并禁止 Compose 拉取、构建。Worker 设置 HF_HUB_OFFLINE=1。使用需要分词器的工具前，将配套文件放入 deploy/compose/tokenizers 并指定容器路径。镜像包不保证所有测试场景的数据集可离线访问。校验和用于传输校验，不能替代发行方身份验证。

## Docker 运维

```bash
./install.sh check
./install.sh backup --output /secure/modeldoctor-backup.tar
# 在新发行包目录执行，断网时使用对应离线包
./install.sh upgrade
# 在新项目中恢复，使用备份对应版本、架构与镜像
MD_PROJECT=mdrestore MD_PORT=13002 ./install.sh restore --archive /secure/modeldoctor-backup.tar
./install.sh uninstall
```

- 先停止新任务提交并等待任务结束。备份会短暂停机，以同版本物理卷格式保存数据库、报告及密钥，随后重新启动。备份含明文密钥，应存入受限加密存储。外部数据库或 S3 须单独备份，并同步保管配置目录。恢复仅允许使用新项目和空卷，避免覆盖原数据。
- 升级应使用同一项目名、配置目录和存储模式。升级前备份，升级后检查历史报告与连接。失败时用旧版本及备份另起项目恢复，验证后再切换入口。卸载保留卷和配置。切勿对有数据的项目执行 down -v。
- 排查启动错误可使用 `docker ps -a --filter label=com.docker.compose.project=modeldoctor` 和 `docker logs <容器名>` 分别查看 postgres、migrate、api、工具 Worker。不要分享未脱敏日志或完整 docker compose config 输出。

## Kubernetes 交付

使用发行安装器和 Helm 3.8+，显式选择 context。源码方式请指定包含应用及 Runner 镜像版本的 values 文件，或同时设置 MD_VERSION 与 RUNNER_TAG。

```bash
./install.sh --mode k8s --context my-cluster --values site.yaml
./install.sh check --mode k8s --context my-cluster
```

首次安装与升级均使用 helm upgrade --install 并执行 helm test。默认 release 和命名空间为 modeldoctor，任务命名空间在 chart 内另行配置。检查默认 StorageClass、Ingress、镜像仓库权限及外部存储连通性。已有任务命名空间请设置 benchmarks.createNamespace=false。Helm 测试覆盖 API 和数据库，不验证压测链路。

断网交付使用发行安装器内 deploy/offline/pull-and-save.sh 准备对应架构的 K8s 镜像包。请使用经授权的内网仓库，预先登录并准备好 modeldoctor 项目。以下命令会将镜像推送至该项目，再用重写后的镜像地址安装。site.yaml 中的覆盖项也应全部指向内网资源。

```bash
./install.sh --mode k8s --context my-cluster --offline --archive images.tar --registry registry.internal --values site.yaml
```

Docker 和 Kubernetes 离线包不可混用。Kubernetes 的备份、恢复与卸载遵循 deploy/charts/modeldoctor/README.md 的独立流程。
