import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import type { JsonValue } from "../shared/protocol.js";
import type { ExtensionBridge } from "./bridge.js";
import {
  clickBodySchema,
  commandSchema,
  createTabBodySchema,
  dragBodySchema,
  fillBodySchema,
  keyBodySchema,
  navigateBodySchema,
  scrollBodySchema,
  tabIdParamsSchema
} from "./schemas.js";

interface BuildServerOptions {
  bridge: ExtensionBridge;
}

export async function buildServer({ bridge }: BuildServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info"
    }
  });

  await app.register(cors, {
    origin: false
  });

  app.get("/health", async () => ({
    ok: true,
    connectedExtensions: bridge.listClients().filter((client) => client.readyState === "open").length
  }));

  app.get("/test-agent", async (_request, reply) => {
    const html = await readFile(resolve("dist/test-agent/test-agent.html"), "utf8");
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get("/test-agent.js", async (_request, reply) => {
    const script = await readFile(resolve("dist/test-agent/test-agent.js"), "utf8");
    return reply.type("application/javascript; charset=utf-8").send(script);
  });

  app.get("/api/v1/sessions", async () => ({
    sessions: bridge.listClients()
  }));

  app.post("/api/v1/commands", async (request) => {
    const command = commandSchema.parse(request.body);
    return {
      ok: true,
      result: await bridge.send(command)
    };
  });

  app.get("/api/v1/tabs", async () => ({
    ok: true,
    result: await bridge.send({ action: "tabs.list" })
  }));

  app.post("/api/v1/tabs", async (request) => {
    const body = createTabBodySchema.parse(request.body ?? {});
    return {
      ok: true,
      result: await bridge.send({
        action: "tabs.create",
        payload: {
          ...(body.url ? { url: body.url } : {}),
          ...(body.active !== undefined ? { active: body.active } : {})
        }
      })
    };
  });

  app.post("/api/v1/tabs/:tabId/activate", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    return {
      ok: true,
      result: await bridge.send({ action: "tabs.activate", tabId: params.tabId })
    };
  });

  app.delete("/api/v1/tabs/:tabId", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    return {
      ok: true,
      result: await bridge.send({ action: "tabs.close", tabId: params.tabId })
    };
  });

  app.post("/api/v1/tabs/:tabId/navigate", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    const body = navigateBodySchema.parse(request.body);
    return {
      ok: true,
      result: await bridge.send({
        action: "page.navigate",
        tabId: params.tabId,
        payload: { url: body.url }
      })
    };
  });

  app.post("/api/v1/tabs/:tabId/back", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    return { ok: true, result: await bridge.send({ action: "page.back", tabId: params.tabId }) };
  });

  app.post("/api/v1/tabs/:tabId/forward", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    return { ok: true, result: await bridge.send({ action: "page.forward", tabId: params.tabId }) };
  });

  app.post("/api/v1/tabs/:tabId/reload", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    return { ok: true, result: await bridge.send({ action: "page.reload", tabId: params.tabId }) };
  });

  app.get("/api/v1/tabs/:tabId/snapshot", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    return { ok: true, result: await bridge.send({ action: "page.snapshot", tabId: params.tabId }) };
  });

  app.post("/api/v1/tabs/:tabId/click", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    const body = clickBodySchema.parse(request.body);
    return { ok: true, result: await bridge.send({ action: "page.click", tabId: params.tabId, payload: toPayload(body) }) };
  });

  app.post("/api/v1/tabs/:tabId/fill", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    const body = fillBodySchema.parse(request.body);
    return { ok: true, result: await bridge.send({ action: "page.fill", tabId: params.tabId, payload: toPayload(body) }) };
  });

  app.post("/api/v1/tabs/:tabId/scroll", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    const body = scrollBodySchema.parse(request.body ?? {});
    return { ok: true, result: await bridge.send({ action: "page.scroll", tabId: params.tabId, payload: toPayload(body) }) };
  });

  app.post("/api/v1/tabs/:tabId/drag", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    const body = dragBodySchema.parse(request.body);
    return { ok: true, result: await bridge.send({ action: "page.drag", tabId: params.tabId, payload: toPayload(body) }) };
  });

  app.post("/api/v1/tabs/:tabId/key", async (request) => {
    const params = tabIdParamsSchema.parse(request.params);
    const body = keyBodySchema.parse(request.body);
    return { ok: true, result: await bridge.send({ action: "page.key", tabId: params.tabId, payload: toPayload(body) }) };
  });

  app.setErrorHandler((error, _request, reply) => {
    const statusCode = isZodError(error) ? 400 : statusCodeFor(error);
    void reply.status(statusCode).send({
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  });

  return app;
}

function toPayload(value: Record<string, unknown>): Record<string, JsonValue> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Record<string, JsonValue>;
}

function isZodError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "issues" in error;
}

function statusCodeFor(error: unknown): number {
  if (typeof error === "object" && error !== null && "statusCode" in error) {
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === "number") {
      return statusCode;
    }
  }

  return 500;
}
