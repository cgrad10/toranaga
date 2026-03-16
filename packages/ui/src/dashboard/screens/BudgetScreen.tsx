import React, { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { AnnualBudgetResponse, BudgetCategoryType, BudgetSpreadsheetCategory, CategoryTypeInfo } from "@beancount/domain";
import { Card, SectionHeader } from "../../components";
import { PieSeries } from "../../charts/PieSeries";
import { SegmentedControl } from "../../components/SegmentedControl";
import { DashboardTheme } from "../../theme/types";

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const COL_CATEGORY_WIDTH = 140;
const COL_MONTH_WIDTH = 72;

// Monthly waterfall column widths
const WF_COL_CATEGORY = 160;
const WF_COL_EST = 70;
const WF_COL_NUM = 90;
const WF_COL_DIFF = 60;

type ViewMode = "monthly" | "annual";

export function BudgetScreen(props: {
  theme: DashboardTheme;
  formatCad: Intl.NumberFormat;
  data: AnnualBudgetResponse | null;
  loading: boolean;
  error: string | null;
  onOverrideChange: (month: string, category: string, amountCad: number | null) => void;
  year: string;
  onYearChange: (year: string) => void;
  availableAssetAccounts: string[];
  onAddSavingsAccount: (account: string) => void;
  onRemoveSavingsAccount: (account: string) => void;
  categoryTypes: CategoryTypeInfo[];
  onSetCategoryType: (category: string, categoryType: BudgetCategoryType) => void;
  onRemoveCategoryTypeOverride: (category: string) => void;
  onHideCategory: (category: string) => void;
  onUnhideCategory: (category: string) => void;
  resolveDisplayName: (category: string) => string;
}) {
  const { theme, formatCad, data, loading, error, onOverrideChange, year, onYearChange, availableAssetAccounts, onAddSavingsAccount, onRemoveSavingsAccount, categoryTypes, onSetCategoryType, onRemoveCategoryTypeOverride, onHideCategory, onUnhideCategory, resolveDisplayName } = props;
  const [editingValues, setEditingValues] = useState<Map<string, string>>(new Map());
  const [viewMode, setViewMode] = useState<ViewMode>("monthly");
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [savingsPickerOpen, setSavingsPickerOpen] = useState(false);
  const [categorySettingsOpen, setCategorySettingsOpen] = useState(false);
  const [selectedMonthIndex, setSelectedMonthIndex] = useState<number>(() => {
    const now = new Date();
    return now.getMonth(); // 0-indexed
  });

  const labelStyle = {
    color: theme.colors.textSecondary,
    fontFamily: theme.typography.familyBody,
    fontSize: theme.typography.bodySize,
  } as const;

  if (error) {
    return (
      <Card theme={theme}>
        <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody }}>{error}</Text>
      </Card>
    );
  }

  if (loading || !data) {
    return (
      <Card theme={theme}>
        <Text style={labelStyle}>Budget spreadsheet is loading.</Text>
      </Card>
    );
  }

  const spreadsheet = data;
  const months = spreadsheet.months;
  const selectedMonth = months[selectedMonthIndex] ?? months[0];

  function getCellKey(month: string, category: string) {
    return `${month}:${category}`;
  }

  function handleCellBlur(month: string, category: string) {
    const key = getCellKey(month, category);
    const rawValue = editingValues.get(key);
    if (rawValue === undefined) return;

    if (rawValue.trim() === "") {
      onOverrideChange(month, category, null);
    } else {
      const parsed = parseFloat(rawValue);
      if (!isNaN(parsed)) {
        onOverrideChange(month, category, parsed);
      }
    }
    setEditingValues((prev) => {
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  }

  function handleCellChange(month: string, category: string, value: string) {
    const key = getCellKey(month, category);
    setEditingValues((prev) => {
      const next = new Map(prev);
      next.set(key, value);
      return next;
    });
  }

  function navigateMonthBack() {
    if (selectedMonthIndex > 0) {
      setSelectedMonthIndex((i) => i - 1);
    } else {
      // Go to Dec of previous year
      onYearChange(String(parseInt(year, 10) - 1));
      setSelectedMonthIndex(11);
    }
  }

  function navigateMonthForward() {
    if (selectedMonthIndex < 11) {
      setSelectedMonthIndex((i) => i + 1);
    } else {
      // Go to Jan of next year
      onYearChange(String(parseInt(year, 10) + 1));
      setSelectedMonthIndex(0);
    }
  }

  // ─── Monthly Waterfall View ─────────────────────────────────────────

  function renderMonthNavigator() {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing.md, justifyContent: "center" }}>
        <Pressable onPress={navigateMonthBack} style={{ padding: theme.spacing.sm }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: 18 }}>
            {"\u2039"}
          </Text>
        </Pressable>
        <Text
          style={{
            color: theme.colors.textPrimary,
            fontFamily: theme.typography.familyHeading,
            fontSize: theme.typography.headingSize,
            minWidth: 100,
            textAlign: "center",
          }}
        >
          {MONTH_LABELS[selectedMonthIndex]} {spreadsheet.year}
        </Text>
        <Pressable onPress={navigateMonthForward} style={{ padding: theme.spacing.sm }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: 18 }}>
            {"\u203A"}
          </Text>
        </Pressable>
      </View>
    );
  }

  function renderUnallocatedBanner() {
    const summary = spreadsheet.summary_by_month[selectedMonth];
    const unallocated = summary?.unallocated_cad ?? 0;

    let bgColor: string;
    let textColor: string;
    let message: string;

    if (unallocated > 0) {
      bgColor = `${theme.colors.warning}22`;
      textColor = theme.colors.warning;
      message = `Unallocated: ${formatCad.format(unallocated)} — assign to savings or spending`;
    } else if (unallocated === 0) {
      bgColor = `${theme.semantic.savings}22`;
      textColor = theme.semantic.savings;
      message = "Fully allocated";
    } else {
      bgColor = `${theme.colors.danger}22`;
      textColor = theme.colors.danger;
      message = `Over-allocated by ${formatCad.format(Math.abs(unallocated))}`;
    }

    return (
      <View
        style={{
          backgroundColor: bgColor,
          borderRadius: theme.radius.md,
          paddingVertical: theme.spacing.sm,
          paddingHorizontal: theme.spacing.md,
        }}
      >
        <Text style={{ color: textColor, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}>
          {message}
        </Text>
      </View>
    );
  }

  function renderWaterfallHeader() {
    return (
      <View
        style={{
          flexDirection: "row",
          borderBottomWidth: 2,
          borderBottomColor: theme.colors.border,
          paddingBottom: theme.spacing.xs,
        }}
      >
        <View style={{ width: WF_COL_CATEGORY }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            Category
          </Text>
        </View>
        <View style={{ width: WF_COL_EST, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            Est.
          </Text>
        </View>
        {["Budgeted", "Actual", "Remaining", "Balance"].map((h) => (
          <View key={h} style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
            <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
              {h}
            </Text>
          </View>
        ))}
        <View style={{ width: WF_COL_DIFF, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            % Diff
          </Text>
        </View>
      </View>
    );
  }

  function toggleSection(label: string) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  function renderWaterfallSectionHeader(label: string) {
    const isCollapsed = collapsedSections.has(label);
    return (
      <Pressable
        onPress={() => toggleSection(label)}
        style={{
          flexDirection: "row",
          backgroundColor: `${theme.colors.border}55`,
          paddingVertical: theme.spacing.xs,
          marginTop: theme.spacing.sm,
          alignItems: "center",
          gap: theme.spacing.xs,
        }}
      >
        <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize, width: 16, textAlign: "center" }}>
          {isCollapsed ? "\u203A" : "\u02C7"}
        </Text>
        <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
          {label}
        </Text>
      </Pressable>
    );
  }

  function renderWaterfallCategoryRow(
    cat: BudgetSpreadsheetCategory,
    isSavings: boolean,
  ) {
    const month = selectedMonth;
    const estimate = cat.recommended_cad;
    const budget = cat.budgets[month] ?? cat.recommended_cad;
    const actual = isSavings ? null : (cat.actuals[month] ?? null);
    const remaining = actual !== null ? budget - actual : null;
    const key = getCellKey(month, cat.category);
    const hasOverride = cat.overrides[month] !== undefined;
    const editingVal = editingValues.get(key);
    const displayValue = editingVal !== undefined ? editingVal : hasOverride ? String(Math.round(cat.overrides[month])) : "";

    // % diff: for expenses, spending less than estimate is good (green)
    let diffText = "\u2014";
    let diffColor = theme.colors.textMuted;
    if (hasOverride && estimate !== 0) {
      const overrideVal = cat.overrides[month];
      const pctDiff = ((overrideVal - estimate) / Math.abs(estimate)) * 100;
      diffText = `${pctDiff >= 0 ? "+" : ""}${Math.round(pctDiff)}%`;
      // For expenses: negative diff (spending less) is good
      diffColor = pctDiff <= 0 ? theme.semantic.savings : theme.colors.danger;
    }

    return (
      <View
        key={cat.category}
        style={{
          flexDirection: "row",
          paddingVertical: theme.spacing.xs,
          borderBottomWidth: 1,
          borderBottomColor: `${theme.colors.border}44`,
          alignItems: "center",
        }}
      >
        <View style={{ width: WF_COL_CATEGORY, paddingLeft: theme.spacing.md, flexDirection: "row", alignItems: "center" }}>
          <Text
            style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize, flex: 1 }}
            numberOfLines={1}
          >
            {resolveDisplayName(cat.category)}
          </Text>
          <Pressable onPress={() => onHideCategory(cat.category)} style={{ paddingHorizontal: 4 }}>
            <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody, fontSize: 14 }}>{"\u2212"}</Text>
          </Pressable>
        </View>
        {/* Estimate */}
        <View style={{ width: WF_COL_EST, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {formatCad.format(estimate)}
          </Text>
        </View>
        {/* Budgeted — editable */}
        <View style={{ width: WF_COL_NUM, paddingHorizontal: 2 }}>
          <TextInput
            value={displayValue}
            placeholder={String(Math.round(budget))}
            placeholderTextColor={theme.colors.textMuted}
            inputMode="numeric"
            onChangeText={(val) => handleCellChange(month, cat.category, val)}
            onBlur={() => handleCellBlur(month, cat.category)}
            style={{
              color: hasOverride ? theme.colors.accentPrimary : theme.colors.textPrimary,
              fontFamily: theme.typography.familyMono,
              fontSize: theme.typography.bodySize,
              textAlign: "right",
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.sm,
              paddingHorizontal: 4,
              paddingVertical: 2,
              backgroundColor: theme.colors.surfaceElevated,
            }}
          />
        </View>
        {/* Actual */}
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {actual !== null ? formatCad.format(actual) : "\u2014"}
          </Text>
        </View>
        {/* Remaining */}
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text
            style={{
              color: remaining !== null && remaining < 0 ? theme.colors.danger : theme.colors.textMuted,
              fontFamily: theme.typography.familyMono,
              fontSize: theme.typography.bodySize,
            }}
          >
            {remaining !== null ? formatCad.format(remaining) : "\u2014"}
          </Text>
        </View>
        {/* Balance — blank for individual rows */}
        <View style={{ width: WF_COL_NUM }} />
        {/* % Diff */}
        <View style={{ width: WF_COL_DIFF, alignItems: "flex-end" }}>
          <Text style={{ color: diffColor, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {diffText}
          </Text>
        </View>
      </View>
    );
  }

  function renderWaterfallSubtotal(
    label: string,
    budgetedTotal: number,
    actualTotal: number | null,
    remainingTotal: number | null,
    balance: number,
  ) {
    return (
      <View
        style={{
          flexDirection: "row",
          paddingVertical: theme.spacing.xs,
          borderTopWidth: 1,
          borderTopColor: theme.colors.border,
        }}
      >
        <View style={{ width: WF_COL_CATEGORY }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            {label}
          </Text>
        </View>
        <View style={{ width: WF_COL_EST }} />
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {formatCad.format(budgetedTotal)}
          </Text>
        </View>
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {actualTotal !== null ? formatCad.format(actualTotal) : "\u2014"}
          </Text>
        </View>
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text
            style={{
              color: remainingTotal !== null && remainingTotal < 0 ? theme.colors.danger : theme.colors.textMuted,
              fontFamily: theme.typography.familyMono,
              fontSize: theme.typography.bodySize,
            }}
          >
            {remainingTotal !== null ? formatCad.format(remainingTotal) : "\u2014"}
          </Text>
        </View>
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {formatCad.format(balance)}
          </Text>
        </View>
        <View style={{ width: WF_COL_DIFF }} />
      </View>
    );
  }

  function renderCategorySettingsPanel() {
    if (categoryTypes.length === 0) {
      return (
        <View style={{ paddingVertical: theme.spacing.sm, paddingLeft: theme.spacing.md }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}>
            No category data available
          </Text>
        </View>
      );
    }
    const typeButtons: Array<{ key: BudgetCategoryType; label: string }> = [
      { key: "fixed", label: "Fix" },
      { key: "non_monthly_fixed", label: "NMF" },
      { key: "discretionary", label: "Disc" },
    ];
    return (
      <ScrollView style={{ maxHeight: 320, borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radius.sm, marginBottom: theme.spacing.sm }}>
        {categoryTypes.map((info) => {
          const likelihood = Math.max(0, Math.round((1 - info.cv) * 100));
          if (info.hidden) {
            return (
              <View
                key={info.category}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingVertical: theme.spacing.xs,
                  paddingHorizontal: theme.spacing.md,
                  borderBottomWidth: 1,
                  borderBottomColor: `${theme.colors.border}44`,
                  gap: theme.spacing.sm,
                }}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text
                    style={{
                      color: theme.colors.textMuted,
                      fontFamily: theme.typography.familyBody,
                      fontSize: theme.typography.bodySize,
                      textDecorationLine: "line-through",
                    }}
                    numberOfLines={1}
                  >
                    {resolveDisplayName(info.category)}
                  </Text>
                  <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: 11 }}>
                    {formatCad.format(info.mean_cad)}/mo
                  </Text>
                </View>
                <Pressable
                  onPress={() => onUnhideCategory(info.category)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: theme.radius.sm,
                    backgroundColor: `${theme.colors.border}55`,
                  }}
                >
                  <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 10 }}>
                    Restore
                  </Text>
                </Pressable>
              </View>
            );
          }
          return (
            <View
              key={info.category}
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingVertical: theme.spacing.xs,
                paddingHorizontal: theme.spacing.md,
                borderBottomWidth: 1,
                borderBottomColor: `${theme.colors.border}44`,
                gap: theme.spacing.sm,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }} numberOfLines={1}>
                  {resolveDisplayName(info.category)}
                </Text>
                <View style={{ flexDirection: "row", gap: theme.spacing.sm, alignItems: "center" }}>
                  <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: 11 }}>
                    {formatCad.format(info.mean_cad)}/mo
                  </Text>
                  <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: 11 }}>
                    {likelihood}% likely
                  </Text>
                  {info.source !== "auto" && (
                    <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: 10, opacity: 0.7 }}>
                      {info.source}
                    </Text>
                  )}
                </View>
              </View>
              <View style={{ flexDirection: "row", gap: 2 }}>
                {typeButtons.map((btn) => (
                  <Pressable
                    key={btn.key}
                    onPress={() => onSetCategoryType(info.category, btn.key)}
                    onLongPress={() => { if (info.source === "user") onRemoveCategoryTypeOverride(info.category); }}
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 3,
                      borderRadius: theme.radius.sm,
                      backgroundColor: info.category_type === btn.key ? theme.colors.accentPrimary : `${theme.colors.border}55`,
                    }}
                  >
                    <Text
                      style={{
                        color: info.category_type === btn.key ? theme.colors.surface : theme.colors.textSecondary,
                        fontFamily: theme.typography.familyBody,
                        fontSize: 10,
                        fontWeight: info.category_type === btn.key ? "700" : "400",
                      }}
                    >
                      {btn.label}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  onPress={() => onHideCategory(info.category)}
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 3,
                    borderRadius: theme.radius.sm,
                    backgroundColor: `${theme.colors.border}55`,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.textSecondary,
                      fontFamily: theme.typography.familyBody,
                      fontSize: 10,
                      fontWeight: "400",
                    }}
                  >
                    Hide
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </ScrollView>
    );
  }

  function renderSavingsSectionHeader() {
    const isCollapsed = collapsedSections.has("Savings");
    return (
      <View
        style={{
          flexDirection: "row",
          backgroundColor: `${theme.colors.border}55`,
          paddingVertical: theme.spacing.xs,
          marginTop: theme.spacing.sm,
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Pressable
          onPress={() => toggleSection("Savings")}
          style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing.xs, flex: 1 }}
        >
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize, width: 16, textAlign: "center" }}>
            {isCollapsed ? "\u203A" : "\u02C7"}
          </Text>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            Savings
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setSavingsPickerOpen((v) => !v)}
          style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
        >
          <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 16 }}>+</Text>
        </Pressable>
      </View>
    );
  }

  function renderSavingsPickerList() {
    const selectedSet = new Set(
      (data?.categories ?? []).filter((c) => c.category_type === "savings").map((c) => c.category)
    );
    const filtered = availableAssetAccounts.filter((a) => !selectedSet.has(a));
    if (filtered.length === 0) {
      return (
        <View style={{ paddingVertical: theme.spacing.sm, paddingLeft: theme.spacing.md }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}>
            No more asset accounts available
          </Text>
        </View>
      );
    }
    return (
      <ScrollView style={{ maxHeight: 200, borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radius.sm, marginBottom: theme.spacing.sm }}>
        {filtered.map((account) => (
          <Pressable
            key={account}
            onPress={() => { onAddSavingsAccount(account); setSavingsPickerOpen(false); }}
            style={{ paddingVertical: theme.spacing.xs, paddingHorizontal: theme.spacing.md, borderBottomWidth: 1, borderBottomColor: `${theme.colors.border}44` }}
          >
            <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }} numberOfLines={1}>
              {account}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    );
  }

  function renderSavingsRow(cat: BudgetSpreadsheetCategory, isSavings: boolean) {
    const month = selectedMonth;
    const estimate = cat.recommended_cad;
    const budget = cat.budgets[month] ?? cat.recommended_cad;
    const actual = isSavings ? null : (cat.actuals[month] ?? null);
    const remaining = actual !== null ? budget - actual : null;
    const key = getCellKey(month, cat.category);
    const hasOverride = cat.overrides[month] !== undefined;
    const editingVal = editingValues.get(key);
    const displayValue = editingVal !== undefined ? editingVal : hasOverride ? String(Math.round(cat.overrides[month])) : "";

    let diffText = "\u2014";
    let diffColor = theme.colors.textMuted;
    if (hasOverride && estimate !== 0) {
      const overrideVal = cat.overrides[month];
      const pctDiff = ((overrideVal - estimate) / Math.abs(estimate)) * 100;
      diffText = `${pctDiff >= 0 ? "+" : ""}${Math.round(pctDiff)}%`;
      diffColor = pctDiff <= 0 ? theme.semantic.savings : theme.colors.danger;
    }

    return (
      <View
        key={cat.category}
        style={{
          flexDirection: "row",
          paddingVertical: theme.spacing.xs,
          borderBottomWidth: 1,
          borderBottomColor: `${theme.colors.border}44`,
          alignItems: "center",
        }}
      >
        <View style={{ width: WF_COL_CATEGORY, paddingLeft: theme.spacing.md, flexDirection: "row", alignItems: "center" }}>
          <Text
            style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize, flex: 1 }}
            numberOfLines={1}
          >
            {resolveDisplayName(cat.category)}
          </Text>
          <Pressable onPress={() => onRemoveSavingsAccount(cat.category)} style={{ paddingHorizontal: 4 }}>
            <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody, fontSize: 14 }}>{"\u2212"}</Text>
          </Pressable>
        </View>
        <View style={{ width: WF_COL_EST, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {formatCad.format(estimate)}
          </Text>
        </View>
        <View style={{ width: WF_COL_NUM, paddingHorizontal: 2 }}>
          <TextInput
            value={displayValue}
            placeholder={String(Math.round(budget))}
            placeholderTextColor={theme.colors.textMuted}
            inputMode="numeric"
            onChangeText={(val) => handleCellChange(month, cat.category, val)}
            onBlur={() => handleCellBlur(month, cat.category)}
            style={{
              color: hasOverride ? theme.colors.accentPrimary : theme.colors.textPrimary,
              fontFamily: theme.typography.familyMono,
              fontSize: theme.typography.bodySize,
              textAlign: "right",
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.sm,
              paddingHorizontal: 4,
              paddingVertical: 2,
              backgroundColor: theme.colors.surfaceElevated,
            }}
          />
        </View>
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {actual !== null ? formatCad.format(actual) : "\u2014"}
          </Text>
        </View>
        <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
          <Text
            style={{
              color: remaining !== null && remaining < 0 ? theme.colors.danger : theme.colors.textMuted,
              fontFamily: theme.typography.familyMono,
              fontSize: theme.typography.bodySize,
            }}
          >
            {remaining !== null ? formatCad.format(remaining) : "\u2014"}
          </Text>
        </View>
        <View style={{ width: WF_COL_NUM }} />
        <View style={{ width: WF_COL_DIFF, alignItems: "flex-end" }}>
          <Text style={{ color: diffColor, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
            {diffText}
          </Text>
        </View>
      </View>
    );
  }

  function renderSavingsSectionHeaderAnnual() {
    return (
      <View
        style={{
          flexDirection: "row",
          backgroundColor: `${theme.colors.border}55`,
          paddingVertical: theme.spacing.xs,
          marginTop: theme.spacing.sm,
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={{ width: COL_CATEGORY_WIDTH }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            Savings
          </Text>
        </View>
        <Pressable
          onPress={() => setSavingsPickerOpen((v) => !v)}
          style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
        >
          <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 16 }}>+</Text>
        </Pressable>
        {months.map((month) => (
          <View key={month} style={{ width: COL_MONTH_WIDTH }} />
        ))}
      </View>
    );
  }

  function renderSavingsRowAnnual(cat: BudgetSpreadsheetCategory) {
    return (
      <View key={cat.category}>
        <View style={{ flexDirection: "row", paddingVertical: theme.spacing.xs, borderBottomWidth: 1, borderBottomColor: `${theme.colors.border}44` }}>
          <View style={{ width: COL_CATEGORY_WIDTH, justifyContent: "center", flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <Text
                style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}
                numberOfLines={1}
              >
                {resolveDisplayName(cat.category)}
              </Text>
              <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: 10 }}>
                rec. {formatCad.format(cat.recommended_cad)}
              </Text>
            </View>
            <Pressable onPress={() => onRemoveSavingsAccount(cat.category)} style={{ paddingHorizontal: 4 }}>
              <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody, fontSize: 14 }}>{"\u2212"}</Text>
            </Pressable>
          </View>
          {months.map((month) => {
            const cellKey = getCellKey(month, cat.category);
            const hasOverride = cat.overrides[month] !== undefined;
            const budget = cat.budgets[month] ?? cat.recommended_cad;
            const editingVal = editingValues.get(cellKey);
            const displayValue =
              editingVal !== undefined ? editingVal : hasOverride ? String(Math.round(cat.overrides[month])) : "";
            return (
              <View key={month} style={{ width: COL_MONTH_WIDTH, paddingHorizontal: 2 }}>
                <TextInput
                  value={displayValue}
                  placeholder={String(Math.round(budget))}
                  placeholderTextColor={theme.colors.textMuted}
                  keyboardType="numeric"
                  selectTextOnFocus
                  onChangeText={(val) => handleCellChange(month, cat.category, val)}
                  onBlur={() => handleCellBlur(month, cat.category)}
                  style={{
                    color: hasOverride ? theme.colors.accentPrimary : theme.colors.textPrimary,
                    fontFamily: theme.typography.familyMono,
                    fontSize: theme.typography.bodySize,
                    textAlign: "right",
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radius.sm,
                    paddingHorizontal: 4,
                    paddingVertical: 2,
                    backgroundColor: theme.colors.surfaceElevated,
                  }}
                />
              </View>
            );
          })}
        </View>
        <View style={{ flexDirection: "row", paddingVertical: 2, marginBottom: theme.spacing.xs }}>
          <View style={{ width: COL_CATEGORY_WIDTH }}>
            <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: 10 }}>actual</Text>
          </View>
          {months.map((month) => {
            const actual = cat.actuals[month];
            return (
              <View key={month} style={{ width: COL_MONTH_WIDTH, alignItems: "flex-end" }}>
                <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: 10 }}>
                  {actual !== undefined ? formatCad.format(actual) : "\u2014"}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  function renderMonthlyWaterfall() {
    const month = selectedMonth;
    const actualIncome = spreadsheet.income_by_month[month] ?? 0;
    const incomeCategories = spreadsheet.income_categories_by_month?.[month] ?? {};
    const incomeBudgets = spreadsheet.income_budgets_by_month?.[month] ?? {};
    const sortByBudgetDesc = (cats: BudgetSpreadsheetCategory[]) =>
      [...cats].sort((a, b) => (b.budgets[month] ?? b.recommended_cad) - (a.budgets[month] ?? a.recommended_cad));

    const fixedCats = sortByBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "fixed"));
    const nonMonthlyFixedCats = sortByBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "non_monthly_fixed"));
    const savingsCats = sortByBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "savings"));
    const discCats = sortByBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "discretionary"));

    const fixedBudgeted = fixedCats.reduce((s, c) => s + (c.budgets[month] ?? c.recommended_cad), 0);
    const fixedActual = fixedCats.reduce((s, c) => s + (c.actuals[month] ?? 0), 0);
    const nmfBudgeted = nonMonthlyFixedCats.reduce((s, c) => s + (c.budgets[month] ?? c.recommended_cad), 0);
    const nmfActual = nonMonthlyFixedCats.reduce((s, c) => s + (c.actuals[month] ?? 0), 0);
    const savingsBudgeted = savingsCats.reduce((s, c) => s + (c.budgets[month] ?? c.recommended_cad), 0);
    const discBudgeted = discCats.reduce((s, c) => s + (c.budgets[month] ?? c.recommended_cad), 0);
    const discActual = discCats.reduce((s, c) => s + (c.actuals[month] ?? 0), 0);

    // Income: merge all categories from budgets and actuals, sorted by descending budgeted amount
    const allIncomeCategories = Array.from(new Set([...Object.keys(incomeBudgets), ...Object.keys(incomeCategories)]))
      .sort((a, b) => (incomeBudgets[b] ?? 0) - (incomeBudgets[a] ?? 0));
    const budgetedIncomeTotal = Object.values(incomeBudgets).reduce((s, v) => s + v, 0);
    const actualIncomeTotal = actualIncome;

    const balanceAfterIncome = budgetedIncomeTotal;
    const balanceAfterFixed = balanceAfterIncome - fixedBudgeted;
    const balanceAfterNmf = balanceAfterFixed - nmfBudgeted;
    const balanceAfterSavings = balanceAfterNmf - savingsBudgeted;
    const balanceAfterDisc = balanceAfterSavings - discBudgeted;

    function renderAllocationPie() {
      const allSlices = [
        { x: "Fixed", y: fixedBudgeted, color: theme.semantic.expenses },
        { x: "Non-Monthly Fixed", y: nmfBudgeted, color: theme.colors.warning },
        { x: "Savings", y: savingsBudgeted, color: theme.semantic.savings },
        { x: "Discretionary", y: discBudgeted, color: theme.colors.accentSecondary },
        ...(balanceAfterDisc > 0 ? [{ x: "Unallocated", y: balanceAfterDisc, color: theme.colors.textMuted }] : []),
      ].filter(s => s.y > 0);

      const piePoints = allSlices.map(s => ({ x: s.x, y: s.y }));
      const pieColors = allSlices.map(s => s.color);

      return (
        <PieSeries
          points={piePoints}
          size={200}
          colors={pieColors}
          theme={theme}
          valueFormatter={(point) => {
            const pct = budgetedIncomeTotal > 0 ? Math.round(point.y / budgetedIncomeTotal * 100) : 0;
            return `${point.x}: ${formatCad.format(point.y)} (${pct}%)`;
          }}
        />
      );
    }

    return (
      <Card theme={theme} raised style={{ gap: theme.spacing.md }}>
        <SectionHeader theme={theme} title="Monthly Waterfall" />
        {renderMonthNavigator()}
        {renderUnallocatedBanner()}
        <ScrollView horizontal showsHorizontalScrollIndicator keyboardShouldPersistTaps="handled">
          <View>
            {renderWaterfallHeader()}

            {/* Income section — editable budgeted column */}
            {renderWaterfallSectionHeader("Income")}
            {!collapsedSections.has("Income") && allIncomeCategories.map((cat) => {
              const estimate = spreadsheet.income_estimates?.[cat] ?? 0;
              const budgetedAmt = incomeBudgets[cat] ?? estimate;
              const actualAmt = incomeCategories[cat] ?? null;
              const remaining = actualAmt !== null ? budgetedAmt - actualAmt : null;
              const incomeCellKey = getCellKey(month, cat);
              const incomeEditingVal = editingValues.get(incomeCellKey);
              const hasIncomeOverride = incomeBudgets[cat] !== undefined && Math.abs((incomeBudgets[cat] ?? 0) - estimate) > 0.01;
              const displayIncomeValue = incomeEditingVal !== undefined ? incomeEditingVal : hasIncomeOverride ? String(Math.round(incomeBudgets[cat])) : "";

              // % diff for income: show when override differs from estimate, or while editing
              let diffText = "\u2014";
              let diffColor = theme.colors.textMuted;
              const diffSource = incomeEditingVal !== undefined && incomeEditingVal.trim() !== "" ? parseFloat(incomeEditingVal) : hasIncomeOverride ? incomeBudgets[cat] : NaN;
              if (!isNaN(diffSource) && estimate !== 0) {
                const pctDiff = ((diffSource - estimate) / Math.abs(estimate)) * 100;
                diffText = `${pctDiff >= 0 ? "+" : ""}${Math.round(pctDiff)}%`;
                // For income: positive diff (earning more) is good
                diffColor = pctDiff >= 0 ? theme.semantic.savings : theme.colors.danger;
              }

              return (
                <View
                  key={cat}
                  style={{
                    flexDirection: "row",
                    paddingVertical: theme.spacing.xs,
                    borderBottomWidth: 1,
                    borderBottomColor: `${theme.colors.border}44`,
                    alignItems: "center",
                  }}
                >
                  <View style={{ width: WF_COL_CATEGORY, paddingLeft: theme.spacing.md }}>
                    <Text
                      style={{ color: theme.semantic.income, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}
                      numberOfLines={1}
                    >
                      {resolveDisplayName(cat)}
                    </Text>
                  </View>
                  {/* Estimate */}
                  <View style={{ width: WF_COL_EST, alignItems: "flex-end" }}>
                    <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                      {formatCad.format(estimate)}
                    </Text>
                  </View>
                  {/* Budgeted — editable */}
                  <View style={{ width: WF_COL_NUM, paddingHorizontal: 2 }}>
                    <TextInput
                      value={displayIncomeValue}
                      placeholder={String(Math.round(budgetedAmt))}
                      placeholderTextColor={theme.colors.textMuted}
                      inputMode="numeric"
                      onChangeText={(val) => handleCellChange(month, cat, val)}
                      onBlur={() => handleCellBlur(month, cat)}
                      style={{
                        color: theme.semantic.income,
                        fontFamily: theme.typography.familyMono,
                        fontSize: theme.typography.bodySize,
                        textAlign: "right",
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        borderRadius: theme.radius.sm,
                        paddingHorizontal: 4,
                        paddingVertical: 2,
                        backgroundColor: theme.colors.surfaceElevated,
                      }}
                    />
                  </View>
                  {/* Actual */}
                  <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
                    <Text style={{ color: theme.semantic.income, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                      {actualAmt !== null ? formatCad.format(actualAmt) : "\u2014"}
                    </Text>
                  </View>
                  {/* Remaining */}
                  <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
                    <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                      {remaining !== null ? formatCad.format(remaining) : "\u2014"}
                    </Text>
                  </View>
                  <View style={{ width: WF_COL_NUM }} />
                  {/* % Diff */}
                  <View style={{ width: WF_COL_DIFF, alignItems: "flex-end" }}>
                    <Text style={{ color: diffColor, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                      {diffText}
                    </Text>
                  </View>
                </View>
              );
            })}
            {renderWaterfallSubtotal("Total Income", budgetedIncomeTotal, actualIncomeTotal, budgetedIncomeTotal - actualIncomeTotal, balanceAfterIncome)}

            {/* Separator */}
            <View style={{ borderBottomWidth: 1, borderBottomColor: theme.colors.border, marginVertical: theme.spacing.xs }} />

            {/* Fixed Expenses */}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>{renderWaterfallSectionHeader("Fixed Expenses")}</View>
              <Pressable
                onPress={() => setCategorySettingsOpen((v) => !v)}
                style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 14 }}>
                  {categorySettingsOpen ? "\u2715" : "\u2699"}
                </Text>
              </Pressable>
            </View>
            {categorySettingsOpen && renderCategorySettingsPanel()}
            {!collapsedSections.has("Fixed Expenses") && fixedCats.map((cat) => renderWaterfallCategoryRow(cat, false))}
            {renderWaterfallSubtotal("Fixed Total", fixedBudgeted, fixedActual, fixedBudgeted - fixedActual, balanceAfterFixed)}

            <View style={{ borderBottomWidth: 1, borderBottomColor: theme.colors.border, marginVertical: theme.spacing.xs }} />

            {/* Non-Monthly Fixed */}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>{renderWaterfallSectionHeader("Non-Monthly Fixed")}</View>
              <Pressable
                onPress={() => setCategorySettingsOpen((v) => !v)}
                style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 14 }}>
                  {categorySettingsOpen ? "\u2715" : "\u2699"}
                </Text>
              </Pressable>
            </View>
            {categorySettingsOpen && renderCategorySettingsPanel()}
            {!collapsedSections.has("Non-Monthly Fixed") && nonMonthlyFixedCats.map((cat) => renderWaterfallCategoryRow(cat, false))}
            {renderWaterfallSubtotal("Non-Monthly Fixed Total", nmfBudgeted, nmfActual, nmfBudgeted - nmfActual, balanceAfterNmf)}
            <View style={{ borderBottomWidth: 1, borderBottomColor: theme.colors.border, marginVertical: theme.spacing.xs }} />

            {/* Savings */}
            {renderSavingsSectionHeader()}
            {savingsPickerOpen && renderSavingsPickerList()}
            {!collapsedSections.has("Savings") && savingsCats.length === 0 && (
              <View style={{ paddingVertical: theme.spacing.sm, paddingLeft: theme.spacing.md }}>
                <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize, fontStyle: "italic" }}>
                  Tap + to add savings accounts
                </Text>
              </View>
            )}
            {!collapsedSections.has("Savings") && savingsCats.map((cat) => renderSavingsRow(cat, true))}
            {renderWaterfallSubtotal("Savings Total", savingsBudgeted, null, null, balanceAfterSavings)}

            <View style={{ borderBottomWidth: 1, borderBottomColor: theme.colors.border, marginVertical: theme.spacing.xs }} />

            {/* Discretionary */}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>{renderWaterfallSectionHeader("Discretionary")}</View>
              <Pressable
                onPress={() => setCategorySettingsOpen((v) => !v)}
                style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 14 }}>
                  {categorySettingsOpen ? "\u2715" : "\u2699"}
                </Text>
              </Pressable>
            </View>
            {categorySettingsOpen && renderCategorySettingsPanel()}
            {!collapsedSections.has("Discretionary") && discCats.map((cat) => renderWaterfallCategoryRow(cat, false))}
            {renderWaterfallSubtotal("Discretionary Total", discBudgeted, discActual, discBudgeted - discActual, balanceAfterDisc)}

            {/* Unallocated footer */}
            <View
              style={{
                flexDirection: "row",
                paddingVertical: theme.spacing.sm,
                borderTopWidth: 2,
                borderTopColor: theme.colors.textPrimary,
                marginTop: theme.spacing.xs,
              }}
            >
              <View style={{ width: WF_COL_CATEGORY }}>
                <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
                  Unallocated
                </Text>
              </View>
              <View style={{ width: WF_COL_EST }} />
              <View style={{ width: WF_COL_NUM }} />
              <View style={{ width: WF_COL_NUM }} />
              <View style={{ width: WF_COL_NUM }} />
              <View style={{ width: WF_COL_NUM, alignItems: "flex-end" }}>
                <Text
                  style={{
                    color: balanceAfterDisc > 0 ? theme.colors.warning : balanceAfterDisc === 0 ? theme.semantic.savings : theme.colors.danger,
                    fontFamily: theme.typography.familyMono,
                    fontSize: theme.typography.bodySize,
                    fontWeight: "bold",
                  }}
                >
                  {formatCad.format(balanceAfterDisc)}
                </Text>
              </View>
              <View style={{ width: WF_COL_DIFF }} />
            </View>
          </View>
        </ScrollView>
        <View style={{ alignItems: "center", marginTop: theme.spacing.md }}>
          {renderAllocationPie()}
        </View>
      </Card>
    );
  }

  // ─── Annual Spreadsheet View ────────────────────────────────────────

  function renderColumnHeader() {
    return (
      <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: theme.colors.border, paddingBottom: theme.spacing.xs }}>
        <View style={{ width: COL_CATEGORY_WIDTH }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            Category
          </Text>
        </View>
        {months.map((month, i) => (
          <View key={month} style={{ width: COL_MONTH_WIDTH, alignItems: "flex-end" }}>
            <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
              {MONTH_LABELS[i]}
            </Text>
          </View>
        ))}
      </View>
    );
  }

  function renderSectionHeader(label: string) {
    return (
      <View
        style={{
          flexDirection: "row",
          backgroundColor: `${theme.colors.border}55`,
          paddingVertical: theme.spacing.xs,
          marginTop: theme.spacing.sm,
        }}
      >
        <View style={{ width: COL_CATEGORY_WIDTH }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            {label}
          </Text>
        </View>
        {months.map((month) => (
          <View key={month} style={{ width: COL_MONTH_WIDTH }} />
        ))}
      </View>
    );
  }

  function renderCategoryRow(cat: BudgetSpreadsheetCategory) {
    return (
      <View key={cat.category}>
        {/* Budget input row */}
        <View style={{ flexDirection: "row", paddingVertical: theme.spacing.xs, borderBottomWidth: 1, borderBottomColor: `${theme.colors.border}44` }}>
          <View style={{ width: COL_CATEGORY_WIDTH, justifyContent: "center", flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <Text
                style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}
                numberOfLines={1}
              >
                {resolveDisplayName(cat.category)}
              </Text>
              <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: 10 }}>
                rec. {formatCad.format(cat.recommended_cad)}
              </Text>
            </View>
            <Pressable onPress={() => onHideCategory(cat.category)} style={{ paddingHorizontal: 4 }}>
              <Text style={{ color: theme.colors.danger, fontFamily: theme.typography.familyBody, fontSize: 14 }}>{"\u2212"}</Text>
            </Pressable>
          </View>
          {months.map((month) => {
            const key = getCellKey(month, cat.category);
            const hasOverride = cat.overrides[month] !== undefined;
            const actual = cat.actuals[month] ?? 0;
            const budget = cat.budgets[month] ?? cat.recommended_cad;
            const isOverBudget = actual > budget;
            const editingVal = editingValues.get(key);
            const displayValue =
              editingVal !== undefined ? editingVal : hasOverride ? String(Math.round(cat.overrides[month])) : "";
            return (
              <View
                key={month}
                style={{
                  width: COL_MONTH_WIDTH,
                  paddingHorizontal: 2,
                  backgroundColor: isOverBudget ? `${theme.colors.danger}18` : "transparent",
                }}
              >
                <TextInput
                  value={displayValue}
                  placeholder={String(Math.round(budget))}
                  placeholderTextColor={theme.colors.textMuted}
                  keyboardType="numeric"
                  selectTextOnFocus
                  onChangeText={(val) => handleCellChange(month, cat.category, val)}
                  onBlur={() => handleCellBlur(month, cat.category)}
                  style={{
                    color: hasOverride ? theme.colors.accentPrimary : theme.colors.textPrimary,
                    fontFamily: theme.typography.familyMono,
                    fontSize: theme.typography.bodySize,
                    textAlign: "right",
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radius.sm,
                    paddingHorizontal: 4,
                    paddingVertical: 2,
                    backgroundColor: theme.colors.surfaceElevated,
                  }}
                />
              </View>
            );
          })}
        </View>
        {/* Actuals row */}
        <View style={{ flexDirection: "row", paddingVertical: 2, marginBottom: theme.spacing.xs }}>
          <View style={{ width: COL_CATEGORY_WIDTH }}>
            <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: 10 }}>actual</Text>
          </View>
          {months.map((month) => {
            const actual = cat.actuals[month];
            return (
              <View key={month} style={{ width: COL_MONTH_WIDTH, alignItems: "flex-end" }}>
                <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyMono, fontSize: 10 }}>
                  {actual !== undefined ? formatCad.format(actual) : "\u2014"}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  function renderSubtotalRow(label: string, cats: BudgetSpreadsheetCategory[]) {
    return (
      <View style={{ flexDirection: "row", paddingVertical: theme.spacing.xs, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
        <View style={{ width: COL_CATEGORY_WIDTH }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
            {label}
          </Text>
        </View>
        {months.map((month) => {
          const total = cats.reduce((sum, c) => sum + (c.budgets[month] ?? c.recommended_cad), 0);
          return (
            <View key={month} style={{ width: COL_MONTH_WIDTH, alignItems: "flex-end" }}>
              <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                {formatCad.format(total)}
              </Text>
            </View>
          );
        })}
      </View>
    );
  }

  function renderAnnualSummaryRows() {
    return (
      <>
        {/* Income row */}
        <View style={{ flexDirection: "row", paddingVertical: theme.spacing.xs }}>
          <View style={{ width: COL_CATEGORY_WIDTH }}>
            <Text style={{ color: theme.semantic.income, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize }}>
              Income
            </Text>
          </View>
          {months.map((month) => {
            const income = spreadsheet.income_by_month[month] ?? 0;
            return (
              <View key={month} style={{ width: COL_MONTH_WIDTH, alignItems: "flex-end" }}>
                <Text style={{ color: theme.semantic.income, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                  {income > 0 ? formatCad.format(income) : "\u2014"}
                </Text>
              </View>
            );
          })}
        </View>
        {/* Unallocated row */}
        <View style={{ flexDirection: "row", paddingVertical: theme.spacing.xs, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
          <View style={{ width: COL_CATEGORY_WIDTH }}>
            <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyHeading, fontSize: theme.typography.bodySize }}>
              Unallocated
            </Text>
          </View>
          {months.map((month) => {
            const summary = spreadsheet.summary_by_month[month];
            const unallocated = summary?.unallocated_cad ?? null;
            const color = unallocated !== null && unallocated >= 0 ? theme.semantic.savings : theme.colors.danger;
            return (
              <View key={month} style={{ width: COL_MONTH_WIDTH, alignItems: "flex-end" }}>
                <Text style={{ color, fontFamily: theme.typography.familyMono, fontSize: theme.typography.bodySize }}>
                  {unallocated !== null ? formatCad.format(unallocated) : "\u2014"}
                </Text>
              </View>
            );
          })}
        </View>
      </>
    );
  }

  function renderAnnualYearNavigator() {
    const numYear = parseInt(spreadsheet.year, 10);
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.spacing.md, justifyContent: "center" }}>
        <Pressable onPress={() => onYearChange(String(numYear - 1))} style={{ padding: theme.spacing.sm }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: 18 }}>
            {"\u2039"}
          </Text>
        </Pressable>
        <Text
          style={{
            color: theme.colors.textPrimary,
            fontFamily: theme.typography.familyHeading,
            fontSize: theme.typography.headingSize,
            minWidth: 60,
            textAlign: "center",
          }}
        >
          {spreadsheet.year}
        </Text>
        <Pressable onPress={() => onYearChange(String(numYear + 1))} style={{ padding: theme.spacing.sm }}>
          <Text style={{ color: theme.colors.textPrimary, fontFamily: theme.typography.familyBody, fontSize: 18 }}>
            {"\u203A"}
          </Text>
        </Pressable>
      </View>
    );
  }

  function renderAnnualTable() {
    const sortByMeanBudgetDesc = (cats: BudgetSpreadsheetCategory[]) =>
      [...cats].sort((a, b) => {
        const meanA = months.reduce((s, m) => s + (a.budgets[m] ?? a.recommended_cad), 0) / months.length;
        const meanB = months.reduce((s, m) => s + (b.budgets[m] ?? b.recommended_cad), 0) / months.length;
        return meanB - meanA;
      });

    const fixedCats = sortByMeanBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "fixed"));
    const nmfCats = sortByMeanBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "non_monthly_fixed"));
    const savingsCats = sortByMeanBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "savings"));
    const discCats = sortByMeanBudgetDesc(spreadsheet.categories.filter((c) => c.category_type === "discretionary"));
    return (
      <Card theme={theme} raised style={{ gap: theme.spacing.md }}>
        <SectionHeader theme={theme} title="Annual Budget" />
        {renderAnnualYearNavigator()}
        <ScrollView horizontal showsHorizontalScrollIndicator keyboardShouldPersistTaps="handled">
          <View>
            {renderColumnHeader()}

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>{renderSectionHeader("Fixed Expenses")}</View>
              <Pressable
                onPress={() => setCategorySettingsOpen((v) => !v)}
                style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 14 }}>
                  {categorySettingsOpen ? "\u2715" : "\u2699"}
                </Text>
              </Pressable>
            </View>
            {categorySettingsOpen && renderCategorySettingsPanel()}
            {fixedCats.map((cat) => renderCategoryRow(cat))}
            {renderSubtotalRow("Fixed Total", fixedCats)}

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>{renderSectionHeader("Non-Monthly Fixed")}</View>
              <Pressable
                onPress={() => setCategorySettingsOpen((v) => !v)}
                style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 14 }}>
                  {categorySettingsOpen ? "\u2715" : "\u2699"}
                </Text>
              </Pressable>
            </View>
            {categorySettingsOpen && renderCategorySettingsPanel()}
            {nmfCats.map((cat) => renderCategoryRow(cat))}
            {renderSubtotalRow("Non-Monthly Fixed Total", nmfCats)}

            {renderSavingsSectionHeaderAnnual()}
            {savingsPickerOpen && renderSavingsPickerList()}
            {savingsCats.length === 0 && (
              <View style={{ paddingVertical: theme.spacing.sm, paddingLeft: theme.spacing.md }}>
                <Text style={{ color: theme.colors.textMuted, fontFamily: theme.typography.familyBody, fontSize: theme.typography.bodySize, fontStyle: "italic" }}>
                  Tap + to add savings accounts
                </Text>
              </View>
            )}
            {savingsCats.map((cat) => renderSavingsRowAnnual(cat))}
            {savingsCats.length > 0 && renderSubtotalRow("Savings Total", savingsCats)}
            {renderAnnualSummaryRows()}

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}>{renderSectionHeader("Discretionary Expenses")}</View>
              <Pressable
                onPress={() => setCategorySettingsOpen((v) => !v)}
                style={{ paddingHorizontal: theme.spacing.md, paddingVertical: 2 }}
              >
                <Text style={{ color: theme.colors.accentPrimary, fontFamily: theme.typography.familyBody, fontSize: 14 }}>
                  {categorySettingsOpen ? "\u2715" : "\u2699"}
                </Text>
              </Pressable>
            </View>
            {categorySettingsOpen && renderCategorySettingsPanel()}
            {discCats.map((cat) => renderCategoryRow(cat))}
            {renderSubtotalRow("Discretionary Total", discCats)}
          </View>
        </ScrollView>
      </Card>
    );
  }

  return (
    <View style={{ gap: theme.spacing.lg }}>
      <Card theme={theme} raised>
        <SegmentedControl<ViewMode>
          theme={theme}
          value={viewMode}
          options={[
            { key: "monthly", label: "Monthly" },
            { key: "annual", label: "Annual" },
          ]}
          onChange={setViewMode}
          ariaLabel="Budget view mode"
        />
      </Card>
      {viewMode === "monthly" ? renderMonthlyWaterfall() : renderAnnualTable()}
    </View>
  );
}
