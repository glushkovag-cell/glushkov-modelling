import { describe, expect, it } from "vitest";
import { PlankingArgumentsError, buildPlankingRequest, toolArgumentsFromInput } from "./planking-input.js";

const base = {
  frameCount: 5,
  plankWidth: 4,
  midshipIndex: 3,
  measurements: [
    { frame: 1, girth: 50 },
    { frame: 3, girth: 70 },
    { frame: 5, girth: 55 },
  ],
};

describe("buildPlankingRequest", () => {
  it("maps fields to the core input with a dense spacings array", () => {
    const body = buildPlankingRequest({ ...base, spacings: [{ afterFrame: 2, spacing: 30 }], hullLength: 120 });
    expect(body).toEqual({
      input: {
        frameCount: 5,
        plankWidth: 4,
        midshipIndex: 3,
        measurements: [
          { index: 1, length: 50 },
          { index: 3, length: 70 },
          { index: 5, length: 55 },
        ],
        spacings: [null, 30, null, null],
        hullLength: 120,
        stemToFirst: null,
        lastToStern: null,
      },
    });
  });

  it("passes constants only when given", () => {
    const body = buildPlankingRequest({ ...base, constants: { kH: 4 } });
    expect(body.input?.constants).toEqual({ kH: 4 });
  });

  it("requires the core fields in fields mode", () => {
    expect(() => buildPlankingRequest({ frameCount: 5 })).toThrow(PlankingArgumentsError);
    expect(() => buildPlankingRequest({ frameCount: 5 })).toThrow(/plankWidth, midshipIndex, measurements/);
  });

  it("rejects spacings outside the frame range or repeated", () => {
    expect(() => buildPlankingRequest({ ...base, spacings: [{ afterFrame: 5, spacing: 10 }] })).toThrow(/1\.\.4/);
    expect(() =>
      buildPlankingRequest({
        ...base,
        spacings: [
          { afterFrame: 1, spacing: 10 },
          { afterFrame: 1, spacing: 12 },
        ],
      }),
    ).toThrow(/twice/);
  });

  it("sends preset or csv with scalar overrides as settings", () => {
    expect(buildPlankingRequest({ preset: { schemaVersion: 2 }, plankWidth: 3, hullLength: null })).toEqual({
      preset: { schemaVersion: 2 },
      settings: { plankWidth: 3, hullLength: null },
    });
    expect(buildPlankingRequest({ csv: "a;b" })).toEqual({ csv: "a;b" });
  });

  it("rejects ambiguous combinations", () => {
    expect(() => buildPlankingRequest({ preset: "{}", csv: "x" })).toThrow(/either preset or csv/);
    expect(() => buildPlankingRequest({ csv: "x", measurements: base.measurements })).toThrow(/measurements/);
  });
});

describe("toolArgumentsFromInput", () => {
  it("round-trips through buildPlankingRequest", () => {
    const args = { ...base, spacings: [{ afterFrame: 4, spacing: 25 }], stemToFirst: 0 };
    const input = buildPlankingRequest(args).input as Parameters<typeof toolArgumentsFromInput>[0];
    expect(toolArgumentsFromInput(input)).toEqual(args);
  });
});
