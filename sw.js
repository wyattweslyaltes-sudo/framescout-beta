/*
 * Keeps a complete copy of FrameScout on the device. The build fills in the lists below.
 *
 * Shell   one cache per version, stored in full or not at all.
 * Models  one shared cache. File names carry their content hash, so versions can share files.
 * State   which version last started properly. A version that never starts is replaced by the last good one.
 *
 * Only files on these lists are ever stored. Photos and clips never pass through here.
 * A new version waits until the page asks for it. All names carry the scope, because hosts such as
 * github.io put several apps on one origin.
 */
const BUILD = 'b102d4b606';
const SHELL_FILES = ["./","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","icons/apple-touch-icon.png","icons/dusk.jpg"];
const MODEL_FILES = {"vision/film-7a07e99a1a.js":"7a07e99a1ab5bb8f9067391b5877d4ecd4b25b0d9980aec71f1ae76cd4fd019d","vision/practice-car-44f64223a4.jpg":"44f64223a479b43f9ca13284653103a3e08ee1e15047be69e44f8d8fab784e33","vision/practice-cup-0094cd41f4.jpg":"0094cd41f457eeadb32e1303bbfc759d9dcf8cd2b0dd2836d9d9e6751c86b0fd","vision/practice-harbor-d0c08ebc9b.jpg":"d0c08ebc9b8601eb4850670b65a02e73d3d99ae98f9ae0f2ecbbfb2a0a8ff290","vision/practice-jar-e1a1f73f44.jpg":"e1a1f73f44c7e7fb31fa3c4e588be5c11020a7785b15c733ea2d2533c431b4bd","vision/practice-light-0d6f4b7252.jpg":"0d6f4b7252789d764119ebd2283fa446ba3c96bd7b6f6afd455e12afa89fc3e0","vision/practice-night-b1b14d681f.jpg":"b1b14d681f060e4cfe14fed69072ecdc5dbd075fc7782445826c020092a87bae","vision/practice-plane-11205774e2.jpg":"11205774e2f8fce0fce192f0391da4009702166e42f3f8714922d7d3a5e4102d","vision/practice-rider-cb26007f4d.jpg":"cb26007f4d8153791d990d7bb87eb8edd9497cffa7b277ddd965ca1b02bb9cde","vision/practice-road-36b68fee51.jpg":"36b68fee51736df57c5b6f3d9fb1b0aa5bacfd46dc652d9497d65e7a2acaa928","vision/practice-shade-c8e60e967f.jpg":"c8e60e967fa0b5f7415ae2fccd263ba332ea841c07154dc1bda579a12453474e","vision/worker-2e9a2e3327.js":"2e9a2e3327a82b1a7df10d634916c2adb8f477a3a5b2bbcd3f28ba4419820ef7","vision/wasm-f00ec4731f.js":"c566469f8d23963d0d822a7348557f24ab47ac565c9e60f7559cac9fb01a9b20","vision/detector-0720bf247b.js":"19652b449fc162cd1550cacca4a3b6f0bfb2e6e511c688d02bb8e720ba7b44c8","vision/face-b4578f3594.js":"51f304361bc40689ebaf034d262e84a928b2a443795b219ae48ec5a721b0bafc","vision/segmenter-e24338a717.js":"6222113134c2d273d02f864a7db5a8e7b564dd7c04eb201f44ca30ec85d1c6e8"}; // { url: sha-256 }
const PREFIX = `framescout-beta:${new URL(self.registration.scope).pathname}:`;
const shellName = (build) => `${PREFIX}shell:${build}`;
const SHELL = shellName(BUILD);
const MODELS = PREFIX + 'models';
const STATE = PREFIX + 'state';
const MODEL_URLS = Object.keys(MODEL_FILES);
const PRIVATE = ['admin', 'account', 'auth', 'waitlist', 'privacy', 'terms', 'api', 'rest', 'storage'];
const at = (file) => new URL(file, self.registration.scope).href;

/* ---------- which version works ---------- */

/** { good: last version that started, trying: version being tried, tries } */
const readState = async () => (await (await (await caches.open(STATE)).match(at('boot-state')))?.json().catch(() => null)) ?? { good: null, trying: null, tries: 0 };
const writeState = async (s) => (await caches.open(STATE)).put(at('boot-state'), new Response(JSON.stringify(s)));

/* ---------- storing ---------- */

/** Returns a clean copy of a response, or throws. Copies carry no redirect mark, which Safari refuses for pages. */
async function copyOf(file, res) {
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  const body = await res.arrayBuffer();
  if (!body.byteLength) throw new Error(`${file}: empty`);
  if (file === './') {
    // During a release a host may briefly serve the new worker with the old page. That must not be stored.
    const html = new TextDecoder().decode(body);
    if (!html.includes(`name="framescout-build" content="${BUILD}"`) || !html.includes('</html>')) throw new Error('the page is from another version');
  }
  if (MODEL_FILES[file] && (await digest(body)) !== MODEL_FILES[file]) throw new Error(`${file}: damaged`);
  return new Response(body, { headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' } });
}
const digest = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Everything is fetched and checked before the first file is written, so a failure leaves nothing half done. */
async function storeShell() {
  const files = await Promise.all(SHELL_FILES.map(async (f) => [f, await copyOf(f, await fetch(at(f), { cache: 'reload' }))]));
  const c = await caches.open(SHELL);
  for (const [f, r] of files) await c.put(at(f), r);
}

async function storeModels() {
  const c = await caches.open(MODELS);
  for (const f of MODEL_URLS) {
    if (await c.match(at(f))) continue;
    // The browser may still keep a wrong answer from a hotel or train sign-in page. Then, and only then, the file is asked for past that memory.
    const fresh = await copyOf(f, await fetch(at(f))).catch(async () => copyOf(f, await fetch(at(f), { cache: 'reload' })));
    await c.put(at(f), fresh.clone()).catch(async (e) => {
      // Full. Files from older versions are the only thing here that may make room.
      if (!(await dropOldModels())) throw e;
      await c.put(at(f), fresh);
    });
  }
  await dropOldModels();
}
/** Only once this version has proved itself; until then the last good version may still need its files. */
async function dropOldModels() {
  if ((await readState()).good !== BUILD || self.registration.waiting || self.registration.installing) return false;
  const c = await caches.open(MODELS);
  const keep = new Set(MODEL_URLS.map(at));
  const old = (await c.keys()).filter((r) => !keep.has(r.url));
  await Promise.all(old.map((r) => c.delete(r)));
  return old.length > 0;
}

/** Reads every file back. This is the only basis for saying that something works offline. */
async function readBack(name, files) {
  if (!(await caches.has(name))) return false;
  const c = await caches.open(name);
  for (const f of files) {
    const r = await c.match(at(f));
    try { if (!r) return false; await copyOf(f, r); } catch { await c.delete(at(f)); return false; }
  }
  return true;
}
async function report() {
  let shell = await readBack(SHELL, SHELL_FILES);
  if (!shell) shell = await storeShell().then(() => readBack(SHELL, SHELL_FILES), () => false);
  return { build: BUILD, shell, models: await readBack(MODELS, MODEL_URLS) };
}

/* ---------- life of a version ---------- */

self.addEventListener('install', (e) => e.waitUntil(storeShell().catch(async (err) => {
  await caches.delete(SHELL);
  throw err;
})));

/** Old shells go only after a version has started. Doing it while activating would make the page that is opening wait for the disk. */
async function tidy() {
  const { good } = await readState();
  if (self.registration.waiting || self.registration.installing) return;
  const keep = new Set([SHELL, MODELS, STATE, good && shellName(good)]);
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && !keep.has(k)) await caches.delete(k);
}
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

let storing = null;
const jobs = {
  /** The page started. From now on this version is the one to fall back to. */
  async healthy({ build }) {
    const s = await readState();
    if (build !== BUILD) return null;
    if (s.good !== BUILD) await writeState({ good: BUILD, trying: null, tries: 0 });
    await tidy();
    return null;
  },
  async 'store-models'() {
    let problem = null;
    await (storing ??= storeModels().finally(() => { storing = null; })).catch((e) => { problem = String(e?.name === 'QuotaExceededError' ? 'full' : e?.message ?? e); });
    return { ...(await report()), problem };
  },
  check: report,
  async activate() { await self.skipWaiting(); return null; },
};
self.addEventListener('message', (e) => {
  const job = jobs[e.data?.type];
  if (job) e.waitUntil(job(e.data).then((r) => e.ports[0]?.postMessage(r), () => e.ports[0]?.postMessage(null)));
});

/* ---------- serving ---------- */

const stored = async (name, file) => ((await caches.has(name)) ? (await caches.open(name)).match(at(file)) : undefined);

async function page(request) {
  const own = await stored(SHELL, './');
  // The disk can be busy with the models. Then the page opens now and the count of tries is left alone.
  const s = await Promise.race([readState(), new Promise((r) => setTimeout(r, own ? 1500 : 6000, null))]);
  if (!s) return own ?? fetch(request);
  if (own && s.good === BUILD) return own;
  const tries = s.trying === BUILD ? s.tries : 0;
  if (tries >= 2) {
    // This version was opened twice and never got going.
    const other = (s.good && s.good !== BUILD && (await stored(shellName(s.good), './'))) || (await fetch(request).catch(() => null));
    if (other?.ok) return other;
  }
  await writeState({ ...s, trying: BUILD, tries: tries + 1 }).catch(() => undefined);
  return own ?? fetch(request);
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || request.headers.has('range')) return;
  // Accounts, sign-in, the founder page, the waitlist, the privacy policy and the terms always talk to the network themselves. Nothing of theirs is kept or replaced here.
  if (request.headers.has('authorization') || PRIVATE.some((p) => url.href === at(p) || url.href.startsWith(at(p + '/')))) return;
  url.search = url.hash = '';
  if (request.mode === 'navigate') {
    if (url.href === at('./') || url.href === at('index.html')) e.respondWith(page(request));
    // A wrong address while offline leads to the app instead of a browser error.
    else e.respondWith(fetch(request).catch(() => Response.redirect(at('./'))));
    return;
  }
  const name = MODEL_URLS.some((f) => at(f) === url.href) || url.href.startsWith(at('vision/')) ? MODELS : SHELL_FILES.some((f) => at(f) === url.href) ? SHELL : null;
  if (name) e.respondWith((async () => (await caches.has(name)) && (await (await caches.open(name)).match(url.href)) || fetch(request))());
});
