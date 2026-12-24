import { defineConfig } from 'vitest/config';
import { pdfDecoders } from './tools/pdf-older.ts';
import { versioning } from './tools/versioning.ts';

export default defineConfig({
  plugins: [versioning(), pdfDecoders()],
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  define: {
    __APP_VERSION__: JSON.stringify('test'),
    __APP_COMMIT__: JSON.stringify('test'),
    __TURN__: JSON.stringify(''),
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // whole lessons take a few seconds each on a quiet machine, and it is not always quiet
    testTimeout: 60_000,
  },
});
