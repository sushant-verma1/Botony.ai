import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { connectionString } from "./config.js";

const workerDatabase = new AsyncLocalStorage<PrismaClient>();

function createClient(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

const nodeClient = process.env.CLOUDFLARE_WORKER === "true" ? null : createClient();

const prisma: PrismaClient = nodeClient ?? new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = workerDatabase.getStore();
    if (!client) throw new Error("Database access requires a Workers request context");
    const value = Reflect.get(client, property, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export async function withWorkerDatabase<T>(run: () => Promise<T>): Promise<{
  result: T;
  close: () => Promise<void>;
}> {
  const client = createClient();
  try {
    const result = await workerDatabase.run(client, run);
    return { result, close: () => client.$disconnect() };
  } catch (error) {
    await client.$disconnect();
    throw error;
  }
}

if (nodeClient) {
  process.on("exit", () => { void nodeClient.$disconnect(); });
}

export { prisma };
