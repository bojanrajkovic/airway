import { useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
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
      <div className="flex items-center justify-between">
        <Button
          variant="outline"
          disabled={index === 0}
          onClick={() => {
            scrollTo(index - 1);
          }}
        >
          Older
        </Button>
        <span className="text-xs text-muted-foreground">
          {index + 1} of {versions.length}
        </span>
        <Button
          variant="outline"
          disabled={index === versions.length - 1}
          onClick={() => {
            scrollTo(index + 1);
          }}
        >
          Newer
        </Button>
      </div>
      <div
        ref={track}
        // Each version is one slide as wide as the track, and a swipe stops at the next slide.
        // The track clips whatever extends past a slide, so `ring-inset` draws each card's outline
        // inside the card.
        className="flex snap-x snap-mandatory [scrollbar-width:none] items-start overflow-x-auto scroll-smooth *:min-w-0 *:shrink-0 *:grow-0 *:basis-full *:snap-start *:snap-always *:ring-inset motion-reduce:scroll-auto"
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
