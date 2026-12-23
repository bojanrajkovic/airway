import type { AppStatus } from "@airway/contract/api/status";
import { RuleSet } from "@airway/contract/profile";
import { transformer } from "@airway/contract/transformer";
import { describe, expect, it, vi } from "vitest";
import { getHttpStatus } from "../../src/api/errors.ts";
import { createApi, shouldRetry } from "../../src/api/trpc.ts";
import { responseError } from "../support/errors.ts";

const STATUS: AppStatus = {
  displayName: "Robin",
  age: { years: 9, months: 2 },
  ruleSet: RuleSet.Pediatric,
  deviceModel: "AirSense 10",
  timeZone: "America/New_York",
  nights: {
    first: Temporal.PlainDate.from("2030-01-01"),
    last: Temporal.PlainDate.from("2030-01-10"),
  },
  derivedVersion: 1,
};

/** Returns a fetch that responds to every request with `body` as JSON and the given status. */
function answering(status: number, body: unknown): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async () => await Promise.resolve(Response.json(body, { status })));
}

describe("createApi", () => {
  it("asks for JSON and rebuilds the Temporal values in the result", async () => {
    const fetch = answering(200, [{ result: { data: transformer.serialize(STATUS) } }]);
    const { queryClient, trpc } = createApi(fetch);

    const status = await queryClient.query(trpc.app.status.queryOptions());

    expect(status).toEqual(STATUS);
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("accept")).toBe("application/json");
  });

  it("throws an error with status 403 when the server rejects the account", async () => {
    const fetch = answering(403, { error: "not_allowed" });
    const { queryClient, trpc } = createApi(fetch);

    const error: unknown = await queryClient
      .query(trpc.app.status.queryOptions())
      .catch((thrown: unknown) => thrown);

    expect(getHttpStatus(error)).toBe(403);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("throws an error with the procedure's status when the procedure fails", async () => {
    const shape = {
      message: "No such note.",
      code: -32_004,
      data: { code: "NOT_FOUND", httpStatus: 404 },
    };
    const fetch = answering(404, [{ error: transformer.serialize(shape) }]);
    const { queryClient, trpc } = createApi(fetch);

    const error: unknown = await queryClient
      .query(trpc.app.status.queryOptions())
      .catch((thrown: unknown) => thrown);

    expect(getHttpStatus(error)).toBe(404);
  });
});

describe("shouldRetry", () => {
  it("returns false for a 4xx response", () => {
    expect(shouldRetry(0, responseError(404))).toBe(false);
  });

  it("returns true for a 5xx response and for an error with no response", () => {
    expect(shouldRetry(0, responseError(503))).toBe(true);
    expect(shouldRetry(2, new TypeError("Failed to fetch"))).toBe(true);
  });

  it("returns false after three failures", () => {
    expect(shouldRetry(3, responseError(503))).toBe(false);
  });
});
