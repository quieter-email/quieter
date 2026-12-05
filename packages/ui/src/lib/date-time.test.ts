import { describe, expect, it } from "vite-plus/test";

import { parseTimeValue } from "./date-time";

describe("time picker input", () => {
  it("accepts arbitrary minutes and converts twelve-hour boundaries", () => {
    expect(parseTimeValue(" 2:37 pm ")).toBe("14:37");
    expect(parseTimeValue("12:01 AM")).toBe("00:01");
    expect(parseTimeValue("12 pm")).toBe("12:00");
    expect(parseTimeValue("23:59")).toBe("23:59");
    expect(parseTimeValue("0:00")).toBe("00:00");
  });
});
