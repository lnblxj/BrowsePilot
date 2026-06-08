# Architecture

BrowsePilot has two supported control paths.

## Web Agent Path

This is the preferred path when the agent runs in a fixed-origin web page.

```text
web agent page
  -> chrome.runtime.connect(extensionId)
  -> extension background JSON-RPC dispatcher
  -> tabs / scripting / content script executor
  -> target page
```

The allowed web origins are embedded into the extension manifest at build time:

```bash
AGENT_CONNECT_MATCHES="https://agent.example.com/*" npm run build
```

The default development build allows:

```text
http://127.0.0.1/*
http://localhost/*
```

The test page served at `/test-agent` uses this path.

## Local REST Path

This path is kept for local agent tools that communicate over HTTP.

```text
agent process
  -> local REST API on 127.0.0.1:17777
  -> WebSocket bridge
  -> extension background
  -> tabs / scripting / content script executor
  -> target page
```

The extension cannot listen on a TCP port itself, so the Node service owns the REST API and the extension connects to it as a WebSocket client.

## Shared Command Model

Both paths ultimately execute the same browser command actions:

- `tabs.list`
- `tabs.create`
- `tabs.activate`
- `tabs.close`
- `page.navigate`
- `page.back`
- `page.forward`
- `page.reload`
- `page.snapshot`
- `page.click`
- `page.fill`
- `page.scroll`
- `page.drag`
- `page.key`

The web-agent path exposes these actions as JSON-RPC methods. The REST path exposes them as HTTP endpoints.

## Extension Parts

```text
background.ts   Owns WebSocket bridge, external JSON-RPC, tabs, and scripting calls.
content.ts      Executes page-scoped commands when loaded in tabs.
injected.ts     DOM parser and interaction implementation.
popup.ts        Shows BrowsePilot metadata, extension id, version, GitHub link, and externally connectable matches.
```

## Security Model

- Web-agent access is restricted by `externally_connectable.matches`.
- The production web domain must be embedded during extension build.
- The local REST server binds to `127.0.0.1` by default.
- CORS is disabled on the REST API.
- The extension requires `<all_urls>` because agent navigation targets are not known ahead of time.
- Browser-internal pages and protected extension pages cannot be scripted.
