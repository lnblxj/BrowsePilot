import type { BrowserCommandAction, PageSnapshot } from "../shared/protocol.js";

type Payload = Record<string, unknown>;

interface TargetPayload extends Payload {
  selector?: string | undefined;
  elementId?: string | undefined;
  text?: string | undefined;
  x?: number | undefined;
  y?: number | undefined;
}

interface DragPayload extends Payload {
  fromSelector?: string;
  fromElementId?: string;
  toSelector?: string;
  toElementId?: string;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
}

const TOOL_ID_ATTR = "data-browser-tool-id";
const SELECTABLE_TAGS = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "summary",
  "[role='button']",
  "[role='link']",
  "[role='textbox']",
  "[contenteditable='true']"
].join(",");

export function runInPage(action: BrowserCommandAction, payload: Payload = {}): unknown {
  switch (action) {
    case "page.snapshot":
      return snapshotPage();
    case "page.click":
      return clickTarget(payload as TargetPayload);
    case "page.fill":
      return fillTarget(payload as TargetPayload & { value?: string });
    case "page.scroll":
      return scrollTarget(payload);
    case "page.drag":
      return dragTarget(payload as DragPayload);
    case "page.key":
      return keyTarget(payload);
    default:
      throw new Error(`Action ${action} cannot be executed inside the page.`);
  }
}

function snapshotPage(): PageSnapshot {
  ensureElementIds();

  const metadata: Record<string, string> = {};
  for (const meta of document.querySelectorAll("meta[name], meta[property]")) {
    const key = meta.getAttribute("name") ?? meta.getAttribute("property");
    const value = meta.getAttribute("content");
    if (key && value) {
      metadata[key] = value;
    }
  }

  const headings = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6"))
    .map((heading) => ({
      level: Number(heading.tagName.slice(1)),
      text: normalizeText(heading.textContent ?? "")
    }))
    .filter((heading) => heading.text.length > 0);

  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))
    .filter(isVisible)
    .slice(0, 300)
    .map((link) => ({
      elementId: getElementId(link),
      text: normalizeText(link.textContent ?? link.href),
      href: link.href
    }));

  const forms = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    "input,textarea,select"
  ))
    .filter(isVisible)
    .slice(0, 300)
    .map((field) => ({
      elementId: getElementId(field),
      selector: selectorFor(field),
      label: labelFor(field),
      type: field instanceof HTMLInputElement ? field.type : field.tagName.toLowerCase(),
      value: field.value,
      placeholder: "placeholder" in field ? field.placeholder : ""
    }));

  const interactive = Array.from(document.querySelectorAll<HTMLElement>(SELECTABLE_TAGS))
    .filter(isVisible)
    .slice(0, 500)
    .map((element) => ({
      elementId: getElementId(element),
      selector: selectorFor(element),
      role: element.getAttribute("role") ?? implicitRole(element),
      text: normalizeText(accessibleText(element)),
      tag: element.tagName.toLowerCase()
    }));

  return {
    url: location.href,
    title: document.title,
    timestamp: new Date().toISOString(),
    text: readableText(),
    metadata,
    headings,
    links,
    forms,
    interactive
  };
}

function clickTarget(payload: TargetPayload): Record<string, unknown> {
  const target = resolveTarget(payload);
  target.scrollIntoView({ block: "center", inline: "center", behavior: "auto" });
  const rect = target.getBoundingClientRect();
  const x = payload.x ?? rect.left + rect.width / 2;
  const y = payload.y ?? rect.top + rect.height / 2;
  const button = payload.button === "right" ? 2 : payload.button === "middle" ? 1 : 0;

  target.dispatchEvent(new PointerEvent("pointerdown", pointerOptions(x, y, button)));
  target.dispatchEvent(new MouseEvent("mousedown", mouseOptions(x, y, button)));
  target.dispatchEvent(new PointerEvent("pointerup", pointerOptions(x, y, button)));
  target.dispatchEvent(new MouseEvent("mouseup", mouseOptions(x, y, button)));
  target.dispatchEvent(new MouseEvent("click", mouseOptions(x, y, button)));

  if (target instanceof HTMLElement) {
    target.focus();
  }

  return { clicked: true, elementId: getElementId(target), selector: selectorFor(target), text: normalizeText(target.textContent ?? "") };
}

function fillTarget(payload: TargetPayload & { value?: string }): Record<string, unknown> {
  const target = resolveTarget(payload);
  const value = String(payload.value ?? "");

  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    target.focus();
    target.value = value;
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (target instanceof HTMLSelectElement) {
    target.value = value;
    target.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (target instanceof HTMLElement && target.isContentEditable) {
    target.focus();
    target.textContent = value;
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
  } else {
    throw new Error("Target is not fillable.");
  }

  return { filled: true, elementId: getElementId(target), selector: selectorFor(target) };
}

function scrollTarget(payload: Payload): Record<string, unknown> {
  const selector = typeof payload.selector === "string" ? payload.selector : undefined;
  const behavior = payload.behavior === "smooth" ? "smooth" : "auto";
  const x = typeof payload.x === "number" ? payload.x : 0;
  const y = typeof payload.y === "number" ? payload.y : 600;

  if (selector) {
    const element = queryVisible(selector);
    element.scrollBy({ left: x, top: y, behavior });
    return { scrolled: true, target: "element", x, y };
  }

  window.scrollBy({ left: x, top: y, behavior });
  return {
    scrolled: true,
    target: "window",
    x,
    y,
    scrollX: window.scrollX,
    scrollY: window.scrollY
  };
}

function dragTarget(payload: DragPayload): Record<string, unknown> {
  const fromElement = resolveOptionalTarget({
    selector: payload.fromSelector,
    elementId: payload.fromElementId,
    x: payload.fromX,
    y: payload.fromY
  });
  const toElement = resolveOptionalTarget({
    selector: payload.toSelector,
    elementId: payload.toElementId,
    x: payload.toX,
    y: payload.toY
  });

  const from = pointFor(fromElement, payload.fromX, payload.fromY);
  const to = pointFor(toElement, payload.toX, payload.toY);
  const dragData = new DataTransfer();

  fromElement?.dispatchEvent(new DragEvent("dragstart", dragOptions(from.x, from.y, dragData)));
  fromElement?.dispatchEvent(new PointerEvent("pointerdown", pointerOptions(from.x, from.y, 0)));
  document.dispatchEvent(new PointerEvent("pointermove", pointerOptions(to.x, to.y, 0)));
  toElement?.dispatchEvent(new DragEvent("dragover", dragOptions(to.x, to.y, dragData)));
  toElement?.dispatchEvent(new DragEvent("drop", dragOptions(to.x, to.y, dragData)));
  fromElement?.dispatchEvent(new PointerEvent("pointerup", pointerOptions(to.x, to.y, 0)));
  fromElement?.dispatchEvent(new DragEvent("dragend", dragOptions(to.x, to.y, dragData)));

  return { dragged: true, from, to };
}

function keyTarget(payload: Payload): Record<string, unknown> {
  const active = document.activeElement;
  if (!active) {
    throw new Error("No active element is available for keyboard input.");
  }

  if (typeof payload.text === "string") {
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      active.value += payload.text;
      active.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: payload.text }));
      return { typed: payload.text.length };
    }
    if (active instanceof HTMLElement && active.isContentEditable) {
      active.textContent = `${active.textContent ?? ""}${payload.text}`;
      active.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: payload.text }));
      return { typed: payload.text.length };
    }
  }

  const key = typeof payload.key === "string" ? payload.key : "Enter";
  active.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  active.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  return { key };
}

function ensureElementIds(): void {
  let index = 0;
  for (const element of document.querySelectorAll<HTMLElement>(SELECTABLE_TAGS)) {
    getElementId(element, index);
    index += 1;
  }
}

function getElementId(element: Element, fallbackIndex?: number): string {
  const existing = element.getAttribute(TOOL_ID_ATTR);
  if (existing) {
    return existing;
  }

  const next = `bt-${fallbackIndex ?? Math.random().toString(36).slice(2, 10)}`;
  element.setAttribute(TOOL_ID_ATTR, next);
  return next;
}

function resolveTarget(payload: TargetPayload): HTMLElement {
  const target = resolveOptionalTarget(payload);
  if (!target) {
    throw new Error("Target element was not found.");
  }
  return target;
}

function resolveOptionalTarget(payload: TargetPayload): HTMLElement | undefined {
  if (payload.elementId) {
    const byId = document.querySelector<HTMLElement>(`[${TOOL_ID_ATTR}="${cssEscape(payload.elementId)}"]`);
    if (byId && isVisible(byId)) {
      return byId;
    }
  }

  if (payload.selector) {
    return queryVisible(payload.selector);
  }

  if (payload.text) {
    const needle = normalizeText(payload.text).toLowerCase();
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(SELECTABLE_TAGS)).filter(isVisible);
    return candidates.find((element) => normalizeText(accessibleText(element)).toLowerCase().includes(needle));
  }

  if (typeof payload.x === "number" && typeof payload.y === "number") {
    const element = document.elementFromPoint(payload.x, payload.y);
    return element instanceof HTMLElement ? element : undefined;
  }

  return undefined;
}

function queryVisible(selector: string): HTMLElement {
  const element = Array.from(document.querySelectorAll<HTMLElement>(selector)).find(isVisible);
  if (!element) {
    throw new Error(`No visible element matches selector: ${selector}`);
  }
  return element;
}

function pointFor(element: HTMLElement | undefined, x: number | undefined, y: number | undefined): { x: number; y: number } {
  if (typeof x === "number" && typeof y === "number") {
    return { x, y };
  }
  if (!element) {
    throw new Error("Drag point requires either an element target or x/y coordinates.");
  }
  element.scrollIntoView({ block: "center", inline: "center", behavior: "auto" });
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function readableText(): string {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = normalizeText(node.textContent ?? "");
      const parent = node.parentElement;
      if (!text || !parent || !isVisible(parent)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(parent.tagName)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const chunks: string[] = [];
  while (walker.nextNode() && chunks.join("\n").length < 20000) {
    chunks.push(normalizeText(walker.currentNode.textContent ?? ""));
  }

  return chunks.join("\n");
}

function labelFor(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  if (field.labels?.length) {
    return normalizeText(Array.from(field.labels).map((label) => label.textContent ?? "").join(" "));
  }

  const aria = field.getAttribute("aria-label") ?? field.getAttribute("aria-labelledby");
  if (aria) {
    return normalizeText(aria);
  }

  return "";
}

function accessibleText(element: HTMLElement): string {
  return element.getAttribute("aria-label") ?? element.getAttribute("title") ?? element.textContent ?? "";
}

function implicitRole(element: HTMLElement): string {
  const tag = element.tagName.toLowerCase();
  if (tag === "a") {
    return "link";
  }
  if (tag === "button") {
    return "button";
  }
  if (tag === "input" || tag === "textarea") {
    return "textbox";
  }
  return tag;
}

function selectorFor(element: Element): string {
  if (element.id) {
    return `#${cssEscape(element.id)}`;
  }

  const toolId = element.getAttribute(TOOL_ID_ATTR);
  if (toolId) {
    return `[${TOOL_ID_ATTR}="${cssEscape(toolId)}"]`;
  }

  const tag = element.tagName.toLowerCase();
  const className = element instanceof HTMLElement ? Array.from(element.classList).slice(0, 3).map(cssEscape).join(".") : "";
  return className ? `${tag}.${className}` : tag;
}

function cssEscape(value: string): string {
  const css = globalThis.CSS as { escape?: (input: string) => string } | undefined;
  return css?.escape ? css.escape(value) : value.replace(/["\\]/g, "\\$&");
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
}

function mouseOptions(x: number, y: number, button: number): MouseEventInit {
  return {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    button
  };
}

function pointerOptions(x: number, y: number, button: number): PointerEventInit {
  return {
    ...mouseOptions(x, y, button),
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true
  };
}

function dragOptions(x: number, y: number, dataTransfer: DataTransfer): DragEventInit {
  return {
    ...mouseOptions(x, y, 0),
    dataTransfer
  };
}
