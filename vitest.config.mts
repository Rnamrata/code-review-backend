import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts', 'eval/**/*.spec.ts'],
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 15000,           // the first ESLint instance takes about a second
    env: {
      NODE_ENV: 'test',           // not 'development': no stack traces in responses
      LOG_TO_FILE: 'false',       // tests must not write into ./logs
      LOG_LEVEL: 'error',          // keep test output readable
      LLM_ENABLED: 'false',        // tests must never call a real Ollama
      PMD_ENABLED: 'false',        // nor need Java: the PMD tests turn it on themselves
      RATE_LIMIT_MAX_REQUESTS: '100000' // the suite sends hundreds of requests; the limiter has its own tests
    }
  }
});