import { describe, expect, it } from "vitest";
import { responseError } from "../support/errors.ts";
import { toPageError } from "../../src/components/pageError.tsx";

describe("toPageError", () => {
  it("returns no-access for an API error whose response has status 403", () => {
    expect(toPageError(responseError(403))).toEqual({ kind: "no-access" });
  });

  it("returns a failure for an API error with another status", () => {
    expect(toPageError(responseError(500))).toEqual({
      kind: "failure",
      detail: "TRPCClientError: HTTP 500\ncause: Error: HTTP 500",
    });
  });

  it("returns a failure for a plain object with a status of 403", () => {
    expect(toPageError({ status: 403 })).toMatchObject({ kind: "failure" });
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
