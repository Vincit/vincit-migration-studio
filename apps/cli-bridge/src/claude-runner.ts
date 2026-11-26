import { spawn } from 'node:child_process';
import type { Runner } from '@mms/ai-harness';

export interface ClaudeRunnerOptions {
  /** Executable name. Fixed by the bridge, never taken from a request. */
  readonly command?: string;
  readonly timeoutMs?: number;
}

/**
 * Runs the Claude CLI headless: no shell, prompt on stdin, only the web tools allowed.
 * The CLI prints one JSON object whose `result` field holds the model's answer.
 */
export function createClaudeRunner(options: ClaudeRunnerOptions = {}): Runner {
  const command = options.command ?? 'claude';
  const timeoutMs = options.timeoutMs ?? 15 * 60_000;
  return (prompt, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('The run was cancelled.'));
      const child = spawn(
        command,
        ['-p', '--output-format', 'json', '--allowedTools', 'WebSearch,WebFetch'],
        { stdio: ['pipe', 'pipe', 'pipe'], shell: false },
      );
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`Claude CLI timed out after ${timeoutMs} ms.`));
      }, timeoutMs);
      const onAbort = () => {
        child.kill('SIGTERM');
        reject(new Error('The run was cancelled.'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (err += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new Error(`Could not start Claude CLI: ${e.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (code !== 0) return reject(new Error(`Claude CLI exited with ${code}: ${err.slice(0, 500)}`));
        try {
          const parsed = JSON.parse(out) as { result?: unknown; is_error?: boolean };
          if (parsed.is_error || typeof parsed.result !== 'string') {
            return reject(new Error('Claude CLI returned an error result.'));
          }
          resolve(parsed.result);
        } catch {
          reject(new Error('Claude CLI output was not JSON.'));
        }
      });
      // Killing the CLI while the prompt is still being written must not crash the bridge.
      child.stdin.on('error', () => undefined);
      child.stdin.end(prompt);
    });
}
