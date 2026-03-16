import {
  AnnualBudgetResponse,
  BudgetCategoryType,
  BudgetOverride,
  BudgetSuggestion,
  CategoryTypeInfo,
  IncomePoint,
  MonthlyCashflowPoint,
  NetWorthPoint,
  SpendingPoint,
} from "@beancount/domain";

type ErrorBody = { detail?: unknown; message?: unknown };

export class ApiClientError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly body: unknown;

  constructor(args: { message: string; status: number; endpoint: string; body?: unknown }) {
    super(args.message);
    this.name = "ApiClientError";
    this.status = args.status;
    this.endpoint = args.endpoint;
    this.body = args.body ?? null;
  }
}

export type SpendingDrilldownTransaction = {
  posting_date: string;
  payee: string;
  narration: string;
  amount_cad: number;
};

export type SpendingDrilldownCategory = {
  category: string;
  amount_cad: number;
  top_transactions: SpendingDrilldownTransaction[];
  transactions: SpendingDrilldownTransaction[];
};

export type SpendingDrilldown = {
  month: string;
  categories: SpendingDrilldownCategory[];
};

export type IncomeDrilldownTransaction = {
  posting_date: string;
  payee: string;
  narration: string;
  amount_cad: number;
};

export type IncomeDrilldownCategory = {
  category: string;
  amount_cad: number;
  top_transactions: IncomeDrilldownTransaction[];
  transactions: IncomeDrilldownTransaction[];
};

export type IncomeDrilldown = {
  month: string;
  categories: IncomeDrilldownCategory[];
};

export type ApiClient = {
  getNetWorth: (params?: { from?: string; to?: string }) => Promise<NetWorthPoint[]>;
  getSpending: (params?: { from?: string; to?: string }) => Promise<SpendingPoint[]>;
  getSpendingDrilldown: (month: string, top?: number) => Promise<SpendingDrilldown>;
  getIncome: (params?: { from?: string; to?: string }) => Promise<IncomePoint[]>;
  getIncomeDrilldown: (month: string, top?: number) => Promise<IncomeDrilldown>;
  getMonthlyCashflow: (params?: { from?: string; to?: string }) => Promise<MonthlyCashflowPoint[]>;
  getCurrentBudget: () => Promise<{ month: string | null; items: BudgetSuggestion[] }>;
  recalculateBudgets: () => Promise<{ ok: boolean; exit_code: number }>;
  getBudgetSpreadsheet: (year: string) => Promise<AnnualBudgetResponse>;
  putBudgetOverride: (month: string, category: string, amountCad: number) => Promise<{ override: BudgetOverride }>;
  deleteBudgetOverride: (month: string, category: string) => Promise<{ ok: boolean }>;
  getSavingsAccounts: () => Promise<{ selected: string[]; available: string[] }>;
  addSavingsAccount: (account: string) => Promise<{ ok: boolean }>;
  removeSavingsAccount: (account: string) => Promise<{ ok: boolean }>;
  getCategoryTypes: () => Promise<{ categories: CategoryTypeInfo[] }>;
  setCategoryTypeOverride: (category: string, categoryType: BudgetCategoryType) => Promise<{ ok: boolean }>;
  removeCategoryTypeOverride: (category: string) => Promise<{ ok: boolean }>;
  getCategorySources: () => Promise<{ sources: Record<string, string> }>;
  hideBudgetCategory: (category: string) => Promise<{ ok: boolean }>;
  unhideBudgetCategory: (category: string) => Promise<{ ok: boolean }>;
};

export function createApiClient(baseUrl: string): ApiClient {
  const root = baseUrl.replace(/\/$/, "");

  function detailFromBody(body: unknown): string | null {
    if (!body || typeof body !== "object") {
      return null;
    }
    const typed = body as ErrorBody;
    if (typeof typed.detail === "string" && typed.detail.trim()) {
      return typed.detail.trim();
    }
    if (typeof typed.message === "string" && typed.message.trim()) {
      return typed.message.trim();
    }
    return null;
  }

  async function parseJsonSafe(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const endpoint = `${root}${path}`;
    let response: Response;
    try {
      response = await fetch(endpoint, init);
    } catch {
      throw new ApiClientError({
        message: `Network error while calling ${path}`,
        status: 0,
        endpoint,
      });
    }

    const body = await parseJsonSafe(response);
    if (!response.ok) {
      const detail = detailFromBody(body) ?? `Request failed (${response.status})`;
      throw new ApiClientError({
        message: `${detail} [${path}]`,
        status: response.status,
        endpoint,
        body,
      });
    }

    if (body === null) {
      throw new ApiClientError({
        message: `Empty or invalid JSON response [${path}]`,
        status: response.status,
        endpoint,
      });
    }

    return body as T;
  }

  return {
    async getNetWorth(params) {
      const query = new URLSearchParams();
      if (params?.from) query.set("from", params.from);
      if (params?.to) query.set("to", params.to);
      const payload = await requestJson<{ points: NetWorthPoint[] }>(`/net-worth?${query.toString()}`);
      return payload.points;
    },

    async getSpending(params) {
      const query = new URLSearchParams();
      if (params?.from) query.set("from", params.from);
      if (params?.to) query.set("to", params.to);
      query.set("group_by", "category");
      const payload = await requestJson<{ points: SpendingPoint[] }>(`/spending?${query.toString()}`);
      return payload.points;
    },

    async getSpendingDrilldown(month, top = 5) {
      const query = new URLSearchParams();
      query.set("month", month);
      query.set("top", String(top));
      return await requestJson<SpendingDrilldown>(`/spending/drilldown?${query.toString()}`);
    },

    async getIncome(params) {
      const query = new URLSearchParams();
      if (params?.from) query.set("from", params.from);
      if (params?.to) query.set("to", params.to);
      query.set("group_by", "category");
      const payload = await requestJson<{ points: IncomePoint[] }>(`/income?${query.toString()}`);
      return payload.points;
    },

    async getIncomeDrilldown(month, top = 5) {
      const query = new URLSearchParams();
      query.set("month", month);
      query.set("top", String(top));
      return await requestJson<IncomeDrilldown>(`/income/drilldown?${query.toString()}`);
    },

    async getMonthlyCashflow(params) {
      const query = new URLSearchParams();
      if (params?.from) query.set("from", params.from);
      if (params?.to) query.set("to", params.to);
      const payload = await requestJson<{ points: MonthlyCashflowPoint[] }>(`/cashflow/monthly?${query.toString()}`);
      return payload.points;
    },

    async getCurrentBudget() {
      return await requestJson<{ month: string | null; items: BudgetSuggestion[] }>("/budgets/current");
    },

    async recalculateBudgets() {
      const payload = await requestJson<{ ok: boolean; exit_code: number }>("/budgets/recalculate", { method: "POST" });
      return payload;
    },

    async getBudgetSpreadsheet(year) {
      return await requestJson<AnnualBudgetResponse>(`/budgets/spreadsheet?year=${year}`);
    },

    async putBudgetOverride(month, category, amountCad) {
      return await requestJson<{ override: BudgetOverride }>(
        `/budgets/overrides/${encodeURIComponent(month)}/${encodeURIComponent(category)}`,
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount_cad: amountCad }) }
      );
    },

    async deleteBudgetOverride(month, category) {
      return await requestJson<{ ok: boolean }>(
        `/budgets/overrides/${encodeURIComponent(month)}/${encodeURIComponent(category)}`,
        { method: "DELETE" }
      );
    },

    async getSavingsAccounts() {
      return await requestJson<{ selected: string[]; available: string[] }>("/budgets/savings-accounts");
    },

    async addSavingsAccount(account) {
      return await requestJson<{ ok: boolean }>("/budgets/savings-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account }),
      });
    },

    async removeSavingsAccount(account) {
      return await requestJson<{ ok: boolean }>(
        `/budgets/savings-accounts/${encodeURIComponent(account)}`,
        { method: "DELETE" }
      );
    },

    async getCategoryTypes() {
      return await requestJson<{ categories: CategoryTypeInfo[] }>("/budgets/category-types");
    },

    async setCategoryTypeOverride(category, categoryType) {
      return await requestJson<{ ok: boolean }>(
        `/budgets/category-types/${encodeURIComponent(category)}`,
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ category_type: categoryType }) }
      );
    },

    async removeCategoryTypeOverride(category) {
      return await requestJson<{ ok: boolean }>(
        `/budgets/category-types/${encodeURIComponent(category)}`,
        { method: "DELETE" }
      );
    },

    async getCategorySources() {
      return await requestJson<{ sources: Record<string, string> }>("/budgets/category-sources");
    },

    async hideBudgetCategory(category) {
      return await requestJson<{ ok: boolean }>(
        `/budgets/hidden-categories/${encodeURIComponent(category)}`,
        { method: "PUT" }
      );
    },

    async unhideBudgetCategory(category) {
      return await requestJson<{ ok: boolean }>(
        `/budgets/hidden-categories/${encodeURIComponent(category)}`,
        { method: "DELETE" }
      );
    },
  };
}
