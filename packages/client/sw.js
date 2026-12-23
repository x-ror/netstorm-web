/**
 * The service worker: it keeps the files of one build, so that the game starts and plays without a
 * network. While there is one, everything comes from it as before, but for the files named by their
 * contents. The build (offline.ts) puts in front of this file `FILES`, the path of every file kept
 * with the start of its SHA-256, and `BUILD`, the name of the build.
 */
const PREFIX = 'netstorm-';
const HEX = 16;
const NAME = PREFIX + BUILD;
const { scope } = self.registration;

/** Where a file is kept: its contents are part of the name, so a later build takes it over. */
const keyOf = (path) => `${scope}${path}?${FILES[path]}`;

async function hashOf(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(HEX).padStart(2, '0')).join('');
}

async function keep(store, path) {
  const key = keyOf(path);
  const kept = await caches.match(key);

  if (kept) {
    await store.put(key, kept);
    return;
  }

  // A page is asked for by its folder, as the browser does.
  const response = await fetch(scope + path.replace(/index\.html$/, ''), { cache: 'no-cache' });
  const bytes = await response.arrayBuffer();

  // Another build may be half uploaded: what is kept is one build whole, or nothing.
  if (!response.ok || !(await hashOf(bytes)).startsWith(FILES[path])) {
    throw new Error(`${response.status} ${path}: not of this build`);
  }

  const headers = { 'Content-Type': response.headers.get('Content-Type') ?? '' };
  await store.put(key, new Response(bytes, { headers }));
}

async function keepAll() {
  const store = await caches.open(NAME);
  await Promise.all(Object.keys(FILES).map((path) => keep(store, path)));
}

async function dropOthers() {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(PREFIX) && name !== NAME)
      .map((name) => caches.delete(name)),
  );
  await self.clients.claim();
}

/** The path of a file kept, from its address; null for anything else. */
function pathOf(address) {
  const url = address.split(/[?#]/)[0];

  if (!url.startsWith(scope)) {
    return null;
  }

  const path = url.slice(scope.length).replace(/(^|\/)$/, '$1index.html');
  return Object.hasOwn(FILES, path) ? path : null;
}

async function answer(request, path) {
  const named = path.startsWith('assets/');

  if (named) {
    const kept = await caches.match(keyOf(path));

    if (kept) {
      return kept;
    }
  }

  try {
    return await fetch(request);
  } catch (error) {
    const kept = await caches.match(keyOf(path));

    if (kept) {
      return kept;
    }

    throw error;
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(keepAll());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(dropOthers());
});

self.addEventListener('fetch', (event) => {
  const path = event.request.method === 'GET' ? pathOf(event.request.url) : null;

  if (path !== null) {
    event.respondWith(answer(event.request, path));
  }
});
