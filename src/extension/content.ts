import type { BrowserCommandAction } from "../shared/protocol.js";
import { runInPage } from "./injected.js";
import "./chrome.js";

interface ContentCommandMessage {
  type: "browser-tool:command";
  action: BrowserCommandAction;
  payload?: Record<string, unknown>;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isContentCommand(message)) {
    return false;
  }

  try {
    sendResponse({
      ok: true,
      result: runInPage(message.action, message.payload ?? {})
    });
  } catch (error) {
    sendResponse({
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }

  return true;
});

function isContentCommand(message: unknown): message is ContentCommandMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { type?: unknown }).type === "browser-tool:command" &&
    typeof (message as { action?: unknown }).action === "string"
  );
}
