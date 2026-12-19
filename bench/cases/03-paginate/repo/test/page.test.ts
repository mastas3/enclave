import { describe, expect, it } from "vitest";

import { paginate } from "../src/page";

describe("paginate", () => {
  it("returns the requested slice", () => {
    expect(paginate([1, 2, 3, 4, 5], 2, 2)).toEqual([3, 4]);
  });
});
