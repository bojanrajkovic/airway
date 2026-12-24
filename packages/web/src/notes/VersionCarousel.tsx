import { useLayoutEffect, useRef } from "react";
import { Button } from "../ui/aria/Button.tsx";
import styles from "./VersionCarousel.module.css";
import type { VersionPickerProps } from "./VersionSlider.tsx";
import { VersionView } from "./VersionView.tsx";

/** Renders the versions side by side, one per screen, so that the person can swipe between them. */
export function VersionCarousel({
  versions,
  index,
  onChange,
}: VersionPickerProps): React.JSX.Element {
  const track = useRef<HTMLDivElement>(null);
  const opened = useRef(index);
  // Scrolls to the selected version before the browser paints, so that the oldest version doesn't show
  // first.
  useLayoutEffect(() => {
    track.current?.scrollTo({
      left: opened.current * track.current.clientWidth,
      behavior: "instant",
    });
  }, []);
  // Only scrolls the slides. The `onScroll` handler then calls `onChange`.
  const scrollTo = (stop: number): void => {
    track.current?.scrollTo({ left: stop * track.current.clientWidth });
  };

  return (
    <>
      <div className={styles.pager}>
        <Button
          variant="secondary"
          isDisabled={index === 0}
          onPress={() => {
            scrollTo(index - 1);
          }}
        >
          Older
        </Button>
        <span className={styles.position}>
          {index + 1} of {versions.length}
        </span>
        <Button
          variant="secondary"
          isDisabled={index === versions.length - 1}
          onPress={() => {
            scrollTo(index + 1);
          }}
        >
          Newer
        </Button>
      </div>
      <div
        ref={track}
        className={styles.slides}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- lets the arrow keys scroll the slides
        tabIndex={0}
        onScroll={({ currentTarget }) => {
          onChange(Math.round(currentTarget.scrollLeft / currentTarget.clientWidth));
        }}
      >
        {versions.map((version, stop) => (
          <VersionView
            key={version.versionId}
            version={version}
            previous={versions[stop - 1] ?? null}
          />
        ))}
      </div>
    </>
  );
}
