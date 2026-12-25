import { NextFunction, Request, Response } from "express";

export function createRateLimiter(maxRequests = 60, windowMs = 60_000) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const windowStart = now - windowMs;

    if (hits.size > 10_000) {
      for (const [k, ts] of hits) {
        if (ts.every((t) => t <= windowStart)) hits.delete(k);
      }
    }

    const timestamps = (hits.get(key) || []).filter((t) => t > windowStart);

    if (timestamps.length >= maxRequests) {
      const retryAfterSec = Math.ceil((timestamps[0] + windowMs - now) / 1000);
      res.setHeader("Retry-After", String(Math.max(1, retryAfterSec)));
      res.status(429).json({
        error: "Too many requests. Please wait a moment before shortening more links.",
      });
      return;
    }

    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}

export const createUrlRateLimiter = createRateLimiter(60, 60_000);
