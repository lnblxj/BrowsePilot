import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const outdir = "dist/test-agent";

await mkdir(outdir, { recursive: true });

await build({
  entryPoints: ["src/test-agent/test-agent.ts"],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome116",
  outfile: join(outdir, "test-agent.js"),
  sourcemap: true
});

await cp("public/test-agent.html", join(outdir, "test-agent.html"));
