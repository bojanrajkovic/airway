// Picks what main.js runs from its command-line arguments.

export const USAGE = "usage: main.js [rebuild [--allow-dropped-nights]]";

/** Lists what main.js can run: the server, or the rebuild command with its own arguments. */
export type Command = { kind: "serve" } | { kind: "rebuild"; args: string[] };

/** Reports a first argument other than `rebuild`. */
export type UnknownCommand = { kind: "unknown_command"; name: string };

/** Reads the command from `argv`, the arguments after the script's path. */
export function parseCommand(argv: readonly string[]): Command | UnknownCommand {
  const [name, ...args] = argv;

  if (name === undefined) {
    return { kind: "serve" };
  }

  return name === "rebuild" ? { kind: "rebuild", args } : { kind: "unknown_command", name };
}
