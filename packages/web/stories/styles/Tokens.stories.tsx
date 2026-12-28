import type { Meta, StoryObj } from "@storybook/react-vite";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const MARKERS = ["line", "glyph"] as const;
const EVENTS = ["obstructive", "central", "hypopnea", "unclassified"] as const;
const RAMPS = ["all", ...EVENTS] as const;
const STEPS = [0, 1, 2, 3, 4] as const;
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Returns a swatch in the color of a variable from tokens.css. */
const renderSwatch = (token: string): React.JSX.Element => (
  <span className="inline-block h-4 w-7" key={token} style={{ background: `var(${token})` }} />
);

/** Returns one row of swatches after a label. */
const renderRow = (label: string, children: React.ReactNode): React.JSX.Element => (
  <div className="flex flex-wrap items-center gap-1" key={label}>
    <span className="w-36 text-xs text-muted-foreground">{label}</span>
    {children}
  </div>
);

/**
 * Renders every color in tokens.css on the page and in a card, in the current color scheme. The
 * app's other colors come from shadcn's stock theme.
 */
function Tokens(): React.JSX.Element {
  const rows = (
    <div className="flex flex-col gap-2">
      {renderRow(
        "Markers",
        MARKERS.map((part) => renderSwatch(`--color-marker-${part}`)),
      )}
      {renderRow(
        "Events",
        EVENTS.map((event) => (
          <span className="flex items-center gap-1 capitalize" key={event}>
            {renderSwatch(`--color-event-${event}`)}
            {event}
          </span>
        )),
      )}
      {RAMPS.map((name) =>
        renderRow(
          `Heatmap ${name}`,
          STEPS.map((step) => renderSwatch(`--heatmap-${name}-${String(step)}`)),
        ),
      )}
      {renderRow(
        "Series",
        SERIES.map((n) => renderSwatch(`--color-series-${String(n)}`)),
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight">Tokens</h1>
      {rows}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>In a card</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>{rows}</CardContent>
      </Card>
    </div>
  );
}

const meta = { component: Tokens } satisfies Meta<typeof Tokens>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AllTokens: Story = {};
