/** Grounded, API-free retrieval for questions the legacy NLQ parser cannot safely answer. */
import { buildSummary, getDataset, groupBy, isReportingYear, selectRows } from "@/lib/dataset";
import { findCompany, type NlqAnswer } from "@/lib/nlq";
import { buildPolicyInsights } from "@/lib/policy";
import { canScopeAnnexureFinancials } from "@/lib/annexure-scope";
import type { Filters, NamedValue, SummaryResponse } from "@/types";

const money = (n: number) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n)} Cr`;
const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const unknown = (answer: string): NlqAnswer => ({ understood: false, answer, facts: {} });
const num = (n: number) => new Intl.NumberFormat("en-IN").format(n);
const pct = (n: number) => `${n.toFixed(1)}%`;
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
/** One stat tile in the chat answer card: "::: Label | Value | note". */
const stat = (label: string, value: string, note = "") => `::: ${label} | ${value}${note ? ` | ${note}` : ""}`;
const SPEND_NOTE = "> These are amounts companies reported as spent on CSR projects (MCA filings). They are not the amount companies were required to spend, and they do not measure results on the ground.";

/** Financial years the dashboard reports on (FY 2020-21 onwards), oldest first. */
function reportingYears(): string[] {
  return getDataset().years.filter(isReportingYear).sort((a, b) => a.localeCompare(b));
}
function coverageText(): string {
  const years = reportingYears();
  return `${years[0]} to ${years.at(-1)}`;
}

const DOMAIN_WORDS: [RegExp, string][] = [
  [/ (health|healthcare|hospital|hospitals|medical) /, "Health Care"],
  [/ (school|schools|educational) /, "Education"],
  [/ (environment|environmental|climate) /, "Environmental Sustainability"],
  [/ (drinking water|water) /, "Safe Drinking Water"],
  [/ (toilet|toilets) /, "Sanitation"],
  [/ rural /, "Rural Development Projects"],
  [/ (livelihood|livelihoods) /, "Livelihood Enhancement Projects"],
  [/ (skill|skills|skilling|vocational) /, "Vocational Skills"],
  [/ (hunger|poverty|nutrition|malnutrition) /, "Poverty, Eradicating Hunger, Malnutrition"],
  [/ (sport|sports) /, "Training To Promote Sports"],
  [/ (animal|animals) /, "Animal Welfare"],
  [/ (culture|heritage) /, "Art And Culture"],
  [/ (veteran|veterans|armed forces) /, "Armed Forces, Veterans, War Widows/ Dependants"],
];

type Entity = { kind: "company" | "state" | "sector" | "domain" | "district"; name: string; id?: string; alias?: string };

function mentionedEntities(question: string): Entity[] {
  const data = getDataset();
  const text = ` ${normalized(question)} `;
  const candidates: Entity[] = [];
  let remaining = question;
  const companyNames: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const company = findCompany(remaining);
    if (!company || companyNames.includes(data.companies[company.index].name)) break;
    const name = data.companies[company.index].name;
    candidates.push({ kind: "company", name, id: data.companies[company.index].id });
    companyNames.push(name);
    remaining = ` ${normalized(remaining).replace(` ${company.matched} `, " ")} `;
  }
  for (const [kind, names] of [
    ["state", data.states], ["sector", data.sectors], ["domain", data.themes], ["district", data.districts],
  ] as const) {
    for (const name of names) {
      const key = normalized(name);
      if (key.length >= 4 && text.includes(` ${key} `)) candidates.push({ kind, name });
    }
  }
  // Everyday words for Schedule VII areas ("health sector", "water projects"), used
  // only when no area is named in full, so "Health Care" still wins when typed.
  for (const [pattern, domain] of DOMAIN_WORDS) {
    const hit = pattern.exec(text);
    if (hit && data.themes.includes(domain) && !candidates.some((entity) => entity.kind === "domain" && entity.name === domain)) {
      candidates.push({ kind: "domain", name: domain, alias: hit[1] ?? hit[0].trim() });
    }
  }
  // A company such as Gujarat Gas must not also be read as a state.
  const companyName = companyNames.map(normalized).join(" ");
  return candidates.filter((entity, index) =>
    (entity.kind === "company" || !companyName.includes(normalized(entity.name))) &&
    candidates.findIndex((other) => other.kind === entity.kind && other.name === entity.name) === index,
  ).sort((a, b) => {
    const position = (entity: Entity) => {
      const names = entity.kind === "company" ? [normalized(entity.name).split(" ")[0], normalized(entity.name)] : [normalized(entity.name), ...(entity.alias ? [normalized(entity.alias)] : [])];
      return Math.min(...names.map((name) => text.indexOf(` ${name} `)).filter((at) => at >= 0), Number.MAX_SAFE_INTEGER);
    };
    return position(a) - position(b);
  });
}

/** Schedule VII areas a question names, in full or in everyday words (for the AI fact pack). */
export function namedAreas(question: string): string[] {
  return mentionedEntities(question).filter((entity) => entity.kind === "domain").map((entity) => entity.name);
}

/** Industry sectors a question names in full (for the AI fact pack). */
export function namedSectors(question: string): string[] {
  return mentionedEntities(question).filter((entity) => entity.kind === "sector").map((entity) => entity.name);
}

function entityFilters(base: Filters, entity: Entity): Filters {
  const next = { ...base };
  if (entity.kind === "company") next.companies = [entity.id!];
  if (entity.kind === "state") next.states = [entity.name];
  if (entity.kind === "sector") next.sectors = [entity.name];
  if (entity.kind === "domain") next.themes = [entity.name];
  if (entity.kind === "district") next.districts = [entity.name];
  return next;
}

function yearInQuestion(question: string): string | null {
  const years = reportingYears();
  const match = /(?:fy\s*)?(20\d{2})\s*[-–/]\s*(\d{2,4})/i.exec(question);
  if (match) return years.find((year) => year.includes(`${match[1]}-${match[2].slice(-2)}`)) ?? "invalid";
  const short = /\bfy\s*(\d{2})\b/i.exec(question);
  if (short) return years.find((year) => year.endsWith(`-${short[1]}`)) ?? "invalid";
  // A bare year ("for 2025", "in FY2025") is read as the financial year ending in March of that year.
  const bare = /(?:^|[^\d₹.,])(?:fy\s*)?(20\d{2})(?![\d-–/])/i.exec(question);
  if (bare) {
    const end = Number(bare[1]);
    const label = `FY ${end - 1}-${String(end).slice(-2)}`;
    return years.includes(label) ? label : "invalid";
  }
  return null;
}

/** Tells the reader how a bare year was read, e.g. "2025" → FY 2024-25. */
function bareYearNote(question: string, year: string | null): string {
  if (!year || /20\d{2}\s*[-–/]\s*\d{2,4}|\bfy\s*\d{2}\b/i.test(question)) return "";
  const end = year.slice(-2);
  return `(Read “20${end}” as ${year}, the financial year from April 20${Number(end) - 1} to March 20${end}.) `;
}

type ComparableKpis = { totalSpend: number; projectCount: number; companyCount: number; avgProjectSize: number; latestYear: string | null; latestYearSpend: number };

/** Side-by-side markdown table: Measure | A | B | Difference. */
function comparisonTable(aName: string, bName: string, a: ComparableKpis, b: ComparableKpis, selectionTotal: number): string {
  const num = (n: number) => new Intl.NumberFormat("en-IN").format(n);
  const pct = (n: number) => `${n.toFixed(1)}%`;
  const share = (n: number) => (selectionTotal > 0 ? (n / selectionTotal) * 100 : 0);
  const diff = (x: number, y: number, f: (n: number) => string, unit = "") =>
    Math.abs(x - y) < 1e-9 ? "Equal" : `${x > y ? aName : bName} higher by ${f(Math.abs(x - y))}${unit}`;
  const rows: string[][] = [
    ["CSR spent", money(a.totalSpend), money(b.totalSpend), diff(a.totalSpend, b.totalSpend, money)],
    ["Share of total CSR", pct(share(a.totalSpend)), pct(share(b.totalSpend)), diff(share(a.totalSpend), share(b.totalSpend), (n) => n.toFixed(1), " percentage points")],
    ["Projects reported", num(a.projectCount), num(b.projectCount), diff(a.projectCount, b.projectCount, num)],
    ["Companies", num(a.companyCount), num(b.companyCount), diff(a.companyCount, b.companyCount, num)],
    ["Average spent per project", money(a.avgProjectSize), money(b.avgProjectSize), diff(a.avgProjectSize, b.avgProjectSize, money)],
  ];
  if (a.latestYear && a.latestYear === b.latestYear) {
    rows.push([`CSR spent in ${a.latestYear}`, money(a.latestYearSpend), money(b.latestYearSpend), diff(a.latestYearSpend, b.latestYearSpend, money)]);
  }
  return [`| Measure | ${aName} | ${bName} | Difference |`, "| --- | --- | --- | --- |", ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");
}


const NOT_A_STATE = new Set(["Pan India", "Not Specified"]);

function periodText(base: Filters, summary: SummaryResponse, year: string | null): string {
  if (year) return `in ${year}`;
  if (base.years.length === 1) return `in ${base.years[0]}`;
  if (base.years.length > 1) { const sorted = [...base.years].sort(); return `from ${sorted[0]} to ${sorted.at(-1)}`; }
  const first = summary.trend[0]?.year, last = summary.trend.at(-1)?.year;
  return first && last && first !== last ? `from ${first} to ${last}` : first ? `in ${first}` : "in the selected years";
}

function entityLabel(entity: Entity): string {
  return entity.kind === "domain" ? `${entity.name} (Schedule VII area)` : entity.kind === "sector" ? `the ${entity.name} sector` : entity.name;
}

/** "Maharashtra ₹10,774 Cr (15.7%), Karnataka …" for the top few rows. */
function topText(rows: NamedValue[], total: number, n = 3, skip: Set<string> = new Set()): string {
  return rows.filter((row) => !skip.has(row.name)).slice(0, n)
    .map((row) => `**${row.name}** ${money(row.value)} (${pct(share(row.value, total))})`).join(", ");
}

/** Spend in the year before `year`, for a "change from last year" line. */
function previousYearSpend(filters: Filters, year: string): { year: string; spend: number } | null {
  const years = reportingYears();
  const prev = years[years.indexOf(year) - 1];
  if (!prev) return null;
  return { year: prev, spend: buildSummary({ ...filters, years: [prev] }, 0).kpis.totalSpend };
}

function changeText(from: number, to: number): string {
  if (from <= 0) return "new this year";
  const change = ((to - from) / from) * 100;
  return `${change >= 0 ? "up" : "down"} ${pct(Math.abs(change))}`;
}

/**
 * A full answer card for one company, state, sector, area or district — or for
 * everything in the selection when `entity` is null.
 */
function describeSelection(entity: Entity | null, base: Filters, year: string | null, projectFocus: boolean): NlqAnswer {
  const scoped = entity ? entityFilters(base, entity) : base;
  const summary = buildSummary(scoped, 6);
  const k = summary.kpis;
  const total = buildSummary(base, 0).kpis.totalSpend;
  const period = periodText(base, summary, year);
  const label = entity ? entityLabel(entity) : "All companies in this dashboard";
  if (!k.projectCount) {
    return unknown(`# No CSR projects found for ${label} ${period}\nThere are no reported projects that match this question and the current filters.\n> Check the spelling, or clear some filters and ask again.`);
  }
  const verb = !entity ? "reported CSR spending of" : entity.kind === "company" ? "spent" : entity.kind === "sector" ? "— companies here spent" : "received";
  const headline = projectFocus
    ? `# ${num(k.projectCount)} CSR projects were reported for ${label} ${period}`
    : `# ${entity?.kind === "sector" ? `Companies in ${label} spent` : `${label} ${verb}`} ${money(k.totalSpend)} ${entity?.kind === "company" ? "on CSR " : ""}${period}`;

  const lines: string[] = [headline];
  const stats: string[] = [
    stat("CSR spent", money(k.totalSpend), entity ? `${pct(share(k.totalSpend, total))} of all CSR in this period` : `across ${num(k.stateCount)} states and UTs`),
    stat("Projects reported", num(k.projectCount), `about ${money(k.avgProjectSize)} per project`),
  ];
  if (entity?.kind === "company") stats.push(stat("States and UTs reached", num(k.stateCount), `${num(k.districtCount)} districts`));
  else stats.push(stat("Companies funding it", num(k.companyCount), `on average ${money(k.avgSpendPerCompany)} each`));
  const focusYear = year ?? (base.years.length === 1 ? base.years[0] : null);
  if (focusYear) {
    const prev = previousYearSpend(scoped, focusYear);
    if (prev) stats.push(stat(`Change from ${prev.year}`, changeText(prev.spend, k.totalSpend), `${money(prev.spend)} → ${money(k.totalSpend)}`));
  } else if (summary.trend.length >= 2) {
    const first = summary.trend[0], last = summary.trend.at(-1)!;
    stats.push(stat(`Change, ${first.year} to ${last.year}`, changeText(first.spend, last.spend), `${money(first.spend)} → ${money(last.spend)}`));
  }
  lines.push(...stats);

  lines.push("## Where the money went");
  if (entity?.kind === "state" || entity?.kind === "district") {
    if (entity.kind === "state" && summary.byDistrict.length) lines.push(`- Top districts: ${topText(summary.byDistrict, k.totalSpend, 3, NOT_A_STATE)}.`);
  } else {
    const states = topText(summary.byState, k.totalSpend, 3, NOT_A_STATE);
    if (states) lines.push(`- Top states: ${states}.`);
    const panIndia = summary.byState.find((row) => row.name === "Pan India");
    if (panIndia && panIndia.value > 0) lines.push(`- ${money(panIndia.value)} (${pct(share(panIndia.value, k.totalSpend))}) was reported as **Pan India**, so it is not tied to any one state.`);
  }
  if (entity?.kind !== "domain") {
    const areas = topText(summary.byTheme, k.totalSpend, 3);
    if (areas) lines.push(`- Biggest Schedule VII areas: ${areas}.`);
  }
  if (entity?.kind !== "company") {
    const companies = topText(summary.topCompanies, k.totalSpend, 3);
    if (companies) lines.push(`- Biggest contributors: ${companies}.`);
  }
  if (entity?.kind === "domain" || !entity) {
    const sectors = topText(summary.bySector, k.totalSpend, 3);
    if (sectors) lines.push(`- Industry sectors giving the most: ${sectors}.`);
  }
  if (!focusYear && summary.trend.length >= 2) {
    lines.push("## Year by year");
    lines.push(`- ${summary.trend.map((point) => `${point.year}: **${money(point.spend)}**`).join(" · ")}`);
  }
  lines.push(SPEND_NOTE);
  lines.push(`Source: MCA project-level CSR filings · ${period.replace(/^(in|from) /, "")}`);
  return {
    understood: true,
    answer: lines.join("\n"),
    facts: { entity: entity?.name ?? "all", metric: projectFocus ? "projects" : "spent", value: projectFocus ? k.projectCount : k.totalSpend, period, source: "MCA project-level filings" },
  };
}

/** Wording that asks for reasons, judgement or a write-up: these go to the AI model, never to a fixed calculation. */
const NEEDS_REASONING = /\b(why|explain|explanation|reasons?|caus(e|es|ed)|drove|driv(e|er|ers|ing)|gaps?|underserved|under-served|neglect|recommend|suggest|should|advice|advise|priorit|strateg|opportunit|insights?|summari[sz]e|summary|overview|concentrat|implications?|what does (this|it) (suggest|mean|tell)|compared with their share|relative to)/i;

/**
 * A year range named in the question ("from FY 2020-21 to FY 2024-25", "between 2022 and 2025").
 * Returns the reporting years in that range, "invalid" if a year is outside the dashboard, or null.
 */
export function questionYearRange(question: string): string[] | "invalid" | null {
  const years = reportingYears();
  const labels: string[] = [];
  for (const match of question.matchAll(/(?:fy\s*)?(20\d{2})(?:\s*[-–/]\s*(\d{2,4}))?/gi)) {
    const start = Number(match[1]);
    // "2020-21" names the year starting in 2020; a bare "2025" names the year ending in 2025.
    const label = match[2] ? `FY ${start}-${match[2].slice(-2)}` : `FY ${start - 1}-${String(start).slice(-2)}`;
    labels.push(label);
  }
  if (labels.length < 2 || !/\b(to|till|until|through|and|between)\b|[-–]\s*(?:fy)/i.test(question)) return null;
  const [from, to] = [labels[0], labels.at(-1)!].sort();
  if (!years.includes(from) || !years.includes(to)) return "invalid";
  return years.filter((year) => year >= from && year <= to);
}

export function retrieveLocally(question: string, filters: Filters): NlqAnswer | null {
  if (NEEDS_REASONING.test(question)) return null;
  // Explanations and suggestions are routed to the optional model with a
  // computed fact pack; this local module only returns verified calculations.
  if (/\b(more than|less than|greater than|fewer than|above|below|over|under|at least|at most|exceed)\s*₹?\s*\d/i.test(question)) return unknown("Numeric threshold filtering is not supported in this question yet. Set the CSR Amount filter, then ask again.");
  const range = questionYearRange(question);
  if (range === "invalid") return unknown(`# Part of that period is outside this dashboard\nThe dashboard covers **${coverageText()}** only. Ask again with years inside that period.`);
  if (range) return range.length === 1 ? retrieveForYear(question, filters, range[0]) : retrieveForYear(question, { ...filters, years: range }, null);
  const year = yearInQuestion(question);
  if (year === "invalid") {
    return unknown(`# That year is outside this dashboard\nThe dashboard covers **${coverageText()}** only, so I can't give figures for the year you asked about.\n> Try the same question with a year from ${coverageText()}, for example “${question.replace(/(?:fy\s*)?20\d{2}(?:\s*[-–/]\s*\d{2,4})?/i, reportingYears().at(-1) ?? "FY 2024-25")}”.`);
  }
  const result = retrieveForYear(question, filters, year);
  const note = bareYearNote(question, year);
  return result && note ? { ...result, answer: result.answer.replace(/^(# [^\n]*\n)?/, (head) => `${head}> ${note.replace(/^\(|\)\s*$/g, "")}\n`) } : result;
}

function retrieveForYear(question: string, filters: Filters, year: string | null): NlqAnswer | null {
  const base = year ? { ...filters, years: [year] } : filters;
  const entities = mentionedEntities(question);

  const rank = /\b(top|bottom|highest|lowest|largest|smallest)\s*(\d{1,2})?\s*(companies|states|sectors|domains|categories|districts)\b/i.exec(question);
  if (rank) {
    const dimension = ({ companies: "company", states: "state", sectors: "sector", domains: "theme", categories: "theme", districts: "district" } as const)[rank[3].toLowerCase() as "companies" | "states" | "sectors" | "domains" | "categories" | "districts"];
    const n = Math.min(Number(rank[2] ?? 3), 20);
    if (!n) return unknown("Choose a ranking size between 1 and 20.");
    const scopeEntity = entities.find((entity) => entity.kind !== (dimension === "theme" ? "domain" : dimension));
    const scoped = scopeEntity ? entityFilters(base, scopeEntity) : base;
    const metric = /\b(projects|project count)\b/i.test(question) ? "projects" : "spent";
    const rows = groupBy(selectRows(scoped), dimension).rows
      .filter((item) => dimension !== "state" || (item.name !== "Pan India" && item.name !== "Not Specified"))
      .sort((a, b) => (rank[1].toLowerCase() === "bottom" || rank[1].toLowerCase() === "lowest" || rank[1].toLowerCase() === "smallest" ? 1 : -1) * ((a[metric === "projects" ? "count" : "value"] ?? 0) - (b[metric === "projects" ? "count" : "value"] ?? 0)))
      .slice(0, n);
    if (!rows.length) return unknown("No matching records are available for this ranking.");
    const scopeTotal = buildSummary(scoped, 0).kpis;
    const noun = rank[3].toLowerCase();
    const column = ({ companies: "Company", states: "State or UT", sectors: "Industry sector", domains: "Schedule VII area", categories: "Schedule VII area", districts: "District" } as Record<string, string>)[noun];
    const period = year ? `in ${year}` : base.years.length === 1 ? `in ${base.years[0]}` : base.years.length ? `from ${[...base.years].sort()[0]} to ${[...base.years].sort().at(-1)}` : `from ${coverageText()}`;
    const order = /bottom|lowest|smallest/i.test(rank[1]) ? "lowest" : "highest";
    const table = [
      `| Rank | ${column} | ${metric === "projects" ? "Projects" : "CSR spent"} | Share of total | Projects | Average per project |`,
      "| --- | --- | --- | --- | --- | --- |",
      ...rows.map((row, i) => `| ${i + 1} | ${row.name} | ${metric === "projects" ? num(row.count ?? 0) : money(row.value)} | ${metric === "projects" ? pct(share(row.count ?? 0, scopeTotal.projectCount)) : pct(share(row.value, scopeTotal.totalSpend))} | ${num(row.count ?? 0)} | ${row.count ? money(row.value / row.count) : "—"} |`),
    ].join("\n");
    const topShare = rows.reduce((sum, row) => sum + (metric === "projects" ? row.count ?? 0 : row.value), 0);
    const whole = metric === "projects" ? scopeTotal.projectCount : scopeTotal.totalSpend;
    const answer = [
      `# ${order === "highest" ? "Top" : "Bottom"} ${rows.length} ${noun} by ${metric === "projects" ? "number of CSR projects" : "CSR spent"}${scopeEntity ? ` in ${entityLabel(scopeEntity)}` : ""} ${period}`,
      `**${rows[0].name}** ${order === "highest" ? "leads" : "is lowest"} with ${metric === "projects" ? `${num(rows[0].count ?? 0)} projects` : money(rows[0].value)}.${order === "highest" ? ` Together, these ${rows.length} account for **${pct(share(topShare, whole))}** of the total.` : ""}`,
      table,
      ...(dimension === "state" ? ["> “Pan India” and “Not Specified” are left out of this ranking because they are not single states."] : []),
      "> A higher or lower figure shows where money went. It does not by itself show need or impact.",
      `Source: MCA project-level CSR filings · ${period.replace(/^(in|from) /, "")}`,
    ].join("\n");
    return { understood: true, answer, facts: { dimension, metric, year, results: rows.map((row) => ({ name: row.name, value: metric === "projects" ? row.count : row.value })), source: "MCA project-level filings" } };
  }

  if (/\b(unspent|prescribed|obligation|impact assessment)\b/i.test(question)) {
    const company = entities.find((e) => e.kind === "company");
    const sector = entities.find((e) => e.kind === "sector");
    const requestedPlaceOrDomain = entities.some((e) => e.kind === "state" || e.kind === "district" || e.kind === "domain");
    const needsBroaderScope = requestedPlaceOrDomain || !canScopeAnnexureFinancials(base);
    // Annexure financials have company and year, but no defensible project,
    // location or domain allocation. Keep supported filters and disclose the
    // broader scope rather than silently presenting it as a local figure.
    const availableBase = needsBroaderScope ? {
      ...base, states: [], districts: [], themes: [], modes: [], search: "",
      aspirationalOnly: false, minSpend: null, maxSpend: null,
    } : base;
    const scoped = sector ? entityFilters(availableBase, sector) : availableBase;
    const companyScoped = company ? entityFilters(scoped, company) : scoped;
    const policy = buildPolicyInsights(companyScoped);
    if (!policy.financials?.records) return unknown("No matching company annexure financial records are loaded for this selection.");
    const f = policy.financials;
    const metric = /unspent/i.test(question) ? "unspent" : /impact assessment/i.test(question) ? "impact" : "obligation";
    const value = f[metric];
    const label = metric === "unspent" ? "Unspent CSR" : metric === "impact" ? "Impact assessment amount" : "Prescribed CSR obligation";
    const years = policy.years;
    const period = year ?? (years.length > 1 ? `${years[0]} to ${years.at(-1)}` : years[0] ?? "selected years");
    const scope = [company?.name ?? "companies in this dashboard", sector?.name, period].filter(Boolean).join(" · ");
    if (needsBroaderScope) {
      const latest = !year && years.length > 1 ? f.byYear.at(-1) : null;
      const latestNote = latest ? ` In ${latest.year} alone, the reported amount was ${money(latest[metric])}.` : "";
      const contextEntity = entities.find((e) => e.kind === "state" || e.kind === "district" || e.kind === "domain");
      const projectContext = contextEntity ? buildSummary(entityFilters(base, contextEntity), 0).kpis : null;
      const contextNote = contextEntity && projectContext ? ` Separately, MCA project filings record ${money(projectContext.totalSpend)} of CSR spent on ${new Intl.NumberFormat("en-IN").format(projectContext.projectCount)} projects for ${contextEntity.name} in the selected period. Spending is a different measure and cannot be used to calculate ${label.toLowerCase()} there.` : "";
      const unsupportedFilters = [
        (entities.some((e) => e.kind === "state" || e.kind === "district") || base.states.length || base.districts.length) && "geography",
        (entities.some((e) => e.kind === "domain") || base.themes.length) && "domain",
        base.modes.length && "implementation",
        base.search && "project search",
        base.aspirationalOnly && "aspirational district",
        (base.minSpend !== null || base.maxSpend !== null) && "project spending range",
      ].filter(Boolean);
      const filterNote = unsupportedFilters.length ? ` The ${unsupportedFilters.join(", ")} selection${unsupportedFilters.length === 1 ? " was" : "s were"} excluded from this annexure total.` : "";
      const requestedScope = contextEntity?.name ?? (base.states[0] || base.districts[0] || base.themes[0] || "the current project-level selection");
      return { understood: false, answer: `${label} is reported in company annual CSR annexures, which do not allocate it by state, district, domain or project. I therefore cannot give a reliable breakdown for ${requestedScope}. The available company-level total for ${scope}, across all geographies and domains, is ${money(value)}.${latestNote}${contextNote}${filterNote} The annexure total is not an amount attributable to ${requestedScope}; totals across years are sums of annual reports, not a current balance. Sources: company CSR annexures${contextEntity ? " and MCA project-level filings" : ""}.`, facts: { metric, availableValue: value, scope, breakdownAvailable: false, excludedFilters: unsupportedFilters, context: contextEntity ? { name: contextEntity.name, spent: projectContext?.totalSpend, projects: projectContext?.projectCount } : null, source: "company CSR annexures", years } };
    }
    const yearNote = years.length > 1 ? ` This adds the amounts reported in each selected financial year; it is not a single current balance.` : "";
    const byYearTable = f.byYear.length > 1 ? [
      `| Financial year | ${label} |`, "| --- | --- |",
      ...f.byYear.map((row) => `| ${row.year} | ${money(row[metric])} |`),
    ].join("\n") : "";
    const answer = [
      `# ${label}: ${money(value)}`,
      `For ${scope}.${yearNote}`,
      stat(label, money(value)),
      stat("Companies with a CSR report", num(f.records ? f.companies : 0)),
      ...(metric !== "obligation" ? [stat("Required CSR (obligation)", money(f.obligation))] : []),
      ...(byYearTable ? ["## Year by year", byYearTable] : []),
      "> This comes from companies' annual CSR reports. It covers all states and areas for those companies, so it cannot be split by state or project.",
      "Source: Company annual CSR reports (annexures)",
    ].join("\n");
    return { understood: true, answer, facts: { metric, value, scope, source: "company CSR annexures", years: policy.years } };
  }

  const comparison = /\b(compare|versus|vs\.?|difference between|higher than|lower than)\b/i.test(question);
  if (comparison) {
    if (entities.length !== 2 || entities[0].kind !== entities[1].kind) return unknown("For a comparison, name exactly two companies, states, sectors, domains or districts of the same type.");
    const [a, b] = entities.map((entity) => ({ entity, summary: buildSummary(entityFilters(base, entity), 0) }));
    // "Livelihood Enhancement Projects" is a domain name, not a request for
    // project counts. Only explicit count wording should change the metric.
    const metric = /\b(how many|number of|count of|project count|projects? reported)\b/i.test(question) && /\bprojects?\b/i.test(question)
      ? "projects" : /\b(company count|number of companies|how many companies)\b/i.test(question) ? "companies" : "spent";
    const pick = (item: typeof a) => metric === "projects" ? item.summary.kpis.projectCount : metric === "companies" ? item.summary.kpis.companyCount : item.summary.kpis.totalSpend;
    const av = pick(a), bv = pick(b), difference = av - bv;
    const fmt = (n: number) => metric === "spent" ? money(n) : new Intl.NumberFormat("en-IN").format(n);
    const period = year ?? (base.years.length ? base.years.join(", ") : "the default reporting period");
    if (/\b(over time|trend|each year|year by year|yearly|over the (?:last|past) (?:five|5) years)\b/i.test(question)) {
      const years = [...new Set([...a.summary.trend, ...b.summary.trend].map((point) => point.year))].sort().slice(-5);
      const aByYear = new Map(a.summary.trend.map((point) => [point.year, point]));
      const bByYear = new Map(b.summary.trend.map((point) => [point.year, point]));
      const pickYear = (point: typeof a.summary.trend[number] | undefined) => metric === "projects" ? point?.projects ?? 0 : metric === "companies" ? point?.companies ?? 0 : point?.spend ?? 0;
      const first = years[0], last = years.at(-1);
      const change = first && last ? `${a.entity.name} changed from ${fmt(pickYear(aByYear.get(first)))} to ${fmt(pickYear(aByYear.get(last)))}; ${b.entity.name} changed from ${fmt(pickYear(bByYear.get(first)))} to ${fmt(pickYear(bByYear.get(last)))}.` : "";
      const diffCell = (x: number, y: number) => x === y ? "Equal" : `${x > y ? a.entity.name : b.entity.name} higher by ${fmt(Math.abs(x - y))}`;
    const yearRows = years.map((y) => {
      const x = pickYear(aByYear.get(y)), z = pickYear(bByYear.get(y));
      return `| ${y} | ${fmt(x)} | ${fmt(z)} | ${diffCell(x, z)} |`;
    });
    const yearTable = [`| Financial year | ${a.entity.name} | ${b.entity.name} | Difference |`, "| --- | --- | --- | --- |", ...yearRows].join("\n");
    void change;
    const growth = (byYear: Map<string, typeof a.summary.trend[number]>) => first && last ? changeText(pickYear(byYear.get(first)), pickYear(byYear.get(last))) : "";
    const gapFirst = first ? Math.abs(pickYear(aByYear.get(first)) - pickYear(bByYear.get(first))) : 0;
    const gapLast = last ? Math.abs(pickYear(aByYear.get(last)) - pickYear(bByYear.get(last))) : 0;
    const answer = [
      `# ${a.entity.name} and ${b.entity.name}, year by year`,
      `How ${metric === "spent" ? "CSR spending" : metric === "projects" ? "the number of CSR projects" : "the number of companies"} compares in each financial year.`,
      yearTable,
      "## What stands out",
      ...(first && last ? [
        `- **${a.entity.name}** went from ${fmt(pickYear(aByYear.get(first)))} to ${fmt(pickYear(aByYear.get(last)))} (${growth(aByYear)}).`,
        `- **${b.entity.name}** went from ${fmt(pickYear(bByYear.get(first)))} to ${fmt(pickYear(bByYear.get(last)))} (${growth(bByYear)}).`,
        `- The gap between them ${gapLast > gapFirst ? "widened" : gapLast < gapFirst ? "narrowed" : "stayed the same"}: ${fmt(gapFirst)} in ${first} and ${fmt(gapLast)} in ${last}.`,
      ] : []),
      SPEND_NOTE,
      "Source: MCA project-level CSR filings",
    ].join("\n");
    return { understood: true, answer, facts: { metric, comparison: [{ name: a.entity.name, trend: a.summary.trend }, { name: b.entity.name, trend: b.summary.trend }], years, source: "MCA project-level filings" } };
    }
    const table = comparisonTable(a.entity.name, b.entity.name, a.summary.kpis, b.summary.kpis, buildSummary(base, 0).kpis.totalSpend);
    const higher = difference >= 0 ? a : b, lower = difference >= 0 ? b : a;
    const measure = metric === "spent" ? "CSR spending" : metric === "projects" ? "CSR projects" : "reporting companies";
    const periodLabel = year ? `in ${year}` : periodText(base, a.summary, null);
    const times = pick(lower) > 0 ? pick(higher) / pick(lower) : 0;
    const ak = a.summary.kpis, bk = b.summary.kpis;
    const growthOf = (item: typeof a) => item.summary.trend.length >= 2 ? changeText(item.summary.trend[0].spend, item.summary.trend.at(-1)!.spend) : null;
    const insights = [
      difference !== 0 && times > 0 ? `- **${higher.entity.name}** has ${times >= 1.95 ? `about **${times.toFixed(1)} times** the ${measure} of ${lower.entity.name}` : `**${pct((times - 1) * 100)} more** ${measure} than ${lower.entity.name}`}.` : "",
      ak.avgProjectSize && bk.avgProjectSize ? `- Projects are ${ak.avgProjectSize >= bk.avgProjectSize ? "larger" : "smaller"} on average in **${a.entity.name}** (${money(ak.avgProjectSize)} each) than in ${b.entity.name} (${money(bk.avgProjectSize)} each).` : "",
      !year && growthOf(a) && growthOf(b) ? `- Over the years shown, ${a.entity.name} is ${growthOf(a)} and ${b.entity.name} is ${growthOf(b)} (${a.summary.trend[0].year} to ${a.summary.trend.at(-1)!.year}).` : "",
    ].filter(Boolean);
    const answer = [
      difference === 0 ? `# ${a.entity.name} and ${b.entity.name} are level on ${measure} ${periodLabel}` : `# ${higher.entity.name} has ${fmt(Math.abs(difference))} more ${measure} than ${lower.entity.name} ${periodLabel}`,
      `A side-by-side look at ${a.entity.name} and ${b.entity.name}, using the same years and filters for both.`,
      table,
      ...(insights.length ? ["## What stands out", ...insights] : []),
      SPEND_NOTE,
      `Source: MCA project-level CSR filings · ${periodLabel.replace(/^(in|from) /, "")}`,
    ].join("\n");
    void period;
    return { understood: true, answer, facts: { metric, period, comparison: [{ name: a.entity.name, value: av, projects: a.summary.kpis.projectCount }, { name: b.entity.name, value: bv, projects: b.summary.kpis.projectCount }], difference, source: "MCA project-level filings" } };
  }

  // The older parser treats ratios as ordinary spend questions; refuse to relabel them.
  if (/\b(average|mean|median|per project|per company|ratio|percentage of|what percent|what share)\b/i.test(question)) {
    if (entities.length > 1) return unknown("Please ask for one company, state, sector, domain or district at a time for this ratio.");
    const scoped = entities.length ? entityFilters(base, entities[0]) : base;
    const k = buildSummary(scoped, 0).kpis;
    const metric = /median/i.test(question) ? "median company spend" : /per project/i.test(question) ? "average per project" : /percent|share/i.test(question) ? "share of selected total" : "average per company";
    if (metric === "share of selected total" && !entities.length) return unknown("Name a company, state, sector, domain or district to calculate its share.");
    const value = metric === "median company spend" ? k.medianSpendPerCompany : metric === "average per project" ? k.avgProjectSize : metric === "share of selected total" ? (k.totalSpend / (buildSummary(base, 0).kpis.totalSpend || 1)) * 100 : k.avgSpendPerCompany;
    const formatted = metric === "share of selected total" ? `${value.toFixed(1)}%` : money(value);
    const label = metric === "share of selected total" ? "Share of CSR spent" : metric === "average per project" ? "Average CSR spent per project" : metric === "average per company" ? "Average CSR spent per company" : "Median company CSR spent";
    const who = entities[0] ? entityLabel(entities[0]) : "the current selection";
    const how = metric === "share of selected total" ? "Its CSR spent divided by all CSR spent in the same years and filters." : metric === "average per project" ? "Total CSR spent divided by the number of projects reported." : metric === "average per company" ? "Total CSR spent divided by the number of companies that reported." : "The middle value when companies are lined up from lowest to highest CSR spent.";
    const answer = [
      `# ${label} for ${who}${year ? ` in ${year}` : ""}: ${formatted}`,
      stat(label, formatted),
      stat("CSR spent", money(k.totalSpend)),
      stat("Projects reported", num(k.projectCount)),
      stat("Companies", num(k.companyCount)),
      "## How this is worked out",
      `- ${how}`,
      `Source: MCA project-level CSR filings${year ? ` · ${year}` : ""}`,
    ].join("\n");
    return { understood: true, answer, facts: { metric, value, year, source: "MCA project-level filings", projects: k.projectCount, companies: k.companyCount } };
  }
  const projectFocus = /\bhow many\b.*\bprojects?\b|\b(number of projects|project count|projects reported)\b/i.test(question);
  if (entities.length === 1 && /\b(how much|how many|total|amount|spent|spending|spend|funding|number of projects|project count|tell me about|details|overview of)\b/i.test(question)) {
    return describeSelection(entities[0], base, year, projectFocus);
  }
  if (!entities.length && !/\b(which|who|where|what are the|most|least|highest|lowest|top|bottom|why|should|recommend|suggest)\b/i.test(question)
    && (/\b(total|overall|how much|how many projects)\b/i.test(question) || (year && /\b(spent|spending|spend)\b/i.test(question)))) {
    return describeSelection(null, base, year, projectFocus);
  }
  return null;
}
