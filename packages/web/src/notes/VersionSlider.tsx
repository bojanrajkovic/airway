import type { NoteVersion } from "@airway/contract/api/procedures";
import { formatAuthorLabel } from "@airway/contract/author";
import { clsx } from "clsx";
import { Slider, SliderThumb, SliderTrack } from "react-aria-components/Slider";
import { useHomeZone } from "../lib/homeZone.tsx";
import { formatSavedAt } from "./formatSavedAt.ts";
import styles from "./VersionSlider.module.css";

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
  // The labels are equally wide. The inset is half a label's width, so each end of the slider lines up
  // with the middle of the label below it.
  const inset = `${(50 / versions.length).toString()}%`;

  return (
    <div className={styles.scrubber}>
      <Slider
        aria-label="Version"
        minValue={0}
        maxValue={versions.length - 1}
        value={index}
        onChange={onChange}
        style={{ marginInline: inset }}
      >
        <SliderTrack className={styles.track}>
          <SliderThumb className={styles.thumb} />
        </SliderTrack>
      </Slider>
      {versions.length > MAX_STOPS ? (
        <p className={styles.position}>
          {index + 1} of {versions.length}
        </p>
      ) : (
        <ol className={styles.stops}>
          {versions.map(({ versionId, savedBy, savedAt }, stop) => (
            <li key={versionId} className={clsx(styles.stop, stop === index && styles.selected)}>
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
