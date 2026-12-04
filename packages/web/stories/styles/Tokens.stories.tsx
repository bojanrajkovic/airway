import type { Meta, StoryObj } from "@storybook/react-vite";

const EVENTS = ["obstructive", "central", "hypopnea", "unclassified"] as const;
const RAMPS = ["all", ...EVENTS] as const;
const STEPS = [0, 1, 2, 3, 4] as const;
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const swatch = (token: string): React.CSSProperties => ({
  display: "inline-block",
  width: 28,
  height: 16,
  background: `var(${token})`,
});
const muted: React.CSSProperties = {
  color: "var(--color-text-muted)",
  fontSize: "var(--font-size-caption)",
};
const solidRule: React.CSSProperties = {
  borderTop: "var(--rule-width) solid var(--color-rule)",
  margin: "var(--space-12) 0",
};
const row: React.CSSProperties = {
  display: "flex",
  gap: "var(--space-8)",
  padding: "var(--space-6) 0",
  borderBottom: "var(--rule-width) dotted var(--color-rule-dotted)",
};
const ramp: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "var(--space-4)",
  alignItems: "center",
  margin: "var(--space-4) 0",
};
const rampLabel: React.CSSProperties = { ...muted, width: 130 };

/** Renders text, rules, and every color token in the current color scheme. */
function Tokens(): React.JSX.Element {
  return (
    <>
      <h1>Tokens</h1>
      <p>
        Body text for Robin on the AirSense 10. <span style={muted}>Muted caption text.</span>
      </p>
      <p>
        <a href="#tokens">Trends for this week</a>{" "}
        <span style={{ color: "var(--color-text-destructive)" }}>Delete note</span>{" "}
        <code>select ahi from nights</code>
      </p>
      <div style={solidRule} />
      <div style={row}>
        <span>Row one</span>
        <span style={muted}>Dotted rule below</span>
      </div>
      <div style={{ ...row, background: "var(--color-row-selected)" }}>
        <span>Selected row</span>
        <span style={muted}>Dotted rule below</span>
      </div>
      <div style={row}>
        <span>Row three</span>
      </div>
      <div style={solidRule} />
      <div style={ramp}>
        <span style={rampLabel}>Events</span>
        {EVENTS.map((event) => (
          <span key={event} style={{ ...ramp, textTransform: "capitalize" }}>
            <span style={swatch(`--color-event-${event}`)} />
            {event}
          </span>
        ))}
      </div>
      {RAMPS.map((name) => (
        <div key={name} style={ramp}>
          <span style={rampLabel}>Heatmap {name}</span>
          {STEPS.map((step) => (
            <span key={step} style={swatch(`--heatmap-${name}-${String(step)}`)} />
          ))}
        </div>
      ))}
      <div style={ramp}>
        <span style={rampLabel}>Series</span>
        {SERIES.map((n) => (
          <span key={n} style={swatch(`--color-series-${String(n)}`)} />
        ))}
      </div>
    </>
  );
}

const meta = { component: Tokens } satisfies Meta<typeof Tokens>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AllTokens: Story = {};
