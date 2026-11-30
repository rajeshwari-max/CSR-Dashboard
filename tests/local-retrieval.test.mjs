import assert from "node:assert/strict";
import { test } from "node:test";

const { retrieveLocally } = await import("@/lib/local-retrieval");
const { EMPTY_FILTERS } = await import("@/types");

test("compares two named states with two independently scoped calculations", () => {
  const result = retrieveLocally("Compare Maharashtra and Gujarat CSR spent in FY 2024-25", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.equal(result?.facts.comparison?.length, 2);
  assert.notEqual(result?.facts.comparison?.[0].value, result?.facts.comparison?.[1].value);
  assert.match(result.answer, /Maharashtra:.*Gujarat:.*FY 2024-25/s);
});

test("an unknown year does not fall back to all-year totals", () => {
  const result = retrieveLocally("Compare Maharashtra and Gujarat in FY 2035-36", EMPTY_FILTERS);
  assert.equal(result?.understood, false);
  assert.match(result.answer, /not in the loaded dataset/);
});

test("unspent CSR uses annexure records and refuses geographic allocation", () => {
  const supported = retrieveLocally("How much unspent CSR was reported in FY 2024-25?", EMPTY_FILTERS);
  assert.equal(supported?.understood, true);
  assert.equal(supported?.facts.metric, "unspent");
  assert.ok(supported?.facts.value > 0);
  const unsupported = retrieveLocally("How much unspent CSR in Maharashtra?", EMPTY_FILTERS);
  assert.equal(unsupported?.understood, false);
  assert.match(unsupported.answer, /state, district or domain split/);
});

test("average per project shows its denominator", () => {
  const result = retrieveLocally("Average spend per project in Gujarat", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.ok(result?.facts.projects > 0);
  assert.match(result.answer, /divided by reported project count/);
});

test("requested ranking size is honoured", () => {
  const result = retrieveLocally("Top 5 states by CSR spent in FY 2024-25", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.equal(result?.facts.results.length, 5);
  assert.equal(result?.facts.results[0].name, "Maharashtra");
});

test("two company names are compared rather than collapsing to one profile", () => {
  const result = retrieveLocally("Compare ITC and Infosys CSR spent", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.equal(result?.facts.comparison.length, 2);
  assert.match(result.answer, /ITC Limited:.*Infosys Limited:/s);
});
