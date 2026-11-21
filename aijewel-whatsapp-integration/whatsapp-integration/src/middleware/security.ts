import type { Request, Response, NextFunction } from "express";

/** Basic hardening headers (the useful subset of what helmet sets), with no extra package. */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.removeHeader("X-Powered-By");
  next();
}

/**
 * Fixed-window rate limiter held in memory (fine for one server process; see README for when Redis is needed).
 * Keyed by client IP. Returns 429 with a Retry-After header.
 */
export function rateLimit(maxPerMinute: number, opts: { now?: () => number } = {}) {
  const now = opts.now || Date.now;
  const hits = new Map<string, { count: number; resetAt: number }>();
  let sweepAt = now() + 60_000;
  return (req: Request, res: Response, next: NextFunction) => {
    const t = now();
    if (t > sweepAt) { for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k); sweepAt = t + 60_000; }
    const key = String((req as any).ip || (req as any).socket?.remoteAddress || "unknown");
    let h = hits.get(key);
    if (!h || h.resetAt <= t) { h = { count: 0, resetAt: t + 60_000 }; hits.set(key, h); }
    h.count++;
    if (h.count > maxPerMinute) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((h.resetAt - t) / 1000))));
      return res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
    }
    next();
  };
}
