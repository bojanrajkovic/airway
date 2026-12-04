import { describe, expect, it } from "vitest";
import { toPageError } from "../../src/ui/pageError.tsx";

describe("toPageError", () => {
  it("returns no-access for an error with status 403", () => {
    const error = Object.assign(new Error("forbidden"), { status: 403 });

    expect(toPageError(error)).toEqual({ kind: "no-access" });
  });

  it("returns a failure for an error with another status", () => {
    const error = Object.assign(new Error("server error"), { status: 500 });

    expect(toPageError(error)).toEqual({ kind: "failure", detail: "Error: server error" });
  });

  it("returns a failure for a 403 written as a string", () => {
    expect(toPageError({ status: "403" })).toMatchObject({ kind: "failure" });
  });

  it("lists each cause under the error's name and message", () => {
    const error = new TypeError("summary.range failed", {
      cause: new Error("connect ECONNREFUSED db:5432", { cause: "socket closed" }),
    });

    expect(toPageError(error)).toEqual({
      kind: "failure",
      detail: [
        "TypeError: summary.range failed",
        "cause: Error: connect ECONNREFUSED db:5432",
        "cause: socket closed",
      ].join("\n"),
    });
  });

  it("returns a failure with the text of a thrown string", () => {
    expect(toPageError("lost connection")).toEqual({ kind: "failure", detail: "lost connection" });
  });
});
