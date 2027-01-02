# ModelDoctor Helm 部署

需要 Helm 3.8+、Kubernetes 1.24+ 和可拉取的应用镜像。默认 PostgreSQL 需要可用的 StorageClass。
在仓库根目录执行以下命令。将 APP_TAG 设为已发布的应用版本。

```sh
helm upgrade --install md deploy/charts/modeldoctor -n modeldoctor --create-namespace --set-string image.tag="${APP_TAG:?}" --wait
helm test md -n modeldoctor
kubectl -n modeldoctor port-forward svc/md-modeldoctor 3001:80
```

使用外部 PostgreSQL 时复制 values-external.yaml，填写数据库 Secret 名和域名，通过 -f 指定该文件。
升级前备份 PostgreSQL 和认证密钥，停止旧版正在执行的压测任务。此次迁移永久删除旧性能数据，Helm 回滚无法恢复数据库。
旧集群遗留的独立存储卷和外部桶需要单独管理。平台不会清空共享存储。

性能测试由独立的 InferRun Benchmark Runner 执行。在评测结果页导入 ZIP，也可从 CI 调用 /api/inferrun/archives/import。
归档存于 PostgreSQL，备份和容量规划需包含归档数据。

## 参数表

以下参数按 `values.yaml` 的分组列出;默认值与 `values.yaml` 完全一致,改值前建议先读一遍
`values.yaml` 里对应字段的注释(尤其是标了"必须与 XX 一起理解"的那些)。

### 全局 / 镜像

| Key | 说明 | 默认值 |
|---|---|---|
| `nameOverride` | 覆盖 chart 名(影响 `modeldoctor.name` 派生的资源名片段) | `""` |
| `fullnameOverride` | 覆盖资源名前缀(优先级高于 `nameOverride` + release 名的组合) | `""` |
| `image.registry` | 应用镜像仓库地址 | `swr.cn-north-4.myhuaweicloud.com` |
| `image.repository` | 应用镜像仓库路径 | `modeldoctor/modeldoctor` |
| `image.tag` | 应用镜像 tag;留空则用 `Chart.appVersion`。发布出来的 chart 里 `appVersion` 就是 git tag 原样(带 `v`,如 `v1.2.3`),与推送到仓库的应用镜像 tag 逐字符相同——所以**留空即可正常安装**,不需要手工对齐版本号。注意 chart 自己的 `version` 是去掉 `v` 的 SemVer(`1.2.3`,Helm 强制要求),`helm install --version` 用的是这一个 | `""` |
| `image.pullPolicy` | 镜像拉取策略 | `IfNotPresent` |
| `imagePullSecrets` | 私有仓库拉取凭据引用列表(引用集群里已存在的 Secret,不在这里写凭据) | `[]` |
| `replicaCount` | API 副本数;**只能是 `1`**,填其它值会在渲染期直接失败 | `1` |

### 应用行为(`app`)

| Key | 说明 | 默认值 |
|---|---|---|
| `app.logLevel` | 日志级别:`trace`\|`debug`\|`info`\|`warn`\|`error`\|`fatal`\|`silent` | `info` |
| `app.disableFirstUserAdmin` | `true` 则首个注册用户不再自动成为管理员 | `false` |
| `app.baseUrl` | 通知/邮件里绝对链接用的 base URL;留空则由 `ingress.host` + `ingress.tls.enabled` 推导 | `""` |
| `app.corsOrigins` | 允许的 CORS 来源(逗号分隔);留空同样由 `ingress.host` 推导 | `""` |
| `app.jwt.accessExpiresIn` | access token 有效期 | `15m` |
| `app.jwt.refreshExpiresDays` | refresh token 有效天数 | `7` |

### Service / Ingress

| Key | 说明 | 默认值 |
|---|---|---|
| `service.type` | Service 类型 | `ClusterIP` |
| `service.port` | Service 对外端口(容器内固定监听 3001,不可改) | `80` |
| `ingress.enabled` | 是否创建 Ingress | `true` |
| `ingress.className` | IngressClass 名 | `nginx` |
| `ingress.host` | 对外域名 | `modeldoctor.local` |
| `ingress.path` | 路由路径 | `/` |
| `ingress.pathType` | 路径匹配类型 | `Prefix` |
| `ingress.tls.enabled` | 是否启用 TLS | `false` |
| `ingress.tls.secretName` | TLS 证书 Secret 名 | `""` |
| `ingress.annotations` | Ingress 注解(默认已放宽 nginx 的超时/body 上限,见 `values.yaml` 注释) | `nginx.ingress.kubernetes.io/proxy-read-timeout: "300"`, `proxy-send-timeout: "300"`, `proxy-body-size: "16m"` |

### 认证密钥(`auth`)

| Key | 说明 | 默认值 |
|---|---|---|
| `auth.existingSecret` | 提供则完全用该 Secret 提供三个密钥(key 名需与环境变量名一致:`JWT_ACCESS_SECRET`/`CONNECTION_API_KEY_ENCRYPTION_KEY`/`ALERTMANAGER_WEBHOOK_SECRET`),chart 不再生成/管理 | `""` |
| `auth.jwtAccessSecret` | JWT 签名密钥;留空自动生成并跨 upgrade 保持 | `""` |
| `auth.connectionApiKeyEncryptionKey` | 第三方连接 API Key 的加密密钥;**必须**是 base64 字符串且解码后正好 32 字节;留空自动生成并跨 upgrade 保持 | `""` |
| `auth.alertmanagerWebhookSecret` | Alertmanager webhook 校验密钥;留空自动生成并跨 upgrade 保持 | `""` |

### 数据库(`database`)

| Key | 说明 | 默认值 |
|---|---|---|
| `database.bundled` | `true` = 使用 chart 内置 Postgres;`false` = 外接 | `true` |
| `database.external.url` | 外接时的连接串(与 `existingSecret` 二选一) | `""` |
| `database.external.existingSecret` | 外接时的既有 Secret 名(与 `url` 二选一) | `""` |
| `database.external.existingSecretKey` | 该 Secret 里连接串所在的 key 名 | `url` |
| `database.postgres.image` | 内置 Postgres 镜像 | `postgres:16-alpine` |
| `database.postgres.database` | 内置 Postgres 库名 | `modeldoctor` |
| `database.postgres.username` | 内置 Postgres 用户名 | `modeldoctor` |
| `database.postgres.password` | 内置 Postgres 密码;留空自动生成并跨 upgrade 保持 | `""` |
| `database.postgres.persistence.enabled` | `false` 时退化为 `emptyDir`——Pod 重建数据即丢失,仅用于临时验证 | `true` |
| `database.postgres.persistence.size` | PVC 容量 | `20Gi` |
| `database.postgres.persistence.storageClass` | 存储类;留空用集群默认 | `""` |
| `database.postgres.resources` | 内置 Postgres 容器资源请求/限制 | `requests: 250m/512Mi, limits: 2/2Gi` |

### Prometheus 抓取

| Key | 说明 | 默认值 |
|---|---|---|
| `prometheus.fetchAllowHosts` | 允许抓取的 Prometheus 主机白名单(逗号分隔);留空不限制 | `""` |
| `prometheus.fetchBlockPrivate` | `true` 则拒绝抓取私有/内网地址(SSRF 防护);默认 `false` 因为集群内 Prometheus 本身就是内网地址 | `false` |
| `prometheus.fetchMaxBodyBytes` | 抓取响应体大小上限(字节) | `5242880` |

### MCP

| Key | 说明 | 默认值 |
|---|---|---|
| `mcp.enabled` | 是否启用 MCP 接口 | `false` |
| `mcp.bearerToken` | `enabled=true` 时必填 | `""` |
| `mcp.userId` | `enabled=true` 时必填 | `""` |
| `mcp.allowExecute` | 是否允许 MCP 执行类操作 | `true` |

### 资源 / 调度 / 安全

| Key | 说明 | 默认值 |
|---|---|---|
| `resources` | API 容器资源请求/限制 | `requests: 250m/512Mi, limits: 2/2Gi` |
| `podAnnotations` | 额外 Pod 注解 | `{}` |
| `podSecurityContext` | Pod 级安全上下文 | `runAsNonRoot: true, runAsUser: 1000, fsGroup: 1000` |
| `securityContext` | 容器级安全上下文;`readOnlyRootFilesystem: false` 是必须的(Prisma 查询引擎启动时要写临时目录) | `allowPrivilegeEscalation: false, capabilities.drop: [ALL], readOnlyRootFilesystem: false` |
| `nodeSelector` | API Pod 调度约束 | `{}` |
| `tolerations` | API Pod 容忍 | `[]` |
| `affinity` | API Pod 亲和性 | `{}` |
| `terminationGracePeriodSeconds` | 优雅终止等待时间(报告生成等长任务需要足够窗口) | `120` |
| `serviceAccount.create` | 是否创建 ServiceAccount | `true` |
| `serviceAccount.name` | ServiceAccount 名;留空用 `modeldoctor.fullname` | `""` |
| `serviceAccount.annotations` | ServiceAccount 注解 | `{}` |

### helm test

| Key | 说明 | 默认值 |
|---|---|---|
| `test.image` | `helm test` 断言 `/api/health` 用的轻量 curl 镜像,与应用镜像无关。离线/私有化现场把其它镜像都重打标签推到自有仓库后,这一个也需要跟着改,否则 `helm test` 会因为拉不到镜像而失败;改成 `<your-registry>/.../curl:8.11.1` 即可 | `curlimages/curl:8.11.1` |

## 初始管理员

`app.disableFirstUserAdmin=false`(默认)时,第一个在这个实例上注册的用户会自动获得管理员
角色,之后注册的用户都是普通角色。如果你把它设为 `true`(多用户/受控环境场景),或者第一个
注册的账号搞错了,需要手动把某个用户提升为管理员——角色存在 `users` 表的 `roles`(文本数组)
列上,直接改数据库即可,不需要重启应用:

```bash
# 内置 Postgres:
kubectl -n modeldoctor exec -it md-modeldoctor-postgres-0 -- \
  psql -U modeldoctor -d modeldoctor -c \
  "UPDATE users SET roles = array_append(roles, 'admin') WHERE email = '<email>';"

# 外接数据库:换成你自己连接数据库的方式,SQL 语句相同。
```
