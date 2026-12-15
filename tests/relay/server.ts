// tests/relay/server.ts — `npm run relay:server`
//
// Starts the shared relay test server on this machine (port 3015 by default) with
// a fresh database in the temp folder, and keeps it running until Ctrl+C. Other
// machines reach it over the local network; each relay step bridges its own
// localhost:3005 to it, so the normal unpacked test build works unchanged.
//
// Writes test-results/relay/server.json (address, port, database path) so step 1,
// which runs on this machine, can verify the relay account's email and grant it
// premium directly in the database. Deletes the database on exit.
//
// Options: --port <n> (default 3015)

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { startTestServer } from '../support/test-server.ts';

const root = path.resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 3015;

const lan = Object.values(os.networkInterfaces()).flat()
  .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
  .map(i => i.address);
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmarx-relay-'));
const dbPath = path.join(dbDir, 'bookmarx.db');
const stateDir = path.join(root, 'test-results/relay');
const stateFile = path.join(stateDir, 'server.json');
fs.mkdirSync(stateDir, { recursive: true });

const server = await startTestServer({ port, dbPath, log: path.join(stateDir, 'server.log') });
fs.writeFileSync(stateFile, JSON.stringify({ port, addresses: lan, dbPath, pid: process.pid, startedAt: new Date().toISOString() }, null, 2));
console.log(`Relay test server running on port ${port}. Database: ${dbPath}`);
for (const a of lan) console.log(`  reachable as http://${a}:${port}`);
console.log('Stop with Ctrl+C.');

let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  server.stop();
  try { fs.rmSync(stateFile, { force: true }); } catch { /* ignore */ }
  setTimeout(() => {
    try { fs.rmSync(dbDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* ignore */ }
    process.exit(code);
  }, 1000);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
server.child.on('exit', () => { console.error('Relay test server stopped unexpectedly.'); stop(1); });
