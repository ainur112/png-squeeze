// main.ts — squeeze every screenshot of the set into the smallest exact PNG answer.
//
// Each instance runs in its own worker thread: the budget is wall-clock, so eight instances side by
// side each get the whole budget instead of an eighth of it. Every instance is independent, so the
// order threads finish in cannot change any answer.
import { availableParallelism } from 'node:os';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const EFFORT = { chain: 1800, iterations: 28 };
const WORKERS = Math.max(1, Math.min(8, availableParallelism()));

const queue = readdirSync(INPUT).sort();
let running = 0;
let failed = 0;

function next() {
  const id = queue.shift();
  if (id === undefined) return;
  running++;
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: { id, input: INPUT, effort: EFFORT } });
  worker.on('message', (message) => {
    running--;
    if (message.answer) {
      const answer = Buffer.from(message.answer);
      mkdirSync(join(OUTPUT, id), { recursive: true });
      writeFileSync(join(OUTPUT, id, 'image.png'), answer);
      console.log(`${id} ${answer.length}`);
    } else {
      failed++;
      console.error(`${id} failed: ${message.error}`);
    }
    next();
  });
  worker.on('error', (error) => {
    running--;
    failed++;
    console.error(`${id} failed: ${error.message}`);
    next();
  });
}

if (WORKERS === 1) {
  const { squeeze } = await import('./squeeze.ts');
  for (const id of readdirSync(INPUT).sort()) {
    const answer = squeeze(INPUT, id, EFFORT);
    mkdirSync(join(OUTPUT, id), { recursive: true });
    writeFileSync(join(OUTPUT, id, 'image.png'), answer);
    console.log(`${id} ${answer.length}`);
  }
} else {
  for (let slot = 0; slot < Math.min(WORKERS, queue.length); slot++) next();
  process.on('beforeExit', () => {
    if (queue.length === 0 && running === 0 && failed > 0) process.exitCode = 1;
  });
}
