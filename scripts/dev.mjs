import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const backend = path.join(root, 'backend');
const host = '127.0.0.1';
const frontendPort = 5174;
const vite = path.join(root, 'node_modules/vite/bin/vite.js');
const next = path.join(backend, 'node_modules/next/dist/bin/next');

function readEnv(directory, name) {
  const file = path.join(directory, name);
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
}

function localSessionSecret() {
  const name = '.env.dev-session';
  try {
    writeFileSync(
      path.join(root, name),
      `ADMIN_SESSION_SECRET=${randomBytes(48).toString('hex')}\n`,
      {
        flag: 'wx',
        mode: 0o600,
      },
    );
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return readEnv(root, name).ADMIN_SESSION_SECRET || '';
}

async function checkPort(port) {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', (error) =>
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(`端口 ${port} 已被占用，请先停止此前启动的管理端进程。`)
          : error,
      ),
    );
    socket.listen(port, host, () => socket.close(resolve));
  });
}

const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      }).on('error', () => child.kill());
    } else {
      child.kill();
    }
  }
}

function start(label, args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true });
  children.add(child);
  child.once('error', (error) => {
    console.error(`[${label}] 启动失败：${error.message}`);
    stop(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    if (!stopping) {
      console.error(`[${label}] 已退出，正在停止另一项服务。`);
      stop(code || 1);
    }
  });
}

async function main() {
  if (!existsSync(vite)) throw new Error('管理前端缺少依赖，请先在本仓库执行 npm ci。');
  if (!existsSync(next)) throw new Error('管理 API 缺少依赖，请先执行 npm --prefix backend ci。');

  const settings = { ...readEnv(root, '.env'), ...process.env };
  const apiSettings = {
    ...readEnv(backend, '.env'),
    ...readEnv(backend, '.env.local'),
    ...process.env,
  };
  const userRoot = path.resolve(root, settings.LXL_USER_DIR || '../lxlleague');
  const userSettings = readEnv(userRoot, '.env');
  const databaseUrl = apiSettings.DATABASE_URL || userSettings.DATABASE_URL;
  if (!/^postgres(?:ql)?:\/\//.test(databaseUrl || '')) {
    throw new Error('找不到开发数据库，请检查用户端 .env，或在 backend/.env 设置 DATABASE_URL。');
  }

  const db = new URL(databaseUrl);
  if (!apiSettings.DATABASE_URL && !['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname)) {
    throw new Error('用户端 .env 未指向本机 Docker 数据库，请检查其 DATABASE_URL。');
  }

  const apiPort = Number(apiSettings.ADMIN_API_PORT || 3001);
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535 || apiPort === frontendPort) {
    throw new Error('ADMIN_API_PORT 必须是 1–65535 之间且不同于 5174 的端口。');
  }
  await Promise.all([checkPort(frontendPort), checkPort(apiPort)]);

  const requireBackend = createRequire(path.join(backend, 'package.json'));
  const { PrismaClient } = requireBackend('@prisma/client');
  let client;
  try {
    client = new PrismaClient({ datasourceUrl: databaseUrl });
  } catch {
    throw new Error(
      '管理 API 的 Prisma Client 未生成，请执行 npm --prefix backend run db:generate。',
    );
  }
  try {
    await client.$queryRaw`SELECT 1`;
  } catch {
    throw new Error(
      `无法连接开发数据库 ${db.hostname}:${db.port || '5432'}，请检查用户端 Docker 数据库状态和连接配置。`,
    );
  } finally {
    await client.$disconnect();
  }

  const localApi = `http://${host}:${apiPort}`;
  const sessionSecret = apiSettings.ADMIN_SESSION_SECRET || localSessionSecret();
  if (Buffer.byteLength(sessionSecret) < 32) {
    throw new Error('backend/.env 中的 ADMIN_SESSION_SECRET 至少需要 32 字节。');
  }
  const assetDir = path.join(userRoot, 'public', 'assets');
  const uploadDir = path.resolve(userRoot, userSettings.UPLOAD_DIR || 'data/uploads');
  console.log(`[dev] 管理端 http://${host}:${frontendPort} · 管理 API ${localApi}`);
  console.log(`[dev] 数据库 ${db.hostname}:${db.port || '5432'} · Ctrl+C 停止管理端`);

  process.once('SIGINT', () => stop(0));
  process.once('SIGTERM', () => stop(0));
  start('管理 API', [next, 'dev', '--hostname', host, '--port', String(apiPort)], backend, {
    ASSET_DIR: existsSync(assetDir) ? assetDir : '',
    UPLOAD_DIR: uploadDir,
    ...apiSettings,
    DATABASE_URL: databaseUrl,
    ADMIN_SESSION_SECRET: sessionSecret,
  });
  start('管理前端', [vite, '--host', host], root, {
    ...process.env,
    BACKEND_ORIGIN: localApi,
    DEV_HTTPS_KEY: '',
    DEV_HTTPS_CERT: '',
  });
}

main().catch((error) => {
  console.error(`[dev] ${error.message}`);
  stop(1);
});
