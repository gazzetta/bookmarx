// tests/support/test-server.ts
//
// Starts a throwaway BookMarx backend (API + website) for test runs: its own
// database file, a random JWT secret, and the email, payment and analytics keys
// blanked so .env / .env.local cannot fill them. A test run can never send real
// email, touch PayPal or use the dev database.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';

const website = path.resolve(import.meta.dirname, '../../src/website');

export interface TestServer {
  port: number;
  dbPath: string;
  log: string;
  child: ChildProcess;
  stop(): void;
}

export function portFree(port: number, host?: string): Promise<boolean> {
  return new Promise(resolve => {
    const srv = net.createServer().once('error', () => resolve(false)).once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

export async function startTestServer(opts: { port: number; dbPath: string; log: string; timeoutMs?: number }): Promise<TestServer> {
  const { port, dbPath, log } = opts;
  if (!(await portFree(port))) throw new Error(`port ${port} is in use. Stop whatever is using it (the dev server?) and try again`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development', PORT: String(port), DATABASE_PATH: dbPath,
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    RESEND_API_KEY: '', PAYPAL_CLIENT_ID: '', PAYPAL_CLIENT_SECRET: '', PAYPAL_WEBHOOK_ID: '', PAYPAL_ENVIRONMENT: 'sandbox',
    POLAR_ACCESS_TOKEN: '', POLAR_WEBHOOK_SECRET: '', GOOGLE_ANALYTICS_ID: '', NEXT_PUBLIC_GOOGLE_ANALYTICS_ID: '',
    BOOKMARX_PREMIUM_EMAIL: '', BOOKMARX_PREMIUM_PASSWORD: '',
  };
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, 'w');
  const isWin = process.platform === 'win32';
  const child = spawn(process.execPath, [path.join(website, 'node_modules/tsx/dist/cli.mjs'), 'server.ts'],
    { cwd: website, env, stdio: ['ignore', out, out], detached: !isWin });
  const server: TestServer = {
    port, dbPath, log, child,
    stop() {
      if (child.exitCode !== null) return;
      try {
        if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
        else process.kill(-child.pid!, 'SIGTERM');
      } catch { /* already gone */ }
    },
  };
  const deadline = Date.now() + (opts.timeoutMs ?? 180_000);
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
      // Next.js allows one dev server per project folder.
      if (/access the existing server/i.test(text)) throw new Error('another Next.js dev server is already running from src/website (the dev server?). Stop it first');
      throw new Error(`server exited during start (see ${log})`);
    }
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) {
        await fetch(`http://127.0.0.1:${port}/`).catch(() => {}); // first page compile, so the first website test doesn't time out
        return server;
      }
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  server.stop();
  throw new Error(`server did not answer /health within ${Math.round((opts.timeoutMs ?? 180_000) / 1000)} s (see ${log})`);
}
