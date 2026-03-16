import React from "react";
import { SpendingDrilldownCategory } from "@beancount/api-client";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { BarSeries } from "../../charts/BarSeries";
import { MultiLineSeries, MultiLineSeriesSeries } from "../../charts/MultiLineSeries";
import { PieSeries } from "../../charts/PieSeries";
import { Card, SectionHeader } from "../../components";
import { DashboardTheme } from "../../theme/types";
import { XYPoint } from "../types";

type TransactionRow = { posting_date: string; payee: string; narration: string; amount_cad: number };

export function ExpensesScreen(props: {
  theme: DashboardTheme;
  loading: boolean;
  spendingByMonth: XYPoint[];
  selectedSpendingMonth: string | null;
  spendingSelectedSummary: string | null;
  spendingHoverSummary: string | null;
  setSelectedSpendingMonth: (month: string) => void;
  setHoveredSpendingMonth: (month: string | null) => void;
  expenseTrendSeries: MultiLineSeriesSeries[];
  visibleExpenseTrendSeries: MultiLineSeriesSeries[];
  selectedExpenseTrendMonth: string | null;
  setSelectedExpenseTrendMonth: (month: string | null) => void;
  setHoveredExpenseTrendMonth: (month: string | null) => void;
  expenseTrendSelectedSummary: string | null;
  expenseTrendHoverSummary: string | null;
  defaultVisibleExpenseTrendCategories: string[];
  setVisibleExpenseTrendCategories: React.Dispatch<React.SetStateAction<string[]>>;
  visibleExpenseTrendCategorySet: Set<string>;
  spendingDrilldownLoading: boolean;
  spendingDrilldownError: string | null;
  spendingDrilldownCategories: SpendingDrilldownCategory[];
  spendingDrilldownPiePoints: XYPoint[];
  selectedSpendingDrilldown: SpendingDrilldownCategory | null;
  hoveredSpendingDrilldownSummary: string | null;
  setSelectedSpendingDrilldownCategory: (category: string) => void;
  setHoveredSpendingDrilldownCategory: (category: string | null) => void;
  formatCad: Intl.NumberFormat;
  resolveDisplayName: (category: string) => string;
  renderTransactionList: (rows: TransactionRow[]) => React.ReactNode;
}) {
  return (
    <View style={{ gap: 16 }}>
      <Card theme={props.theme} raised>
        <SectionHeader
          theme={props.theme}
          title="Monthly Spending"
          subtitle="Select a month to inspect top categories and transactions."
        />
        {props.loading && props.spendingByMonth.length === 0 ? (
          <View
            style={{
              paddingVertical: props.theme.spacing.md,
              alignItems: "center",
              justifyContent: "center",
              gap: props.theme.spacing.sm,
            }}
          >
            <ActivityIndicator color={props.theme.semantic.expenses} />
            <Text style={{ color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
              Loading monthly spending...
            </Text>
          </View>
        ) : (
          <BarSeries
            points={props.spendingByMonth}
            color={props.theme.semantic.expenses}
            theme={props.theme}
            selectedX={props.selectedSpendingMonth}
            valueFormatter={(point) => `${point.x}: ${props.formatCad.format(point.y)}`}
            onSelectPoint={(point) => {
              props.setSelectedSpendingMonth(point.x);
            }}
            onHoverPoint={(point) => {
              props.setHoveredSpendingMonth(point?.x ?? null);
            }}
          />
        )}
        {props.spendingSelectedSummary ? (
          <Text
            style={{
              marginTop: props.theme.spacing.sm,
              color: props.theme.colors.textSecondary,
              fontFamily: props.theme.typography.familyBody,
            }}
          >
            Selected month: {props.spendingSelectedSummary}
          </Text>
        ) : null}
        {props.spendingHoverSummary && props.spendingHoverSummary !== props.spendingSelectedSummary ? (
          <Text
            style={{
              marginTop: props.theme.spacing.xs,
              color: props.theme.colors.textMuted,
              fontFamily: props.theme.typography.familyBody,
            }}
          >
            Hover preview: {props.spendingHoverSummary}
          </Text>
        ) : null}
        <Text
          style={{
            marginTop: props.theme.spacing.sm,
            color: props.theme.colors.textMuted,
            fontFamily: props.theme.typography.familyBody,
          }}
        >
          Months: {props.spendingByMonth.length}
        </Text>
      </Card>

      <Card theme={props.theme} raised>
        <SectionHeader
          theme={props.theme}
          title="Expense Category Trends"
          subtitle="Select a month for a pinned summary, then toggle categories."
        />
        <MultiLineSeries
          series={props.visibleExpenseTrendSeries}
          theme={props.theme}
          emptyText={props.expenseTrendSeries.length === 0 ? "No category trend data in this range." : "No categories selected"}
          onHoverMonth={(month) => {
            props.setHoveredExpenseTrendMonth(month);
            if (month) {
              props.setSelectedExpenseTrendMonth(month);
            }
          }}
          onSelectMonth={(month) => {
            props.setSelectedExpenseTrendMonth(month);
          }}
          selectedMonth={props.selectedExpenseTrendMonth}
          valueFormatter={(value) => props.formatCad.format(value)}
        />
        {props.expenseTrendSelectedSummary ? (
          <Text style={{ marginTop: props.theme.spacing.sm, color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
            Selected month: {props.expenseTrendSelectedSummary}
          </Text>
        ) : null}
        {props.expenseTrendHoverSummary && props.expenseTrendHoverSummary !== props.expenseTrendSelectedSummary ? (
          <Text style={{ marginTop: props.theme.spacing.xs, color: props.theme.colors.textMuted, fontFamily: props.theme.typography.familyBody }}>
            Hover preview: {props.expenseTrendHoverSummary}
          </Text>
        ) : null}

        <View style={{ marginTop: props.theme.spacing.sm, flexDirection: "row", flexWrap: "wrap", gap: props.theme.spacing.sm }}>
          <Pressable
            onPress={() => {
              props.setVisibleExpenseTrendCategories(props.defaultVisibleExpenseTrendCategories);
            }}
            style={{
              borderRadius: props.theme.radius.md,
              paddingVertical: props.theme.spacing.sm,
              paddingHorizontal: props.theme.spacing.md,
              backgroundColor: props.theme.colors.chipIdleBg,
              borderWidth: 1,
              borderColor: props.theme.colors.border,
            }}
          >
            <Text style={{ color: props.theme.colors.chipIdleText, fontFamily: props.theme.typography.familyBody }}>Show top 6</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              props.setVisibleExpenseTrendCategories(props.expenseTrendSeries.map((series) => series.id));
            }}
            style={{
              borderRadius: props.theme.radius.md,
              paddingVertical: props.theme.spacing.sm,
              paddingHorizontal: props.theme.spacing.md,
              backgroundColor: props.theme.colors.chipIdleBg,
              borderWidth: 1,
              borderColor: props.theme.colors.border,
            }}
          >
            <Text style={{ color: props.theme.colors.chipIdleText, fontFamily: props.theme.typography.familyBody }}>Show all</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              props.setVisibleExpenseTrendCategories([]);
            }}
            style={{
              borderRadius: props.theme.radius.md,
              paddingVertical: props.theme.spacing.sm,
              paddingHorizontal: props.theme.spacing.md,
              backgroundColor: props.theme.colors.chipIdleBg,
              borderWidth: 1,
              borderColor: props.theme.colors.border,
            }}
          >
            <Text style={{ color: props.theme.colors.chipIdleText, fontFamily: props.theme.typography.familyBody }}>Hide all</Text>
          </Pressable>
        </View>

        {props.expenseTrendSeries.length > 0 ? (
          <View style={{ marginTop: props.theme.spacing.sm, flexDirection: "row", flexWrap: "wrap", gap: props.theme.spacing.sm }}>
            {props.expenseTrendSeries.map((series) => {
              const active = props.visibleExpenseTrendCategorySet.has(series.id);
              return (
                <Pressable
                  key={`expense-trend-chip-${series.id}`}
                  onPress={() => {
                    props.setVisibleExpenseTrendCategories((current) => {
                      if (current.includes(series.id)) {
                        return current.filter((category) => category !== series.id);
                      }
                      return [...current, series.id];
                    });
                  }}
                  style={{
                    borderRadius: props.theme.radius.md,
                    paddingVertical: props.theme.spacing.sm,
                    paddingHorizontal: props.theme.spacing.md,
                    borderWidth: 1,
                    borderColor: active ? series.color : props.theme.colors.border,
                    backgroundColor: active ? `${series.color}33` : props.theme.colors.chipIdleBg,
                  }}
                >
                  <Text
                    style={{
                      color: active ? props.theme.colors.textPrimary : props.theme.colors.chipIdleText,
                      fontFamily: props.theme.typography.familyBody,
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

      <Card theme={props.theme} raised>
        <SectionHeader
          theme={props.theme}
          title={`Spending Drilldown Pie (${props.selectedSpendingMonth ?? "N/A"})`}
          subtitle="Select a slice for transaction details."
        />

        {props.spendingDrilldownLoading ? (
          <ActivityIndicator />
        ) : props.spendingDrilldownError ? (
          <Text style={{ color: props.theme.colors.danger, fontFamily: props.theme.typography.familyBody }}>
            Drilldown error: {props.spendingDrilldownError}
          </Text>
        ) : props.spendingDrilldownCategories.length === 0 ? (
          <Text style={{ color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
            No drilldown categories for this month.
          </Text>
        ) : (
          <View style={{ gap: 8 }}>
            <PieSeries
              points={props.spendingDrilldownPiePoints}
              theme={props.theme}
              selectedX={props.selectedSpendingDrilldown?.category ?? null}
              valueFormatter={(point) => `${props.resolveDisplayName(point.x)}: ${props.formatCad.format(point.y)}`}
              onSelectPoint={(point) => {
                props.setSelectedSpendingDrilldownCategory(point.x);
              }}
              onHoverPoint={(point) => {
                props.setHoveredSpendingDrilldownCategory(point?.x ?? null);
              }}
            />
            {props.hoveredSpendingDrilldownSummary ? (
              <Text style={{ color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
                Hover preview: {props.hoveredSpendingDrilldownSummary}
              </Text>
            ) : null}
            {props.selectedSpendingDrilldown ? (
              <View style={{ marginTop: 4, gap: 6 }}>
                <Text
                  style={{
                    color: props.theme.colors.textPrimary,
                    fontFamily: props.theme.typography.familyHeading,
                    fontWeight: "600",
                  }}
                >
                  Selected: {props.resolveDisplayName(props.selectedSpendingDrilldown.category)} (
                  {props.formatCad.format(props.selectedSpendingDrilldown.amount_cad)})
                </Text>
                {props.renderTransactionList(props.selectedSpendingDrilldown.transactions)}
              </View>
            ) : null}
          </View>
        )}
      </Card>
    </View>
  );
}
