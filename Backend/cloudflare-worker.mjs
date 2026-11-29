import { httpServerHandler } from "cloudflare:node";
import { DurableObject } from "cloudflare:workers";
import app from "./src/app.ts";
import { withPhotoBindings } from "./src/services/r2-photo.service.ts";
import { prisma, withWorkerDatabase } from "./src/config/db.ts";
import {
  dispatchReminderJob,
  materializeMedicationReminderJobs,
  reconcileMissedDoseEvents,
  recoverStaleReminderJobs,
} from "./src/services/reminder.service.ts";
import { advanceRateLimitWindow } from "./src/services/rate-limit-window.ts";

app.listen(3000);
const server = httpServerHandler({ port: 3000 });

function limitFor(request) {
  if (request.method !== "POST") return null;
  const path = new URL(request.url).pathname.replace(/\/+$/, "").toLowerCase();
  if (path === "/api/auth/login") return { name: "login", limit: 5, windowMs: 900000 };
  if (path === "/api/auth/register") return { name: "register", limit: 3, windowMs: 900000 };
  if (/^\/api\/chat\/(?:message|[^/]+\/message)$/.test(path)) {
    return { name: "chat", limit: 30, windowMs: 60000 };
  }
  if (/^\/api\/attachments\/(?:photo|document|signature|[^/]+\/confirm)$/.test(path)) {
    return { name: "attachment", limit: 20, windowMs: 60000 };
  }
  return null;
}

function errorResponse(request, env, message, status) {
  const response = Response.json({ error: message }, { status });
  const origin = request.headers.get("origin");
  const allowedOrigins = (env.ALLOWED_ORIGINS || "").split(",").map((value) => value.trim());
  if (origin && allowedOrigins.includes(origin)) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Credentials", "true");
    response.headers.append("Vary", "Origin");
  }
  return response;
}

export class CloudflareRateLimiter extends DurableObject {
  async fetch(request) {
    const { limit, windowMs } = await request.json();
    const now = Date.now();
    const allowed = await this.ctx.storage.transaction(async (storage) => {
      const current = await storage.get("window");
      const result = advanceRateLimitWindow(current, now, limit, windowMs);
      await storage.put("window", result.window);
      return result.allowed;
    });
    await this.ctx.storage.setAlarm(now + windowMs);
    return Response.json({ allowed });
  }

  async alarm() {
    const window = await this.ctx.storage.get("window");
    if (window && window.expiresAt > Date.now()) {
      await this.ctx.storage.setAlarm(window.expiresAt);
      return;
    }
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request, env, ctx) {
    const rule = limitFor(request);
    if (rule) {
      try {
        const ip = request.headers.get("cf-connecting-ip") || "unknown";
        const id = env.RATE_LIMITER.idFromName(`${rule.name}:${ip}`);
        const limiter = env.RATE_LIMITER.get(id);
        const result = await limiter.fetch("https://rate-limiter.local/check", {
          method: "POST",
          body: JSON.stringify({ limit: rule.limit, windowMs: rule.windowMs }),
        });
        if (!result.ok) return errorResponse(request, env, "Rate limiting unavailable.", 503);
        const { allowed } = await result.json();
        if (!allowed) {
          return errorResponse(request, env, "Too many requests. Please wait a moment and try again.", 429);
        }
      } catch (error) {
        console.error("Rate limiter unavailable", error instanceof Error ? error.message : "unknown error");
        return errorResponse(request, env, "Rate limiting unavailable.", 503);
      }
    }
    const { result: response, close } = await withPhotoBindings(env, () => withWorkerDatabase(() => server.fetch(request, env, ctx)));
    if (!response.body) {
      await close();
      return response;
    }
    const reader = response.body.getReader();
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            await close();
            controller.close();
          } else {
            controller.enqueue(chunk.value);
          }
        } catch (error) {
          await close();
          controller.error(error);
        }
      },
      async cancel(reason) {
        try {
          await reader.cancel(reason);
        } finally {
          await close();
        }
      },
    });
    return new Response(body, response);
  },
  scheduled(controller, _env, ctx) {
    ctx.waitUntil((async () => {
      const { close } = await withWorkerDatabase(async () => {
        if (controller.cron === "0 * * * *") {
          await materializeMedicationReminderJobs();
          await reconcileMissedDoseEvents();
          return;
        }
        await recoverStaleReminderJobs();
        const jobs = await prisma.reminderJob.findMany({
          where: { status: "PENDING", scheduledFor: { lte: new Date() } },
          select: { id: true },
          orderBy: { scheduledFor: "asc" },
          take: 50,
        });
        for (const job of jobs) {
          try {
            await dispatchReminderJob(job.id);
          } catch (error) {
            console.error("Reminder dispatch failed", error instanceof Error ? error.message : "unknown error");
          }
        }
      });
      await close();
    })());
  },
};
