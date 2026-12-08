import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

/**
 * Vite plugin that redirects every import of src/lib/api.ts (regardless of
 * the relative path used by the importer) to src/mocks/mockApi.ts when
 * VITE_USE_MOCKS=true.  Uses the resolveId hook so it fires after Vite has
 * normalised the import to an absolute path.
 */
function mockApiPlugin(enabled: boolean): Plugin {
  if (!enabled) return { name: 'mock-api-noop' };

  const realApiPath  = path.resolve(__dirname, 'src/lib/api.ts');
  const mockApiPath  = path.resolve(__dirname, 'src/mocks/mockApi.ts');

  return {
    name: 'mock-api',
    enforce: 'pre',
    resolveId(source, importer) {
      // Skip when this is already the mock file to avoid infinite loops.
      if (importer && path.resolve(path.dirname(importer), source) === mockApiPath) {
        return null;
      }
      // Vite resolves relative imports to absolute paths before calling hooks;
      // we need to handle both the .js extension (as written in source) and
      // the .ts extension (as resolved on disk).
      const jsForm = realApiPath.replace(/\.ts$/, '.js');
      if (source === realApiPath || source === jsForm) {
        return mockApiPath;
      }
      // Handle relative imports that resolve to the real api file.
      if (importer) {
        const resolved = path.resolve(path.dirname(importer), source);
        if (resolved === realApiPath || resolved === jsForm) {
          return mockApiPath;
        }
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load .env, .env.local, etc. for the current mode so we can read
  // VITE_USE_MOCKS before the bundle is assembled.  Also check process.env
  // so the flag can be passed on the CLI: VITE_USE_MOCKS=true pnpm dev
  const env = loadEnv(mode, process.cwd(), '');
  const useMocks =
    (env.VITE_USE_MOCKS ?? process.env.VITE_USE_MOCKS) === 'true';

  return {
    plugins: [
      mockApiPlugin(useMocks),
      react(),
    ],
    server: {
      port: 5173,
      proxy: {
        // Proxy API calls to the backend during development
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
        '/health': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
    },
    build: {
      target: 'es2022',
      // Keep internal source files out of public production artifacts.
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom'],
            router: ['react-router-dom'],
          },
        },
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
    },
  };
});
