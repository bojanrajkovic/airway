import { afterEach } from "vitest";
import { takeScreenshots } from "../../tests/support/screenshots.ts";

declare module "vitest" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- module augmentation merges into an interface
  interface TaskMeta {
    /** The story's ID, such as `ui-aria-button--primary`. The Storybook plugin sets it. */
    storyId: string;
  }
}

// Names each story's screenshots after the story's ID.
afterEach(async ({ task }) => {
  await takeScreenshots(task.meta.storyId);
});
