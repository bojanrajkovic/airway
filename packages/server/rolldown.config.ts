import proposalDecorators from "@babel/plugin-proposal-decorators";
import babel, { defineRolldownBabelPreset } from "@rolldown/plugin-babel";
import { cp } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig, type BuildOptions, type Plugin } from "rolldown";
import pkg from "./package.json" with { type: "json" };

// Packages in `dependencies` stay external and load from the image's node_modules. Workspace
// packages are bundled, because the image doesn't include the workspace.
const EXTERNAL = Object.keys(pkg.dependencies).filter((name) => !name.startsWith("@airway/"));

// Paths resolve from this file, so web's Vite plugin can build the server from another directory.
const here = (path: string): string => resolve(import.meta.dirname, path);

// rolldown can't compile standard decorators, so Babel compiles the server files that contain a
// decorator. The root vitest config runs the same plugin on the tests. The preset passes the Babel
// plugin as an import, because Babel resolves a plugin's name from the working directory.
export const decorators = babel({
  presets: [
    defineRolldownBabelPreset({
      preset: () => ({ plugins: [[proposalDecorators, { version: "2023-11" }]] }),
      rolldown: {
        filter: { id: /\/packages\/server\/(?:src|tests)\/.*\.ts$/v, code: /^\s*@[A-Za-z]/mv },
      },
    }),
  ],
});

/** Bundles `entry` to `dir`/`name`.js as one standalone file. Tests build into their own `dir`. */
export const bundle = (name: string, entry: string, dir = here("dist")): BuildOptions => ({
  input: { [name]: here(entry) },
  platform: "node",
  external: (id) => EXTERNAL.some((name) => id === name || id.startsWith(`${name}/`)),
  plugins: [decorators],
  transform: { target: "node26" },
  output: {
    dir,
    format: "esm",
    entryFileNames: "[name].js",
    // `@Traced()` names a span after its class, so the bundle has each class's name from the source.
    keepNames: true,
    // One file per entry; later subcommands such as `rebuild` share main.js.
    codeSplitting: false,
  },
});

/** Copies the notes migrations next to main.js, where startup reads them. */
const copyMigrations: Plugin = {
  name: "copy-migrations",
  async writeBundle() {
    await cp(here("../contract/drizzle"), here("dist/migrations"), { recursive: true });
  },
};

// Node loads the preload with `--import`, which the image sets in NODE_OPTIONS.
// The night pool's workers load dist/night-worker.js and inherit the preload.
export default defineConfig([
  { ...bundle("main", "src/main.ts"), plugins: [decorators, copyMigrations] },
  bundle("instrument", "src/instrument.ts"),
  bundle("night-worker", "src/ingest/night/night-worker.ts"),
]);
