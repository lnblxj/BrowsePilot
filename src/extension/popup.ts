import "./chrome.js";

const extensionId = document.querySelector<HTMLElement>("#extension-id");
const version = document.querySelector<HTMLElement>("#version");
const matches = document.querySelector<HTMLElement>("#matches");
const copyButton = document.querySelector<HTMLButtonElement>("#copy-id");
const status = document.querySelector<HTMLElement>("#status");

void hydrate();

copyButton?.addEventListener("click", () => {
  void copyExtensionId();
});

async function hydrate(): Promise<void> {
  const manifest = chrome.runtime.getManifest();

  if (extensionId) {
    extensionId.textContent = chrome.runtime.id ?? "";
  }
  if (version) {
    version.textContent = manifest.version;
  }
  if (matches) {
    const configuredMatches = manifest.externally_connectable?.matches ?? [];
    matches.innerHTML = "";
    if (configuredMatches.length === 0) {
      const item = document.createElement("li");
      item.textContent = "No web origins configured.";
      matches.append(item);
      return;
    }

    for (const match of configuredMatches) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = displayUrlForMatch(match);
      link.textContent = match;
      link.target = "_blank";
      link.rel = "noreferrer";
      item.append(link);
      matches.append(item);
    }
  }
}

async function copyExtensionId(): Promise<void> {
  const id = chrome.runtime.id ?? "";
  await navigator.clipboard.writeText(id);

  if (status) {
    status.textContent = "Extension ID copied.";
  }
}

function displayUrlForMatch(match: string): string {
  return match.replace(/\*$/, "");
}
