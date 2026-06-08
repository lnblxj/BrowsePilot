# Testing

## Static Checks

```bash
npm run typecheck
npm test
npm run build
```

## Web Agent E2E

This test proves that a web page can control the extension through `chrome.runtime.connect`.

```bash
npm run test:e2e:web-agent
```

It starts a temporary Chrome profile, loads the unpacked extension through CDP, opens `/test-agent`, and runs:

- `browser.health`
- `tabs.create`
- `page.snapshot`
- `page.click`

## Manual Test Page

Start the local service:

```bash
npm start
```

Open:

```text
http://127.0.0.1:17777/test-agent
```

The page provides manual controls for:

- Connection: connect, health, smoke test
- Tabs: list, create, activate, close
- Navigation: navigate, back, forward, reload
- Page operations: snapshot, click by selector, click by element id, click by text, fill, scroll, drag, key, type text

The page uses JSON-RPC over `chrome.runtime.connect(extensionId)`, not the REST API.

## Extension REST E2E

This test proves the original REST-to-WebSocket bridge still works.

```bash
npm run test:e2e:cdp
```

## VS Code Download Scenario

This test performs a real browser download through the extension control path.

```bash
npm run test:vscode-download
```

It opens a search engine result page, reaches the official VS Code site, and downloads the Windows x64 user installer into `downloads/`.

`downloads/` is ignored by git because installer files are large generated artifacts.

## Chrome 149 Note

Chrome 149 no longer reliably supports command-line unpacked extension loading with `--load-extension`. The e2e scripts use CDP `Extensions.loadUnpacked` instead.
