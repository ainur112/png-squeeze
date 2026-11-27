// worker.ts — one thread, one instance. The kit's wall budget is wall-clock, so the instances are
// squeezed in parallel and each one gets the whole budget instead of a slice of it.
import { parentPort, workerData } from 'node:worker_threads';
import { squeeze } from './squeeze.ts';

try {
  const answer = squeeze(workerData.input, workerData.id, workerData.effort);
  parentPort.postMessage({ answer });
} catch (error) {
  parentPort.postMessage({ error: String(error && error.message ? error.message : error) });
}
