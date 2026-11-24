import { fileURLToPath } from 'node:url';
import { createBridge } from './server.js';
import { createClaudeRunner } from './claude-runner.js';

const PORT = Number(process.env['MMS_BRIDGE_PORT'] ?? 5174);
const promptsDir = fileURLToPath(new URL('../../../prompts', import.meta.url));

const server = createBridge({ runner: createClaudeRunner(), promptsDir });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`CLI bridge on http://127.0.0.1:${PORT} (prompts: ${promptsDir})`);
});
