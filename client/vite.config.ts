import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { localMatchHttp } from './dev/localMatchHttp'
import { thirdPartyLicenses } from './build-tools/thirdPartyLicenses'

const watchMapPreviews: Plugin = {
  name: 'watch-map-previews',
  configureServer({ watcher }) {
    // Watch the directory so atomic catalog replacements are picked up.
    watcher.add(fileURLToPath(new URL('../server/src/board/', import.meta.url)))
  },
}

export default defineConfig(async ({ command, mode }) => {
  const { MATCH_DEV_WORKER_PORT = '8787' } = loadEnv(mode, '.', 'MATCH_DEV_');
  const server = {
    fs: {
      allow: ['.', '../shared', '../server/src/board'],
    },
    proxy: {
      '^/api/': {
        target: `http://127.0.0.1:${MATCH_DEV_WORKER_PORT}`,
        ws: true,
        rewrite: (path: string) => path.slice('/api'.length),
      },
    },
  }

  // The browser preview uses Vite's built-in TSX transform.
  if (command === 'serve' && mode === 'browser') {
    return { server, plugins: [watchMapPreviews, localMatchHttp(MATCH_DEV_WORKER_PORT)] }
  }

  const { default: react } = await import('@vitejs/plugin-react-swc')
  return { server, plugins: [watchMapPreviews, react(), thirdPartyLicenses] }
})
