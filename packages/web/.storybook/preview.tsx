import type { Preview } from "@storybook/react-vite";
import "../src/styles/base.css";

// Some browsers don't ship Temporal yet, and story modules use it at the top level.
if (!("Temporal" in globalThis)) {
  await import("temporal-polyfill/global");
}

const preview: Preview = {
  parameters: {
    // `fullscreen` turns off Storybook's padding, because the decorator below adds the page gutter.
    layout: "fullscreen",
    // An accessibility violation fails the story's test.
    a11y: { test: "error" },
  },
  decorators: [
    // Wraps each story in the page gutter. A story that renders a whole page, such as AppShell, sets
    // `gutter: false` to skip it.
    (Story, { parameters: { gutter } }) =>
      gutter === false ? (
        <Story />
      ) : (
        <div style={{ padding: "var(--space-16)" }}>
          <Story />
        </div>
      ),
  ],
};

export default preview;
