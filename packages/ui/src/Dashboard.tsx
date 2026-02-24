import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  AppState,
  AppStateStatus,
  Easing,
  Pressable,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  IncomeDrilldownCategory,
  SpendingDrilldownCategory,
  createApiClient,
} from "@beancount/api-client";
import {
  ForecastV2CompareResponse,
  ForecastV2ProjectionPoint,
  ForecastV2ProjectionResponse,
  ForecastV2Settings,
  IncomePoint,
  MonthlyCashflowPoint,
  NetWorthPoint,
  SpendingPoint,
} from "@beancount/domain";
import { BarSeries } from "./charts/BarSeries";
import { LineSeries } from "./charts/LineSeries";
import { MultiLineSeries, MultiLineSeriesSeries } from "./charts/MultiLineSeries";
import { PieSeries } from "./charts/PieSeries";
import { Card, KpiPill, ScreenShell, SectionHeader, SegmentedControl, ThemeToggle } from "./components";
import { themeForMode } from "./theme/useTheme";
import { ThemeMode } from "./theme/types";

type TabKey = "overview" | "income" | "expenses" | "savings" | "forecasting";
type TimeRangeKey = "3M" | "6M" | "12M" | "ALL";
type ForecastScenarioKey = "base" | "conservative" | "optimistic";

type XYPoint = { x: string; y: number };
type CategoryRow = { category: string; amount: number };

function monthKeyFromDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-");
  const value = Number(year) * 12 + Number(mon) - 1 + delta;
  const nextYear = Math.floor(value / 12);
  const nextMonth = (value % 12) + 1;
  return `${nextYear.toString().padStart(4, "0")}-${nextMonth.toString().padStart(2, "0")}`;
}

function monthRange(startMonth: string, endMonth: string): string[] {
  if (startMonth > endMonth) {
    return [];
  }
  const months: string[] = [];
  let current = startMonth;
  while (current <= endMonth) {
    months.push(current);
    current = shiftMonth(current, 1);
  }
  return months;
}

function monthStartDate(month: string): string {
  return `${month}-01`;
}

function monthEndDate(month: string): string {
  const [year, mon] = month.split("-");
  const y = Number(year);
  const m = Number(mon);
  const end = new Date(Date.UTC(y, m, 0));
  const yyyy = String(end.getUTCFullYear()).padStart(4, "0");
  const mm = String(end.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(end.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function aggregateMonthly(points: Array<{ month: string; amount_cad: number }>): XYPoint[] {
  const totals = new Map<string, number>();
  for (const point of points) {
    totals.set(point.month, (totals.get(point.month) ?? 0) + point.amount_cad);
  }
  return Array.from(totals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, amount]) => ({ x: month, y: amount }));
}

function byMonthCategoryRows(points: Array<{ month: string; category: string; amount_cad: number }>): Map<string, CategoryRow[]> {
  const byMonth = new Map<string, CategoryRow[]>();
  for (const point of points) {
    const rows = byMonth.get(point.month) ?? [];
    rows.push({ category: point.category, amount: point.amount_cad });
    byMonth.set(point.month, rows);
  }

  for (const [month, rows] of byMonth.entries()) {
    rows.sort((a, b) => b.amount - a.amount);
    byMonth.set(month, rows);
  }
  return byMonth;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

function transactionSummary(payee: string, narration: string): string {
  const parts = [payee, narration]
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (parts.length === 0) {
    return "No payee or narration";
  }
  return parts.join(" - ");
}

function summaryTextForHoveredMonth(
  month: string | null,
  categoriesByMonth: Map<string, CategoryRow[]>,
  formatCad: Intl.NumberFormat
): string | null {
  if (!month) {
    return null;
  }
  const rows = categoriesByMonth.get(month) ?? [];
  if (rows.length === 0) {
    return `${month}: no category data`;
  }
  const top = rows.slice(0, 3);
  const text = top.map((row) => `${row.category} ${formatCad.format(row.amount)}`).join(" | ");
  return `${month}: ${text}`;
}

function parseNumberInput(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return parsed;
}

function defaultForecastSettings(): ForecastV2Settings {
  return {
    base_currency: "CAD",
    default_horizon_months: 12,
    starting_cash_mode: "fixed",
    starting_cash_fixed_cad: 0,
    starting_cash_account_regex: "^Assets:",
    income_growth_annual_pct: 0,
    expense_growth_annual_pct: 0,
    monthly_investing_cad: 0,
    calibration_lookback_months: 12,
    calibration_min_activity_cad: 1000,
    scenarios: [
      {
        scenario_key: "base",
        income_multiplier: 1,
        expense_multiplier: 1,
        investing_multiplier: 1,
      },
      {
        scenario_key: "conservative",
        income_multiplier: 0.97,
        expense_multiplier: 1.06,
        investing_multiplier: 1,
      },
      {
        scenario_key: "optimistic",
        income_multiplier: 1.03,
        expense_multiplier: 0.95,
        investing_multiplier: 1,
      },
    ],
    events: [],
  };
}

const TAB_CONFIG: Array<{ key: TabKey; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "income", label: "Income" },
  { key: "expenses", label: "Expenses" },
  { key: "savings", label: "Savings" },
  { key: "forecasting", label: "Forecasting" },
];

const RANGE_CONFIG: Array<{ key: TimeRangeKey; label: string; months: number | null }> = [
  { key: "3M", label: "3M", months: 3 },
  { key: "6M", label: "6M", months: 6 },
  { key: "12M", label: "12M", months: 12 },
  { key: "ALL", label: "All", months: null },
];

export function Dashboard(props: { apiBaseUrl: string; refreshMs?: number }) {
  const api = useMemo(() => createApiClient(props.apiBaseUrl), [props.apiBaseUrl]);
  const refreshMs = props.refreshMs ?? 10000;
  const window = useWindowDimensions();

  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const theme = useMemo(() => themeForMode(themeMode), [themeMode]);
  const [reduceMotionEnabled, setReduceMotionEnabled] = useState(false);
  const [contentOpacity] = useState(() => new Animated.Value(1));
  const [contentTranslateY] = useState(() => new Animated.Value(0));

  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [timeRange, setTimeRange] = useState<TimeRangeKey>("12M");
  const [fromMonth, setFromMonth] = useState<string | null>(null);
  const [toMonth, setToMonth] = useState<string | null>(null);

  const [netWorth, setNetWorth] = useState<NetWorthPoint[]>([]);
  const [spending, setSpending] = useState<SpendingPoint[]>([]);
  const [income, setIncome] = useState<IncomePoint[]>([]);
  const [cashflow, setCashflow] = useState<MonthlyCashflowPoint[]>([]);
  const [forecastV2Settings, setForecastV2Settings] = useState<ForecastV2Settings | null>(null);
  const [forecastV2Draft, setForecastV2Draft] = useState<ForecastV2Settings>(defaultForecastSettings);
  const [forecastV2Projection, setForecastV2Projection] = useState<ForecastV2ProjectionResponse | null>(null);
  const [forecastV2Compare, setForecastV2Compare] = useState<ForecastV2CompareResponse | null>(null);
  const [forecastV2Scenario, setForecastV2Scenario] = useState<ForecastScenarioKey>("base");
  const [forecastV2Saving, setForecastV2Saving] = useState(false);
  const [forecastV2Dirty, setForecastV2Dirty] = useState(false);
  const [activeProjectionMonth, setActiveProjectionMonth] = useState<string | null>(null);
  const [hoveredProjectionMonth, setHoveredProjectionMonth] = useState<string | null>(null);
  const [advancedControlsOpen, setAdvancedControlsOpen] = useState(false);
  const [advancedAnalyticsOpen, setAdvancedAnalyticsOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [selectedSpendingMonth, setSelectedSpendingMonth] = useState<string | null>(null);
  const [hoveredSpendingMonth, setHoveredSpendingMonth] = useState<string | null>(null);
  const [visibleExpenseTrendCategories, setVisibleExpenseTrendCategories] = useState<string[]>([]);
  const [hoveredExpenseTrendMonth, setHoveredExpenseTrendMonth] = useState<string | null>(null);
  const [spendingDrilldownCategories, setSpendingDrilldownCategories] = useState<SpendingDrilldownCategory[]>([]);
  const [spendingDrilldownLoading, setSpendingDrilldownLoading] = useState(false);
  const [spendingDrilldownError, setSpendingDrilldownError] = useState<string | null>(null);
  const [selectedSpendingDrilldownCategory, setSelectedSpendingDrilldownCategory] = useState<string | null>(null);
  const [hoveredSpendingDrilldownCategory, setHoveredSpendingDrilldownCategory] = useState<string | null>(null);

  const [selectedIncomeMonth, setSelectedIncomeMonth] = useState<string | null>(null);
  const [hoveredIncomeMonth, setHoveredIncomeMonth] = useState<string | null>(null);
  const [incomeDrilldownCategories, setIncomeDrilldownCategories] = useState<IncomeDrilldownCategory[]>([]);
  const [incomeDrilldownLoading, setIncomeDrilldownLoading] = useState(false);
  const [incomeDrilldownError, setIncomeDrilldownError] = useState<string | null>(null);
  const [selectedIncomeDrilldownCategory, setSelectedIncomeDrilldownCategory] = useState<string | null>(null);
  const [hoveredIncomeDrilldownCategory, setHoveredIncomeDrilldownCategory] = useState<string | null>(null);

  const formatCad = useMemo(
    () =>
      new Intl.NumberFormat("en-CA", {
        style: "currency",
        currency: "CAD",
        maximumFractionDigits: 0,
      }),
    []
  );

  const formatPercent = useMemo(
    () =>
      new Intl.NumberFormat("en-CA", {
        style: "percent",
        minimumFractionDigits: 0,
        maximumFractionDigits: 1,
      }),
    []
  );

  const currentMonthKey = useMemo(() => monthKeyFromDate(new Date()), []);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (mounted) {
          setReduceMotionEnabled(value);
        }
      })
      .catch(() => {
        if (mounted) {
          setReduceMotionEnabled(false);
        }
      });

    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => {
      setReduceMotionEnabled(value);
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (reduceMotionEnabled) {
      contentOpacity.setValue(1);
      contentTranslateY.setValue(0);
      return;
    }
    contentOpacity.setValue(0);
    contentTranslateY.setValue(8);
    Animated.parallel([
      Animated.timing(contentOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(contentTranslateY, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [activeTab, contentOpacity, contentTranslateY, reduceMotionEnabled]);

  useEffect(() => {
    const range = RANGE_CONFIG.find((entry) => entry.key === timeRange);
    if (!range || range.months === null) {
      setFromMonth(null);
      setToMonth(null);
      return;
    }

    const currentMonth = monthKeyFromDate(new Date());
    const from = shiftMonth(currentMonth, -(range.months - 1));
    setFromMonth(from);
    setToMonth(currentMonth);
  }, [timeRange]);

  const spendingByMonth = useMemo(() => aggregateMonthly(spending), [spending]);
  const incomeByMonth = useMemo(() => aggregateMonthly(income), [income]);
  const spendingCategoriesByMonth = useMemo(() => byMonthCategoryRows(spending), [spending]);
  const incomeCategoriesByMonth = useMemo(() => byMonthCategoryRows(income), [income]);
  const expenseTrendMonths = useMemo(() => {
    if (fromMonth && toMonth) {
      return monthRange(fromMonth, toMonth);
    }
    if (spending.length === 0) {
      return [];
    }
    let minMonth = spending[0].month;
    let maxMonth = spending[0].month;
    for (const point of spending) {
      if (point.month < minMonth) minMonth = point.month;
      if (point.month > maxMonth) maxMonth = point.month;
    }
    return monthRange(minMonth, maxMonth);
  }, [fromMonth, spending, toMonth]);
  const expenseCategoryTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const point of spending) {
      totals.set(point.category, (totals.get(point.category) ?? 0) + point.amount_cad);
    }
    return totals;
  }, [spending]);
  const expenseRankedCategories = useMemo(
    () =>
      Array.from(expenseCategoryTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([category, total]) => ({ category, total })),
    [expenseCategoryTotals]
  );
  const expenseTrendPalette = useMemo(
    () => [
      theme.semantic.expenses,
      ...theme.chart.defaultPieColors,
      theme.semantic.savings,
      theme.semantic.income,
      theme.semantic.forecasting,
      theme.colors.accentPrimary,
      theme.colors.accentSecondary,
    ],
    [theme]
  );
  const expenseTrendSeries = useMemo<MultiLineSeriesSeries[]>(() => {
    if (expenseTrendMonths.length === 0 || expenseRankedCategories.length === 0) {
      return [];
    }

    const byCategoryByMonth = new Map<string, Map<string, number>>();
    for (const point of spending) {
      const byMonth = byCategoryByMonth.get(point.category) ?? new Map<string, number>();
      byMonth.set(point.month, (byMonth.get(point.month) ?? 0) + point.amount_cad);
      byCategoryByMonth.set(point.category, byMonth);
    }

    return expenseRankedCategories.map((row, index) => {
      const byMonth = byCategoryByMonth.get(row.category) ?? new Map<string, number>();
      return {
        id: row.category,
        label: row.category,
        color: expenseTrendPalette[index % expenseTrendPalette.length] ?? theme.colors.accentPrimary,
        points: expenseTrendMonths.map((month) => ({ x: month, y: byMonth.get(month) ?? 0 })),
      };
    });
  }, [expenseRankedCategories, expenseTrendMonths, expenseTrendPalette, spending, theme.colors.accentPrimary]);
  const defaultVisibleExpenseTrendCategories = useMemo(
    () => expenseRankedCategories.slice(0, 6).map((row) => row.category),
    [expenseRankedCategories]
  );
  const expenseTrendCategoryIds = useMemo(
    () => expenseRankedCategories.map((row) => row.category),
    [expenseRankedCategories]
  );
  const expenseTrendCategoryIdSignature = useMemo(
    () => expenseTrendCategoryIds.join("|"),
    [expenseTrendCategoryIds]
  );
  const expenseTrendRangeKey = useMemo(
    () => `${timeRange}:${fromMonth ?? "all"}:${toMonth ?? "all"}`,
    [fromMonth, timeRange, toMonth]
  );
  const previousExpenseTrendRangeKeyRef = useRef<string | null>(null);
  const previousExpenseTrendCategorySignatureRef = useRef<string>("");
  const visibleExpenseTrendCategorySet = useMemo(
    () => new Set(visibleExpenseTrendCategories),
    [visibleExpenseTrendCategories]
  );
  const visibleExpenseTrendSeries = useMemo(
    () => expenseTrendSeries.filter((series) => visibleExpenseTrendCategorySet.has(series.id)),
    [expenseTrendSeries, visibleExpenseTrendCategorySet]
  );
  const expenseTrendHoverSummary = useMemo(() => {
    if (!hoveredExpenseTrendMonth) {
      return null;
    }
    if (visibleExpenseTrendSeries.length === 0) {
      return `${hoveredExpenseTrendMonth}: no categories selected`;
    }
    const rows = visibleExpenseTrendSeries
      .map((series) => {
        const point = series.points.find((entry) => entry.x === hoveredExpenseTrendMonth);
        return {
          category: series.label,
          amount: point?.y ?? 0,
        };
      })
      .sort((a, b) => b.amount - a.amount);
    if (rows.length === 0 || rows.every((row) => row.amount === 0)) {
      return `${hoveredExpenseTrendMonth}: no visible category data`;
    }
    return `${hoveredExpenseTrendMonth}: ${rows
      .map((row) => `${row.category} ${formatCad.format(row.amount)}`)
      .join(" | ")}`;
  }, [formatCad, hoveredExpenseTrendMonth, visibleExpenseTrendSeries]);
  const completedCashflow = useMemo(
    () => cashflow.filter((row) => row.month < currentMonthKey),
    [cashflow, currentMonthKey]
  );

  useEffect(() => {
    const rangeChanged =
      previousExpenseTrendRangeKeyRef.current !== null &&
      previousExpenseTrendRangeKeyRef.current !== expenseTrendRangeKey;
    const categoriesChanged = previousExpenseTrendCategorySignatureRef.current !== expenseTrendCategoryIdSignature;
    const availableCategories = new Set(expenseTrendCategoryIds);

    setVisibleExpenseTrendCategories((current) => {
      if (expenseTrendCategoryIds.length === 0) {
        return [];
      }
      if (rangeChanged) {
        return defaultVisibleExpenseTrendCategories;
      }
      if (current.length === 0) {
        return defaultVisibleExpenseTrendCategories;
      }
      const preserved = current.filter((category) => availableCategories.has(category));
      if (preserved.length === 0) {
        return defaultVisibleExpenseTrendCategories;
      }
      if (categoriesChanged) {
        return preserved;
      }
      return current;
    });

    if (rangeChanged || categoriesChanged) {
      setHoveredExpenseTrendMonth(null);
    }

    previousExpenseTrendRangeKeyRef.current = expenseTrendRangeKey;
    previousExpenseTrendCategorySignatureRef.current = expenseTrendCategoryIdSignature;
  }, [
    defaultVisibleExpenseTrendCategories,
    expenseTrendCategoryIdSignature,
    expenseTrendCategoryIds,
    expenseTrendRangeKey,
  ]);

  useEffect(() => {
    if (spendingByMonth.length === 0) {
      setSelectedSpendingMonth(null);
      return;
    }
    const latest = spendingByMonth[spendingByMonth.length - 1].x;
    const exists = selectedSpendingMonth && spendingByMonth.some((point) => point.x === selectedSpendingMonth);
    if (!exists) {
      setSelectedSpendingMonth(latest);
    }
  }, [selectedSpendingMonth, spendingByMonth]);

  useEffect(() => {
    if (incomeByMonth.length === 0) {
      setSelectedIncomeMonth(null);
      return;
    }
    const latest = incomeByMonth[incomeByMonth.length - 1].x;
    const exists = selectedIncomeMonth && incomeByMonth.some((point) => point.x === selectedIncomeMonth);
    if (!exists) {
      setSelectedIncomeMonth(latest);
    }
  }, [incomeByMonth, selectedIncomeMonth]);

  useEffect(() => {
    setSelectedSpendingDrilldownCategory(null);
    setHoveredSpendingDrilldownCategory(null);
  }, [selectedSpendingMonth]);

  useEffect(() => {
    setSelectedIncomeDrilldownCategory(null);
    setHoveredIncomeDrilldownCategory(null);
  }, [selectedIncomeMonth]);

  useEffect(() => {
    if (!selectedSpendingMonth) {
      setSpendingDrilldownCategories([]);
      setSpendingDrilldownError(null);
      return;
    }

    let cancelled = false;
    setSpendingDrilldownLoading(true);
    setSpendingDrilldownError(null);

    void api
      .getSpendingDrilldown(selectedSpendingMonth, 5)
      .then((payload) => {
        if (cancelled) return;
        setSpendingDrilldownCategories(payload.categories);
        if (payload.categories.length > 0) {
          setSelectedSpendingDrilldownCategory(payload.categories[0].category);
        } else {
          setSelectedSpendingDrilldownCategory(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSpendingDrilldownError(err instanceof Error ? err.message : "Failed to load expense drilldown data");
      })
      .finally(() => {
        if (cancelled) return;
        setSpendingDrilldownLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, selectedSpendingMonth]);

  useEffect(() => {
    if (!selectedIncomeMonth) {
      setIncomeDrilldownCategories([]);
      setIncomeDrilldownError(null);
      return;
    }

    let cancelled = false;
    setIncomeDrilldownLoading(true);
    setIncomeDrilldownError(null);

    void api
      .getIncomeDrilldown(selectedIncomeMonth, 5)
      .then((payload) => {
        if (cancelled) return;
        setIncomeDrilldownCategories(payload.categories);
        if (payload.categories.length > 0) {
          setSelectedIncomeDrilldownCategory(payload.categories[0].category);
        } else {
          setSelectedIncomeDrilldownCategory(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setIncomeDrilldownError(err instanceof Error ? err.message : "Failed to load income drilldown data");
      })
      .finally(() => {
        if (cancelled) return;
        setIncomeDrilldownLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [api, selectedIncomeMonth]);

  const load = useCallback(
    async (background = false) => {
      setError(null);
      if (!background) {
        setLoading(true);
      }

      try {
        const monthParams = {
          from: fromMonth ?? undefined,
          to: toMonth ?? undefined,
        };
        const fromDate = fromMonth ? monthStartDate(fromMonth) : undefined;
        const toDate = toMonth ? monthEndDate(toMonth) : undefined;

        const [
          netWorthPoints,
          spendingPoints,
          incomePoints,
          cashflowPoints,
          forecastSettingsPayload,
          forecastProjectionPayload,
          forecastComparePayload,
        ] = await Promise.all([
          api.getNetWorth({ from: fromDate, to: toDate }),
          api.getSpending(monthParams),
          api.getIncome(monthParams),
          api.getMonthlyCashflow(monthParams),
          api.getForecastV2Settings(),
          api.getForecastV2Projection({ scenario: forecastV2Scenario }),
          api.getForecastV2Compare(),
        ]);

        setNetWorth(netWorthPoints);
        setSpending(spendingPoints);
        setIncome(incomePoints);
        setCashflow(cashflowPoints);
        setForecastV2Settings(forecastSettingsPayload);
        if (!forecastV2Dirty) {
          setForecastV2Draft(forecastSettingsPayload);
        }
        setForecastV2Projection(forecastProjectionPayload);
        setActiveProjectionMonth(forecastProjectionPayload.points[0]?.month ?? null);
        setHoveredProjectionMonth(null);
        setForecastV2Compare(forecastComparePayload);
        setLastUpdated(new Date());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load dashboard data");
      } finally {
        if (!background) {
          setLoading(false);
        }
      }
    },
    [api, forecastV2Dirty, forecastV2Scenario, fromMonth, toMonth]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => {
      void load(true);
    }, refreshMs);
    return () => {
      clearInterval(id);
    };
  }, [load, refreshMs]);

  useEffect(() => {
    const webDocument = (
      globalThis as {
        document?: {
          visibilityState?: string;
          addEventListener?: (type: string, callback: () => void) => void;
          removeEventListener?: (type: string, callback: () => void) => void;
        };
      }
    ).document;
    const addListener = webDocument?.addEventListener;
    const removeListener = webDocument?.removeEventListener;
    if (!webDocument || typeof addListener !== "function" || typeof removeListener !== "function") {
      return undefined;
    }
    const doc = webDocument;

    function onVisibilityChange() {
      if (doc.visibilityState === "visible") {
        void load(true);
      }
    }

    addListener("visibilitychange", onVisibilityChange);
    return () => {
      removeListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state === "active") {
        void load(true);
      }
    });
    return () => {
      sub.remove();
    };
  }, [load]);

  useEffect(() => {
    if (!forecastV2Settings) return;
    let cancelled = false;
    void api
      .getForecastV2Projection({
        scenario: forecastV2Scenario,
        months: forecastV2Settings.default_horizon_months,
      })
      .then((projection) => {
        if (cancelled) return;
        setForecastV2Projection(projection);
        setActiveProjectionMonth(projection.points[0]?.month ?? null);
        setHoveredProjectionMonth(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to refresh forecast projection");
      });
    return () => {
      cancelled = true;
    };
  }, [api, forecastV2Scenario, forecastV2Settings?.default_horizon_months]);

  const latestNetWorth = useMemo(() => {
    if (netWorth.length === 0) return 0;
    return netWorth[netWorth.length - 1].net_worth_cad;
  }, [netWorth]);

  const avgMonthlyExpense = useMemo(
    () => average(completedCashflow.map((point) => point.expenses_cad)),
    [completedCashflow]
  );
  const avgMonthlyIncome = useMemo(
    () => average(completedCashflow.map((point) => point.income_cad)),
    [completedCashflow]
  );
  const avgMonthlyNetSavings = useMemo(
    () => average(completedCashflow.map((point) => point.net_savings_cad)),
    [completedCashflow]
  );
  const nextForecast = useMemo(
    () => (forecastV2Projection && forecastV2Projection.points.length > 0 ? forecastV2Projection.points[0] : null),
    [forecastV2Projection]
  );

  const spendingHoverSummary = useMemo(
    () => summaryTextForHoveredMonth(hoveredSpendingMonth, spendingCategoriesByMonth, formatCad),
    [formatCad, hoveredSpendingMonth, spendingCategoriesByMonth]
  );

  const incomeHoverSummary = useMemo(
    () => summaryTextForHoveredMonth(hoveredIncomeMonth, incomeCategoriesByMonth, formatCad),
    [formatCad, hoveredIncomeMonth, incomeCategoriesByMonth]
  );

  const selectedSpendingDrilldown = useMemo(() => {
    if (!selectedSpendingDrilldownCategory) {
      return spendingDrilldownCategories[0] ?? null;
    }
    return (
      spendingDrilldownCategories.find((category) => category.category === selectedSpendingDrilldownCategory) ?? null
    );
  }, [selectedSpendingDrilldownCategory, spendingDrilldownCategories]);

  const selectedIncomeDrilldown = useMemo(() => {
    if (!selectedIncomeDrilldownCategory) {
      return incomeDrilldownCategories[0] ?? null;
    }
    return incomeDrilldownCategories.find((category) => category.category === selectedIncomeDrilldownCategory) ?? null;
  }, [incomeDrilldownCategories, selectedIncomeDrilldownCategory]);

  const hoveredSpendingDrilldown = useMemo(() => {
    if (!hoveredSpendingDrilldownCategory) return null;
    return (
      spendingDrilldownCategories.find((category) => category.category === hoveredSpendingDrilldownCategory) ?? null
    );
  }, [hoveredSpendingDrilldownCategory, spendingDrilldownCategories]);

  const hoveredIncomeDrilldown = useMemo(() => {
    if (!hoveredIncomeDrilldownCategory) return null;
    return incomeDrilldownCategories.find((category) => category.category === hoveredIncomeDrilldownCategory) ?? null;
  }, [hoveredIncomeDrilldownCategory, incomeDrilldownCategories]);

  const hoveredSpendingDrilldownSummary = useMemo(() => {
    if (!hoveredSpendingDrilldown) {
      return null;
    }
    const top = hoveredSpendingDrilldown.transactions.slice(0, 3);
    if (top.length === 0) {
      return `${hoveredSpendingDrilldown.category}: no transactions`;
    }
    const details = top
      .map((txn) => `${transactionSummary(txn.payee, txn.narration)} ${formatCad.format(txn.amount_cad)}`)
      .join(" | ");
    return `${hoveredSpendingDrilldown.category}: ${details}`;
  }, [formatCad, hoveredSpendingDrilldown]);

  const hoveredIncomeDrilldownSummary = useMemo(() => {
    if (!hoveredIncomeDrilldown) {
      return null;
    }
    const top = hoveredIncomeDrilldown.transactions.slice(0, 3);
    if (top.length === 0) {
      return `${hoveredIncomeDrilldown.category}: no transactions`;
    }
    const details = top
      .map((txn) => `${transactionSummary(txn.payee, txn.narration)} ${formatCad.format(txn.amount_cad)}`)
      .join(" | ");
    return `${hoveredIncomeDrilldown.category}: ${details}`;
  }, [formatCad, hoveredIncomeDrilldown]);

  const spendingDrilldownPiePoints = useMemo(
    () => spendingDrilldownCategories.map((category) => ({ x: category.category, y: category.amount_cad })),
    [spendingDrilldownCategories]
  );

  const incomeDrilldownPiePoints = useMemo(
    () => incomeDrilldownCategories.map((category) => ({ x: category.category, y: category.amount_cad })),
    [incomeDrilldownCategories]
  );

  const forecastProjectionPoints = useMemo<ForecastV2ProjectionPoint[]>(
    () => forecastV2Projection?.points ?? [],
    [forecastV2Projection]
  );

  const forecastEndingCashSeries = useMemo(
    () => forecastProjectionPoints.map((point) => ({ x: point.month, y: point.ending_cash_cad })),
    [forecastProjectionPoints]
  );

  const forecastLowerBandSeries = useMemo(
    () => forecastProjectionPoints.map((point) => ({ x: point.month, y: point.lower_ending_cash_cad })),
    [forecastProjectionPoints]
  );

  const forecastUpperBandSeries = useMemo(
    () => forecastProjectionPoints.map((point) => ({ x: point.month, y: point.upper_ending_cash_cad })),
    [forecastProjectionPoints]
  );

  const forecastProjectionByMonth = useMemo(() => {
    const index = new Map<string, ForecastV2ProjectionPoint>();
    for (const point of forecastProjectionPoints) {
      index.set(point.month, point);
    }
    return index;
  }, [forecastProjectionPoints]);

  useEffect(() => {
    if (forecastProjectionPoints.length === 0) {
      setActiveProjectionMonth(null);
      setHoveredProjectionMonth(null);
      return;
    }
    const exists = activeProjectionMonth
      ? forecastProjectionPoints.some((point) => point.month === activeProjectionMonth)
      : false;
    if (!exists) {
      setActiveProjectionMonth(forecastProjectionPoints[0].month);
    }
  }, [activeProjectionMonth, forecastProjectionPoints]);

  const selectedScenarioSummary = useMemo(() => {
    if (!forecastV2Compare) return null;
    return forecastV2Compare.scenarios.find((item) => item.scenario_key === forecastV2Scenario) ?? null;
  }, [forecastV2Compare, forecastV2Scenario]);

  const netSavingsSeries = useMemo(
    () => cashflow.map((point) => ({ x: point.month, y: point.net_savings_cad })),
    [cashflow]
  );

  const savingsRateSeries = useMemo(
    () => cashflow.filter((point) => point.savings_rate !== null).map((point) => ({ x: point.month, y: (point.savings_rate ?? 0) * 100 })),
    [cashflow]
  );

  const forecastNextExpenses = useMemo(
    () => (forecastProjectionPoints.length > 0 ? forecastProjectionPoints[0].expenses_cad : null),
    [forecastProjectionPoints]
  );
  const forecastHorizonEndingCash = useMemo(
    () =>
      forecastProjectionPoints.length > 0
        ? forecastProjectionPoints[forecastProjectionPoints.length - 1].ending_cash_cad
        : null,
    [forecastProjectionPoints]
  );

  const forecastRunwayMonth = useMemo(() => forecastV2Projection?.runway_month ?? null, [forecastV2Projection]);

  const forecastBacktest = useMemo(() => forecastV2Projection?.backtest_metrics ?? null, [forecastV2Projection]);
  const forecastModelInputs = useMemo(() => {
    if (!forecastV2Settings) {
      return null;
    }
    const lookback = forecastV2Settings.calibration_lookback_months;
    const threshold = formatCad.format(forecastV2Settings.calibration_min_activity_cad);
    const used = forecastV2Projection?.training_months_used;
    const dropped = forecastV2Projection?.training_months_dropped_low_activity;
    const startMonth = forecastV2Projection?.training_window_start_month;
    const endMonth = forecastV2Projection?.training_window_end_month;
    if (typeof used === "number" && typeof dropped === "number" && startMonth && endMonth) {
      return `Model inputs: last ${lookback} completed months; months below ${threshold} income and expense are excluded. Using ${used} months (${startMonth} to ${endMonth}), dropped ${dropped} low-activity months.`;
    }
    return `Model inputs: last ${lookback} completed months; months below ${threshold} income and expense are excluded.`;
  }, [forecastV2Projection, forecastV2Settings, formatCad]);

  const activeProjection = useMemo(() => {
    if (forecastProjectionPoints.length === 0) {
      return null;
    }
    if (hoveredProjectionMonth) {
      const hovered = forecastProjectionByMonth.get(hoveredProjectionMonth);
      if (hovered) {
        return hovered;
      }
    }
    if (activeProjectionMonth) {
      const selected = forecastProjectionByMonth.get(activeProjectionMonth);
      if (selected) {
        return selected;
      }
    }
    return forecastProjectionPoints[0];
  }, [activeProjectionMonth, forecastProjectionByMonth, forecastProjectionPoints, hoveredProjectionMonth]);

  const activeProjectionSavingsGross = useMemo(
    () => (activeProjection ? activeProjection.income_cad - activeProjection.expenses_cad : null),
    [activeProjection]
  );
  const activeProjectionExpenseRate = useMemo(() => {
    if (!activeProjection || activeProjection.income_cad <= 0) {
      return null;
    }
    return activeProjection.expenses_cad / activeProjection.income_cad;
  }, [activeProjection]);
  const activeProjectionSavingsRate = useMemo(() => {
    if (!activeProjection || activeProjection.income_cad <= 0 || activeProjectionSavingsGross === null) {
      return null;
    }
    return activeProjectionSavingsGross / activeProjection.income_cad;
  }, [activeProjection, activeProjectionSavingsGross]);

  function setDraftNumericField(
    key:
      | "default_horizon_months"
      | "starting_cash_fixed_cad"
      | "income_growth_annual_pct"
      | "expense_growth_annual_pct"
      | "monthly_investing_cad"
      | "calibration_lookback_months"
      | "calibration_min_activity_cad",
    value: string
  ) {
    setForecastV2Dirty(true);
    const parsed = parseNumberInput(value);
    let nextValue = parsed;
    if (key === "default_horizon_months" || key === "calibration_lookback_months") {
      nextValue = Math.max(1, Math.min(24, Math.round(parsed)));
    }
    if (key === "calibration_min_activity_cad") {
      nextValue = Math.max(0, parsed);
    }
    setForecastV2Draft((current) => ({
      ...current,
      [key]: nextValue,
    }));
  }

  function setDraftScenarioValue(
    scenarioKey: ForecastScenarioKey,
    field: "income_multiplier" | "expense_multiplier" | "investing_multiplier",
    value: string
  ) {
    const parsed = parseNumberInput(value);
    const safeValue = parsed > 0 ? parsed : 0.01;
    setForecastV2Dirty(true);
    setForecastV2Draft((current) => ({
      ...current,
      scenarios: current.scenarios.map((scenario) =>
        scenario.scenario_key === scenarioKey
          ? {
              ...scenario,
              [field]: safeValue,
            }
          : scenario
      ),
    }));
  }

  function addForecastEvent() {
    const month = forecastProjectionPoints[0]?.month ?? monthKeyFromDate(new Date());
    setForecastV2Dirty(true);
    setForecastV2Draft((current) => ({
      ...current,
      events: [
        ...current.events,
        {
          month,
          event_type: "expense",
          amount_cad: 0,
          label: "New one-time event",
          is_enabled: true,
        },
      ],
    }));
  }

  function updateForecastEvent(
    index: number,
    updates: Partial<{
      month: string;
      event_type: "income" | "expense" | "investing";
      amount_cad: number;
      label: string;
      is_enabled: boolean;
    }>
  ) {
    setForecastV2Dirty(true);
    setForecastV2Draft((current) => ({
      ...current,
      events: current.events.map((event, eventIndex) =>
        eventIndex === index
          ? {
              ...event,
              ...updates,
            }
          : event
      ),
    }));
  }

  function removeForecastEvent(index: number) {
    setForecastV2Dirty(true);
    setForecastV2Draft((current) => ({
      ...current,
      events: current.events.filter((_, eventIndex) => eventIndex !== index),
    }));
  }

  async function saveForecastSettings() {
    setForecastV2Saving(true);
    setError(null);
    try {
      const savedSettings = await api.putForecastV2Settings(forecastV2Draft);
      const [projection, compare] = await Promise.all([
        api.getForecastV2Projection({
          scenario: forecastV2Scenario,
          months: savedSettings.default_horizon_months,
        }),
        api.getForecastV2Compare({ months: savedSettings.default_horizon_months }),
      ]);
      setForecastV2Settings(savedSettings);
      setForecastV2Draft(savedSettings);
      setForecastV2Projection(projection);
      setActiveProjectionMonth(projection.points[0]?.month ?? null);
      setHoveredProjectionMonth(null);
      setForecastV2Compare(compare);
      setForecastV2Dirty(false);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save forecast settings");
    } finally {
      setForecastV2Saving(false);
    }
  }

  function renderTransactionList(
    rows: Array<{ posting_date: string; payee: string; narration: string; amount_cad: number }>
  ) {
    if (rows.length === 0) {
      return <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>No transactions available.</Text>;
    }

    return rows.map((txn, index) => (
      <View
        key={`${txn.posting_date}-${index}`}
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
        }}
      >
        <Text style={{ color: theme.colors.textSecondary, flex: 1 }}>
          {txn.posting_date} - {transactionSummary(txn.payee, txn.narration)}
        </Text>
        <Text
          style={{
            color: theme.colors.textPrimary,
            fontWeight: "600",
            fontFamily: theme.typography.familyMono,
          }}
        >
          {formatCad.format(txn.amount_cad)}
        </Text>
      </View>
    ));
  }

  function renderOverviewTab() {
    const isWide = window.width >= 900;
    const cardWidth = isWide ? "49%" : "100%";
    const kpis = [
      { label: "Latest Net Worth", value: formatCad.format(latestNetWorth) },
      { label: "Avg Monthly Expenses", value: formatCad.format(avgMonthlyExpense) },
      { label: "Avg Monthly Income", value: formatCad.format(avgMonthlyIncome) },
      { label: "Avg Monthly Net Savings", value: formatCad.format(avgMonthlyNetSavings) },
      {
        label: "Next Forecast",
        value: nextForecast ? `${nextForecast.month}: ${formatCad.format(nextForecast.expenses_cad)}` : "Unavailable",
      },
    ];

    return (
      <View style={{ gap: 16 }}>
        <Card theme={theme} raised style={{ gap: theme.spacing.md }}>
          <SectionHeader
            theme={theme}
            title="Overview Snapshot"
            subtitle="Completed-month averages with forecast context."
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm }}>
            {kpis.map((kpi) => (
              <View key={kpi.label} style={{ width: cardWidth }}>
                <KpiPill theme={theme} label={kpi.label} value={kpi.value} />
              </View>
            ))}
          </View>
        </Card>
      </View>
    );
  }

  function renderIncomeTab() {
    return (
      <View style={{ gap: 16 }}>
        <Card theme={theme} raised>
          <SectionHeader
            theme={theme}
            title="Monthly Income"
            subtitle="Click a bar to drill into categories. Hover to preview top contributors."
          />
          <BarSeries
            points={incomeByMonth}
            color={theme.semantic.income}
            theme={theme}
            selectedX={selectedIncomeMonth}
            valueFormatter={(point) => `${point.x}: ${formatCad.format(point.y)}`}
            onSelectPoint={(point) => {
              setSelectedIncomeMonth(point.x);
            }}
            onHoverPoint={(point) => {
              setHoveredIncomeMonth(point?.x ?? null);
            }}
          />
          {incomeHoverSummary ? (
            <Text
              style={{
                marginTop: theme.spacing.sm,
                color: theme.colors.textSecondary,
                fontFamily: theme.typography.familyBody,
              }}
            >
              Hover summary: {incomeHoverSummary}
            </Text>
          ) : null}
          <Text
            style={{
              marginTop: theme.spacing.sm,
              color: theme.colors.textMuted,
              fontFamily: theme.typography.familyBody,
            }}
          >
            Months: {incomeByMonth.length}
          </Text>
        </Card>

        <Card theme={theme} raised>
          <SectionHeader
            theme={theme}
            title={`Income Drilldown Pie (${selectedIncomeMonth ?? "N/A"})`}
            subtitle="Hover a slice to preview top 3 transactions. Click a slice for transaction details."
          />

          {incomeDrilldownLoading ? (
            <ActivityIndicator />
          ) : incomeDrilldownError ? (
            <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody }}>
              Drilldown error: {incomeDrilldownError}
            </Text>
          ) : incomeDrilldownCategories.length === 0 ? (
            <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
              No drilldown categories for this month.
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              <PieSeries
                points={incomeDrilldownPiePoints}
                theme={theme}
                selectedX={selectedIncomeDrilldown?.category ?? null}
                valueFormatter={(point) => `${point.x}: ${formatCad.format(point.y)}`}
                onSelectPoint={(point) => {
                  setSelectedIncomeDrilldownCategory(point.x);
                }}
                onHoverPoint={(point) => {
                  setHoveredIncomeDrilldownCategory(point?.x ?? null);
                }}
              />
              {hoveredIncomeDrilldownSummary ? (
                <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
                  Hover top 3: {hoveredIncomeDrilldownSummary}
                </Text>
              ) : null}
              {selectedIncomeDrilldown ? (
                <View style={{ marginTop: 4, gap: 6 }}>
                  <Text
                    style={{
                      color: theme.colors.textPrimary,
                      fontFamily: theme.typography.familyHeading,
                      fontWeight: "600",
                    }}
                  >
                    Selected: {selectedIncomeDrilldown.category} ({formatCad.format(selectedIncomeDrilldown.amount_cad)})
                  </Text>
                  {renderTransactionList(selectedIncomeDrilldown.transactions)}
                </View>
              ) : null}
            </View>
          )}
        </Card>
      </View>
    );
  }

  function renderExpensesTab() {
    return (
      <View style={{ gap: 16 }}>
        <Card theme={theme} raised>
          <SectionHeader
            theme={theme}
            title="Monthly Spending"
            subtitle="Click a bar to drill into categories. Hover to preview top contributors."
          />
          <BarSeries
            points={spendingByMonth}
            color={theme.semantic.expenses}
            theme={theme}
            selectedX={selectedSpendingMonth}
            valueFormatter={(point) => `${point.x}: ${formatCad.format(point.y)}`}
            onSelectPoint={(point) => {
              setSelectedSpendingMonth(point.x);
            }}
            onHoverPoint={(point) => {
              setHoveredSpendingMonth(point?.x ?? null);
            }}
          />
          {spendingHoverSummary ? (
            <Text
              style={{
                marginTop: theme.spacing.sm,
                color: theme.colors.textSecondary,
                fontFamily: theme.typography.familyBody,
              }}
            >
              Hover summary: {spendingHoverSummary}
            </Text>
          ) : null}
          <Text
            style={{
              marginTop: theme.spacing.sm,
              color: theme.colors.textMuted,
              fontFamily: theme.typography.familyBody,
            }}
          >
            Months: {spendingByMonth.length}
          </Text>
        </Card>

        <Card theme={theme} raised>
          <SectionHeader
            theme={theme}
            title="Expense Category Trends"
            subtitle="Monthly CAD trend by category. Toggle categories below."
          />
          <MultiLineSeries
            series={visibleExpenseTrendSeries}
            theme={theme}
            emptyText={expenseTrendSeries.length === 0 ? "No category trend data in this range." : "No categories selected"}
            onHoverMonth={setHoveredExpenseTrendMonth}
            valueFormatter={(value) => formatCad.format(value)}
          />
          {expenseTrendHoverSummary ? (
            <Text style={{ marginTop: theme.spacing.sm, color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
              Hover summary: {expenseTrendHoverSummary}
            </Text>
          ) : null}

          <View style={{ marginTop: theme.spacing.sm, flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm }}>
            <Pressable
              onPress={() => {
                setVisibleExpenseTrendCategories(defaultVisibleExpenseTrendCategories);
              }}
              style={{
                borderRadius: theme.radius.md,
                paddingVertical: theme.spacing.sm,
                paddingHorizontal: theme.spacing.md,
                backgroundColor: theme.colors.chipIdleBg,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.chipIdleText, fontFamily: theme.typography.familyBody }}>Show top 6</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setVisibleExpenseTrendCategories(expenseTrendSeries.map((series) => series.id));
              }}
              style={{
                borderRadius: theme.radius.md,
                paddingVertical: theme.spacing.sm,
                paddingHorizontal: theme.spacing.md,
                backgroundColor: theme.colors.chipIdleBg,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.chipIdleText, fontFamily: theme.typography.familyBody }}>Show all</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setVisibleExpenseTrendCategories([]);
              }}
              style={{
                borderRadius: theme.radius.md,
                paddingVertical: theme.spacing.sm,
                paddingHorizontal: theme.spacing.md,
                backgroundColor: theme.colors.chipIdleBg,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.chipIdleText, fontFamily: theme.typography.familyBody }}>Hide all</Text>
            </Pressable>
          </View>

          {expenseTrendSeries.length > 0 ? (
            <View style={{ marginTop: theme.spacing.sm, flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm }}>
              {expenseTrendSeries.map((series) => {
                const active = visibleExpenseTrendCategorySet.has(series.id);
                return (
                  <Pressable
                    key={`expense-trend-chip-${series.id}`}
                    onPress={() => {
                      setVisibleExpenseTrendCategories((current) => {
                        if (current.includes(series.id)) {
                          return current.filter((category) => category !== series.id);
                        }
                        return [...current, series.id];
                      });
                    }}
                    style={{
                      borderRadius: theme.radius.md,
                      paddingVertical: theme.spacing.sm,
                      paddingHorizontal: theme.spacing.md,
                      borderWidth: 1,
                      borderColor: active ? series.color : theme.colors.border,
                      backgroundColor: active ? `${series.color}33` : theme.colors.chipIdleBg,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? theme.colors.textPrimary : theme.colors.chipIdleText,
                        fontFamily: theme.typography.familyBody,
                      }}
                    >
                      {series.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </Card>

        <Card theme={theme} raised>
          <SectionHeader
            theme={theme}
            title={`Spending Drilldown Pie (${selectedSpendingMonth ?? "N/A"})`}
            subtitle="Hover a slice to preview top 3 transactions. Click a slice for transaction details."
          />

          {spendingDrilldownLoading ? (
            <ActivityIndicator />
          ) : spendingDrilldownError ? (
            <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody }}>
              Drilldown error: {spendingDrilldownError}
            </Text>
          ) : spendingDrilldownCategories.length === 0 ? (
            <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
              No drilldown categories for this month.
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              <PieSeries
                points={spendingDrilldownPiePoints}
                theme={theme}
                selectedX={selectedSpendingDrilldown?.category ?? null}
                valueFormatter={(point) => `${point.x}: ${formatCad.format(point.y)}`}
                onSelectPoint={(point) => {
                  setSelectedSpendingDrilldownCategory(point.x);
                }}
                onHoverPoint={(point) => {
                  setHoveredSpendingDrilldownCategory(point?.x ?? null);
                }}
              />
              {hoveredSpendingDrilldownSummary ? (
                <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
                  Hover top 3: {hoveredSpendingDrilldownSummary}
                </Text>
              ) : null}
              {selectedSpendingDrilldown ? (
                <View style={{ marginTop: 4, gap: 6 }}>
                  <Text
                    style={{
                      color: theme.colors.textPrimary,
                      fontFamily: theme.typography.familyHeading,
                      fontWeight: "600",
                    }}
                  >
                    Selected: {selectedSpendingDrilldown.category} ({formatCad.format(selectedSpendingDrilldown.amount_cad)})
                  </Text>
                  {renderTransactionList(selectedSpendingDrilldown.transactions)}
                </View>
              ) : null}
            </View>
          )}
        </Card>
      </View>
    );
  }

  function renderSavingsTab() {
    return (
      <View style={{ gap: 16 }}>
        <Card theme={theme} raised>
          <SectionHeader theme={theme} title="Net Savings by Month" />
          <LineSeries
            points={netSavingsSeries}
            color={theme.semantic.savings}
            fillColor={`${theme.semantic.savings}2b`}
            theme={theme}
            valueFormatter={(point) => `${point.x}: ${formatCad.format(point.y)}`}
          />
          <Text style={{ marginTop: 8, color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
            Net savings = income - expenses (paired reimbursements excluded).
          </Text>
        </Card>

        <Card theme={theme} raised>
          <SectionHeader theme={theme} title="Savings Rate by Month" />
          <LineSeries
            points={savingsRateSeries}
            color={theme.semantic.income}
            fillColor={`${theme.semantic.income}2b`}
            theme={theme}
            valueFormatter={(point) => `${point.x}: ${point.y.toFixed(1)}%`}
          />
          <Text style={{ marginTop: 8, color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
            Savings rate = net / income when income {" > "} 0; otherwise N/A.
          </Text>

          <View style={{ marginTop: 8, gap: 4 }}>
            {cashflow.map((point) => (
              <Text
                key={`cashflow-${point.month}`}
                style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody }}
              >
                {point.month}: income {formatCad.format(point.income_cad)} | expenses {formatCad.format(point.expenses_cad)} |
                net {formatCad.format(point.net_savings_cad)} | rate{" "}
                {point.savings_rate === null ? "N/A" : formatPercent.format(point.savings_rate)}
              </Text>
            ))}
          </View>
        </Card>
      </View>
    );
  }

  function renderForecastingTab() {
    const labelStyle = {
      color: theme.colors.textSecondary,
      fontFamily: theme.typography.familyBody,
      fontSize: theme.typography.bodySize,
    } as const;
    const valueStyle = {
      color: theme.colors.textPrimary,
      fontFamily: theme.typography.familyMono,
      fontSize: theme.typography.bodySize,
    } as const;
    const inputStyle = {
      borderWidth: 1,
      borderColor: theme.colors.border,
      borderRadius: theme.radius.md,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      color: theme.colors.textPrimary,
      fontFamily: theme.typography.familyBody,
      backgroundColor: theme.colors.surfaceElevated,
    } as const;

    if (!forecastV2Settings) {
      return (
        <Card theme={theme}>
          <Text style={labelStyle}>Forecast settings are loading.</Text>
        </Card>
      );
    }

    function renderForecastSummary() {
      const scenarioOptions = [
        { key: "base" as const, label: "Base" },
        { key: "conservative" as const, label: "Conservative" },
        { key: "optimistic" as const, label: "Optimistic" },
      ];
      return (
        <Card theme={theme} raised style={{ gap: theme.spacing.md }}>
          <SectionHeader theme={theme} title="Scenario" subtitle="Choose a planning posture, then review key outcomes." />
          <SegmentedControl
            theme={theme}
            value={forecastV2Scenario}
            onChange={setForecastV2Scenario}
            options={scenarioOptions}
          />

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm }}>
            <View style={{ minWidth: 180, flex: 1 }}>
              <KpiPill
                theme={theme}
                label="Next Month Expense"
                value={forecastNextExpenses === null ? "N/A" : formatCad.format(forecastNextExpenses)}
              />
            </View>
            <View style={{ minWidth: 180, flex: 1 }}>
              <KpiPill theme={theme} label="Runway Month" value={forecastRunwayMonth ?? "None in horizon"} />
            </View>
            <View style={{ minWidth: 180, flex: 1 }}>
              <KpiPill
                theme={theme}
                label="Horizon Ending Cash"
                value={forecastHorizonEndingCash === null ? "N/A" : formatCad.format(forecastHorizonEndingCash)}
              />
            </View>
          </View>

          <Text style={labelStyle}>
            Breakdown uses selected month projection; advanced diagnostics are available below.
          </Text>
          {forecastModelInputs ? <Text style={labelStyle}>{forecastModelInputs}</Text> : null}
        </Card>
      );
    }

    function renderProjectionChart() {
      return (
        <Card theme={theme} raised style={{ gap: theme.spacing.sm }}>
          <SectionHeader
            theme={theme}
            title={`Cash Projection (${forecastV2Projection?.months ?? forecastV2Draft.default_horizon_months} months)`}
            subtitle="Hover or tap a month to inspect the breakdown."
          />
          <LineSeries
            points={forecastEndingCashSeries}
            color={theme.semantic.forecasting}
            fillColor={`${theme.semantic.forecasting}29`}
            theme={theme}
            valueFormatter={(point) => {
              const row = forecastProjectionByMonth.get(point.x);
              if (!row) return `${point.x}: ${formatCad.format(point.y)}`;
              return `${point.x}: ending ${formatCad.format(row.ending_cash_cad)}`;
            }}
            onHoverPoint={(point) => {
              setHoveredProjectionMonth(point?.x ?? null);
              if (point) {
                setActiveProjectionMonth(point.x);
              }
            }}
            onSelectPoint={(point) => {
              setActiveProjectionMonth(point.x);
            }}
          />
        </Card>
      );
    }

    function renderProjectionBreakdown() {
      if (!activeProjection || activeProjectionSavingsGross === null) {
        return (
          <Card theme={theme} raised>
            <Text style={labelStyle}>Projection unavailable.</Text>
          </Card>
        );
      }

      return (
        <Card theme={theme} raised style={{ gap: theme.spacing.sm }}>
          <SectionHeader theme={theme} title={`Breakdown for ${activeProjection.month}`} />
          <View style={{ gap: theme.spacing.xs }}>
            <Text style={labelStyle}>
              Income: <Text style={valueStyle}>{formatCad.format(activeProjection.income_cad)}</Text>
            </Text>
            <Text style={labelStyle}>
              Expense: <Text style={valueStyle}>{formatCad.format(activeProjection.expenses_cad)}</Text>
            </Text>
            <Text style={labelStyle}>
              Savings: <Text style={valueStyle}>{formatCad.format(activeProjectionSavingsGross)}</Text>
            </Text>
            <Text style={labelStyle}>
              Investing transfer: <Text style={valueStyle}>{formatCad.format(activeProjection.investing_cad)}</Text>
            </Text>
            <Text style={labelStyle}>
              Net after investing: <Text style={valueStyle}>{formatCad.format(activeProjection.net_cad)}</Text>
            </Text>
            <Text style={labelStyle}>
              Ending cash: <Text style={valueStyle}>{formatCad.format(activeProjection.ending_cash_cad)}</Text>
            </Text>
          </View>
          <Text style={labelStyle}>
            Expense rate: {activeProjectionExpenseRate === null ? "N/A" : formatPercent.format(activeProjectionExpenseRate)}{" "}
            | Savings rate: {activeProjectionSavingsRate === null ? "N/A" : formatPercent.format(activeProjectionSavingsRate)}
          </Text>
        </Card>
      );
    }

    function renderAdvancedControlsAccordion() {
      const startingCashModeOptions = [
        { key: "fixed" as const, label: "Fixed" },
        { key: "from_accounts" as const, label: "From Accounts" },
      ];
      return (
        <Card theme={theme} style={{ gap: theme.spacing.md }}>
          <Pressable
            onPress={() => {
              setAdvancedControlsOpen((current) => !current);
            }}
            style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
          >
            <Text
              style={{
                color: theme.colors.textPrimary,
                fontFamily: theme.typography.familyHeading,
                fontSize: theme.typography.headingSize,
              }}
            >
              Advanced Controls
            </Text>
            <Text style={labelStyle}>{advancedControlsOpen ? "Hide" : "Show"}</Text>
          </Pressable>

          {!advancedControlsOpen ? null : (
            <>
              <View style={{ gap: theme.spacing.sm }}>
                <SectionHeader theme={theme} title="Settings" />
                <View style={{ flexDirection: "row", gap: theme.spacing.sm, flexWrap: "wrap" }}>
                  <View style={{ minWidth: 180, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Horizon (months)</Text>
                    <TextInput
                      value={String(forecastV2Draft.default_horizon_months)}
                      onChangeText={(value) => {
                        setDraftNumericField("default_horizon_months", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                  <View style={{ minWidth: 180, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Calibration lookback (months)</Text>
                    <TextInput
                      value={String(forecastV2Draft.calibration_lookback_months)}
                      onChangeText={(value) => {
                        setDraftNumericField("calibration_lookback_months", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                  <View style={{ minWidth: 220, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Low-activity threshold (CAD)</Text>
                    <TextInput
                      value={String(forecastV2Draft.calibration_min_activity_cad)}
                      onChangeText={(value) => {
                        setDraftNumericField("calibration_min_activity_cad", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>

                  <View style={{ minWidth: 220, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Starting cash mode</Text>
                    <SegmentedControl
                      theme={theme}
                      value={forecastV2Draft.starting_cash_mode}
                      options={startingCashModeOptions}
                      onChange={(value) => {
                        setForecastV2Dirty(true);
                        setForecastV2Draft((current) => ({ ...current, starting_cash_mode: value }));
                      }}
                    />
                  </View>
                </View>

                <View style={{ flexDirection: "row", gap: theme.spacing.sm, flexWrap: "wrap" }}>
                  <View style={{ minWidth: 200, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Starting cash fixed (CAD)</Text>
                    <TextInput
                      value={String(forecastV2Draft.starting_cash_fixed_cad)}
                      onChangeText={(value) => {
                        setDraftNumericField("starting_cash_fixed_cad", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                  <View style={{ minWidth: 320, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Starting cash account regex</Text>
                    <TextInput
                      value={forecastV2Draft.starting_cash_account_regex}
                      onChangeText={(value) => {
                        setForecastV2Dirty(true);
                        setForecastV2Draft((current) => ({ ...current, starting_cash_account_regex: value }));
                      }}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={inputStyle}
                    />
                  </View>
                </View>

                <View style={{ flexDirection: "row", gap: theme.spacing.sm, flexWrap: "wrap" }}>
                  <View style={{ minWidth: 200, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Income growth annual %</Text>
                    <TextInput
                      value={String(forecastV2Draft.income_growth_annual_pct)}
                      onChangeText={(value) => {
                        setDraftNumericField("income_growth_annual_pct", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                  <View style={{ minWidth: 200, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Expense growth annual %</Text>
                    <TextInput
                      value={String(forecastV2Draft.expense_growth_annual_pct)}
                      onChangeText={(value) => {
                        setDraftNumericField("expense_growth_annual_pct", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                  <View style={{ minWidth: 200, flex: 1, gap: theme.spacing.xs }}>
                    <Text style={labelStyle}>Monthly investing (CAD)</Text>
                    <TextInput
                      value={String(forecastV2Draft.monthly_investing_cad)}
                      onChangeText={(value) => {
                        setDraftNumericField("monthly_investing_cad", value);
                      }}
                      keyboardType="numeric"
                      style={inputStyle}
                    />
                  </View>
                </View>

                <Text
                  style={{
                    marginTop: theme.spacing.xs,
                    color: theme.colors.textPrimary,
                    fontFamily: theme.typography.familyHeading,
                    fontSize: theme.typography.headingSize,
                  }}
                >
                  Scenario multipliers
                </Text>
                {(["base", "conservative", "optimistic"] as const).map((scenarioKey) => {
                  const scenario = forecastV2Draft.scenarios.find((item) => item.scenario_key === scenarioKey);
                  if (!scenario) return null;
                  return (
                    <View
                      key={`scenario-${scenarioKey}`}
                      style={{
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radius.md,
                        padding: theme.spacing.md,
                        gap: theme.spacing.sm,
                        backgroundColor: theme.colors.backgroundAccent,
                      }}
                    >
                      <Text style={{ ...valueStyle, textTransform: "capitalize" }}>{scenarioKey}</Text>
                      <View style={{ flexDirection: "row", gap: theme.spacing.sm, flexWrap: "wrap" }}>
                        <View style={{ minWidth: 140, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Income x</Text>
                          <TextInput
                            value={String(scenario.income_multiplier)}
                            onChangeText={(value) => {
                              setDraftScenarioValue(scenarioKey, "income_multiplier", value);
                            }}
                            keyboardType="numeric"
                            style={inputStyle}
                          />
                        </View>
                        <View style={{ minWidth: 140, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Expenses x</Text>
                          <TextInput
                            value={String(scenario.expense_multiplier)}
                            onChangeText={(value) => {
                              setDraftScenarioValue(scenarioKey, "expense_multiplier", value);
                            }}
                            keyboardType="numeric"
                            style={inputStyle}
                          />
                        </View>
                        <View style={{ minWidth: 140, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Investing x</Text>
                          <TextInput
                            value={String(scenario.investing_multiplier)}
                            onChangeText={(value) => {
                              setDraftScenarioValue(scenarioKey, "investing_multiplier", value);
                            }}
                            keyboardType="numeric"
                            style={inputStyle}
                          />
                        </View>
                      </View>
                    </View>
                  );
                })}

                <Pressable
                  onPress={() => {
                    void saveForecastSettings();
                  }}
                  disabled={forecastV2Saving || !forecastV2Dirty}
                  style={{
                    marginTop: theme.spacing.xs,
                    backgroundColor:
                      forecastV2Saving || !forecastV2Dirty ? theme.colors.textMuted : theme.colors.accentSecondary,
                    borderRadius: theme.radius.md,
                    paddingVertical: theme.spacing.sm,
                    paddingHorizontal: theme.spacing.md,
                    alignSelf: "flex-start",
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.chipActiveText,
                      fontFamily: theme.typography.familyBody,
                    }}
                  >
                    {forecastV2Saving ? "Saving..." : forecastV2Dirty ? "Save settings" : "Settings saved"}
                  </Text>
                </Pressable>
              </View>

              <View style={{ gap: theme.spacing.sm }}>
                <SectionHeader theme={theme} title="One-time events" />
                {forecastV2Draft.events.length === 0 ? (
                  <Text style={labelStyle}>No one-time events configured.</Text>
                ) : (
                  forecastV2Draft.events.map((event, index) => (
                    <View
                      key={`event-${event.id ?? "new"}-${index}`}
                      style={{
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radius.md,
                        padding: theme.spacing.md,
                        gap: theme.spacing.sm,
                        backgroundColor: theme.colors.backgroundAccent,
                      }}
                    >
                      <View style={{ flexDirection: "row", gap: theme.spacing.sm, flexWrap: "wrap" }}>
                        <View style={{ minWidth: 120, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Month (YYYY-MM)</Text>
                          <TextInput
                            value={event.month}
                            onChangeText={(value) => {
                              updateForecastEvent(index, { month: value });
                            }}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={inputStyle}
                          />
                        </View>
                        <View style={{ minWidth: 160, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Type</Text>
                          <View style={{ flexDirection: "row", gap: theme.spacing.xs, flexWrap: "wrap" }}>
                            {(["income", "expense", "investing"] as const).map((eventType) => {
                              const active = event.event_type === eventType;
                              return (
                                <Pressable
                                  key={`${eventType}-${index}`}
                                  onPress={() => {
                                    updateForecastEvent(index, { event_type: eventType });
                                  }}
                                  style={{
                                    borderRadius: theme.radius.sm,
                                    paddingVertical: theme.spacing.sm - 2,
                                    paddingHorizontal: theme.spacing.md - 2,
                                    backgroundColor: active ? theme.colors.chipActiveBg : theme.colors.chipIdleBg,
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: active ? theme.colors.chipActiveText : theme.colors.chipIdleText,
                                      fontFamily: theme.typography.familyBody,
                                    }}
                                  >
                                    {eventType}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                        <View style={{ minWidth: 140, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Amount (CAD)</Text>
                          <TextInput
                            value={String(event.amount_cad)}
                            onChangeText={(value) => {
                              updateForecastEvent(index, { amount_cad: parseNumberInput(value) });
                            }}
                            keyboardType="numeric"
                            style={inputStyle}
                          />
                        </View>
                      </View>

                      <View style={{ flexDirection: "row", gap: theme.spacing.sm, flexWrap: "wrap" }}>
                        <View style={{ minWidth: 240, flex: 1, gap: theme.spacing.xs }}>
                          <Text style={labelStyle}>Label</Text>
                          <TextInput
                            value={event.label}
                            onChangeText={(value) => {
                              updateForecastEvent(index, { label: value });
                            }}
                            style={inputStyle}
                          />
                        </View>
                        <View style={{ justifyContent: "flex-end", flexDirection: "row", gap: theme.spacing.sm }}>
                          <Pressable
                            onPress={() => {
                              updateForecastEvent(index, { is_enabled: !event.is_enabled });
                            }}
                            style={{
                              borderRadius: theme.radius.md,
                              paddingVertical: theme.spacing.sm,
                              paddingHorizontal: theme.spacing.md,
                              backgroundColor: event.is_enabled ? theme.colors.chipActiveBg : theme.colors.textMuted,
                              alignSelf: "flex-end",
                            }}
                          >
                            <Text style={{ color: theme.colors.chipActiveText, fontFamily: theme.typography.familyBody }}>
                              {event.is_enabled ? "Enabled" : "Disabled"}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              removeForecastEvent(index);
                            }}
                            style={{
                              borderRadius: theme.radius.md,
                              paddingVertical: theme.spacing.sm,
                              paddingHorizontal: theme.spacing.md,
                              backgroundColor: theme.colors.danger,
                              alignSelf: "flex-end",
                            }}
                          >
                            <Text style={{ color: theme.colors.chipActiveText, fontFamily: theme.typography.familyBody }}>
                              Remove
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  ))
                )}
                <Pressable
                  onPress={addForecastEvent}
                  style={{
                    marginTop: theme.spacing.xs,
                    borderRadius: theme.radius.md,
                    paddingVertical: theme.spacing.sm,
                    paddingHorizontal: theme.spacing.md,
                    backgroundColor: theme.colors.chipIdleBg,
                    alignSelf: "flex-start",
                  }}
                >
                  <Text style={{ color: theme.colors.chipIdleText, fontFamily: theme.typography.familyBody }}>Add event</Text>
                </Pressable>
              </View>
            </>
          )}
        </Card>
      );
    }

    function renderAdvancedAnalyticsAccordion() {
      return (
        <Card theme={theme} style={{ gap: theme.spacing.md }}>
          <Pressable
            onPress={() => {
              setAdvancedAnalyticsOpen((current) => !current);
            }}
            style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
          >
            <Text
              style={{
                color: theme.colors.textPrimary,
                fontFamily: theme.typography.familyHeading,
                fontSize: theme.typography.headingSize,
              }}
            >
              Advanced Analytics
            </Text>
            <Text style={labelStyle}>{advancedAnalyticsOpen ? "Hide" : "Show"}</Text>
          </Pressable>

          {!advancedAnalyticsOpen ? null : (
            <>
              <View style={{ gap: theme.spacing.sm }}>
                <SectionHeader theme={theme} title="Confidence band" />
                <LineSeries
                  points={forecastUpperBandSeries}
                  color={theme.colors.textMuted}
                  fillColor={`${theme.colors.textMuted}29`}
                  theme={theme}
                  valueFormatter={(point) => `${point.x}: upper ${formatCad.format(point.y)}`}
                  height={120}
                />
                <LineSeries
                  points={forecastLowerBandSeries}
                  color={theme.colors.border}
                  fillColor={`${theme.colors.border}29`}
                  theme={theme}
                  valueFormatter={(point) => `${point.x}: lower ${formatCad.format(point.y)}`}
                  height={120}
                />
              </View>

              <View style={{ gap: theme.spacing.sm }}>
                <SectionHeader theme={theme} title="Scenario comparison" />
                {forecastV2Compare ? (
                  forecastV2Compare.scenarios.map((scenario) => (
                    <View
                      key={`compare-${scenario.scenario_key}`}
                      style={{
                        borderWidth: 1,
                        borderColor: scenario.scenario_key === forecastV2Scenario ? theme.colors.accentPrimary : theme.colors.border,
                        borderRadius: theme.radius.md,
                        padding: theme.spacing.md,
                        gap: theme.spacing.xs,
                        backgroundColor: theme.colors.backgroundAccent,
                      }}
                    >
                      <Text style={{ ...valueStyle, textTransform: "capitalize" }}>{scenario.scenario_key}</Text>
                      <Text style={labelStyle}>Ending cash: {formatCad.format(scenario.ending_cash_cad)}</Text>
                      <Text style={labelStyle}>
                        Net total: {formatCad.format(scenario.net_total_cad)} | Runway: {scenario.runway_month ?? "None"}
                      </Text>
                    </View>
                  ))
                ) : (
                  <Text style={labelStyle}>Comparison unavailable.</Text>
                )}
              </View>

              <View style={{ gap: theme.spacing.xs }}>
                <SectionHeader theme={theme} title="Backtest metrics" />
                {forecastBacktest ? (
                  <>
                    <Text style={labelStyle}>
                      MAE: {formatCad.format(forecastBacktest.mae_cad)} | MAPE: {forecastBacktest.mape_pct.toFixed(1)}%
                    </Text>
                    <Text style={labelStyle}>
                      Bias: {formatCad.format(forecastBacktest.bias_cad)} | Samples: {forecastBacktest.sample_months}
                    </Text>
                  </>
                ) : (
                  <Text style={labelStyle}>Backtest metrics unavailable.</Text>
                )}
                {selectedScenarioSummary ? (
                  <Text style={labelStyle}>
                    Scenario ending cash: {formatCad.format(selectedScenarioSummary.ending_cash_cad)}
                  </Text>
                ) : null}
              </View>

              <View style={{ gap: theme.spacing.xs }}>
                <SectionHeader theme={theme} title="Monthly projection" />
                {forecastProjectionPoints.map((point) => (
                  <Text key={`forecast-v2-row-${point.month}`} style={labelStyle}>
                    {point.month}: income {formatCad.format(point.income_cad)} | expenses {formatCad.format(point.expenses_cad)} |
                    investing {formatCad.format(point.investing_cad)} | net {formatCad.format(point.net_cad)} | ending{" "}
                    {formatCad.format(point.ending_cash_cad)} ({formatCad.format(point.lower_ending_cash_cad)} to{" "}
                    {formatCad.format(point.upper_ending_cash_cad)})
                  </Text>
                ))}
              </View>
            </>
          )}
        </Card>
      );
    }

    return (
      <View style={{ gap: theme.spacing.lg }}>
        {renderForecastSummary()}
        {renderProjectionChart()}
        {renderProjectionBreakdown()}
        {renderAdvancedControlsAccordion()}
        {renderAdvancedAnalyticsAccordion()}
      </View>
    );
  }

  function renderActiveTab() {
    switch (activeTab) {
      case "overview":
        return renderOverviewTab();
      case "income":
        return renderIncomeTab();
      case "expenses":
        return renderExpensesTab();
      case "savings":
        return renderSavingsTab();
      case "forecasting":
        return renderForecastingTab();
      default:
        return null;
    }
  }

  return (
    <ScreenShell theme={theme}>
      <Card theme={theme} raised style={{ gap: theme.spacing.sm }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: theme.spacing.sm, flexWrap: "wrap" }}>
          <View style={{ gap: theme.spacing.xs }}>
            <Text
              style={{
                color: theme.colors.textPrimary,
                fontFamily: theme.typography.familyDisplay,
                fontSize: theme.typography.displaySize,
              }}
            >
              Beancount Companion
            </Text>
            <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
              Local-first net worth, income, spending, savings, and forecasting
            </Text>
          </View>
          <ThemeToggle theme={theme} mode={themeMode} onChange={setThemeMode} />
        </View>
        <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody }}>
          Auto refresh: every {Math.floor(refreshMs / 1000)}s
          {lastUpdated ? ` | Last update: ${lastUpdated.toLocaleTimeString()}` : ""}
        </Text>
      </Card>

      {error ? (
        <Card theme={theme}>
          <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody }}>Error: {error}</Text>
        </Card>
      ) : null}

      {loading ? (
        <Card theme={theme}>
          <View style={{ paddingVertical: theme.spacing.md, alignItems: "center", justifyContent: "center", gap: theme.spacing.sm }}>
            <ActivityIndicator color={theme.colors.accentPrimary} />
            <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>Loading data...</Text>
          </View>
        </Card>
      ) : null}

      <Card theme={theme} raised style={{ gap: theme.spacing.md }}>
        <SectionHeader theme={theme} title="Time Range" />
        <SegmentedControl
          theme={theme}
          value={timeRange}
          onChange={setTimeRange}
          options={RANGE_CONFIG.map((range) => ({ key: range.key, label: range.label }))}
        />
        {fromMonth || toMonth ? (
          <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
            Active range: {fromMonth ?? "-"} to {toMonth ?? "-"}
          </Text>
        ) : (
          <Text style={{ color: theme.colors.textSecondary, fontFamily: theme.typography.familyBody }}>
            Active range: All history
          </Text>
        )}

        <SectionHeader theme={theme} title="Tabs" />
        <SegmentedControl
          theme={theme}
          value={activeTab}
          onChange={setActiveTab}
          options={TAB_CONFIG.map((tab) => ({ key: tab.key, label: tab.label }))}
        />
      </Card>

      <Animated.View style={{ opacity: contentOpacity, transform: [{ translateY: contentTranslateY }] }}>
        {renderActiveTab()}
      </Animated.View>
    </ScreenShell>
  );
}
