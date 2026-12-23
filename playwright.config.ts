import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  use: { baseURL: 'http://127.0.0.1:4173', channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm start',
    env: {
      PORT: '4173', NODE_ENV: 'test', DATABASE_URL: '', DATABASE_LOCATION: 'memory://',
      SEED_ON_START: '1', GENIE_MODEL_API_KEY: '',
    },
    url: 'http://127.0.0.1:4173/api/health',
  },
})
