export interface RateLimitWindow {
  count: number;
  expiresAt: number;
}

export function advanceRateLimitWindow(
  current: RateLimitWindow | undefined,
  now: number,
  limit: number,
  windowMs: number,
): { window: RateLimitWindow; allowed: boolean } {
  const window = !current || now >= current.expiresAt
    ? { count: 1, expiresAt: now + windowMs }
    : { count: current.count + 1, expiresAt: current.expiresAt };
  return { window, allowed: window.count <= limit };
}
