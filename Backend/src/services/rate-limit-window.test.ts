import { describe, expect, it } from "vitest";
import { advanceRateLimitWindow } from "./rate-limit-window.js";

describe("Cloudflare rate-limit window", () => {
  it("enforces the threshold and resets at the window boundary", () => {
    let result = advanceRateLimitWindow(undefined, 1000, 2, 60000);
    expect(result.allowed).toBe(true);
    result = advanceRateLimitWindow(result.window, 2000, 2, 60000);
    expect(result.allowed).toBe(true);
    result = advanceRateLimitWindow(result.window, 3000, 2, 60000);
    expect(result.allowed).toBe(false);
    result = advanceRateLimitWindow(result.window, 61000, 2, 60000);
    expect(result).toEqual({ window: { count: 1, expiresAt: 121000 }, allowed: true });
  });
});
