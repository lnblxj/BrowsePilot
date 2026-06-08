import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const outdir = "dist/extension";
const defaultConnectMatches = ["http://127.0.0.1/*", "http://localhost/*"];

function externalConnectMatches(): string[] {
  const configured = process.env.AGENT_CONNECT_MATCHES;
  if (!configured) {
    return defaultConnectMatches;
  }

  return configured
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

await mkdir(outdir, { recursive: true });

await Promise.all([
  build({
    entryPoints: ["src/extension/background.ts"],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome116",
    outfile: join(outdir, "background.js"),
    sourcemap: true
  }),
  build({
    entryPoints: ["src/extension/popup.ts"],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome116",
    outfile: join(outdir, "popup.js"),
    sourcemap: true
  }),
  build({
    entryPoints: ["src/extension/content.ts"],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome116",
    outfile: join(outdir, "content.js"),
    sourcemap: true
  })
]);

await Promise.all([
  cp("public/popup.html", join(outdir, "popup.html"))
]);

const manifest = JSON.parse(await readFile("public/manifest.json", "utf8")) as Record<string, unknown>;
manifest.externally_connectable = {
  matches: externalConnectMatches()
};
await writeFile(join(outdir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
