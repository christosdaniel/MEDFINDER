// The newest Android build, read from the GitHub release and sent to the app in /config.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';

const { createApp } = await import('../src/app.js');
const { dbReady, closeDb } = await import('../src/db.js');
const { createReleaseLookup, setReleaseLookup } = await import('../src/lib/app-release.js');

const release = (build) => ({ status: 200, json: { build } });
const fakeFetch = (replies) => { const calls = []; const f = async (url) => { calls.push(String(url)); const r = replies.shift() ?? { status: 500, json: {} }; if (r.throws) throw new Error('offline'); return { ok: r.status === 200, status: r.status, json: async () => r.json }; }; f.calls = calls; return f; };

test('reads the build number from the release\'s version.json (not the rate-limited API)', async () => {
  const fetch = fakeFetch([release(57)]);
  const lookup = createReleaseLookup({ fetch, repo: 'o/r' });
  assert.deepEqual(await lookup(), { latestBuild: 57, downloadUrl: 'https://github.com/o/r/releases/download/android-latest/MedFinder.apk' });
  assert.equal(fetch.calls[0], 'https://github.com/o/r/releases/download/android-latest/version.json');
});

test('asks GitHub at most once every 10 minutes', async () => {
  let t = 0;
  const fetch = fakeFetch([release(3), release(4)]);
  const lookup = createReleaseLookup({ fetch, repo: 'o/r', now: () => t });
  assert.equal((await lookup()).latestBuild, 3);
  t = 9 * 60_000; assert.equal((await lookup()).latestBuild, 3);
  t = 11 * 60_000; assert.equal((await lookup()).latestBuild, 4);
  assert.equal(fetch.calls.length, 2);
});

test('GitHub down, or a release with no build number: no update offered, nothing thrown, reason logged', async () => {
  const warned = []; const log = { warn: (m) => warned.push(m) };
  assert.equal(await createReleaseLookup({ fetch: fakeFetch([{ throws: true }]), repo: 'o/r', log })(), null);
  assert.equal(await createReleaseLookup({ fetch: fakeFetch([{ status: 403, json: {} }]), repo: 'o/r', log })(), null);
  assert.match(warned.join(' '), /offline/); assert.match(warned.join(' '), /HTTP 403/);
  assert.equal(await createReleaseLookup({ fetch: fakeFetch([{ status: 404, json: {} }]), repo: 'o/r' })(), null);
  assert.equal(await createReleaseLookup({ fetch: fakeFetch([release('latest')]), repo: 'o/r' })(), null);
});

let base, server;
before(async () => { await dbReady; server = createApp().listen(0); base = `http://localhost:${server.address().port}/api`; });
after(async () => { server.close(); await closeDb(); });

test('/config tells the app the newest build and the minimum version', async () => {
  setReleaseLookup(async () => ({ latestBuild: 12, downloadUrl: 'https://example.gh/MedFinder.apk' }));
  const c = await (await fetch(base + '/config?app=patient')).json();
  assert.deepEqual(c.android, { latestBuild: 12, downloadUrl: 'https://example.gh/MedFinder.apk' });
  assert.equal(c.settings.minAppVersion, '1.0.0');
  setReleaseLookup(async () => null);
  assert.equal((await (await fetch(base + '/config?app=patient')).json()).android, null);
});
