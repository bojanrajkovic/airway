import { useEffect, useState } from "react";

// A load that finishes within this time never shows the loading text.
const DELAY_MS = 500;

/**
 * Renders a busy region that shows "Loading…" once the content has been loading for half a second.
 * Screen readers announce the text when it appears.
 */
export function Pending(): React.JSX.Element {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setShown(true);
    }, DELAY_MS);

    return () => {
      clearTimeout(timer);
    };
  }, []);

  return (
    <div aria-busy="true" aria-live="polite" className="py-6 text-muted-foreground">
      {shown ? "Loading…" : null}
    </div>
  );
}
