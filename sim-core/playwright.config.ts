import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './src/tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['html', { outputFolder: 'playwright-report' }],
    ['list']
  ],
  use: {
    channel: 'chrome', // 使用系统 Chrome（离线环境无 playwright 下载源）
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'simulation-core',
      testMatch: /.*\.spec\.ts/,
    },
  ],
});
