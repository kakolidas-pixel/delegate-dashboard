import { describe, expect, it } from "vitest";
import { carries, hasQuorum, oneThird, simpleMajority, specialMajority } from "@/lib/majority";
import { parseRoster } from "@/lib/csv";

describe("thresholds", () => {
  it.each([
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [2, 2, 2, 1],
    [3, 2, 2, 1],
    [41, 21, 28, 14],
    [42, 22, 28, 14],
  ])("N=%i: simple %i, special %i, one third %i", (n, simple, special, third) => {
    expect([simpleMajority(n), specialMajority(n), oneThird(n)]).toEqual([simple, special, third]);
  });

  it.each([-1, 1.5, NaN, Infinity])("rejects the denominator %s", (n) => {
    for (const fn of [simpleMajority, specialMajority, oneThird]) expect(() => fn(n)).toThrow(RangeError);
  });

  it("needs a strict majority of registered voting delegations for quorum", () => {
    expect(hasQuorum(21, 42)).toBe(false);
    expect(hasQuorum(22, 42)).toBe(true);
    expect(hasQuorum(21, 41)).toBe(true);
    expect(hasQuorum(0, 0)).toBe(false);
  });

  it("never carries a vote with nobody eligible", () => {
    expect(carries(0, 0)).toBe(false);
    expect(carries(2, 4)).toBe(false);
    expect(carries(3, 4)).toBe(true);
    expect(carries(5, 4)).toBe(false);
  });
});

describe("roster CSV", () => {
  it("reads quoted names, optional columns and observers", () => {
    const { rows, errors } = parseRoster('﻿Code,Name,Full Name,Voting,Position\r\nkor,"Korea, Republic of","The ""Republic""",yes,2\r\nOBS,Watcher,,observer,\r\n');
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { code: "KOR", name: "Korea, Republic of", fullName: 'The "Republic"', voting: true, position: 2 },
      { code: "OBS", name: "Watcher", fullName: "Watcher", voting: false, position: null },
    ]);
  });

  it("uses no row when any row is wrong", () => {
    const { rows, errors } = parseRoster("code,name\nAAA,One\nAAA,Two\nB,\n");
    expect(rows).toEqual([]);
    expect(errors.join(" ")).toMatch(/twice.*code must be.*name is missing/);
  });

  it("requires the header and closed quotes", () => {
    expect(parseRoster("AAA,One").errors[0]).toMatch(/columns/);
    expect(parseRoster('code,name\nAAA,"One').errors[0]).toMatch(/quoted/);
  });
});
