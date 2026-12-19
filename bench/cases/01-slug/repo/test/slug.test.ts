import { describe, expect, it } from "vitest";

import { slugify } from "../src/slug";

describe("slugify", () => {
  it("lowercases words and joins them with hyphens", () => {
    expect(slugify("Hello World")).toBe("hello-world");
  });
});
