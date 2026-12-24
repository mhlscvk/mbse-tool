import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-ignore — vite-plugin-monaco-editor has non-standard exports
import monacoEditorPlugin from 'vite-plugin-monaco-editor';

export default defineConfig({
  plugins: [
    react(),
    monacoEditorPlugin({ languageWorkers: ['editorWorkerService'] }),
  ],
  server: {
    port: 5173,
    host: true,
    cors: {
      origin: '*',
      allowedHeaders: ['Content-Type', 'Authorization', 'mcp-session-id'],
    },
    proxy: {
      // Local MCP + OAuth discovery, as nginx serves them in production (docs/mcp-oauth.md).
      '/mcp': { target: 'http://localhost:3003', changeOrigin: true },
      '/.well-known/oauth-': { target: 'http://localhost:3003', changeOrigin: true },
      '/api': {
        target: 'http://localhost:3003',
        changeOrigin: true,
      },
      '/diagram': {
        target: 'ws://localhost:3002',
        ws: true,
      },
      '/lsp': {
        target: 'ws://localhost:3001',
        ws: true,
      },
    },
  },
  optimizeDeps: {
    include: ['elkjs/lib/elk.bundled.js'],
  },
  build: {
    rollupOptions: {
      output: {
        // Editor and diagram engine in their own files: a UI change doesn't re-download them. A function,
        // because Vite's preload helper must stay in the chunk every page already loads; inside `monaco`
        // the landing page would fetch the whole editor for it.
        manualChunks(id) {
          if (id.includes('vite/preload-helper') || /node_modules[\\/](?:\.pnpm[\\/])?(react|react-dom|scheduler)[@\\/]/.test(id)) return 'react';
          // Language grammars and modes that Monaco imports on demand stay in their own lazy chunks.
          if (/node_modules[\\/]monaco-editor[\\/]/.test(id)
            && !/basic-languages[\\/]([^\\/]+)[\\/]\1\.js|vs[\\/]language[\\/].*(Mode|LanguageFeatures)\.js/.test(id)) return 'monaco';
          if (/node_modules[\\/]elkjs[\\/]/.test(id)) return 'elk';
          return undefined;
        },
      },
    },
  },
});
