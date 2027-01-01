import { afterAll } from "vitest";
import { commands } from "vitest/browser";

declare module "vitest/browser" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface BrowserCommands {
    /** Resets the color scheme to light and turns reduced motion off. vitest.config.ts defines the command. */
    resetMedia: () => Promise<void>;
  }
}

// Emulated media stays set for the whole tab, and one tab runs several test files. Without this
// reset, a file that turns on reduced motion would also turn off animations in later files.
afterAll(async () => {
  await commands.resetMedia();
});
