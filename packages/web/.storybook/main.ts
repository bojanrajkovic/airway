import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../stories/**/*.stories.tsx"],
  addons: ["@storybook/addon-vitest", "@storybook/addon-a11y"],
  core: { disableTelemetry: true },
  // Docgen reads prop types for the Controls panel through the TypeScript 6 API, which TypeScript 7
  // lacks. This line turns off server docgen, and `reactDocgen` below turns off builder docgen.
  features: { docgenServer: false },
  // oxlint-disable-next-line typescript/no-deprecated -- Storybook 11 still runs builder docgen unless this is false.
  typescript: { reactDocgen: false },
  // Drops the airway-server plugin, which Storybook loads from vite.config.ts and which would start
  // the server.
  viteFinal: (vite) => ({
    ...vite,
    plugins: (vite.plugins ?? [])
      .flat()
      .filter(
        (plugin) =>
          !(plugin instanceof Object && "name" in plugin && plugin.name === "airway-server"),
      ),
  }),
};

export default config;
