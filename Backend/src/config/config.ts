import "dotenv/config";

function getEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

function getOptionalEnv(name: string, fallback: string): string {
  const value = process.env[name];
  return value && value.trim() ? value : fallback;
}

function getIntEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

const connectionString = getEnv("DATABASE_URL");
const accessTokenSecret = getEnv("ACCESS_TOKEN_SECRET");
const refreshTokenSecret = getEnv("REFRESH_TOKEN_SECRET");

// Groq is the fallback provider. The model must be vision-capable: image
// attachments follow the same path here as they do on Gemini.
const groqApiKey = getOptionalEnv("GROQ_API_KEY", "");
const groqModel = getOptionalEnv(
  "GROQ_MODEL",
  "qwen/qwen3.8-27b",
);

const geminiApiKey = getOptionalEnv("GEMINI_API_KEY", "");
const geminiModel = getOptionalEnv("GEMINI_MODEL", "gemini-3.6-flash");
const geminiEmbeddingModel = getOptionalEnv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001");

const cloudinaryCloudName = getOptionalEnv("CLOUDINARY_CLOUD_NAME", "");
const cloudinaryApiKey = getOptionalEnv("CLOUDINARY_API_KEY", "");
const cloudinaryApiSecret = getOptionalEnv("CLOUDINARY_API_SECRET", "");

const isProduction = (process.env.NODE_ENV || "development") === "production";

// ClamAV (clamd) — uploads are streamed to it over TCP for scanning.
// If CLAMAV_HOST is unset there is no scanner, and ALLOW_UNSCANNED_UPLOADS
// decides whether that is tolerated. It defaults to false in production so a
// missing scanner fails closed rather than silently accepting every file.
const clamavHost = process.env.CLAMAV_HOST || "";
const clamavPort = getIntEnv("CLAMAV_PORT", 3310);
const clamavTimeoutMs = getIntEnv("CLAMAV_TIMEOUT_MS", 20_000);
const allowUnscannedUploads = process.env.ALLOW_UNSCANNED_UPLOADS
  ? process.env.ALLOW_UNSCANNED_UPLOADS === "true"
  : !isProduction;

// Background sweep of abandoned PENDING uploads. Set to 0 to disable the
// in-process timer when cleanup runs from an external cron instead.
const attachmentCleanupIntervalMs = getIntEnv(
  "ATTACHMENT_CLEANUP_INTERVAL_MS",
  15 * 60 * 1000,
);

// This keeps a rolling reminder horizon in the database. Delivery itself is
// handled separately so a scheduled job is never marked sent prematurely.
const medicationScheduleMaterializationIntervalMs = getIntEnv(
  "MEDICATION_SCHEDULE_MATERIALIZATION_INTERVAL_MS",
  60 * 60 * 1000,
);

// Redis is infrastructure for BullMQ and cross-instance notification fan-out;
// Postgres remains the durable reminder and notification store.
const redisUrl = getOptionalEnv("REDIS_URL", "redis://localhost:6379");
const reminderQueuePrefix = getOptionalEnv("REMINDER_QUEUE_PREFIX", "bull");

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";
const vapidSubject = process.env.VAPID_SUBJECT || "";

// Optional: the app must keep working with no Sentry configured at all.
const sentryDsn = process.env.SENTRY_DSN || "";
const sentryEnvironment = getOptionalEnv(
  "SENTRY_ENVIRONMENT",
  process.env.NODE_ENV || "development",
);

export {
  connectionString,
  accessTokenSecret,
  refreshTokenSecret,
  groqApiKey,
  groqModel,
  geminiApiKey,
  geminiModel,
  geminiEmbeddingModel,
  cloudinaryCloudName,
  cloudinaryApiKey,
  cloudinaryApiSecret,
  clamavHost,
  clamavPort,
  clamavTimeoutMs,
  allowUnscannedUploads,
  attachmentCleanupIntervalMs,
  medicationScheduleMaterializationIntervalMs,
  redisUrl,
  reminderQueuePrefix,
  vapidPublicKey,
  vapidPrivateKey,
  vapidSubject,
  isProduction,
  sentryDsn,
  sentryEnvironment,
  getOptionalEnv,
};
