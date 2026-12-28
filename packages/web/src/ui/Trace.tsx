/* oxlint-disable react/no-multi-comp -- the parts are used only together, as in shadcn's Trace */
import { ChevronRight } from "lucide-react";
import { Button } from "react-aria-components/Button";
import { Disclosure, DisclosurePanel } from "react-aria-components/Disclosure";
import styles from "./Trace.module.css";

type WithChildren = { children: React.ReactNode };

/**
 * Renders a list of steps, such as the adjustments to a night's AHI. The parts have the same names
 * as in [shadcn's Trace](https://ui.shadcn.com/docs/components/aria/trace):
 *
 * - `TraceLine` is one step, with a `TraceTitle` and a `TraceDescription`.
 * - `TraceCollapsible` is a step that the user can expand, and it starts collapsed. Put the step's
 *   `TraceLine` in a `TraceCollapsibleTrigger`, and the step's details in a
 *   `TraceCollapsibleContent`.
 */
export function Trace({ children }: WithChildren): React.JSX.Element {
  return <div className={styles.trace}>{children}</div>;
}

export function TraceLine({ children }: WithChildren): React.JSX.Element {
  return <span className={styles.line}>{children}</span>;
}

export function TraceTitle({ children }: WithChildren): React.JSX.Element {
  return <span className={styles.title}>{children}</span>;
}

export function TraceDescription({ children }: WithChildren): React.JSX.Element {
  return <span className={styles.description}>{children}</span>;
}

export function TraceCollapsible({ children }: WithChildren): React.JSX.Element {
  return <Disclosure className={styles.collapsible}>{children}</Disclosure>;
}

export function TraceCollapsibleTrigger({ children }: WithChildren): React.JSX.Element {
  return (
    <Button className={styles.trigger} slot="trigger">
      {children}
      <ChevronRight aria-hidden className={styles.chevron} />
    </Button>
  );
}

export function TraceCollapsibleContent({ children }: WithChildren): React.JSX.Element {
  return (
    <DisclosurePanel className={styles.panel}>
      <div className={styles.content}>{children}</div>
    </DisclosurePanel>
  );
}
