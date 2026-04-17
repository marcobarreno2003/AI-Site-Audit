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

export interface PageSpeedMetrics {
  url: string;
  finalUrl: string;
  strategy: Strategy;
  fetchedAt: string;
  scores: Record<Category, number>; // 0-100
  vitals: CoreVital[];
  opportunities: Opportunity[];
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
