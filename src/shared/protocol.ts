export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type BrowserCommandAction =
  | "tabs.list"
  | "tabs.create"
  | "tabs.activate"
  | "tabs.close"
  | "page.navigate"
  | "page.back"
  | "page.forward"
  | "page.reload"
  | "page.snapshot"
  | "page.click"
  | "page.fill"
  | "page.scroll"
  | "page.drag"
  | "page.key";

export interface BrowserCommand {
  action: BrowserCommandAction;
  tabId?: number | undefined;
  payload?: Record<string, JsonValue> | undefined;
}

export interface BridgeCommandMessage {
  id: string;
  type: "command";
  command: BrowserCommand;
}

export interface BridgeResultMessage {
  id: string;
  type: "result";
  ok: boolean;
  result?: JsonValue;
  error?: string;
}

export interface BridgeHelloMessage {
  type: "hello";
  extensionId?: string;
  browser?: string;
  version?: string;
}

export interface BridgeHeartbeatMessage {
  type: "heartbeat";
  now: number;
}

export type BridgeClientMessage =
  | BridgeResultMessage
  | BridgeHelloMessage
  | BridgeHeartbeatMessage;

export interface BrowserTabSummary {
  id?: number | undefined;
  index?: number | undefined;
  windowId?: number | undefined;
  active?: boolean | undefined;
  title?: string | undefined;
  url?: string | undefined;
  status?: string | undefined;
}

export interface PageSnapshot {
  url: string;
  title: string;
  timestamp: string;
  text: string;
  metadata: Record<string, string>;
  headings: Array<{ level: number; text: string }>;
  links: Array<{ elementId: string; text: string; href: string }>;
  forms: Array<{
    elementId: string;
    selector: string;
    label: string;
    type: string;
    value: string;
    placeholder: string;
  }>;
  interactive: Array<{
    elementId: string;
    selector: string;
    role: string;
    text: string;
    tag: string;
  }>;
}
