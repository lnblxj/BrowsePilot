import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { WebSocket } from "ws";

interface CdpResponse<T> {
  id: number;
  result?: T;
  error?: { message: string };
}

interface CdpVersion {
  webSocketDebuggerUrl: string;
}

interface CdpTarget {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

interface HealthResponse {
  ok: boolean;
  connectedExtensions: number;
}

interface CdpClient {
  send<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  close(): void;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const serverPort = Number(process.env.BROWSER_TOOL_PORT ?? "17777");
const cdpPort = Number(process.env.BROWSER_TOOL_CDP_PORT ?? "9335");
const extensionPath = resolve(repoRoot, "dist/extension");
const profilePath = resolve(tmpdir(), `browser-tool-web-agent-${Date.now()}`);

let server: ChildProcess | undefined;
let chrome: ChildProcess | undefined;
let browserCdp: CdpClient | undefined;
let pageCdp: CdpClient | undefined;

try {
  await mkdir(profilePath, { recursive: true });
  server = spawn(process.execPath, ["dist/server/index.js"], {
    cwd: repoRoot,
    stdio: "pipe",
    env: {
      ...process.env,
      BROWSER_TOOL_PORT: String(serverPort),
      BROWSER_TOOL_COMMAND_TIMEOUT_MS: "45000"
    }
  });
  await waitForHealth(0);

  chrome = spawn(chromePath, [
    `--user-data-dir=${profilePath}`,
    `--remote-debugging-port=${cdpPort}`,
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank"
  ]);

  const version = await waitForCdp();
  browserCdp = await connectCdp(version.webSocketDebuggerUrl);
  const loaded = await browserCdp.send<{ id: string }>("Extensions.loadUnpacked", {
    path: extensionPath,
    enableInIncognito: false
  });

  const target = await browserCdp.send<{ targetId: string }>("Target.createTarget", {
    url: `http://127.0.0.1:${serverPort}/test-agent?extensionId=${loaded.id}`
  });
  const pageTarget = await waitForTarget(target.targetId);
  if (!pageTarget.webSocketDebuggerUrl) {
    throw new Error("Test-agent page target has no debugger URL.");
  }

  pageCdp = await connectCdp(pageTarget.webSocketDebuggerUrl);
  await pageCdp.send("Runtime.enable");
  await wait(1000);

  const evaluation = await pageCdp.send<{ result: { value?: unknown } }>("Runtime.evaluate", {
    expression: "window.__browserControlTest.runSmokeTest()",
    awaitPromise: true,
    returnByValue: true
  });

  console.log(
    JSON.stringify(
      {
        extensionId: loaded.id,
        connectedExtensions: (await get<HealthResponse>("/health")).connectedExtensions,
        result: evaluation.result.value
      },
      null,
      2
    )
  );
} finally {
  await browserCdp?.send("Browser.close").catch(() => undefined);
  await wait(1000);
  pageCdp?.close();
  browserCdp?.close();
  await stopProcessTree(chrome);
  await stopChromeByMarkers();
  server?.kill();
  await wait(500);
  await rm(profilePath, { recursive: true, force: true }).catch(() => undefined);
}

async function waitForTarget(targetId: string): Promise<CdpTarget> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const targets = await fetchJson<CdpTarget[]>(`http://127.0.0.1:${cdpPort}/json/list`);
    const target = targets.find((item) => item.id === targetId);
    if (target?.webSocketDebuggerUrl) {
      return target;
    }
    await wait(500);
  }

  throw new Error(`Target ${targetId} did not become debuggable.`);
}

async function connectCdp(url: string): Promise<CdpClient> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolveOpen, rejectOpen) => {
    socket.once("open", resolveOpen);
    socket.once("error", rejectOpen);
  });

  let id = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString()) as CdpResponse<unknown>;
    const request = pending.get(message.id);
    if (!request) {
      return;
    }
    pending.delete(message.id);
    if (message.error) {
      request.reject(new Error(message.error.message));
    } else {
      request.resolve(message.result);
    }
  });

  return {
    send<T>(method: string, params: Record<string, unknown> = {}) {
      id += 1;
      socket.send(JSON.stringify({ id, method, params }));
      return new Promise<T>((resolveSend, rejectSend) => {
        pending.set(id, { resolve: (value) => resolveSend(value as T), reject: rejectSend });
      });
    },
    close() {
      socket.close();
    }
  };
}

async function waitForCdp(): Promise<CdpVersion> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      return await fetchJson<CdpVersion>(`http://127.0.0.1:${cdpPort}/json/version`);
    } catch {
      await wait(500);
    }
  }

  throw new Error("Chrome DevTools endpoint did not become ready.");
}

async function waitForHealth(expectedConnectedExtensions: number): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const health = await get<HealthResponse>("/health");
      if (health.ok && health.connectedExtensions >= expectedConnectedExtensions) {
        return;
      }
    } catch {
      // Keep polling while the server starts.
    }
    await wait(500);
  }

  throw new Error(`Health check did not reach connectedExtensions >= ${expectedConnectedExtensions}.`);
}

async function get<T>(path: string): Promise<T> {
  return fetchJson<T>(`http://127.0.0.1:${serverPort}${path}`);
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

async function stopProcessTree(processToStop: ChildProcess | undefined): Promise<void> {
  if (!processToStop?.pid) {
    return;
  }

  if (process.platform === "win32") {
    await new Promise<void>((resolveKill) => {
      execFile("taskkill", ["/PID", String(processToStop.pid), "/T", "/F"], () => resolveKill());
    });
  } else {
    processToStop.kill("SIGTERM");
  }
}

async function stopChromeByMarkers(): Promise<void> {
  if (process.platform !== "win32") {
    return;
  }

  const escapedProfile = profilePath.replace(/'/g, "''");
  const command = [
    `$profile = '${escapedProfile}'`,
    `$port = ${cdpPort}`,
    "$listeners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue",
    "foreach ($listener in $listeners) { $owner = $listener.OwningProcess; taskkill /PID $owner /T /F | Out-Null }",
    "Get-CimInstance Win32_Process -Filter \"name = 'chrome.exe'\"",
    "| Where-Object { $_.CommandLine -like \"*$profile*\" -or $_.CommandLine -like \"*--remote-debugging-port=$port*\" }",
    "| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
  ].join(" ");

  await new Promise<void>((resolveKill) => {
    execFile("powershell.exe", ["-NoProfile", "-Command", command], () => resolveKill());
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}
