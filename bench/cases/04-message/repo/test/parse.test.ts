import { describe, expect, it } from "vitest";

import { parseMessage } from "../src/parse";

describe("parseMessage", () => {
  it("splits an author prefix from the body", () => {
    expect(parseMessage("ana: hello there")).toEqual({ author: "ana", body: "hello there" });
  });
});
