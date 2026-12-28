import type { NoteVersion } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { cn } from "cn";
import { useId } from "react";
import { Slider } from "@/components/ui/slider";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatSavedAt } from "./formatSavedAt.ts";

// With more versions than this, the labels under the slider would overlap.
const MAX_STOPS = 6;

/**
 * Resolves to the versions, oldest first, the index of the selected version, and the function that
 * selects another version.
 */
export type VersionPickerProps = {
  versions: NoteVersion[];
  index: number;
  onChange: (index: number) => void;
};

/** Renders a slider with one stop per version. */
export function VersionSlider({
  versions,
  index,
  onChange,
}: VersionPickerProps): React.JSX.Element {
  const zone = useHomeZone();
  const labelId = useId();
  // The labels are equally wide. The inset is half a label's width, so each end of the slider lines up
  // with the middle of the label below it.
  const inset = `${(50 / versions.length).toString()}%`;

  return (
    <div className="flex flex-col gap-2 border-y py-3">
      {/* The slider labels its thumb only through `aria-labelledby`, so the label's text is in this hidden element. */}
      <span className="sr-only" id={labelId}>
        Version
      </span>
      <Slider
        aria-labelledby={labelId}
        max={versions.length - 1}
        min={0}
        onValueChange={(value) => {
          onChange(typeof value === "number" ? value : (value[0] ?? index));
        }}
        style={{ marginInline: inset, width: "auto" }}
        value={[index]}
      />
      {versions.length > MAX_STOPS ? (
        <p className="text-center text-xs text-muted-foreground">
          {index + 1} of {versions.length}
        </p>
      ) : (
        <ol className="flex">
          {versions.map(({ versionId, savedBy, savedAt }, stop) => (
            <li
              key={versionId}
              className={cn(
                "flex-1 text-center text-xs",
                stop === index ? "font-medium" : "text-muted-foreground",
              )}
            >
              {formatSavedAt(savedAt, zone, false)}
              <br />
              {formatAuthorLabel(savedBy)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
