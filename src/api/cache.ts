/** Tiny localStorage cache with expiry. Failures (private mode, quota) are ignored. */
const PREFIX = "songwave:";

export function cacheGet<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return undefined;
    const { v, exp } = JSON.parse(raw) as { v: T; exp: number };
    if (exp && Date.now() > exp) {
      localStorage.removeItem(PREFIX + key);
      return undefined;
    }
    return v;
  } catch {
    return undefined;
  }
}

export function cacheSet<T>(key: string, value: T, ttlDays = 30): void {
  try {
    const exp = ttlDays > 0 ? Date.now() + ttlDays * 86_400_000 : 0;
    localStorage.setItem(PREFIX + key, JSON.stringify({ v: value, exp }));
  } catch {
    /* ignore */
  }
}
