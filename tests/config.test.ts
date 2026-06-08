import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/server/config.js";

describe("loadConfig", () => {
  it("uses safe local defaults", () => {
    const config = loadConfig({});

    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(17777);
    expect(config.commandTimeoutMs).toBe(15000);
    expect(config.token).toBeUndefined();
  });

  it("reads environment overrides", () => {
    const config = loadConfig({
      BROWSER_TOOL_HOST: "127.0.0.2",
      BROWSER_TOOL_PORT: "18888",
      BROWSER_TOOL_TOKEN: "secret",
      BROWSER_TOOL_COMMAND_TIMEOUT_MS: "3000"
    });

    expect(config.host).toBe("127.0.0.2");
    expect(config.port).toBe(18888);
    expect(config.token).toBe("secret");
    expect(config.commandTimeoutMs).toBe(3000);
  });
});
