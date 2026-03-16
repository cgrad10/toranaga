export type NetWorthPoint = {
  as_of_date: string;
  net_worth_cad: number;
};

export type SpendingPoint = {
  month: string;
  category: string;
  amount_cad: number;
};

export type IncomePoint = {
  month: string;
  category: string;
  amount_cad: number;
};

export type MonthlyCashflowPoint = {
  month: string;
  income_cad: number;
  expenses_cad: number;
  net_savings_cad: number;
  savings_rate: number | null;
};

export type BudgetSuggestion = {
  month: string;
  category: string;
  suggested_cad: number;
  source_window_months: number;
  generated_at: string;
};

export type BudgetCategoryType = "fixed" | "non_monthly_fixed" | "discretionary" | "savings";

export type BudgetSpreadsheetCategory = {
  category: string;
  category_type: BudgetCategoryType;
  cv: number;
  recommended_cad: number;
  actuals: Record<string, number>;
  budgets: Record<string, number>;
  overrides: Record<string, number>;
};

export type BudgetSpreadsheetMonthlySummary = {
  fixed_cad: number;
  non_monthly_fixed_cad: number;
  discretionary_cad: number;
  savings_cad: number;
  savings_rate: number | null;
  unallocated_cad: number;
};

export type AnnualBudgetResponse = {
  year: string;
  months: string[];
  categories: BudgetSpreadsheetCategory[];
  income_by_month: Record<string, number>;
  income_categories_by_month: Record<string, Record<string, number>>;
  income_budgets_by_month: Record<string, Record<string, number>>;
  income_estimates: Record<string, number>;
  summary_by_month: Record<string, BudgetSpreadsheetMonthlySummary>;
};

export type BudgetOverride = {
  month: string;
  category: string;
  amount_cad: number;
  updated_at: string;
};

export type CategoryTypeInfo = {
  category: string;
  category_type: BudgetCategoryType;
  cv: number;
  mean_cad: number;
  source: "auto" | "config" | "user";
  hidden: boolean;
};

export function sumMonthlySpend(points: SpendingPoint[]): number {
  return points.reduce((acc, point) => acc + point.amount_cad, 0);
}
