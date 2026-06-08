# REST API

Base URL:

```text
http://127.0.0.1:17777
```

All command endpoints return:

```json
{
  "ok": true,
  "result": {}
}
```

Errors return:

```json
{
  "ok": false,
  "error": "message"
}
```

## Health

`GET /health`

Returns service status and number of connected extension clients.

## Sessions

`GET /api/v1/sessions`

Returns connected extension sessions.

## Generic Command

`POST /api/v1/commands`

Body:

```json
{
  "action": "page.snapshot",
  "tabId": 123,
  "payload": {}
}
```

Supported actions:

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

## Web Agent JSON-RPC

Fixed-origin web pages can connect directly to the extension when their match pattern is included in `externally_connectable.matches`.

Build example:

```bash
AGENT_CONNECT_MATCHES="https://agent.example.com/*" npm run build
```

Page example:

```js
const port = chrome.runtime.connect("EXTENSION_ID", {
  name: "browser-control-agent"
});

port.postMessage({
  jsonrpc: "2.0",
  id: crypto.randomUUID(),
  method: "page.snapshot",
  params: { tabId: 123 }
});
```

Supported JSON-RPC methods:

- `browser.health`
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

For page methods, put `tabId` and action payload fields in `params`:

```json
{
  "jsonrpc": "2.0",
  "id": "1",
  "method": "page.click",
  "params": {
    "tabId": 123,
    "selector": "a"
  }
}
```

## Tabs

`GET /api/v1/tabs`

Lists browser tabs.

`POST /api/v1/tabs`

Body:

```json
{
  "url": "https://example.com",
  "active": true
}
```

`POST /api/v1/tabs/:tabId/activate`

Activates a tab.

`DELETE /api/v1/tabs/:tabId`

Closes a tab.

## Navigation

`POST /api/v1/tabs/:tabId/navigate`

Body:

```json
{
  "url": "https://example.com"
}
```

`POST /api/v1/tabs/:tabId/back`

`POST /api/v1/tabs/:tabId/forward`

`POST /api/v1/tabs/:tabId/reload`

## Page Snapshot

`GET /api/v1/tabs/:tabId/snapshot`

Returns an agent-readable object:

- `url`
- `title`
- `timestamp`
- `text`
- `metadata`
- `headings`
- `links`
- `forms`
- `interactive`

The `forms`, `links`, and `interactive` arrays include generated `elementId` values that can be reused by later interaction calls.

## Interactions

`POST /api/v1/tabs/:tabId/click`

Body can target by selector, generated element id, visible text, or coordinates:

```json
{
  "selector": "button[type=submit]"
}
```

```json
{
  "elementId": "bt-0"
}
```

```json
{
  "text": "Submit"
}
```

```json
{
  "x": 400,
  "y": 250
}
```

`POST /api/v1/tabs/:tabId/fill`

```json
{
  "selector": "input[name=q]",
  "value": "search query"
}
```

`POST /api/v1/tabs/:tabId/scroll`

```json
{
  "y": 800,
  "behavior": "auto"
}
```

`POST /api/v1/tabs/:tabId/drag`

```json
{
  "fromElementId": "bt-1",
  "toElementId": "bt-2"
}
```

`POST /api/v1/tabs/:tabId/key`

```json
{
  "key": "Enter"
}
```

or:

```json
{
  "text": "hello"
}
```
