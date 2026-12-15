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
  assert.equal(unsupported?.facts.breakdownAvailable, false);
  assert.ok(unsupported?.facts.availableValue > 0);
  assert.match(unsupported.answer, /do not allocate it by state, district, domain/);
  assert.match(unsupported.answer, /across all geographies and domains/);
  assert.match(unsupported.answer, /not an amount attributable to Maharashtra/);
  assert.match(unsupported.answer, /MCA project filings record/);
  assert.equal(unsupported.facts.context.name, "Maharashtra");
  assert.deepEqual(unsupported.facts.excludedFilters, ["geography"]);
});

test("state unspent answer keeps annexure total separate from state spending", () => {
  const result = retrieveLocally("How much unspent CSR was reported in Maharashtra in FY 2024-25?", EMPTY_FILTERS);
  assert.equal(result?.understood, false);
  assert.equal(result?.facts.breakdownAvailable, false);
  assert.match(result.answer, /FY 2024-25/);
  assert.match(result.answer, /company-level total/);
  assert.match(result.answer, /Spending is a different measure and cannot be used to calculate unspent csr there/i);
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

test("last five years compares the two named domains by CSR spent", () => {
  const result = retrieveLocally("- “Compare Health Care and Livelihood Enhancement Projects spending over the last five years.”", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.equal(result?.facts.metric, "spent");
  assert.equal(result?.facts.comparison?.length, 2);
  assert.equal(result?.facts.years?.length, 5);
  assert.match(result.answer, /Health Care vs Livelihood Enhancement Projects by financial year/);
  assert.match(result.answer, /FY 2024-25:/);
  assert.doesNotMatch(result.answer, /For a comparison, name exactly two/);
});

test("Health Care project count remains a project metric", async () => {
  const { answerQuestion } = await import("@/lib/nlq");
  const result = answerQuestion("How many Health Care projects were reported in FY 2024-25?", EMPTY_FILTERS);
  assert.equal(result.understood, true);
  assert.match(result.answer, /3,869 projects in FY 2024-25 for Health Care/);
});

test("direct domain spend does not fall through to the all-company trend", () => {
  const result = retrieveLocally("How much was spent on Livelihood Enhancement Projects in FY 2024-25?", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.equal(result?.facts.metric, "spent");
  assert.equal(result?.facts.period, "FY 2024-25");
  assert.match(result.answer, /Livelihood Enhancement Projects.*₹1,134\.86 Cr/);
});

test("direct domain project count is not mistaken for spend", () => {
  const result = retrieveLocally("How many Health Care projects were reported in FY 2024-25?", EMPTY_FILTERS);
  assert.equal(result?.understood, true);
  assert.equal(result?.facts.metric, "projects");
  assert.equal(result?.facts.value, 3869);
});
