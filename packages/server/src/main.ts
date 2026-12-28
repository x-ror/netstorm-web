/** The server of battles between people, by itself: `npm run server`. PORT and HOST change where it
 * listens; SOCKET, the path of a Unix socket, takes the place of both (deploy/battles). ACCOUNTS is
 * the file the accounts are kept in; without it they are gone when the server stops. STATS is the file
 * of the journal (journal.ts), GEOIP the database of countries it reads. */
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { PATH, startServer } from './server.js';

const DEFAULT_PORT = 8787;
const BUILD_LENGTH = 12;
const { SOCKET, PORT, HOST, ACCOUNTS, STATS, GEOIP } = process.env;
/** The start of the SHA-256 of the file that runs: the deploy looks whether it is the latest. */
const build = createHash('sha256')
  .update(readFileSync(process.argv[1]!))
  .digest('hex')
  .slice(0, BUILD_LENGTH);

if (SOCKET) {
  // Left behind by a server that was killed.
  rmSync(SOCKET, { force: true });
}

const { port, close } = await startServer({
  ...(SOCKET
    ? { path: SOCKET }
    : // This machine alone, unless told otherwise.
      { port: Number(PORT ?? DEFAULT_PORT), host: HOST ?? '127.0.0.1' }),
  build,
  accounts: ACCOUNTS,
  journal: STATS,
  geoip: GEOIP,
});
console.log(`Battles on ${SOCKET ?? `port ${port}`}, path ${PATH}, build ${build}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void close().then(() => process.exit(0)));
}
