// Whether this Android install must update, may update, or is current. No imports, so it can be
// tested with plain node. Builds come from CI (build N = version 1.0.N); local builds are 0 and
// never prompt.
export type UpdateState = 'required' | 'available' | 'none';

export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map((x) => Number(x) || 0); const pb = b.split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function updateState(o: { build: number; version: string; latestBuild: number | null; minVersion: string | null; laterFor?: number | null }): UpdateState {
  if (!(o.build > 0)) return 'none';
  if (o.minVersion && compareVersions(o.version, o.minVersion) < 0) return 'required';
  if (o.latestBuild && o.latestBuild > o.build && o.laterFor !== o.latestBuild) return 'available';
  return 'none';
}
