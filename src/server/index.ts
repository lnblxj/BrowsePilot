import { ExtensionBridge } from "./bridge.js";
import { loadConfig } from "./config.js";
import { buildServer } from "./http.js";

const config = loadConfig();
const bridge = new ExtensionBridge({
  token: config.token,
  commandTimeoutMs: config.commandTimeoutMs
});

const app = await buildServer({ bridge });
const address = await app.listen({ host: config.host, port: config.port });

app.server.on("upgrade", (request, socket, head) => {
  bridge.handleUpgrade(request, socket, head);
});

const shutdown = async (): Promise<void> => {
  bridge.close();
  await app.close();
};

process.on("SIGINT", () => {
  void shutdown().then(() => process.exit(0));
});

process.on("SIGTERM", () => {
  void shutdown().then(() => process.exit(0));
});

app.log.info(`BrowsePilot service listening at ${address}`);
