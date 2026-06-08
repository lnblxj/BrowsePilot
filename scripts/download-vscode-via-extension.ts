import { execFile } from "node:child_process";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { WebSocket } from "ws";

type JsonObject = Record<string, unknown>;

interface CdpResponse<T> {
  id: number;
  result?: T;
  error?: { message: string };
}

interface CdpVersion {
  webSocketDebuggerUrl: string;
}

interface HealthResponse {
  ok: boolean;
  connectedExtensions: number;
}

interface ApiResponse<T> {
  ok: boolean;
  result: T;
}

interface TabSummary {
  id: number;
  url?: string;
  title?: string;
}

interface Snapshot {
  title: string;
  url: string;
  text: string;
  links: Array<{ elementId: string; text: string; href: string }>;
}

interface CdpClient {
  send<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  close(): void;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const serverPort = Number(process.env.BROWSER_TOOL_PORT ?? "17777");
const cdpPort = Number(process.env.BROWSER_TOOL_CDP_PORT ?? "9334");
const extensionPath = resolve(repoRoot, "dist/extension");
const profilePath = resolve(tmpdir(), `browser-tool-vscode-${Date.now()}`);
const downloadDir = resolve(repoRoot, "downloads", `vscode-${Date.now()}`);

let server: ChildProcess | undefined;
let chrome: ChildProcess | undefined;
let cdp: CdpClient | undefined;

try {
  await mkdir(profilePath, { recursive: true });
  await mkdir(downloadDir, { recursive: true });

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
  cdp = await connectCdp(version.webSocketDebuggerUrl);
  const loaded = await cdp.send<{ id: string }>("Extensions.loadUnpacked", {
    path: extensionPath,
    enableInIncognito: false
  });
  await cdp.send("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: downloadDir,
    eventsEnabled: true
  });
  await waitForHealth(1);

  const steps: string[] = [];
  const tab = await post<ApiResponse<TabSummary>>("/api/v1/tabs", {
    url: "https://www.bing.com/search?q=Visual%20Studio%20Code%20download",
    active: true
  });
  const tabId = tab.result.id;
  steps.push("Opened Bing search results for query: Visual Studio Code download.");

  let snapshot = {
    ok: true,
    result: await waitForSnapshot(
      tabId,
      (page) => page.url.includes("bing.com/search") && page.text.toLowerCase().includes("visual studio code"),
      45000
    )
  };

  const officialResult = findOfficialResult(snapshot.result);
  if (!officialResult) {
    throw new Error("Could not find the official Visual Studio Code result in search output.");
  }

  await post(`/api/v1/tabs/${tabId}/click`, {
    elementId: officialResult.elementId
  });
  steps.push(`Clicked official search result: ${officialResult.text || officialResult.href}`);

  await wait(5000);
  snapshot = await get<ApiResponse<Snapshot>>(`/api/v1/tabs/${tabId}/snapshot`);
  if (!snapshot.result.url.includes("code.visualstudio.com")) {
    await post(`/api/v1/tabs/${tabId}/navigate`, {
      url: officialResult.href
    });
    await wait(3500);
    snapshot = await get<ApiResponse<Snapshot>>(`/api/v1/tabs/${tabId}/snapshot`);
    steps.push("Navigated to the official result URL after click redirect did not complete.");
  }

  if (!snapshot.result.url.includes("code.visualstudio.com")) {
    throw new Error(`Expected official VS Code site, got ${snapshot.result.url}`);
  }
  steps.push(`Reached official site: ${snapshot.result.title}`);

  const downloadLink = findWindowsInstallerLink(snapshot.result);
  if (downloadLink) {
    await post(`/api/v1/tabs/${tabId}/click`, {
      elementId: downloadLink.elementId
    });
    steps.push(`Clicked installer download link: ${downloadLink.text || downloadLink.href}`);
  } else {
    await post(`/api/v1/tabs/${tabId}/navigate`, {
      url: "https://code.visualstudio.com/sha/download?build=stable&os=win32-x64-user"
    });
    steps.push("Used official Windows x64 user installer download URL fallback.");
  }

  const downloaded = await waitForDownload(downloadDir, 240000);
  console.log(
    JSON.stringify(
      {
        extensionId: loaded.id,
        connectedExtensions: (await get<HealthResponse>("/health")).connectedExtensions,
        steps,
        downloadedFile: downloaded.path,
        downloadedFileName: basename(downloaded.path),
        downloadedBytes: downloaded.size
      },
      null,
      2
    )
  );
} finally {
  await cdp?.send("Browser.close").catch(() => undefined);
  await wait(1000);
  cdp?.close();
  await stopProcessTree(chrome);
  await stopChromeByMarkers();
  server?.kill();
  await wait(500);
  await rm(profilePath, { recursive: true, force: true }).catch(() => undefined);
}

function findOfficialResult(snapshot: Snapshot): { elementId: string; text: string; href: string } | undefined {
  return snapshot.links.find((link) => {
    const haystack = `${link.href} ${link.text}`.toLowerCase();
    return haystack.includes("code.visualstudio.com") && haystack.includes("visual studio code");
  });
}

function findWindowsInstallerLink(snapshot: Snapshot): { elementId: string; text: string; href: string } | undefined {
  return snapshot.links.find((link) => {
    const href = link.href.toLowerCase();
    return href.includes("code.visualstudio.com/sha/download") && href.includes("win32-x64-user");
  });
}

async function waitForDownload(directory: string, timeoutMs: number): Promise<{ path: string; size: number }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = await readdir(directory).catch(() => []);
    const partial = files.some((file) => file.endsWith(".crdownload") || file.endsWith(".tmp"));
    const installer = files.find((file) => /^VSCodeUserSetup-x64-.*\.exe$/i.test(file) || /\.exe$/i.test(file));
    if (installer && !partial) {
      const path = join(directory, installer);
      const info = await stat(path);
      if (info.size > 1_000_000) {
        return { path, size: info.size };
      }
    }
    await wait(1000);
  }

  throw new Error(`VS Code installer was not downloaded to ${directory} within ${timeoutMs}ms.`);
}

async function waitForSnapshot(tabId: number, predicate: (snapshot: Snapshot) => boolean, timeoutMs: number): Promise<Snapshot> {
  const deadline = Date.now() + timeoutMs;
  let lastError: Error | undefined;

  while (Date.now() < deadline) {
    try {
      const snapshot = await get<ApiResponse<Snapshot>>(`/api/v1/tabs/${tabId}/snapshot`);
      if (predicate(snapshot.result)) {
        return snapshot.result;
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }

    await wait(1000);
  }

  throw lastError ?? new Error(`Snapshot condition was not met within ${timeoutMs}ms.`);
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
      // Keep polling while the server or extension starts.
    }
    await wait(500);
  }

  throw new Error(`Health check did not reach connectedExtensions >= ${expectedConnectedExtensions}.`);
}

async function get<T>(path: string): Promise<T> {
  return fetchJson<T>(`http://127.0.0.1:${serverPort}${path}`);
}

async function post<T = unknown>(path: string, body: unknown): Promise<T> {
  return fetchJson<T>(`http://127.0.0.1:${serverPort}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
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
