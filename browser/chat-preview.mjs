// Serves a build whose provider address points back to this machine, for
// simulated users and manual checks. Never publish its output.
// Usage: HAIR_STILLS_PORT=47772 node browser/chat-preview.mjs (after npm run build)
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewPort, previewServer } from '../server.mjs';
import { answer } from './mock-provider.mjs';

const port = previewPort(process.env.HAIR_STILLS_PORT);
const directory = await mkdtemp(join(tmpdir(), 'hair-stills-mock-'));
await cp(fileURLToPath(new URL('../dist/', import.meta.url)), directory, { recursive: true });
const module = join(directory, 'ai-provider.mjs');
const source = await readFile(module, 'utf8');
const real = 'https://api.openai.com/v1/responses';
if (source.split(`'${real}'`).length !== 2) throw new Error('The provider address moved. Update this preview.');
// The page may only connect to its own origin, so the stand-in address follows the
// one in the address bar, whether that is localhost or 127.0.0.1.
// Simulated users share a browser pane that is often covered. Report the page as
// visible, as it would be for the person using it.
const visible = `Object.defineProperties(document, { hidden: { get: () => false }, visibilityState: { get: () => 'visible' } });
document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true);
`;
await writeFile(module, visible + source.replace(`'${real}'`, "location.origin + '/mock/responses'"));
// The changed file no longer matches the offline manifest, so skip the worker.
await rm(join(directory, 'sw.js'));

const files = await previewServer(directory);
const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/mock/responses') void answer(request, response, 150);
  else files.emit('request', request, response);
});
server.listen(port, '127.0.0.1', () => console.log(`Mock Chat preview at http://127.0.0.1:${port}/`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  await rm(directory, { recursive: true, force: true });
  process.exit();
});
