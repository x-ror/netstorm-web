/**
 * What the game keeps to be played without a network: the list its service worker (sw.js) starts
 * with. Build-time only.
 */
import { createHash } from 'node:crypto';

/** Characters of a SHA-256 that name the contents of a file. */
const HASH = 16;
/** Not kept: the music and the introduction, which are most of the build and which the game plays
 * without, and what is for other sites. */
const LEFT_OUT = /^(music\/|movie\/|social\/|google|robots\.txt|sitemap\.xml)/;

/** The service worker of a build, from the names of its files and its code without the list. */
export function workerOf(
  names: readonly string[],
  read: (name: string) => Uint8Array,
  code: string,
): string {
  const hash = (bytes: Uint8Array | string) =>
    createHash('sha256').update(bytes).digest('hex').slice(0, HASH);
  const kept = names.filter((name) => !LEFT_OUT.test(name)).sort();
  const files = JSON.stringify(Object.fromEntries(kept.map((name) => [name, hash(read(name))])));
  return `const FILES = ${files};\nconst BUILD = '${hash(files + code)}';\n${code}`;
}
