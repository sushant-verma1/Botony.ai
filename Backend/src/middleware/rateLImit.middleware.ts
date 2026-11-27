import rateLimit from "express-rate-limit";
import { Request, Response } from "express";
import type { RequestHandler } from "express";
const createLimiter = (options: Parameters<typeof rateLimit>[0]): RequestHandler => {
  if (process.env.CLOUDFLARE_WORKER === "true") {
    return (_req, _res, next) => next();
  }
  return rateLimit(options);
};

const rateLimitHandler = (req: Request, res: Response): void => {
  res.status(429).json({
    error: "Too many requests. Please wait a moment and try again.",
  });
};


export const loginLimiter: RequestHandler = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  handler: rateLimitHandler,
  standardHeaders: true, 
  legacyHeaders: false,
});


export const registerLimiter: RequestHandler = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 3,
  handler: rateLimitHandler,
  standardHeaders: true,
  legacyHeaders: false,
});


export const chatLimiter: RequestHandler = createLimiter({
  windowMs: 60 * 1000,
  max: 30,
  handler: rateLimitHandler,
  standardHeaders: true,
  legacyHeaders: false,
});


export const attachmentLimiter: RequestHandler = createLimiter({
  windowMs: 60 * 1000,
  max: 20,
  handler: rateLimitHandler,
  standardHeaders: true,
  legacyHeaders: false,
});