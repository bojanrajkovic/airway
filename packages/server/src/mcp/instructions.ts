import type { AppStatus } from "@airway/contract/api/status";

const RULES = [
  "Call describe_datasets before you query. It lists every dataset and column with its units, and the nights that have data.",
  "Lead with the numbers that the tools return, and label any number you calculate yourself as an estimate.",
  "run_query takes and returns display units, and run_sql reads stored units. describe_datasets lists both units for each column.",
  "Use summarize_nights for how a number changed over weeks or months. It weights each night's AHI by its hours of use; AVG in run_query weights every night equally.",
  "Use open_waveform to link the person to the recorded breathing around an event.",
  "Call list_notes before you explain a change in the numbers. Notes record procedures, illnesses, medications, and equipment changes.",
  "Every query and summary result has a `short_link`, a `link`, or both, and each opens the result in airway. Include one of them in your answer.",
];

/**
 * Returns the instructions that an agent reads when it connects. They name the patient and the
 * device, say that the machine scores the nights, name the rule set that applies at the patient's
 * age, and explain the tools. They state the patient's age in whole years.
 */
export function buildInstructions({
  displayName,
  age,
  ruleSet,
  deviceModel,
}: Pick<AppStatus, "displayName" | "age" | "ruleSet" | "deviceModel">): string {
  const device =
    deviceModel === null
      ? "The device model isn't known yet, because no data has been imported."
      : `The device is a ${deviceModel}.`;

  return [
    `airway holds ${displayName}'s CPAP data. ${displayName} is ${String(age.years)} years old. ${device} The machine flags every event and scores the AHI. airway records the AASM rule set for ${displayName}'s age on each night in nights.rule_set. Today the rule set is ${ruleSet}. Use it to pick thresholds when you judge a night's numbers.`,
    ...RULES.map((rule) => `- ${rule}`),
  ].join("\n");
}
