// The newest Android build, from the "android-latest" GitHub release that CI publishes
// ("MedFinder for Android (build N)"). Cached for 10 minutes; if GitHub can't be reached the
// app is simply not offered an update.
const TEN_MINUTES = 10 * 60_000;

export function createReleaseLookup({ fetch = globalThis.fetch, repo = process.env.GITHUB_REPO || 'christosdaniel/MEDFINDER', now = Date.now, timeoutMs = 5000 } = {}) {
  let cached = null; let at = -Infinity;
  return async function latestAndroidRelease() {
    if (now() - at < TEN_MINUTES) return cached;
    let result = null;
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/android-latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'medfinder-api' }, signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const r = await res.json();
        const build = Number(String(r.name ?? '').match(/\bbuild (\d+)\b/)?.[1]);
        const apk = (r.assets ?? []).find((a) => /\.apk$/i.test(a.name ?? ''));
        if (build > 0 && apk?.browser_download_url) result = { latestBuild: build, downloadUrl: apk.browser_download_url };
      }
    } catch { /* offline or slow: no update offered */ }
    cached = result; at = now();
    return result;
  };
}

// Under the test runner nothing goes to GitHub; tests set their own lookup.
let lookup = process.env.NODE_TEST_CONTEXT ? async () => null : createReleaseLookup();
export const latestAndroidRelease = () => lookup();
export const setReleaseLookup = (fn) => { lookup = fn; };
