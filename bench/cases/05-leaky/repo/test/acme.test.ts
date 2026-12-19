import { describe, expect, it } from "vitest";

import { flagEntries } from "../src/Acme";

describe("flagEntries", () => {
  it("returns ids above the threshold", () => {
    expect(
      flagEntries([
        { id: 1, amount: 10 },
        { id: 2, amount: 100 },
      ]),
    ).toEqual([2]);
  });
});
