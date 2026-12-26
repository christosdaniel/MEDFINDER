// Loads Google's JavaScript map once per page, with the browser key the server sends in /config.
let loading: Promise<any> | null = null;
const failed = new Set<() => void>();

export function loadGoogleMaps(key: string): Promise<any> {
  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      w.__mfMapsReady = () => resolve(w.google);
      const sc = document.createElement('script');
      sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=__mfMapsReady`;
      sc.async = true;
      sc.onerror = () => { loading = null; reject(new Error('map')); };
      document.head.appendChild(sc);
    });
    // Google calls this when the key is refused (wrong site, API not enabled, no billing).
    w.gm_authFailure = () => failed.forEach((f) => f());
  }
  return loading;
}

/** Called if Google refuses the key; returns a function that stops listening. */
export function onMapsAuthFailure(f: () => void) { failed.add(f); return () => { failed.delete(f); }; }
