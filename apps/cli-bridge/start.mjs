// Starts the bridge through Vite's SSR loader so the repo's TypeScript sources
// (".js" import suffixes, workspace packages exported as .ts) load without a build
// step and without a new dependency.
import { fileURLToPath, URL } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const vite = await createServer({
  root,
  configFile: false,
  appType: 'custom',
  logLevel: 'warn',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
await vite.ssrLoadModule('/apps/cli-bridge/src/main.ts');
