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
  "run_sql reads stored units. describe_datasets lists each column's stored unit and the display unit that the app shows.",
  "Every query result has a link that opens the query in airway. Give the person that link with your answer.",
];

/**
 * Writes the instructions that an agent reads when it connects: who the data is about, how the
 * nights are scored, the device, and how to use the tools. They give the patient's age in whole
 * years and leave the birth date out.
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
