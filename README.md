# LXL 联赛管理平台

独立管理系统，包含 React 前端和 `backend/` 管理 API。当前生产入口为 https://8.133.23.125；域名 `lxladmin.cn` 已配置到同一站点，但公网访问被阿里云未备案页面拦截。管理 API 在管理服务器独立运行，暂时共用原用户系统的 PostgreSQL 和 OSS。数据库表结构仍由原项目维护，此仓库不自动执行生产数据库迁移。

前端使用 React 19、TypeScript、Vite 7、Ant Design 6、React Router 7 和 TanStack Query 5；后端使用 Next.js 15、Prisma 6。构建与运行不依赖同级原仓库。管理会话使用独立 HttpOnly Cookie 和密钥，浏览器不保存密码或令牌到 localStorage。

## 当前范围

- 管理员登录、三级权限、用户审核、段位与账号操作。
- 工作台、常规赛事、报名管理、大屏选人 1.0 / 2.0、对阵和赛事管理。
- 战队赛事列表及管理、商品、冠军币充值、竞猜和赞助管理。
- 93 个原有活跃 API 路径已迁入独立后端，包括管理域逻辑和共享依赖；不包含废弃的选人 auction 2.0。

视频上传和删除、社区管理、报名分路、赛事计费、常规赛大屏选人和战队赛名单管理都已接入独立后台。用户站的 `/admin` 和旧选人链接会跳转到独立后台，旧管理 API 已退役。

常规赛事删除仅核心管理员可用，并由后端强制校验。用户管理待审核行只展示通过和拒绝，段位重置单独展示。竞猜开盘在弹窗中操作；工作台、用户及竞猜列表采用统一的紧凑布局。

## 本地开发

使用 Node.js 24。首次检出后，在仓库根目录安装依赖：

```powershell
npm ci
npm --prefix backend ci
```

启动用户端的 Docker 开发数据库后，在管理端根目录执行：

```powershell
npm run dev
```

访问 [本地管理端](http://127.0.0.1:5174)。这个命令同时启动管理前端和管理 API，并把浏览器请求代理到本机 API（默认端口 3001）。用户端服务继续独立运行，两端用同一套开发账号和数据库数据。按 Ctrl+C 停止管理端的两个进程。

默认从同级 `../lxlleague/.env` 读取数据库连接，并复用该仓库的静态资源和上传目录。目录不同时可在管理端根目录的 `.env` 设置 `LXL_USER_DIR`。需要单独指定数据库、API 端口、媒体目录或会话密钥时，使用 `backend/.env`，模板见 `backend/.env.example`。首次启动会自动保存独立的本地管理会话密钥，供后续重启复用。

## 验证

```powershell
npm test
npm run build
npm --prefix backend test
npm --prefix backend run build
npm --prefix backend run test:integration
```

后端集成测试创建独立 PostgreSQL 临时集群，覆盖真实 API、审核、钻石+段位、赛事删除权限、充值事务、赞助、CSRF 和媒体 Range，不连接生产库。需要本机 PostgreSQL 二进制，详情见后端文档。

前端浏览器测试用 `npm run test:e2e`，使用本地内存接口和 Chrome；结果位于 `output/`。部分早期用例仍使用旧页面标题及按钮选择器，不能把当前全部浏览器用例视为已通过。竞猜和删除权限的专项用例已适配当前界面。

## 部署与后续更新

完整的前后端发布命令、健康检查和回退步骤见 [后端部署说明](backend/README.md#后续发布)。只修改 UI 时发布静态前端。修改 `backend/` 时，构建同一份 Linux 后端产物，先更新用户服务器的 `lxl-admin-regional`，再更新管理服务器的 `lxl-admin-backend`。两处健康检查通过后再切换静态前端。数据库密码、OSS 密钥及会话密钥保存在服务器的环境文件中，发布时沿用现有配置。

当前 Nginx 将 `/api/` 经 `lxl-admin-api-relay` SSH 隧道转发到用户服务器上的 `lxl-admin-regional` 容器，`/assets/` 转发到本机独立后端；`frontend-current` 选择前端运行版本。数据库仍由用户服务器维护，不迁表、不搬迁数据库内容。

商城的十款「生涯背景」使用 `/assets/career-backgrounds/` 下的 SVG。发布管理端时把用户端同版本的该目录同步到管理服务器的 `ASSET_DIR`，并通过管理站 HTTPS 检查素材。用户端发布时应用 `202612060004_split_career_backgrounds`，将这十款商品从「铭牌」迁回「生涯背景」，并迁移已有的有效佩戴记录。

称号内置图标使用用户端的 `/assets/title-effects/`，发布管理端时也需同步该目录。自定义图标沿用共用 OSS 的 `/assets/shop-icons/` 上传与读取流程。

原先直接代理用户站点 API 的文档保留在 [历史部署说明](docs/frontend-proxy-legacy.md)，仅供迁移前版本回退参考。独立后端切换后不要使用旧 `stage-host.sh` 覆盖当前 Nginx 配置。

## 目录

```text
src/             管理前端、API 客户端和权限界面
backend/         独立管理 API、业务服务、Prisma schema 和隔离测试
config/          Vite 开发代理
deploy/          宿主机部署、数据库桥、隧道及回退工具
scripts/         本地联调启动和一次性导入工具
tests/           前端单元和浏览器测试
```
