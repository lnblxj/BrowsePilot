import type { BridgeCommandMessage, BridgeResultMessage, BrowserCommand, BrowserTabSummary, JsonValue } from "../shared/protocol.js";
import { rpcErrorCodes, type RpcFailure, type RpcRequest, type RpcResponse } from "../shared/rpc.js";
import "./chrome.js";

const DEFAULT_WS_URL = "ws://127.0.0.1:17777/extension";
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 10000;
let socket: WebSocket | undefined;
let reconnectDelay = RECONNECT_MIN_MS;
let reconnectTimer: number | undefined;
let heartbeatTimer: number | undefined;

interface ExtensionSettings {
  wsUrl: string;
  token: string;
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.storage.local.set({
    wsUrl: DEFAULT_WS_URL,
    token: ""
  });
});

chrome.runtime.onConnectExternal.addListener((port) => {
  port.onMessage.addListener((message) => {
    void handleExternalRpc(port, message);
  });
});

void connect();

async function loadSettings(): Promise<ExtensionSettings> {
  const settings = await chrome.storage.local.get({ wsUrl: DEFAULT_WS_URL, token: "" });
  return {
    wsUrl: typeof settings.wsUrl === "string" ? settings.wsUrl : DEFAULT_WS_URL,
    token: typeof settings.token === "string" ? settings.token : ""
  };
}

async function connect(): Promise<void> {
  const settings = await loadSettings();
  const url = new URL(settings.wsUrl);
  if (settings.token) {
    url.searchParams.set("token", settings.token);
  }

  socket = new WebSocket(url.toString());
  socket.addEventListener("open", () => {
    reconnectDelay = RECONNECT_MIN_MS;
    send({
      type: "hello",
      extensionId: chrome.runtime.id,
      browser: browserName(),
      version: chrome.runtime.getManifest().version
    });
    startHeartbeat();
  });

  socket.addEventListener("message", (event) => {
    void handleMessage(event.data);
  });

  socket.addEventListener("close", scheduleReconnect);
  socket.addEventListener("error", scheduleReconnect);
}

function scheduleReconnect(): void {
  stopHeartbeat();
  if (reconnectTimer !== undefined) {
    return;
  }
  reconnectTimer = globalThis.setTimeout(() => {
    reconnectTimer = undefined;
    void connect();
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
}

function startHeartbeat(): void {
  stopHeartbeat();
  heartbeatTimer = globalThis.setInterval(() => {
    send({ type: "heartbeat", now: Date.now() });
  }, 5000);
}

function stopHeartbeat(): void {
  if (heartbeatTimer !== undefined) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
  }
}

async function handleMessage(raw: unknown): Promise<void> {
  const message = JSON.parse(String(raw)) as BridgeCommandMessage;
  if (message.type !== "command") {
    return;
  }

  try {
    const result = await executeCommand(message.command);
    sendResult({ id: message.id, type: "result", ok: true, result: result as never });
  } catch (error) {
    sendResult({
      id: message.id,
      type: "result",
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

async function executeCommand(command: BrowserCommand): Promise<unknown> {
  switch (command.action) {
    case "tabs.list":
      return (await chrome.tabs.query({})).map(tabSummary);
    case "tabs.create":
      return tabSummary(
        await chrome.tabs.create({
          url: typeof command.payload?.url === "string" ? command.payload.url : undefined,
          active: typeof command.payload?.active === "boolean" ? command.payload.active : true
        })
      );
    case "tabs.activate":
      return tabSummary(await chrome.tabs.update(requireTabId(command), { active: true }));
    case "tabs.close":
      await chrome.tabs.remove(requireTabId(command));
      return { closed: true, tabId: requireTabId(command) };
    case "page.navigate":
      await chrome.tabs.update(requireTabId(command), { url: requireString(command.payload?.url, "url") });
      await waitForTabComplete(requireTabId(command));
      return { navigated: true, tabId: requireTabId(command) };
    case "page.back":
      await chrome.tabs.goBack(requireTabId(command));
      await waitForTabComplete(requireTabId(command));
      return { moved: "back", tabId: requireTabId(command) };
    case "page.forward":
      await chrome.tabs.goForward(requireTabId(command));
      await waitForTabComplete(requireTabId(command));
      return { moved: "forward", tabId: requireTabId(command) };
    case "page.reload":
      await chrome.tabs.reload(requireTabId(command));
      await waitForTabComplete(requireTabId(command));
      return { reloaded: true, tabId: requireTabId(command) };
    default:
      return executeInPage(command);
  }
}

async function handleExternalRpc(port: ChromePort, message: unknown): Promise<void> {
  const request = parseRpcRequest(message);
  if (!request.ok) {
    port.postMessage(request.response);
    return;
  }

  try {
    const result = await executeRpcMethod(request.value);
    port.postMessage({
      jsonrpc: "2.0",
      id: request.value.id,
      result: result as JsonValue | undefined
    } satisfies RpcResponse);
  } catch (error) {
    port.postMessage(rpcFailure(request.value.id, rpcErrorCodes.internalError, error instanceof Error ? error.message : String(error)));
  }
}

async function executeRpcMethod(request: RpcRequest): Promise<unknown> {
  if (request.method === "browser.health") {
    return {
      ok: true,
      extensionId: chrome.runtime.id,
      version: chrome.runtime.getManifest().version,
      browser: browserName()
    };
  }

  const command = rpcToCommand(request.method, request.params ?? {});
  return executeCommand(command);
}

function rpcToCommand(method: string, params: Record<string, JsonValue>): BrowserCommand {
  switch (method) {
    case "tabs.list":
      return { action: "tabs.list" };
    case "tabs.create":
      return { action: "tabs.create", payload: params };
    case "tabs.activate":
      return { action: "tabs.activate", tabId: requireRpcTabId(params) };
    case "tabs.close":
      return { action: "tabs.close", tabId: requireRpcTabId(params) };
    case "page.navigate": {
      const { tabId: _tabId, ...payload } = params;
      return { action: "page.navigate", tabId: requireRpcTabId(params), payload };
    }
    case "page.back":
      return { action: "page.back", tabId: requireRpcTabId(params) };
    case "page.forward":
      return { action: "page.forward", tabId: requireRpcTabId(params) };
    case "page.reload":
      return { action: "page.reload", tabId: requireRpcTabId(params) };
    case "page.snapshot":
      return { action: "page.snapshot", tabId: requireRpcTabId(params) };
    case "page.click": {
      const { tabId: _tabId, ...payload } = params;
      return { action: "page.click", tabId: requireRpcTabId(params), payload };
    }
    case "page.fill": {
      const { tabId: _tabId, ...payload } = params;
      return { action: "page.fill", tabId: requireRpcTabId(params), payload };
    }
    case "page.scroll": {
      const { tabId: _tabId, ...payload } = params;
      return { action: "page.scroll", tabId: requireRpcTabId(params), payload };
    }
    case "page.drag": {
      const { tabId: _tabId, ...payload } = params;
      return { action: "page.drag", tabId: requireRpcTabId(params), payload };
    }
    case "page.key": {
      const { tabId: _tabId, ...payload } = params;
      return { action: "page.key", tabId: requireRpcTabId(params), payload };
    }
    default:
      throw new Error(`Unknown RPC method: ${method}`);
  }
}

function parseRpcRequest(message: unknown): { ok: true; value: RpcRequest } | { ok: false; response: RpcFailure } {
  if (typeof message !== "object" || message === null) {
    return { ok: false, response: rpcFailure("", rpcErrorCodes.invalidRequest, "RPC request must be an object.") };
  }

  const candidate = message as Partial<RpcRequest>;
  if (candidate.jsonrpc !== "2.0" || typeof candidate.id !== "string" || typeof candidate.method !== "string") {
    return { ok: false, response: rpcFailure("", rpcErrorCodes.invalidRequest, "Invalid JSON-RPC request.") };
  }

  if (candidate.params !== undefined && (typeof candidate.params !== "object" || candidate.params === null || Array.isArray(candidate.params))) {
    return { ok: false, response: rpcFailure(candidate.id, rpcErrorCodes.invalidParams, "RPC params must be an object.") };
  }

  return {
    ok: true,
    value: {
      jsonrpc: "2.0",
      id: candidate.id,
      method: candidate.method,
      params: candidate.params
    }
  };
}

function rpcFailure(id: string, code: number, message: string): RpcFailure {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message
    }
  };
}

function requireRpcTabId(params: Record<string, JsonValue>): number {
  if (typeof params.tabId !== "number") {
    throw new Error("tabId is required.");
  }
  return params.tabId;
}

async function executeInPage(command: BrowserCommand): Promise<unknown> {
  const tabId = requireTabId(command);
  const message = {
    type: "browser-tool:command",
    action: command.action,
    payload: command.payload ?? {}
  };

  const response = await sendToContentScript(tabId, message);
  if (!isContentResponse(response)) {
    throw new Error("Content script returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(response.error ?? "Page command failed.");
  }
  return response.result;
}

async function sendToContentScript(tabId: number, message: unknown): Promise<unknown> {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

function requireTabId(command: BrowserCommand): number {
  if (!command.tabId) {
    throw new Error(`Command ${command.action} requires tabId.`);
  }
  return command.tabId;
}

function requireString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${fieldName} is required.`);
  }
  return value;
}

function waitForTabComplete(tabId: number): Promise<void> {
  return new Promise((resolve) => {
    const timeout = globalThis.setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 15000);

    const listener = (updatedTabId: number, changeInfo: Record<string, unknown>): void => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

function tabSummary(tab: Record<string, unknown>): BrowserTabSummary {
  return {
    id: typeof tab.id === "number" ? tab.id : undefined,
    index: typeof tab.index === "number" ? tab.index : undefined,
    windowId: typeof tab.windowId === "number" ? tab.windowId : undefined,
    active: typeof tab.active === "boolean" ? tab.active : undefined,
    title: typeof tab.title === "string" ? tab.title : undefined,
    url: typeof tab.url === "string" ? tab.url : undefined,
    status: typeof tab.status === "string" ? tab.status : undefined
  };
}

function sendResult(message: BridgeResultMessage): void {
  send(message);
}

function send(message: unknown): void {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function browserName(): string {
  const userAgent = navigator.userAgent;
  if (userAgent.includes("Edg/")) {
    return "edge";
  }
  if (userAgent.includes("Chrome/")) {
    return "chrome";
  }
  return "chromium";
}

function isContentResponse(response: unknown): response is { ok: boolean; result?: unknown; error?: string } {
  return typeof response === "object" && response !== null && typeof (response as { ok?: unknown }).ok === "boolean";
}
