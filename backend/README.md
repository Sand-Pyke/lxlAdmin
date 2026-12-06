# 独立管理后端

Next.js API 服务，默认绑定 `127.0.0.1:3001`。管理站点的 `/api/` 和 `/assets/` 由 Nginx 转发到此服务；浏览器不直接连接用户站点或数据库。

当前与用户站点共用 PostgreSQL 和 OSS。没有复制数据库，也没有修改生产表结构。数据库迁移仍由原 `lxlleague` 项目维护；此项目只运行 Prisma Client 生成，不自动执行迁移、db push 或 seed。

## 开发与验证

使用 Node.js 24。配置单独的开发数据库，勿把开发写操作指向生产库。

```powershell
npm ci
Copy-Item .env.example .env
# 填写自己的开发 DATABASE_URL、ADMIN_SESSION_SECRET 和媒体目录
npm run dev
```

在仓库根目录运行 `npm run dev` 启动前端，其 `BACKEND_ORIGIN` 指向本服务。后端开发模式使用 `lxl_admin_session`；生产使用独立的 `__Host-lxl_admin_session`，要求 HTTPS。用户站点 Cookie 和旧后台 Cookie 均不能用于此服务，切换后需要重新登录。

```powershell
npm test
npm run build
npm run typecheck
npm run test:integration
```

集成测试需要已安装 PostgreSQL，可用 `PG_BIN_DIR` 指定二进制目录。它会在根目录 `output/` 创建临时集群、随机端口和测试账号，忽略外部 DATABASE_URL，测试完成后停止集群。仅在该临时数据库执行 db push。覆盖登录、迁移清单中路由的匿名访问、角色权限、钻石+更新与报名快照、审核、删除赛事、充值事务、赞助管理、CSRF 和媒体范围请求。

## 迁移来源和维护边界

`migration-manifest.json` 记录原仓库提交、导入文件原始哈希和 API 路径。哈希用于记录导入来源，不代表修改后仍与上游完全相同。`../scripts/import-management-backend.mjs` 是一次性导入工具，会拒绝覆盖已有后端。

独立服务保留原业务计算和事务逻辑，当前为源码快照，并非共享运行时包。后续涉及比分结算、账本、竞猜等共用规则的变更，需要同时审查两边实现和数据库兼容性，避免逻辑分叉。管理端的主动差异如下：

- 使用独立会话密钥、Cookie 名和 HMAC 命名空间，仅允许已审核管理员登录及调用受保护接口。
- 中间件校验会话签名、有效期和跨站写请求；各路由继续查询数据库确认角色。
- 二级管理员和核心管理员可以删除待选人的常规赛事。竞猜及积分调整接口仅限核心管理员。
- `match/list`、`sponsors` 和修改自身密码接口增加管理身份校验。
- `/assets/` 由本服务读取 ASSET_DIR 或共用 OSS，支持音视频 Range；文件名、路径和符号链接进行校验。
- 大屏选人 2.0 复用 1.0 的手选流程。各队选定队长和两名队友后，由「智能分配」按分路与费用补齐最后两人。
- 管理商品列表只读，不执行原用户商城的默认商品初始化及历史数据修复，避免两个服务重复维护共享数据。

视频和社区列表通过管理端的只读接口提供。用户站保留各自的浏览接口，管理页面及管理写操作集中在本服务。

## 当前生产拓扑

```text
管理服务器 8.133.23.125（lxladmin.cn 已配置，公网目前被未备案提示拦截）
  Nginx
    ├─ /static/ 与 / -> frontend-current（静态前端）
    ├─ /api/         -> 127.0.0.1:13002（lxl-admin-api-relay SSH 隧道）
    │                    -> 用户服务器 127.0.0.1:13001（lxl-admin-regional 容器）
    │                         -> db:5432（同 docker 网络上的 PostgreSQL）
    └─ /assets/      -> 127.0.0.1:3001（本机 lxl-admin-backend）
                         -> 127.0.0.1:15432（lxl-admin-db-tunnel）
                              -> 用户服务器 loopback15432 -> DB 容器5432

用户服务器 8.220.222.136（lxlleague.cn）
  lxl-admin-regional  管理 API 后端，挂载 /opt/lxl-admin-regional/releases/<release>/.next/standalone
  lol-champion-app-1 用户站点
  lol-champion-db-1  PostgreSQL
  lxl-admin-db-bridge 15432 数据库桥（供管理服务器 db-tunnel 连接）
```

管理 `/api/` 实际由用户服务器上的 `lxl-admin-regional` 容器提供，经管理服务器的 `lxl-admin-api-relay` SSH 隧道中转，数据库同机直连、无需跨机查询。本机 `lxl-admin-backend`（3001）只承担 `/assets/` 媒体转发。两个后端都部署同一套代码；regional 容器需要 Debian 的 Prisma 引擎（见 schema 的 `binaryTargets`）。

数据库桥使用原服务器已有应用镜像提供 TCP 转发，独立容器 `lxl-admin-db-bridge`，未重启原应用或数据库。数据库端口只监听两台服务器的回环地址。隧道专用 SSH 密钥限制为该端口转发，不允许执行远程命令。

管理服务器仅 root 可读的 `/etc/lxl-admin/backend.env` 保存本机后端的 DATABASE_URL、OSS 配置和独立 ADMIN_SESSION_SECRET；用户服务器 regional 容器使用 `/etc/lxl-admin-regional/backend.env`。两处密钥切勿提交到 Git、复制到前端环境变量或把内容输出到日志。ASSET_DIR 是静态资源目录快照，后续新增目录素材应同步到管理服务器；上传对象仍使用共用 OSS。

FFMPEG_PATH 指向 `/opt/lxl-ffmpeg/ffmpeg`。宿主机部署使用原应用容器中已安装的 Debian FFmpeg 及其依赖和独立加载器，未替换宿主机库。`deploy/export-ffmpeg-runtime.py` 和 wrapper 记录打包方式；更新时应跟随受维护的软件包版本并重新验证转码。Docker 方式直接安装 Alpine ffmpeg。

## 视频上传与转码

后台支持浏览器分片直传 OSS。先在 Bucket 的跨域规则中给管理站的确切 HTTPS Origin 放行 `PUT`，然后在管理 API 设置 `VIDEO_OSS_DIRECT_UPLOAD=1`。浏览器只收到绑定分片序号、字节数及有效期的签名链接，原片写入私有的 `videos/.incoming/` 前缀。若设置了 `OSS_PREFIX`，该目录位于此前缀下。首个直传分片失败时，页面可回退到管理 API 上传。

发布任务保存在 `UPLOAD_DIR/videos/.tmp`，单个管理 API 实例一次处理一条视频。重启会恢复已提交的任务，因此部署时要挂载同一个持久化目录，并保持这个目录只有一个管理 API 实例负责处理任务。可为 OSS 原片前缀设置生命周期规则，清理过期原片及未完成的分片上传。

## 后续发布

前端在仓库根目录构建。后端在 Linux 上构建一次，将同一份 standalone 产物发布到用户服务器的 regional 容器和管理服务器的本机后端。后端和静态资源先就绪，再切换前端。构建不需要生产数据库连接。

```powershell
# 前端（先构建，等后端就绪后切换）
npm ci
npm test
npm run build
New-Item -ItemType Directory -Force output | Out-Null
tar -czf output/frontend.tar.gz -C dist .

# 后端（部署到用户服务器的 regional 容器）：先通过本地测试和类型检查
npm --prefix backend ci
npm --prefix backend test
npm --prefix backend run typecheck

# 在管理服务器上构建（Linux、Node 24，schema 已含 native + debian-openssl-3.0.x 两个 Prisma 引擎）
tar --exclude=node_modules --exclude=.next --exclude=.env --exclude=.env.local --exclude=data -czf output/backend-source.tar.gz -C backend .
scp output/backend-source.tar.gz root@8.133.23.125:/tmp/backend-source.tar.gz
ssh root@8.133.23.125 'rm -rf /tmp/lxl-admin-build && mkdir -p /tmp/lxl-admin-build && tar -xzf /tmp/backend-source.tar.gz -C /tmp/lxl-admin-build && cd /tmp/lxl-admin-build && npm ci --no-audit --no-fund && npm run build && tar -czf /tmp/regional-runtime.tar.gz -C /tmp/lxl-admin-build .next/standalone'

# 打包好的 standalone 传到用户服务器，解压到带版本号的 release 目录
scp root@8.133.23.125:/tmp/regional-runtime.tar.gz regional-runtime.tar.gz
scp regional-runtime.tar.gz admin@8.220.222.136:/home/admin/regional-runtime.tar.gz
ssh admin@8.220.222.136 'sudo -n install -d -m 755 /opt/lxl-admin-regional/releases/<feature>-<sha> && sudo -n tar -xzf /home/admin/regional-runtime.tar.gz -C /opt/lxl-admin-regional/releases/<feature>-<sha> && sudo -n chmod -R a+rX /opt/lxl-admin-regional/releases/<feature>-<sha>'
```

然后在用户服务器重建 `lxl-admin-regional` 容器（保留旧容器做回退），挂载新 release 并做健康检查：

```bash
release=/opt/lxl-admin-regional/releases/<feature>-<sha>/.next/standalone
image=$(docker inspect --format '{{.Image}}' lol-champion-app-1)  # 复用用户站应用镜像
docker stop lxl-admin-regional && docker rename lxl-admin-regional lxl-admin-regional-prev
sudo -n docker run -d --name lxl-admin-regional --restart unless-stopped \
  --network lol-champion_default --user 1000:1000 --read-only --tmpfs /tmp \
  --cap-drop=ALL --security-opt no-new-privileges --memory 700m --pids-limit 128 \
  --env-file /etc/lxl-admin-regional/backend.env \
  -e NODE_ENV=production -e NEXT_TELEMETRY_DISABLED=1 \
  -e HOSTNAME=0.0.0.0 -e PORT=3001 -e NODE_OPTIONS=--max-old-space-size=448 \
  -e VIDEO_OSS_DIRECT_UPLOAD=1 \
  -p 127.0.0.1:13001:3001 \
  -v "$release:/runtime:ro" \
  -v /opt/lxl-admin-regional/media/lxl-assets:/srv/lxl-assets:ro \
  -v /opt/lxl-admin-regional/media/lxl-uploads:/srv/lxl-uploads:rw \
  -w /runtime --entrypoint node "$image" server.js
curl --fail --retry 20 --retry-connrefused --retry-delay 1 http://127.0.0.1:13001/api/health
```

若 `lxl-admin-regional-prev` 已存在，先用上一版的 release 名称重命名该容器，再切换。健康检查通过后，对本次停用的旧容器执行 `docker update --restart=no lxl-admin-regional-prev` 并保留。后端密钥沿用现有配置。

在管理服务器上把同一份产物解压到单独的 release 目录，激活本机后端，并检查隧道和素材。`<release>` 使用实际发布标识。

```bash
release=/opt/lxlleague-admin/backend-releases/<release>
install -d -m 755 "$release"
tar -xzf /tmp/regional-runtime.tar.gz -C "$release"
bash /opt/lxlleague-admin/activate-backend-host.sh "$release/.next/standalone"
curl --fail http://127.0.0.1:13002/api/health
```

从本地上传 `deploy/activate-backend-host.sh` 到管理服务器的 `/opt/lxlleague-admin/` 后执行上面的命令。将用户端同版本的 `public/assets/career-backgrounds/` 同步到管理服务器 `ASSET_DIR` 对应目录，再检查部署入口并切换前端。

```powershell
curl.exe --fail --silent --show-error --output NUL https://8.133.23.125/assets/career-backgrounds/solar-crown.svg
scp output/frontend.tar.gz deploy/stage-frontend-host.sh root@8.133.23.125:/opt/lxlleague-admin/
ssh root@8.133.23.125 'bash /opt/lxlleague-admin/stage-frontend-host.sh /opt/lxlleague-admin/frontend.tar.gz'
curl.exe --fail --silent --show-error https://8.133.23.125/api/health
```

切换完成后不要执行旧 `stage-host.sh` 覆盖 Nginx，否则可能重新指向用户站点 API。首次迁移用的 `cutover-backend.py` 只用于预期的旧配置，不是每次发布步骤。

## 运维与回退

```sh
# 管理服务器：本机后端（/assets/）与两条隧道
systemctl status lxl-admin-backend lxl-admin-api-relay lxl-admin-db-tunnel
curl --fail http://127.0.0.1:3001/healthz
curl --fail http://127.0.0.1:3001/api/health
curl --fail http://127.0.0.1:13002/api/health   # relay 远端 regional 后端

# 用户服务器：regional 容器（真正服务 /api/）
docker ps --filter name=lxl-admin-regional
curl --fail http://127.0.0.1:13001/api/health
docker logs lxl-admin-regional --tail 50
```

`/healthz` 表示进程可响应，`/api/health` 还会读取数据库。配置预检在 backend release 源码目录运行 `node scripts/check-runtime.mjs <env-file>`，只读、不执行迁移。管理服务器本机后端用 `/etc/lxl-admin/backend.env`，用户服务器 regional 容器用 `/etc/lxl-admin-regional/backend.env`。禁止打印 backend.env。

可用 `node scripts/smoke-runtime.mjs <env-file>` 验证公网 HTTPS、主要只读 API、匿名拒绝和媒体请求。该检查仅在服务器内存中生成短期管理会话，不验证管理员输入的密码，也不重置密码；真实密码登录由隔离集成测试覆盖，生产仍使用现有账号密码。

仅回退后端版本时重建 regional 容器并挂回之前的 release（旧容器一般保留为 `lxl-admin-regional-prev`，恢复时 `docker rename` 回来即可）；仅回退前端时把 frontend-current 指向之前目录。旧用户站 API 已退役，早期 Nginx 代理备份只适用于连同旧用户站镜像一起恢复的场景。回退版本不会恢复已变化的业务数据。

PostgreSQL 表结构迁移仍由用户站仓库维护，用户服务继续提供登录、报名、竞猜、商城、视频播放等功能。
