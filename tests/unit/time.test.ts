import { describe, expect, it } from "vitest";
import { formatClock, timeState } from "@/lib/time";

describe("time field", () => {
  it("formats remaining and over time", () => {
    expect(formatClock(90)).toBe("1:30");
    expect(formatClock(0.2)).toBe("0:01");
    expect(formatClock(-7)).toBe("+0:07");
  });

  it("moves through open, final, over and paused", () => {
    expect(timeState(45, 90)).toEqual({ phase: "open", lit: 0.5 });
    expect(timeState(15, 90)).toEqual({ phase: "final", lit: 1 });
    expect(timeState(0, 90).phase).toBe("over");
    expect(timeState(10, 90, true)).toEqual({ phase: "paused", lit: 10 / 90 });
    expect(timeState(0, 0).lit).toBe(0);
  });
});
