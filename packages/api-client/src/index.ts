import {
  BudgetSuggestion,
  ForecastPoint,
  ForecastV2CompareResponse,
  ForecastV2ProjectionResponse,
  ForecastV2Settings,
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

export type ForecastDetails = {
  points: ForecastPoint[];
  assumptions: Record<string, unknown> | null;
  model_version: string | null;
  generated_at: string | null;
};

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
  getForecast: (months?: number) => Promise<ForecastPoint[]>;
  getForecastDetails: (months?: number) => Promise<ForecastDetails>;
  getForecastV2Settings: () => Promise<ForecastV2Settings>;
  putForecastV2Settings: (settings: ForecastV2Settings) => Promise<ForecastV2Settings>;
  getForecastV2Projection: (params?: {
    scenario?: "base" | "conservative" | "optimistic";
    months?: number;
  }) => Promise<ForecastV2ProjectionResponse>;
  getForecastV2Compare: (params?: { months?: number }) => Promise<ForecastV2CompareResponse>;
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

  async function fetchForecastDetails(months = 6): Promise<ForecastDetails> {
    return await requestJson<ForecastDetails>(`/forecast/spending?months=${months}`);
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

    async getForecast(months = 6) {
      const payload = await fetchForecastDetails(months);
      return payload.points;
    },

    async getForecastDetails(months = 6) {
      return await fetchForecastDetails(months);
    },

    async getForecastV2Settings() {
      const payload = await requestJson<{ settings: ForecastV2Settings }>("/forecast/v2/settings");
      return payload.settings;
    },

    async putForecastV2Settings(settings) {
      const payload = await requestJson<{ settings: ForecastV2Settings }>("/forecast/v2/settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(settings),
      });
      return payload.settings;
    },

    async getForecastV2Projection(params) {
      const query = new URLSearchParams();
      if (params?.scenario) query.set("scenario", params.scenario);
      if (typeof params?.months === "number") query.set("months", String(params.months));
      return await requestJson<ForecastV2ProjectionResponse>(`/forecast/v2/projection?${query.toString()}`);
    },

    async getForecastV2Compare(params) {
      const query = new URLSearchParams();
      if (typeof params?.months === "number") query.set("months", String(params.months));
      return await requestJson<ForecastV2CompareResponse>(`/forecast/v2/projection/compare?${query.toString()}`);
    },
  };
}
