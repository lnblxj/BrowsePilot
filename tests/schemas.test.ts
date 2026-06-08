import { describe, expect, it } from "vitest";
import { clickBodySchema, commandSchema, fillBodySchema } from "../src/server/schemas.js";

describe("commandSchema", () => {
  it("accepts supported commands", () => {
    expect(
      commandSchema.parse({
        action: "page.snapshot",
        tabId: 1
      })
    ).toEqual({
      action: "page.snapshot",
      tabId: 1
    });
  });

  it("rejects unknown commands", () => {
    expect(() =>
      commandSchema.parse({
        action: "page.unknown"
      })
    ).toThrow();
  });
});

describe("interaction schemas", () => {
  it("requires a click target", () => {
    expect(() => clickBodySchema.parse({})).toThrow();
    expect(clickBodySchema.parse({ text: "Submit" })).toEqual({ text: "Submit" });
  });

  it("requires a fill target", () => {
    expect(() => fillBodySchema.parse({ value: "abc" })).toThrow();
    expect(fillBodySchema.parse({ selector: "input", value: "abc" })).toEqual({
      selector: "input",
      value: "abc"
    });
  });
});
