import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { opencodeLocalBridge } from './scripts/opencodeLocalBridge.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const opencodeUrl =
    process.env.OPENCODE_SERVER_URL ?? env.OPENCODE_SERVER_URL ?? 'http://127.0.0.1:4096'
  const opencodePassword =
    process.env.OPENCODE_SERVER_PASSWORD ?? env.OPENCODE_SERVER_PASSWORD ?? 'opencode-local'
  const opencodeUsername =
    process.env.OPENCODE_SERVER_USERNAME ?? env.OPENCODE_SERVER_USERNAME ?? 'opencode'
  const authorization = `Basic ${Buffer.from(
    `${opencodeUsername}:${opencodePassword}`,
  ).toString('base64')}`

  return {
    // Packaged Electron windows load index.html over file://, so assets must be relative.
    base: './',
    plugins: [react(), opencodeLocalBridge()],
    build: {
      // This is a local desktop client; one ~600 kB chunk is acceptable.
      chunkSizeWarningLimit: 800,
    },
    server: {
      proxy: {
        '/opencode-api': {
          target: opencodeUrl,
          changeOrigin: true,
          headers: {
            Authorization: authorization,
          },
          rewrite: (path) => path.replace(/^\/opencode-api/, ''),
        },
      },
    },
  }
})