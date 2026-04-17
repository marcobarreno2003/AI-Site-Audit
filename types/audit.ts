export type Category = "performance" | "seo" | "accessibility" | "best-practices";
export type Priority = "high" | "medium" | "low";
export type Strategy = "mobile" | "desktop";
export type Rating = "good" | "needs-improvement" | "poor";

export interface CoreVital {
  id: string;
  title: string;
  displayValue: string;
  numericValue: number;
  rating: Rating;
}

export interface Opportunity {
  id: string;
  title: string;
  description: string;
  savingsMs: number;
  displayValue?: string;
}

// Grouped Lighthouse audits surfaced in the issues table. Extracted from
// `lighthouseResult.audits` at no extra API cost.
export type IssueGroup = "on-page-seo" | "technical-seo" | "performance";

export interface IssueItem {
  id: string;            // audit id, e.g. "meta-description"
  group: IssueGroup;
  priority: Priority;    // derived from audit.score
  title: string;         // short, from audit.title
  element: string;       // where it applies: "<head>", "<img>", "robots.txt", "JS"...
  count?: number;        // n affected items when audit surfaces a list
  displayValue?: string; // audit.displayValue when useful (savings, DOM size...)
}

export interface PageSpeedMetrics {
  url: string;
  finalUrl: string;
  strategy: Strategy;
  fetchedAt: string;
  scores: Record<Category, number>; // 0-100
  vitals: CoreVital[];
  opportunities: Opportunity[];
  issues: IssueItem[];
}

export interface Recommendation {
  priority: Priority;
  title: string;
  description: string;
  category: Category;
}

export interface AiAnalysis {
  summary: string;
  recommendations: Recommendation[];
}

export interface AuditResult {
  metrics: PageSpeedMetrics;
  ai: AiAnalysis;
  model: string;
  generatedAt: string;
}
