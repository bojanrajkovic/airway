import { ruleSetFor, type PatientProfile } from "@airway/contract/profile";

export type InstructionsInput = {
  profile: PatientProfile;
  /** `deviceModel` is null before the first import. */
  deviceModel: string | null;
  today: Temporal.PlainDate;
};

const RULES = [
  "Call describe_datasets before you query. It lists every dataset and column with its units, and the nights that have data.",
  "Lead with the numbers the machine recorded. When you compute a number yourself, say that it's an estimate.",
  "run_query takes and returns display units, and run_sql reads stored units. describe_datasets lists both units for each column.",
  "Use summarize_nights for how a number changed over weeks or months. It weights each night's AHI by its hours of use; AVG in run_query weights every night equally.",
  "Every result has `short_link`, `link`, or both, and each opens the result in airway. Give the person one with your answer.",
];

/**
 * Returns the instructions that an agent reads when it connects. They name the patient, say how
 * nights are scored, name the device, and explain the tools. They state the patient's age in whole
 * years and omit the birth date.
 */
export function buildInstructions({ profile, deviceModel, today }: InstructionsInput): string {
  const { years } = profile.birthDate.until(today, { largestUnit: "years" });
  const device =
    deviceModel === null
      ? "The device model isn't known yet, because no data has been imported."
      : `The device is a ${deviceModel}.`;

  return [
    `airway holds ${profile.name}'s CPAP data. ${profile.name} is ${String(years)} years old, and airway scores new nights with the ${ruleSetFor(today, profile)} rules. ${device}`,
    ...RULES.map((rule) => `- ${rule}`),
  ].join("\n");
}
