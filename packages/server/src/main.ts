/** The server of battles between people, by itself: `npm run server`, PORT and HOST to change
 * where it listens. */
import { PATH, startServer } from './server.js';

const DEFAULT_PORT = 8787;
const { port, close } = await startServer({
  port: Number(process.env.PORT ?? DEFAULT_PORT),
  // This machine alone, unless told otherwise.
  host: process.env.HOST ?? '127.0.0.1',
});
console.log(`Battles on port ${port}, path ${PATH}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void close().then(() => process.exit(0)));
}
