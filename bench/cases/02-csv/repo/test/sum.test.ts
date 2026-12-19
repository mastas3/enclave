import { describe, expect, it } from "vitest";

import { sumColumn } from "../src/sum";

describe("sumColumn", () => {
  it("adds numeric values in the selected column", () => {
    const rows = [
      ["id", "amount"],
      ["a", "10.50"],
      ["b", "4.50"],
    ];
    expect(sumColumn(rows, 1)).toBe(15);
  });
});
