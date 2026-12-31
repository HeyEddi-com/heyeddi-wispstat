import { describe, expect, it } from "vitest";
import shell from "../dashboard/index.html?raw";

describe("dashboard shell", () => {
  it("keeps the signed-in app out of search results", () => {
    expect(shell).toContain('<meta name="robots" content="noindex">');
  });
});
