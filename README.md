<p align="center">
  <img
    src="assets/logo.png"
    alt="BrowsePilot logo"
    width="160"
    style="border-radius: 24px;"
  />
</p>

<h1 align="center">BrowsePilot</h1>

<p align="center">
  A Chrome/Edge Manifest V3 extension plus a local Node control service for browser-based agents.
</p>

BrowsePilot lets an agent browse, parse pages, and perform web interactions in a real browser.

The preferred production path is fixed-origin web-page control through `chrome.runtime.connect(extensionId)`. The local REST/WebSocket bridge is kept for local agent tools.

## Capabilities

- Chrome and Microsoft Edge support.
- Fixed-origin web agent control with JSON-RPC 2.0.
- Local REST API for process-based agent tools.
- Tab create/list/activate/close/navigation controls.
- Agent-readable page snapshots with text, metadata, headings, links, forms, and interactive elements.
- Page interactions: click, fill, scroll, drag, key input, back, forward, reload.

## Quick Start

```bash
npm install
npm run build
npm start
```

Load the extension:

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable developer mode.
3. Choose "Load unpacked".
4. Select `dist/extension`.

Open the web-agent test page:

```text
http://127.0.0.1:17777/test-agent
```

The extension popup shows the BrowsePilot extension ID, version, GitHub link, and the web-page match patterns embedded during build.
The test page includes manual controls for tabs, navigation, snapshots, click, fill, scroll, drag, and keyboard operations.

<p align="center">
  <img
    src="assets/testpage.png"
    alt="BrowsePilot web-agent test page"
    width="860"
    style="max-width: 100%; border-radius: 12px;"
  />
</p>

## Fixed-Origin Web Agent Build

Default local development matches:

```text
http://127.0.0.1/*
http://localhost/*
```

Production build example:

```bash
AGENT_CONNECT_MATCHES="https://agent.example.com/*" npm run build
```

The web page connects with:

```js
const port = chrome.runtime.connect("EXTENSION_ID", {
  name: "browser-control-agent"
});
```

## Local REST Example

```bash
curl http://127.0.0.1:17777/api/v1/tabs
```

```bash
curl -X POST http://127.0.0.1:17777/api/v1/tabs \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com","active":true}'
```

## Validation

```bash
npm run typecheck
npm test
npm run build
npm run test:e2e:web-agent
```

More details:

- [Architecture](docs/ARCHITECTURE.md)
- [API](docs/API.md)
- [Testing](docs/TESTING.md)
