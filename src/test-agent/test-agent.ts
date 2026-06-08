interface RpcRequest {
  jsonrpc: "2.0";
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

interface RpcResponse {
  jsonrpc: "2.0";
  id: string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface ChromePort {
  onMessage: {
    addListener(listener: (message: unknown) => void): void;
  };
  onDisconnect: {
    addListener(listener: () => void): void;
  };
  postMessage(message: unknown): void;
  disconnect(): void;
}

interface SnapshotResult {
  title: string;
  url: string;
  text: string;
  links?: Array<{ elementId: string; text: string; href: string }>;
  interactive?: Array<{ elementId: string; text: string; selector: string }>;
}

declare global {
  interface Window {
    chrome?: {
      runtime?: {
        connect(extensionId: string, connectInfo?: { name?: string }): ChromePort;
      };
    };
    __browserControlTest: {
      connect(extensionId?: string): Promise<unknown>;
      rpc(method: string, params?: Record<string, unknown>): Promise<unknown>;
      runSmokeTest(extensionId?: string): Promise<unknown>;
    };
  }
}

const fields = {
  extensionId: input("#extension-id"),
  tabId: input("#tab-id"),
  url: input("#url"),
  selector: input("#selector"),
  elementId: input("#element-id"),
  text: input("#text"),
  value: input("#value"),
  key: input("#key"),
  scrollX: input("#scroll-x"),
  scrollY: input("#scroll-y"),
  dragFrom: input("#drag-from"),
  dragTo: input("#drag-to")
};

const logElement = document.querySelector<HTMLPreElement>("#log");

let port: ChromePort | undefined;
const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();

const extensionIdFromUrl = new URL(location.href).searchParams.get("extensionId");
if (extensionIdFromUrl) {
  fields.extensionId.value = extensionIdFromUrl;
}

bind("#connect", () => connect());
bind("#health", () => rpc("browser.health"));
bind("#smoke", () => runSmokeTest());
bind("#clear-log", () => {
  if (logElement) {
    logElement.textContent = "";
  }
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-action]")) {
  button.addEventListener("click", () => {
    void runAction(button.dataset.action ?? "").catch((error) => logError(error));
  });
}

window.__browserControlTest = {
  connect,
  rpc,
  runSmokeTest
};

async function runAction(action: string): Promise<void> {
  const result = await invokeAction(action);
  logJson({ action, result });
  applyResult(action, result);
}

async function invokeAction(action: string): Promise<unknown> {
  switch (action) {
    case "tabs.list":
      return rpc("tabs.list");
    case "tabs.create":
      return rpc("tabs.create", { url: fields.url.value, active: true });
    case "tabs.activate":
      return rpc("tabs.activate", { tabId: tabId() });
    case "tabs.close":
      return rpc("tabs.close", { tabId: tabId() });
    case "page.navigate":
      return rpc("page.navigate", { tabId: tabId(), url: fields.url.value });
    case "page.back":
      return rpc("page.back", { tabId: tabId() });
    case "page.forward":
      return rpc("page.forward", { tabId: tabId() });
    case "page.reload":
      return rpc("page.reload", { tabId: tabId() });
    case "page.snapshot":
      return rpc("page.snapshot", { tabId: tabId() });
    case "page.click.selector":
      return rpc("page.click", { tabId: tabId(), selector: fields.selector.value });
    case "page.click.element":
      return rpc("page.click", { tabId: tabId(), elementId: fields.elementId.value });
    case "page.click.text":
      return rpc("page.click", { tabId: tabId(), text: fields.text.value });
    case "page.fill":
      return rpc("page.fill", { tabId: tabId(), selector: fields.selector.value, value: fields.value.value });
    case "page.scroll":
      return rpc("page.scroll", { tabId: tabId(), x: numberValue(fields.scrollX), y: numberValue(fields.scrollY) });
    case "page.drag":
      return rpc("page.drag", {
        tabId: tabId(),
        fromSelector: fields.dragFrom.value,
        toSelector: fields.dragTo.value
      });
    case "page.key":
      return rpc("page.key", { tabId: tabId(), key: fields.key.value });
    case "page.type":
      return rpc("page.key", { tabId: tabId(), text: fields.text.value });
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

async function runSmokeTest(extensionId?: string): Promise<unknown> {
  await connect(extensionId);
  const health = await rpc("browser.health");
  const created = (await rpc("tabs.create", {
    url: "https://example.com",
    active: true
  })) as { id: number };

  fields.tabId.value = String(created.id);
  await wait(2000);
  const snapshot = (await rpc("page.snapshot", { tabId: created.id })) as SnapshotResult;
  rememberSnapshot(snapshot);
  const click = await rpc("page.click", { tabId: created.id, selector: "a" });

  return {
    health,
    createdTabId: created.id,
    snapshotTitle: snapshot.title,
    snapshotUrl: snapshot.url,
    snapshotTextPrefix: snapshot.text.slice(0, 80),
    click
  };
}

async function connect(extensionId?: string): Promise<unknown> {
  const id = extensionId ?? fields.extensionId.value.trim();
  if (!id) {
    throw new Error("Extension ID is required.");
  }
  if (!window.chrome?.runtime?.connect) {
    throw new Error("chrome.runtime.connect is unavailable. Check externally_connectable matches.");
  }

  port?.disconnect();
  port = window.chrome.runtime.connect(id, { name: "browser-control-agent" });
  port.onMessage.addListener((message) => handleRpcResponse(message));
  port.onDisconnect.addListener(() => {
    log("Disconnected.");
    port = undefined;
  });

  log(`Connected to extension ${id}`);
  const result = await rpc("browser.health");
  logJson(result);
  return result;
}

function rpc(method: string, params?: Record<string, unknown>): Promise<unknown> {
  if (!port) {
    throw new Error("Not connected.");
  }

  const id = crypto.randomUUID();
  const request: RpcRequest = {
    jsonrpc: "2.0",
    id,
    method,
    ...(params ? { params } : {})
  };

  port.postMessage(request);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.delete(id)) {
        reject(new Error(`RPC timed out: ${method}`));
      }
    }, 45000);
  });
}

function handleRpcResponse(message: unknown): void {
  if (!isRpcResponse(message)) {
    log(`Ignored non-RPC response: ${JSON.stringify(message)}`);
    return;
  }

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
}

function applyResult(action: string, result: unknown): void {
  if (action === "tabs.create" && isRecord(result) && typeof result.id === "number") {
    fields.tabId.value = String(result.id);
  }

  if (action === "tabs.list" && Array.isArray(result)) {
    const active = result.find((tab) => isRecord(tab) && tab.active === true && typeof tab.id === "number");
    if (isRecord(active) && typeof active.id === "number") {
      fields.tabId.value = String(active.id);
    }
  }

  if (action === "page.snapshot" && isSnapshot(result)) {
    rememberSnapshot(result);
  }
}

function rememberSnapshot(snapshot: SnapshotResult): void {
  const firstInteractive = snapshot.interactive?.[0] ?? snapshot.links?.[0];
  if (firstInteractive?.elementId) {
    fields.elementId.value = firstInteractive.elementId;
  }
}

function bind(selector: string, handler: () => Promise<unknown> | unknown): void {
  document.querySelector<HTMLButtonElement>(selector)?.addEventListener("click", () => {
    void Promise.resolve(handler()).then((result) => {
      if (result !== undefined) {
        logJson(result);
      }
    }).catch((error) => logError(error));
  });
}

function input(selector: string): HTMLInputElement {
  const element = document.querySelector<HTMLInputElement>(selector);
  if (!element) {
    throw new Error(`Missing input: ${selector}`);
  }
  return element;
}

function tabId(): number {
  const parsed = Number.parseInt(fields.tabId.value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error("Tab ID is required.");
  }
  return parsed;
}

function numberValue(field: HTMLInputElement): number {
  const parsed = Number.parseFloat(field.value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isRpcResponse(message: unknown): message is RpcResponse {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { jsonrpc?: unknown }).jsonrpc === "2.0" &&
    typeof (message as { id?: unknown }).id === "string"
  );
}

function isSnapshot(value: unknown): value is SnapshotResult {
  return isRecord(value) && typeof value.title === "string" && typeof value.url === "string" && typeof value.text === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function logError(error: unknown): void {
  log(error instanceof Error ? error.message : String(error));
}

function log(message: string): void {
  if (logElement) {
    logElement.textContent = `${new Date().toLocaleTimeString()} ${message}\n${logElement.textContent ?? ""}`;
  }
}

function logJson(value: unknown): void {
  log(JSON.stringify(value, null, 2));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
