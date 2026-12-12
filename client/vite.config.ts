import { defineConfig, loadEnv } from 'vite'
import { localMatchHttp } from './dev/localMatchHttp'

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
    return { server, plugins: [localMatchHttp(MATCH_DEV_WORKER_PORT)] }
  }

  const { default: react } = await import('@vitejs/plugin-react-swc')
  return { server, plugins: [react()] }
})
