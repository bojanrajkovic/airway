import { expect, it } from "vitest";
import { parseCommand } from "../../src/runtime/command.ts";

it("returns serve when main.js has no arguments", () => {
  expect(parseCommand([])).toEqual({ kind: "serve" });
});

it("returns rebuild with the remaining arguments", () => {
  expect(parseCommand(["rebuild", "--allow-dropped-nights"])).toEqual({
    kind: "rebuild",
    args: ["--allow-dropped-nights"],
  });
});

it("returns unknown_command for any other first argument", () => {
  expect(parseCommand(["frobnicate"])).toEqual({
    kind: "unknown_command",
    name: "frobnicate",
  });
});
