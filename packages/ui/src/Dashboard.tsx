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
  AnnualBudgetResponse,
  BudgetCategoryType,
  CategoryTypeInfo,
  IncomePoint,
  MonthlyCashflowPoint,
  NetWorthPoint,
  SpendingPoint,
} from "@beancount/domain";
import { LineSeries } from "./charts/LineSeries";
import { MultiLineSeries, MultiLineSeriesSeries } from "./charts/MultiLineSeries";
import { Card, KpiPill, ScreenShell, SectionHeader, SegmentedControl, ThemeToggle } from "./components";
import { useRangeSelection } from "./dashboard/hooks/useRangeSelection";
import { BudgetScreen } from "./dashboard/screens/BudgetScreen";
import { ExpensesScreen } from "./dashboard/screens/ExpensesScreen";
import { IncomeScreen } from "./dashboard/screens/IncomeScreen";
import { OverviewScreen } from "./dashboard/screens/OverviewScreen";
import { SavingsScreen } from "./dashboard/screens/SavingsScreen";
import { CategoryRow, TabKey, TimeRangeKey, XYPoint } from "./dashboard/types";
import { themeForMode } from "./theme/useTheme";
import { ThemeMode } from "./theme/types";

export type { TabKey, TimeRangeKey } from "./dashboard/types";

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
  formatCad: Intl.NumberFormat,
  resolveDisplayName: (category: string) => string
): string | null {
  if (!month) {
    return null;
  }
  const rows = categoriesByMonth.get(month) ?? [];
  if (rows.length === 0) {
    return `${month}: no category data`;
  }
  const top = rows.slice(0, 3);
  const text = top.map((row) => `${resolveDisplayName(row.category)} ${formatCad.format(row.amount)}`).join(" | ");
  return `${month}: ${text}`;
}

const TAB_CONFIG: Array<{ key: TabKey; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "income", label: "Income" },
  { key: "expenses", label: "Expenses" },
  { key: "savings", label: "Savings" },
  { key: "budget", label: "Budget" },
];

const RANGE_CONFIG: Array<{ key: TimeRangeKey; label: string; months: number | null }> = [
  { key: "3M", label: "3M", months: 3 },
  { key: "6M", label: "6M", months: 6 },
  { key: "12M", label: "12M", months: 12 },
  { key: "ALL", label: "All", months: null },
];

function resolveDefaultTab(value: TabKey | undefined): TabKey {
  if (!value) {
    return "overview";
  }
  return TAB_CONFIG.some((tab) => tab.key === value) ? value : "overview";
}

function resolveDefaultRange(value: TimeRangeKey | undefined): TimeRangeKey {
  if (!value) {
    return "6M";
  }
  return RANGE_CONFIG.some((range) => range.key === value) ? value : "6M";
}

export function Dashboard(props: {
  apiBaseUrl: string;
  refreshMs?: number;
  defaultTimeRange?: TimeRangeKey;
  defaultTab?: TabKey;
  density?: "comfortable" | "compact";
}) {
  const api = useMemo(() => createApiClient(props.apiBaseUrl), [props.apiBaseUrl]);
  const refreshMs = props.refreshMs ?? 10000;
  const window = useWindowDimensions();
  const compactDensity = props.density === "compact";

  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const theme = useMemo(() => themeForMode(themeMode), [themeMode]);
  const [reduceMotionEnabled, setReduceMotionEnabled] = useState(false);
  const [contentOpacity] = useState(() => new Animated.Value(1));
  const [contentTranslateY] = useState(() => new Animated.Value(0));

  const [activeTab, setActiveTab] = useState<TabKey>(() => resolveDefaultTab(props.defaultTab));
  const { timeRange, setTimeRange, fromMonth, toMonth } = useRangeSelection(
    resolveDefaultRange(props.defaultTimeRange)
  );

  const [netWorth, setNetWorth] = useState<NetWorthPoint[]>([]);
  const [spending, setSpending] = useState<SpendingPoint[]>([]);
  const [income, setIncome] = useState<IncomePoint[]>([]);
  const [cashflow, setCashflow] = useState<MonthlyCashflowPoint[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [selectedSpendingMonth, setSelectedSpendingMonth] = useState<string | null>(null);
  const [hoveredSpendingMonth, setHoveredSpendingMonth] = useState<string | null>(null);
  const [visibleExpenseTrendCategories, setVisibleExpenseTrendCategories] = useState<string[]>([]);
  const [selectedExpenseTrendMonth, setSelectedExpenseTrendMonth] = useState<string | null>(null);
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
  const [savingsTableOpen, setSavingsTableOpen] = useState(false);

  const [showLedgerNames, setShowLedgerNames] = useState(false);
  const [categorySources, setCategorySources] = useState<Record<string, string>>({});

  const [budgetSpreadsheet, setBudgetSpreadsheet] = useState<AnnualBudgetResponse | null>(null);
  const [budgetSpreadsheetLoading, setBudgetSpreadsheetLoading] = useState(false);
  const [budgetSpreadsheetError, setBudgetSpreadsheetError] = useState<string | null>(null);
  const [budgetYear, setBudgetYear] = useState(() => String(new Date().getFullYear()));
  const [availableAssetAccounts, setAvailableAssetAccounts] = useState<string[]>([]);
  const [categoryTypes, setCategoryTypes] = useState<CategoryTypeInfo[]>([]);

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

  const resolveDisplayName = useCallback(
    (category: string): string => {
      if (!showLedgerNames) return category;
      return categorySources[category] ?? category;
    },
    [showLedgerNames, categorySources]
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
        label: resolveDisplayName(row.category),
        color: expenseTrendPalette[index % expenseTrendPalette.length] ?? theme.colors.accentPrimary,
        points: expenseTrendMonths.map((month) => ({ x: month, y: byMonth.get(month) ?? 0 })),
      };
    });
  }, [expenseRankedCategories, expenseTrendMonths, expenseTrendPalette, resolveDisplayName, spending, theme.colors.accentPrimary]);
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
  const expenseTrendSelectedSummary = useMemo(() => {
    if (!selectedExpenseTrendMonth) {
      return null;
    }
    if (visibleExpenseTrendSeries.length === 0) {
      return `${selectedExpenseTrendMonth}: no categories selected`;
    }
    const rows = visibleExpenseTrendSeries
      .map((series) => {
        const point = series.points.find((entry) => entry.x === selectedExpenseTrendMonth);
        return {
          category: series.label,
          amount: point?.y ?? 0,
        };
      })
      .sort((a, b) => b.amount - a.amount);
    if (rows.length === 0 || rows.every((row) => row.amount === 0)) {
      return `${selectedExpenseTrendMonth}: no visible category data`;
    }
    return `${selectedExpenseTrendMonth}: ${rows
      .slice(0, 4)
      .map((row) => `${row.category} ${formatCad.format(row.amount)}`)
      .join(" | ")}`;
  }, [formatCad, selectedExpenseTrendMonth, visibleExpenseTrendSeries]);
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
    if (expenseTrendMonths.length === 0) {
      setSelectedExpenseTrendMonth(null);
      return;
    }
    const latest = expenseTrendMonths[expenseTrendMonths.length - 1];
    const exists =
      selectedExpenseTrendMonth !== null &&
      expenseTrendMonths.some((month) => month === selectedExpenseTrendMonth);
    if (!exists) {
      setSelectedExpenseTrendMonth(latest);
    }
  }, [expenseTrendMonths, selectedExpenseTrendMonth]);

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
        ] = await Promise.all([
          api.getNetWorth({ from: fromDate, to: toDate }),
          api.getSpending(monthParams),
          api.getIncome(monthParams),
          api.getMonthlyCashflow(monthParams),
        ]);

        setNetWorth(netWorthPoints);
        setSpending(spendingPoints);
        setIncome(incomePoints);
        setCashflow(cashflowPoints);
        setLastUpdated(new Date());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load dashboard data");
      } finally {
        if (!background) {
          setLoading(false);
        }
      }
    },
    [api, fromMonth, toMonth]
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
    let cancelled = false;
    void api.getCategorySources()
      .then((d) => { if (!cancelled) setCategorySources(d.sources); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [api]);

  useEffect(() => {
    const webDocument = (
      globalThis as {
        document?: {
          addEventListener?: (type: string, callback: (e: unknown) => void) => void;
          removeEventListener?: (type: string, callback: (e: unknown) => void) => void;
        };
      }
    ).document;
    const addListener = webDocument?.addEventListener;
    const removeListener = webDocument?.removeEventListener;
    if (!webDocument || typeof addListener !== "function" || typeof removeListener !== "function") {
      return undefined;
    }

    function onKeyDown(e: unknown) {
      const event = e as { ctrlKey?: boolean; metaKey?: boolean; key?: string; preventDefault?: () => void };
      if (event.ctrlKey && event.key === "t") {
        event.preventDefault?.();
        setShowLedgerNames((v) => !v);
      }
    }

    addListener("keydown", onKeyDown);
    return () => {
      removeListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "budget") return;
    let cancelled = false;
    setBudgetSpreadsheetLoading(true);
    void api.getBudgetSpreadsheet(budgetYear)
      .then((d) => { if (!cancelled) setBudgetSpreadsheet(d); })
      .catch((e: unknown) => { if (!cancelled) setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to load budget"); })
      .finally(() => { if (!cancelled) setBudgetSpreadsheetLoading(false); });
    return () => { cancelled = true; };
  }, [activeTab, api, budgetYear]);

  useEffect(() => {
    if (activeTab !== "budget") return;
    let cancelled = false;
    void api.getSavingsAccounts()
      .then((d) => { if (!cancelled) setAvailableAssetAccounts(d.available); })
      .catch(() => {});
    void api.getCategoryTypes()
      .then((d) => { if (!cancelled) setCategoryTypes(d.categories); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeTab, api]);

  const handleAddSavingsAccount = useCallback((account: string) => {
    void api.addSavingsAccount(account)
      .then(() => api.getBudgetSpreadsheet(budgetYear))
      .then((d) => setBudgetSpreadsheet(d))
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to add savings account"));
  }, [api, budgetYear]);

  const handleRemoveSavingsAccount = useCallback((account: string) => {
    void api.removeSavingsAccount(account)
      .then(() => api.getBudgetSpreadsheet(budgetYear))
      .then((d) => setBudgetSpreadsheet(d))
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to remove savings account"));
  }, [api, budgetYear]);

  const handleSetCategoryType = useCallback((category: string, categoryType: BudgetCategoryType) => {
    void api.setCategoryTypeOverride(category, categoryType)
      .then(() => Promise.all([api.getBudgetSpreadsheet(budgetYear), api.getCategoryTypes()]))
      .then(([spreadsheet, types]) => { setBudgetSpreadsheet(spreadsheet); setCategoryTypes(types.categories); })
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to update category type"));
  }, [api, budgetYear]);

  const handleRemoveCategoryTypeOverride = useCallback((category: string) => {
    void api.removeCategoryTypeOverride(category)
      .then(() => Promise.all([api.getBudgetSpreadsheet(budgetYear), api.getCategoryTypes()]))
      .then(([spreadsheet, types]) => { setBudgetSpreadsheet(spreadsheet); setCategoryTypes(types.categories); })
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to reset category type"));
  }, [api, budgetYear]);

  const handleHideCategory = useCallback((category: string) => {
    void api.hideBudgetCategory(category)
      .then(() => Promise.all([api.getBudgetSpreadsheet(budgetYear), api.getCategoryTypes()]))
      .then(([spreadsheet, types]) => { setBudgetSpreadsheet(spreadsheet); setCategoryTypes(types.categories); })
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to hide category"));
  }, [api, budgetYear]);

  const handleUnhideCategory = useCallback((category: string) => {
    void api.unhideBudgetCategory(category)
      .then(() => Promise.all([api.getBudgetSpreadsheet(budgetYear), api.getCategoryTypes()]))
      .then(([spreadsheet, types]) => { setBudgetSpreadsheet(spreadsheet); setCategoryTypes(types.categories); })
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to unhide category"));
  }, [api, budgetYear]);

  const handleBudgetOverride = useCallback((month: string, category: string, amountCad: number | null) => {
    const action = amountCad === null
      ? api.deleteBudgetOverride(month, category)
      : api.putBudgetOverride(month, category, amountCad);
    void action
      .then(() => api.getBudgetSpreadsheet(budgetYear))
      .then((d) => setBudgetSpreadsheet(d))
      .catch((e: unknown) => setBudgetSpreadsheetError(e instanceof Error ? e.message : "Failed to save override"));
  }, [api, budgetYear]);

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

  const spendingHoverSummary = useMemo(
    () => summaryTextForHoveredMonth(hoveredSpendingMonth, spendingCategoriesByMonth, formatCad, resolveDisplayName),
    [formatCad, hoveredSpendingMonth, resolveDisplayName, spendingCategoriesByMonth]
  );
  const spendingSelectedSummary = useMemo(
    () => summaryTextForHoveredMonth(selectedSpendingMonth, spendingCategoriesByMonth, formatCad, resolveDisplayName),
    [formatCad, resolveDisplayName, selectedSpendingMonth, spendingCategoriesByMonth]
  );

  const incomeHoverSummary = useMemo(
    () => summaryTextForHoveredMonth(hoveredIncomeMonth, incomeCategoriesByMonth, formatCad, resolveDisplayName),
    [formatCad, hoveredIncomeMonth, incomeCategoriesByMonth, resolveDisplayName]
  );
  const incomeSelectedSummary = useMemo(
    () => summaryTextForHoveredMonth(selectedIncomeMonth, incomeCategoriesByMonth, formatCad, resolveDisplayName),
    [formatCad, incomeCategoriesByMonth, resolveDisplayName, selectedIncomeMonth]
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
      return `${resolveDisplayName(hoveredSpendingDrilldown.category)}: no transactions`;
    }
    const details = top
      .map((txn) => `${transactionSummary(txn.payee, txn.narration)} ${formatCad.format(txn.amount_cad)}`)
      .join(" | ");
    return `${resolveDisplayName(hoveredSpendingDrilldown.category)}: ${details}`;
  }, [formatCad, hoveredSpendingDrilldown, resolveDisplayName]);

  const hoveredIncomeDrilldownSummary = useMemo(() => {
    if (!hoveredIncomeDrilldown) {
      return null;
    }
    const top = hoveredIncomeDrilldown.transactions.slice(0, 3);
    if (top.length === 0) {
      return `${resolveDisplayName(hoveredIncomeDrilldown.category)}: no transactions`;
    }
    const details = top
      .map((txn) => `${transactionSummary(txn.payee, txn.narration)} ${formatCad.format(txn.amount_cad)}`)
      .join(" | ");
    return `${resolveDisplayName(hoveredIncomeDrilldown.category)}: ${details}`;
  }, [formatCad, hoveredIncomeDrilldown, resolveDisplayName]);

  const spendingDrilldownPiePoints = useMemo(
    () => spendingDrilldownCategories.map((category) => ({ x: category.category, y: category.amount_cad })),
    [spendingDrilldownCategories]
  );

  const incomeDrilldownPiePoints = useMemo(
    () => incomeDrilldownCategories.map((category) => ({ x: category.category, y: category.amount_cad })),
    [incomeDrilldownCategories]
  );

  const netSavingsSeries = useMemo(
    () => cashflow.map((point) => ({ x: point.month, y: point.net_savings_cad })),
    [cashflow]
  );

  const savingsRateSeries = useMemo(
    () => cashflow.filter((point) => point.savings_rate !== null).map((point) => ({ x: point.month, y: (point.savings_rate ?? 0) * 100 })),
    [cashflow]
  );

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
    return (
      <OverviewScreen
        theme={theme}
        windowWidth={window.width}
        latestNetWorth={latestNetWorth}
        avgMonthlyExpense={avgMonthlyExpense}
        avgMonthlyIncome={avgMonthlyIncome}
        avgMonthlyNetSavings={avgMonthlyNetSavings}
        formatCad={formatCad}
        resolveDisplayName={resolveDisplayName}
        onOpenExpenses={() => {
          setActiveTab("expenses");
        }}
      />
    );
  }

  function renderIncomeTab() {
    return (
      <IncomeScreen
        theme={theme}
        loading={loading}
        incomeByMonth={incomeByMonth}
        selectedIncomeMonth={selectedIncomeMonth}
        incomeSelectedSummary={incomeSelectedSummary}
        incomeHoverSummary={incomeHoverSummary}
        formatCad={formatCad}
        incomeDrilldownLoading={incomeDrilldownLoading}
        incomeDrilldownError={incomeDrilldownError}
        incomeDrilldownCategories={incomeDrilldownCategories}
        incomeDrilldownPiePoints={incomeDrilldownPiePoints}
        selectedIncomeDrilldown={selectedIncomeDrilldown}
        hoveredIncomeDrilldownSummary={hoveredIncomeDrilldownSummary}
        setSelectedIncomeMonth={setSelectedIncomeMonth}
        setHoveredIncomeMonth={setHoveredIncomeMonth}
        setSelectedIncomeDrilldownCategory={setSelectedIncomeDrilldownCategory}
        setHoveredIncomeDrilldownCategory={setHoveredIncomeDrilldownCategory}
        resolveDisplayName={resolveDisplayName}
        renderTransactionList={renderTransactionList}
      />
    );
  }

  function renderExpensesTab() {
    return (
      <ExpensesScreen
        theme={theme}
        loading={loading}
        spendingByMonth={spendingByMonth}
        selectedSpendingMonth={selectedSpendingMonth}
        spendingSelectedSummary={spendingSelectedSummary}
        spendingHoverSummary={spendingHoverSummary}
        setSelectedSpendingMonth={setSelectedSpendingMonth}
        setHoveredSpendingMonth={setHoveredSpendingMonth}
        expenseTrendSeries={expenseTrendSeries}
        visibleExpenseTrendSeries={visibleExpenseTrendSeries}
        selectedExpenseTrendMonth={selectedExpenseTrendMonth}
        setSelectedExpenseTrendMonth={setSelectedExpenseTrendMonth}
        setHoveredExpenseTrendMonth={setHoveredExpenseTrendMonth}
        expenseTrendSelectedSummary={expenseTrendSelectedSummary}
        expenseTrendHoverSummary={expenseTrendHoverSummary}
        defaultVisibleExpenseTrendCategories={defaultVisibleExpenseTrendCategories}
        setVisibleExpenseTrendCategories={setVisibleExpenseTrendCategories}
        visibleExpenseTrendCategorySet={visibleExpenseTrendCategorySet}
        spendingDrilldownLoading={spendingDrilldownLoading}
        spendingDrilldownError={spendingDrilldownError}
        spendingDrilldownCategories={spendingDrilldownCategories}
        spendingDrilldownPiePoints={spendingDrilldownPiePoints}
        selectedSpendingDrilldown={selectedSpendingDrilldown}
        hoveredSpendingDrilldownSummary={hoveredSpendingDrilldownSummary}
        setSelectedSpendingDrilldownCategory={setSelectedSpendingDrilldownCategory}
        setHoveredSpendingDrilldownCategory={setHoveredSpendingDrilldownCategory}
        formatCad={formatCad}
        resolveDisplayName={resolveDisplayName}
        renderTransactionList={renderTransactionList}
      />
    );
  }

  function renderSavingsTab() {
    return (
      <SavingsScreen
        theme={theme}
        netSavingsSeries={netSavingsSeries}
        savingsRateSeries={savingsRateSeries}
        cashflow={cashflow}
        savingsTableOpen={savingsTableOpen}
        setSavingsTableOpen={setSavingsTableOpen}
        formatCad={formatCad}
        formatPercent={formatPercent}
        resolveDisplayName={resolveDisplayName}
      />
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
      case "budget":
        return (
          <BudgetScreen
            theme={theme}
            formatCad={formatCad}
            data={budgetSpreadsheet}
            loading={budgetSpreadsheetLoading}
            error={budgetSpreadsheetError}
            onOverrideChange={handleBudgetOverride}
            year={budgetYear}
            onYearChange={setBudgetYear}
            availableAssetAccounts={availableAssetAccounts}
            onAddSavingsAccount={handleAddSavingsAccount}
            onRemoveSavingsAccount={handleRemoveSavingsAccount}
            categoryTypes={categoryTypes}
            onSetCategoryType={handleSetCategoryType}
            onRemoveCategoryTypeOverride={handleRemoveCategoryTypeOverride}
            onHideCategory={handleHideCategory}
            onUnhideCategory={handleUnhideCategory}
            resolveDisplayName={resolveDisplayName}
          />
        );
      default:
        return null;
    }
  }

  return (
    <ScreenShell
      theme={theme}
      testID="e2e-dashboard-ready"
      contentContainerStyle={{
        padding: compactDensity ? theme.spacing.lg : theme.spacing.xl,
        gap: compactDensity ? theme.spacing.md : theme.spacing.lg,
      }}
    >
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
              Monthly check-in dashboard for net worth, cashflow, and budgeting
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing.sm }}>
            <Pressable
              onPress={() => setShowLedgerNames((v) => !v)}
              style={{
                borderRadius: theme.radius.md,
                paddingVertical: theme.spacing.sm,
                paddingHorizontal: theme.spacing.md,
                borderWidth: 1,
                borderColor: showLedgerNames ? theme.colors.accentPrimary : theme.colors.border,
                backgroundColor: showLedgerNames ? `${theme.colors.accentPrimary}22` : theme.colors.chipIdleBg,
              }}
            >
              <Text style={{ color: showLedgerNames ? theme.colors.accentPrimary : theme.colors.chipIdleText, fontFamily: theme.typography.familyMono, fontSize: 12 }}>{"</>"}</Text>
            </Pressable>
            <ThemeToggle theme={theme} mode={themeMode} onChange={setThemeMode} />
          </View>
        </View>
        <View style={{ gap: theme.spacing.xs }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody }}>
            Auto refresh: every {Math.floor(refreshMs / 1000)}s
            {lastUpdated ? ` | Last update: ${lastUpdated.toLocaleTimeString()}` : ""}
          </Text>
          {fromMonth || toMonth ? (
            <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody }}>
              Active range: {fromMonth ?? "-"} to {toMonth ?? "-"}
            </Text>
          ) : (
            <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody }}>
              Active range: All history
            </Text>
          )}
        </View>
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
        <SectionHeader
          theme={theme}
          title="Navigate"
          subtitle="Pick a period, then choose one area to review in detail."
        />
        <SectionHeader theme={theme} title="Time Range" />
        <SegmentedControl
          theme={theme}
          value={timeRange}
          onChange={setTimeRange}
          options={RANGE_CONFIG.map((range) => ({ key: range.key, label: range.label }))}
          ariaLabel="Time range"
          testIDPrefix="e2e-time-range"
        />
        <SectionHeader theme={theme} title="Views" />
        <SegmentedControl
          theme={theme}
          value={activeTab}
          onChange={setActiveTab}
          options={TAB_CONFIG.map((tab) => ({ key: tab.key, label: tab.label }))}
          ariaLabel="Dashboard view"
          testIDPrefix="e2e-view"
        />
      </Card>

      <Animated.View style={{ opacity: contentOpacity, transform: [{ translateY: contentTranslateY }] }}>
        {renderActiveTab()}
      </Animated.View>
    </ScreenShell>
  );
}
