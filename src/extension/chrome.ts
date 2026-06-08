export {};

declare global {
  const chrome: {
    runtime: {
      id?: string;
      getManifest: () => {
        version: string;
        name: string;
        externally_connectable?: {
          matches?: string[];
        };
      };
      onInstalled: {
        addListener(listener: () => void): void;
      };
      onConnectExternal: {
        addListener(listener: (port: ChromePort) => void): void;
      };
      onMessage: {
        addListener(
          listener: (
            message: unknown,
            sender: unknown,
            sendResponse: (response?: unknown) => void
          ) => boolean | void
        ): void;
      };
    };
    storage: {
      local: {
        get(keys: string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
        set(items: Record<string, unknown>): Promise<void>;
      };
    };
    tabs: {
      query(queryInfo: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
      create(createProperties: Record<string, unknown>): Promise<Record<string, unknown>>;
      update(tabId: number, updateProperties: Record<string, unknown>): Promise<Record<string, unknown>>;
      remove(tabId: number): Promise<void>;
      reload(tabId: number): Promise<void>;
      goBack(tabId: number): Promise<void>;
      goForward(tabId: number): Promise<void>;
      sendMessage(tabId: number, message: unknown): Promise<unknown>;
      onUpdated: {
        addListener(listener: (tabId: number, changeInfo: Record<string, unknown>) => void): void;
        removeListener(listener: (tabId: number, changeInfo: Record<string, unknown>) => void): void;
      };
    };
    scripting: {
      executeScript(
        options:
          | {
              target: { tabId: number };
              func: (...args: unknown[]) => unknown;
              args?: unknown[];
            }
          | {
              target: { tabId: number };
              files: string[];
            }
      ): Promise<Array<{ result?: unknown }>>;
    };
  };

  interface ChromePort {
    name: string;
    sender?: {
      origin?: string;
      url?: string;
    };
    onMessage: {
      addListener(listener: (message: unknown, port: ChromePort) => void): void;
    };
    onDisconnect: {
      addListener(listener: (port: ChromePort) => void): void;
    };
    postMessage(message: unknown): void;
    disconnect(): void;
  }
}
