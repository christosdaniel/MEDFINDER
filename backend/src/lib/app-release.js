// The newest Android build. CI attaches version.json ({ "build": N }) to the "android-latest"
// GitHub release; release downloads aren't held to the API's 60-an-hour limit for servers
// without a token. Cached for 10 minutes; if GitHub can't be reached no update is offered.
const TEN_MINUTES = 10 * 60_000;

export function createReleaseLookup({ fetch = globalThis.fetch, repo = process.env.GITHUB_REPO || 'christosdaniel/MEDFINDER', now = Date.now, timeoutMs = 5000, log = console } = {}) {
  const base = `https://github.com/${repo}/releases/download/android-latest`;
  let cached = null; let at = -Infinity;
  return async function latestAndroidRelease() {
    if (now() - at < TEN_MINUTES) return cached;
    let result = null;
    try {
      const res = await fetch(`${base}/version.json`, { headers: { 'User-Agent': 'medfinder-api' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) {
        const build = Number((await res.json())?.build);
        if (Number.isInteger(build) && build > 0) result = { latestBuild: build, downloadUrl: `${base}/MedFinder.apk` };
      } else log.warn?.(`app release lookup: HTTP ${res.status}`);
    } catch (e) { log.warn?.(`app release lookup: ${e?.message || e}`); }
    cached = result; at = now();
    return result;
  };
}

// Under the test runner nothing goes to GitHub; tests set their own lookup.
let lookup = process.env.NODE_TEST_CONTEXT ? async () => null : createReleaseLookup();
export const latestAndroidRelease = () => lookup();
export const setReleaseLookup = (fn) => { lookup = fn; };
