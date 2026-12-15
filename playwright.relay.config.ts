// playwright.relay.config.ts — used only by tests/relay/run.ts (`npm run relay`).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/relay',
  testMatch: 'relay.spec.ts',
  outputDir: './test-results/latest-relay',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'line',
  use: { headless: false, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
