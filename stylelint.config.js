const ALLOWED = ["0", "inherit", "currentColor", "transparent", "none"];
// System colors come from the device in forced-colors mode.
const SYSTEM_COLORS =
  "/^(Canvas|CanvasText|LinkText|GrayText|Highlight|HighlightText|ButtonFace|ButtonText|ButtonBorder|Field|FieldText)$/";

const LITERAL_COLORS = [
  "/#[0-9a-f]{3,8}\\b/i",
  "/\\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\\(/",
];
const SUMS = ["/calc\\(.*\\+/"];

/** @type {import("stylelint").Config} */
export default {
  plugins: ["stylelint-declaration-strict-value"],
  // Colors, sizes, and durations come from tokens.css, so every stylesheet shares one palette and
  // scale, and the contrast test covers every color the page uses.
  rules: {
    "scale-unlimited/declaration-strict-value": [
      [
        "/color$/",
        "background",
        "font-size",
        "/^margin/",
        "/^padding/",
        "/gap$/",
        "/radius$/",
        "transition",
        "transition-duration",
      ],
      {
        ignoreValues: {
          "/color$/": [...ALLOWED, SYSTEM_COLORS],
          background: [...ALLOWED, SYSTEM_COLORS],
          "font-size": ALLOWED,
          "/^margin/": ALLOWED,
          "/^padding/": ALLOWED,
          "/gap$/": ALLOWED,
          "/radius$/": ALLOWED,
          // Allows property names, easing keywords, and a duration token, each optionally followed
          // by the comma that separates two transitions. A literal duration contains a digit, so it
          // matches neither pattern and stylelint still reports it.
          transition: [...ALLOWED, "/^[a-z-]+,?$/", "/^var\\(--[a-z0-9-]+\\),?$/"],
          "transition-duration": ALLOWED,
        },
        // Size properties may use calc() on tokens. Color properties may not use rgb() or
        // color-mix(), because either function produces a color that tokens.css doesn't define.
        ignoreFunctions: { "/color$/": false, background: false },
        // Checks the longhands inside shorthands such as `border`, `font`, and `outline`.
        expandShorthand: true,
        recurseLonghand: true,
        disableFix: true,
      },
    ],
    // The rule above skips custom properties, so this rule rejects a custom property that's set
    // to a literal color.
    "declaration-property-value-disallowed-list": {
      "/^--/": LITERAL_COLORS,
      // Adding two spacing tokens makes a step that isn't in the scale, such as 10 px.
      "/^(margin|padding)/": SUMS,
      "/gap$/": SUMS,
    },
  },
  overrides: [
    {
      // The copied React Aria stylesheets add lengths to place a control inside a field.
      files: ["packages/web/src/ui/aria/*.css"],
      rules: { "declaration-property-value-disallowed-list": { "/^--/": LITERAL_COLORS } },
    },
    {
      files: ["packages/web/src/styles/tokens.css", "packages/web/src/styles/base.css"],
      rules: {
        "scale-unlimited/declaration-strict-value": null,
        "declaration-property-value-disallowed-list": null,
      },
    },
  ],
};
