/** Grounded, API-free retrieval for questions the legacy NLQ parser cannot safely answer. */
import { buildSummary, getDataset, groupBy, selectRows } from "@/lib/dataset";
import { findCompany, type NlqAnswer } from "@/lib/nlq";
import { buildPolicyInsights } from "@/lib/policy";
import { canScopeAnnexureFinancials } from "@/lib/annexure-scope";
import type { Filters } from "@/types";

const money = (n: number) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n)} Cr`;
const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const unknown = (answer: string): NlqAnswer => ({ understood: false, answer, facts: {} });

type Entity = { kind: "company" | "state" | "sector" | "domain" | "district"; name: string; id?: string };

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
  // A company such as Gujarat Gas must not also be read as a state.
  const companyName = companyNames.map(normalized).join(" ");
  return candidates.filter((entity, index) =>
    (entity.kind === "company" || !companyName.includes(normalized(entity.name))) &&
    candidates.findIndex((other) => other.kind === entity.kind && other.name === entity.name) === index,
  ).sort((a, b) => {
    const position = (entity: Entity) => {
      const names = entity.kind === "company" ? [normalized(entity.name).split(" ")[0], normalized(entity.name)] : [normalized(entity.name)];
      return Math.min(...names.map((name) => text.indexOf(` ${name} `)).filter((at) => at >= 0), Number.MAX_SAFE_INTEGER);
    };
    return position(a) - position(b);
  });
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
  const years = getDataset().years;
  const match = /(?:fy\s*)?(20\d{2})\s*[-–/]\s*(\d{2,4})/i.exec(question);
  if (match) return years.find((year) => year.includes(`${match[1]}-${match[2].slice(-2)}`)) ?? "invalid";
  const short = /\bfy\s*(\d{2})\b/i.exec(question);
  if (short) return years.find((year) => year.endsWith(`-${short[1]}`)) ?? "invalid";
  return null;
}

export function retrieveLocally(question: string, filters: Filters): NlqAnswer | null {
  // Explanations and suggestions are routed to the optional model with a
  // computed fact pack; this local module only returns verified calculations.
  if (/\b(more than|less than|greater than|fewer than|above|below|over|under|at least|at most|exceed)\s*₹?\s*\d/i.test(question)) return unknown("Numeric threshold filtering is not supported in this question yet. Set the CSR Amount filter, then ask again.");
  if ([...question.matchAll(/20\d{2}\s*[-–/]\s*\d{2,4}/g)].length > 1) return unknown("Select the requested financial years in the Year filter, then ask again.");
  const year = yearInQuestion(question);
  if (year === "invalid") return unknown("That financial year is not in the loaded dataset. Choose a year from the Year filter.");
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
    const value = (row: typeof rows[number]) => metric === "projects" ? `${row.count} projects` : money(row.value);
    const basis = metric === "projects" ? "reported project count" : "reported CSR spent (₹ crore)";
    return { understood: true, answer: `${rank[1]} ${rows.length} ${rank[3]} by CSR ${metric}${scopeEntity ? ` for ${scopeEntity.name}` : ""}${year ? ` in ${year}` : ""}:\n${rows.map((row, i) => `${i + 1}. ${row.name} — ${value(row)}`).join("\n")}\nRanking basis: ${basis} in the current selection. A high or low value does not by itself measure need or impact. Source: MCA project-level filings.`, facts: { dimension, metric, year, results: rows.map((row) => ({ name: row.name, value: metric === "projects" ? row.count : row.value })), source: "MCA project-level filings" } };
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
    return { understood: true, answer: `${label} for ${scope}: ${money(value)}.${yearNote} The figure comes from company annual CSR annexures and covers all geographies and domains for those companies. It cannot be broken down by state or project from this source. Source: company CSR annexures.`, facts: { metric, value, scope, source: "company CSR annexures", years: policy.years } };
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
      const lines = years.map((y) => `${y}: ${a.entity.name} ${fmt(pickYear(aByYear.get(y)))}; ${b.entity.name} ${fmt(pickYear(bByYear.get(y)))}`);
      const first = years[0], last = years.at(-1);
      const change = first && last ? `${a.entity.name} changed from ${fmt(pickYear(aByYear.get(first)))} to ${fmt(pickYear(aByYear.get(last)))}; ${b.entity.name} changed from ${fmt(pickYear(bByYear.get(first)))} to ${fmt(pickYear(bByYear.get(last)))}.` : "";
      return { understood: true, answer: `${a.entity.name} vs ${b.entity.name} by financial year (${metric === "spent" ? "CSR spent, ₹ Cr" : metric}):\n${lines.map((line) => `• ${line}`).join("\n")}\n${change} These are annual reported values, so compare the same year across the two groups. Source: MCA project-level filings.`, facts: { metric, comparison: [{ name: a.entity.name, trend: a.summary.trend }, { name: b.entity.name, trend: b.summary.trend }], years, source: "MCA project-level filings" } };
    }
    return { understood: true, answer: `${a.entity.name}: ${fmt(av)}; ${b.entity.name}: ${fmt(bv)} (${metric}, ${period}). ${difference === 0 ? "They are equal." : `${difference > 0 ? a.entity.name : b.entity.name} is higher by ${fmt(Math.abs(difference))}.`} Both figures use the same selected financial years and dashboard filters. This compares reported ${metric === "spent" ? "CSR expenditure" : metric}, not project outcomes. Source: MCA project-level filings.`, facts: { metric, period, comparison: [{ name: a.entity.name, value: av, projects: a.summary.kpis.projectCount }, { name: b.entity.name, value: bv, projects: b.summary.kpis.projectCount }], difference, source: "MCA project-level filings" } };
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
    return { understood: true, answer: `${label} for ${entities[0]?.name ?? "the current selection"}${year ? ` in ${year}` : ""}: ${formatted}. ${metric === "share of selected total" ? "Calculated as this entity's CSR spent divided by CSR spent in the same selection." : metric === "average per project" ? "Calculated as CSR spent divided by reported project count." : metric === "average per company" ? "Calculated as CSR spent divided by reporting company count." : "Middle company value among reporting companies."} Source: MCA project-level filings.`, facts: { metric, value, year, source: "MCA project-level filings", projects: k.projectCount, companies: k.companyCount } };
  }
  if (entities.length === 1 && /\b(how much|how many|total|amount|spent|spending|funding|number of projects|project count)\b/i.test(question)) {
    const entity = entities[0];
    const summary = buildSummary(entityFilters(base, entity), 0);
    const projectCount = /\bhow many\b.*\bprojects?\b|\b(number of projects|project count|projects reported)\b/i.test(question);
    const value = projectCount ? summary.kpis.projectCount : summary.kpis.totalSpend;
    const period = year ?? (base.years.length ? base.years.join(", ") : `${summary.trend[0]?.year ?? "available years"} to ${summary.trend.at(-1)?.year ?? "available years"}`);
    const explanation = projectCount ? `These are project records associated with ${entity.name}; the count measures reported activity, not unique beneficiaries or impact.` : `This is the sum of reported project-level CSR spent associated with ${entity.name}, across the selected records. It is expenditure, not the company's prescribed CSR obligation.`;
    return { understood: true, answer: `${entity.name} — ${period}: ${projectCount ? `${new Intl.NumberFormat("en-IN").format(value)} reported projects` : `${money(value)} CSR spent`}. ${explanation} Source: MCA project-level filings.`, facts: { entity: entity.name, metric: projectCount ? "projects" : "spent", value, period, source: "MCA project-level filings" } };
  }
  return null;
}
