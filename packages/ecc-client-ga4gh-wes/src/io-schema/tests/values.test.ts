/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import {
  fromDateTimeInput,
  fromTimeInput,
  getAt,
  parseNumber,
  setAt,
  toDateTimeInput,
  toTimeInput,
} from "../values.js";

describe("setAt", () => {
  it("sets nested values, creating objects and arrays", () => {
    expect(setAt({}, ["a", "b"], 1)).to.deep.equal({ a: { b: 1 } });
    expect(setAt({}, ["a", 0], "x")).to.deep.equal({ a: ["x"] });
  });

  it("doesn't change the original", () => {
    const original = { a: { b: 1 } };
    setAt(original, ["a", "b"], 2);
    expect(original).to.deep.equal({ a: { b: 1 } });
  });

  it("leaves unset values out, and objects that become empty", () => {
    expect(setAt({ a: { b: 1 }, c: 2 }, ["a", "b"], undefined)).to.deep.equal({
      c: 2,
    });
    expect(setAt({ a: 1 }, ["a"], undefined)).to.deep.equal({});
  });

  it("keeps null, which is a value", () => {
    expect(setAt({}, ["a"], null)).to.deep.equal({ a: null });
  });

  it("removes items of arrays", () => {
    expect(setAt({ a: [1, 2, 3] }, ["a", 1], undefined)).to.deep.equal({
      a: [1, 3],
    });
  });

  it("sets inputs named constructor or prototype", () => {
    expect(setAt({}, ["constructor"], "v")).to.deep.equal({ constructor: "v" });
    expect(setAt({}, ["prototype", "a"], 1)).to.deep.equal({
      prototype: { a: 1 },
    });
  });

  it("sets inputs named __proto__ as own properties", () => {
    const result = setAt({}, ["__proto__", "polluted"], 1) as Record<
      string,
      unknown
    >;
    expect(({} as Record<string, unknown>).polluted).to.equal(undefined);
    expect(Object.getPrototypeOf(result)).to.equal(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(result, "__proto__")).to.equal(
      true
    );
    expect(getAt(result, ["__proto__", "polluted"])).to.equal(1);
    expect(JSON.parse(JSON.stringify(result))).to.deep.equal(
      JSON.parse('{"__proto__": {"polluted": 1}}')
    );
    const cleared = setAt(result, ["__proto__", "polluted"], undefined);
    expect(Object.keys(cleared as object)).to.deep.equal([]);
  });

  it("keeps a list item whose last value is cleared, empty", () => {
    expect(
      setAt({ rows: [{ a: 1 }, { a: 2 }] }, ["rows", 0, "a"], undefined)
    ).to.deep.equal({ rows: [{}, { a: 2 }] });
    expect(
      setAt({ rows: [{ o: { a: 1 } }] }, ["rows", 0, "o", "a"], undefined)
    ).to.deep.equal({ rows: [{}] });
    expect(setAt({ rows: [[1]] }, ["rows", 0, 0], undefined)).to.deep.equal({
      rows: [[]],
    });
  });
});

describe("getAt", () => {
  it("reads nested values", () => {
    expect(getAt({ a: [{ b: 1 }] }, ["a", 0, "b"])).to.equal(1);
    expect(getAt({ a: 1 }, ["b", "c"])).to.equal(undefined);
  });

  it("doesn't read inherited properties", () => {
    expect(getAt({}, ["toString"])).to.equal(undefined);
  });
});

describe("parseNumber", () => {
  it("parses numbers and leaves other text as it is", () => {
    expect(parseNumber("3")).to.equal(3);
    expect(parseNumber("-2.5e3")).to.equal(-2500);
    expect(parseNumber(" 4 ")).to.equal(4);
    expect(parseNumber("")).to.equal(undefined);
    expect(parseNumber("4.5")).to.equal(4.5);
    expect(parseNumber("abc")).to.equal("abc");
    expect(parseNumber("0x10")).to.equal("0x10");
    expect(parseNumber("Infinity")).to.equal("Infinity");
  });
});

describe("times", () => {
  it("gives times with the offset of the local time zone", () => {
    const value = fromTimeInput("14:30", new Date(2026, 11, 14));
    expect(value).to.match(/^14:30:00([+-]\d\d:\d\d|Z)$/);
    expect(toTimeInput(value as string)).to.equal("14:30");
  });

  it("shows times of other offsets in local time", () => {
    const shown = toTimeInput("12:00:00Z");
    const minutes = (12 * 60 - new Date().getTimezoneOffset() + 1440) % 1440;
    const expected = `${String(Math.floor(minutes / 60)).padStart(
      2,
      "0"
    )}:${String(minutes % 60).padStart(2, "0")}`;
    expect(shown).to.equal(expected);
  });

  it("leaves unparsable times empty", () => {
    expect(toTimeInput("noon")).to.equal("");
    expect(fromTimeInput("", new Date())).to.equal(undefined);
  });

  it("gives date-times in UTC and shows them in local time", () => {
    const value = fromDateTimeInput("2026-12-14T10:15") as string;
    expect(value).to.match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00Z$/);
    expect(toDateTimeInput(value)).to.equal("2026-12-14T10:15");
    expect(toDateTimeInput("not a date")).to.equal("");
    expect(fromDateTimeInput("")).to.equal(undefined);
  });
});
