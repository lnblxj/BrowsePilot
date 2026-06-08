import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { URL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import type {
  BridgeClientMessage,
  BridgeCommandMessage,
  BridgeResultMessage,
  BrowserCommand,
  JsonValue
} from "../shared/protocol.js";

export interface ExtensionClientInfo {
  id: string;
  connectedAt: string;
  lastSeenAt: string;
  remoteAddress: string | undefined;
  readyState: "open" | "closing" | "closed";
  browser: string | undefined;
  extensionId: string | undefined;
  version: string | undefined;
}

interface PendingCommand {
  resolve: (value: JsonValue | undefined) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

interface BridgeOptions {
  token: string | undefined;
  commandTimeoutMs: number;
}

interface ClientRecord {
  id: string;
  socket: WebSocket;
  connectedAt: Date;
  lastSeenAt: Date;
  remoteAddress: string | undefined;
  browser: string | undefined;
  extensionId: string | undefined;
  version: string | undefined;
}

export class ExtensionBridge {
  private readonly server: WebSocketServer;
  private readonly clients = new Map<string, ClientRecord>();
  private readonly pending = new Map<string, PendingCommand>();

  constructor(private readonly options: BridgeOptions) {
    this.server = new WebSocketServer({ noServer: true });
    this.server.on("connection", (socket, request) => this.registerClient(socket, request));
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");

    if (requestUrl.pathname !== "/extension") {
      socket.destroy();
      return;
    }

    if (this.options.token) {
      const provided = requestUrl.searchParams.get("token");
      if (provided !== this.options.token) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    this.server.handleUpgrade(request, socket, head, (ws) => {
      this.server.emit("connection", ws, request);
    });
  }

  listClients(): ExtensionClientInfo[] {
    return [...this.clients.values()].map((client) => ({
      id: client.id,
      connectedAt: client.connectedAt.toISOString(),
      lastSeenAt: client.lastSeenAt.toISOString(),
      remoteAddress: client.remoteAddress,
      readyState: this.readyState(client.socket),
      browser: client.browser,
      extensionId: client.extensionId,
      version: client.version
    }));
  }

  async send(command: BrowserCommand): Promise<JsonValue | undefined> {
    const client = this.pickClient();
    if (!client) {
      throw new Error("No browser extension client is connected.");
    }

    const id = randomUUID();
    const message: BridgeCommandMessage = { id, type: "command", command };

    return new Promise<JsonValue | undefined>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Command timed out after ${this.options.commandTimeoutMs}ms.`));
      }, this.options.commandTimeoutMs);

      this.pending.set(id, { resolve, reject, timeout });
      client.socket.send(JSON.stringify(message), (error) => {
        if (error) {
          clearTimeout(timeout);
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  close(): void {
    for (const client of this.clients.values()) {
      client.socket.close();
    }
    this.server.close();
  }

  private registerClient(socket: WebSocket, request: IncomingMessage): void {
    const id = randomUUID();
    const now = new Date();
    const client: ClientRecord = {
      id,
      socket,
      connectedAt: now,
      lastSeenAt: now,
      remoteAddress: request.socket.remoteAddress,
      browser: undefined,
      extensionId: undefined,
      version: undefined
    };
    this.clients.set(id, client);

    socket.on("message", (raw) => {
      client.lastSeenAt = new Date();
      this.handleClientMessage(client, raw.toString());
    });

    socket.on("close", () => {
      this.clients.delete(id);
    });

    socket.on("error", () => {
      this.clients.delete(id);
    });
  }

  private handleClientMessage(client: ClientRecord, raw: string): void {
    let message: BridgeClientMessage;
    try {
      message = JSON.parse(raw) as BridgeClientMessage;
    } catch {
      return;
    }

    if (message.type === "hello") {
      client.browser = message.browser;
      client.extensionId = message.extensionId;
      client.version = message.version;
      return;
    }

    if (message.type === "heartbeat") {
      return;
    }

    if (message.type === "result") {
      this.resolveCommand(message);
    }
  }

  private resolveCommand(message: BridgeResultMessage): void {
    const pending = this.pending.get(message.id);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timeout);
    this.pending.delete(message.id);

    if (message.ok) {
      pending.resolve(message.result);
    } else {
      pending.reject(new Error(message.error ?? "Browser command failed."));
    }
  }

  private pickClient(): ClientRecord | undefined {
    return [...this.clients.values()].find((client) => client.socket.readyState === WebSocket.OPEN);
  }

  private readyState(socket: WebSocket): ExtensionClientInfo["readyState"] {
    if (socket.readyState === WebSocket.OPEN) {
      return "open";
    }
    if (socket.readyState === WebSocket.CLOSING) {
      return "closing";
    }
    return "closed";
  }
}
