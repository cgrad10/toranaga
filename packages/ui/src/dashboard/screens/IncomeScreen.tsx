import React from "react";
import { IncomeDrilldownCategory } from "@beancount/api-client";
import { ActivityIndicator, Text, View } from "react-native";
import { BarSeries } from "../../charts/BarSeries";
import { PieSeries } from "../../charts/PieSeries";
import { Card, SectionHeader } from "../../components";
import { DashboardTheme } from "../../theme/types";
import { XYPoint } from "../types";

type TransactionRow = { posting_date: string; payee: string; narration: string; amount_cad: number };

export function IncomeScreen(props: {
  theme: DashboardTheme;
  loading: boolean;
  incomeByMonth: XYPoint[];
  selectedIncomeMonth: string | null;
  incomeSelectedSummary: string | null;
  incomeHoverSummary: string | null;
  formatCad: Intl.NumberFormat;
  incomeDrilldownLoading: boolean;
  incomeDrilldownError: string | null;
  incomeDrilldownCategories: IncomeDrilldownCategory[];
  incomeDrilldownPiePoints: XYPoint[];
  selectedIncomeDrilldown: IncomeDrilldownCategory | null;
  hoveredIncomeDrilldownSummary: string | null;
  setSelectedIncomeMonth: (month: string) => void;
  setHoveredIncomeMonth: (month: string | null) => void;
  setSelectedIncomeDrilldownCategory: (category: string) => void;
  setHoveredIncomeDrilldownCategory: (category: string | null) => void;
  resolveDisplayName: (category: string) => string;
  renderTransactionList: (rows: TransactionRow[]) => React.ReactNode;
}) {
  return (
    <View style={{ gap: 16 }}>
      <Card theme={props.theme} raised>
        <SectionHeader
          theme={props.theme}
          title="Monthly Income"
          subtitle="Select a month to inspect top categories and transactions."
        />
        {props.loading && props.incomeByMonth.length === 0 ? (
          <View
            style={{
              paddingVertical: props.theme.spacing.md,
              alignItems: "center",
              justifyContent: "center",
              gap: props.theme.spacing.sm,
            }}
          >
            <ActivityIndicator color={props.theme.semantic.income} />
            <Text style={{ color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
              Loading monthly income...
            </Text>
          </View>
        ) : (
          <BarSeries
            points={props.incomeByMonth}
            color={props.theme.semantic.income}
            theme={props.theme}
            selectedX={props.selectedIncomeMonth}
            valueFormatter={(point) => `${point.x}: ${props.formatCad.format(point.y)}`}
            onSelectPoint={(point) => {
              props.setSelectedIncomeMonth(point.x);
            }}
            onHoverPoint={(point) => {
              props.setHoveredIncomeMonth(point?.x ?? null);
            }}
          />
        )}
        {props.incomeSelectedSummary ? (
          <Text
            style={{
              marginTop: props.theme.spacing.sm,
              color: props.theme.colors.textSecondary,
              fontFamily: props.theme.typography.familyBody,
            }}
          >
            Selected month: {props.incomeSelectedSummary}
          </Text>
        ) : null}
        {props.incomeHoverSummary && props.incomeHoverSummary !== props.incomeSelectedSummary ? (
          <Text
            style={{
              marginTop: props.theme.spacing.xs,
              color: props.theme.colors.textMuted,
              fontFamily: props.theme.typography.familyBody,
            }}
          >
            Hover preview: {props.incomeHoverSummary}
          </Text>
        ) : null}
        <Text
          style={{
            marginTop: props.theme.spacing.sm,
            color: props.theme.colors.textMuted,
            fontFamily: props.theme.typography.familyBody,
          }}
        >
          Months: {props.incomeByMonth.length}
        </Text>
      </Card>

      <Card theme={props.theme} raised>
        <SectionHeader
          theme={props.theme}
          title={`Income Drilldown Pie (${props.selectedIncomeMonth ?? "N/A"})`}
          subtitle="Select a slice for transaction details."
        />

        {props.incomeDrilldownLoading ? (
          <ActivityIndicator />
        ) : props.incomeDrilldownError ? (
          <Text style={{ color: props.theme.colors.danger, fontFamily: props.theme.typography.familyBody }}>
            Drilldown error: {props.incomeDrilldownError}
          </Text>
        ) : props.incomeDrilldownCategories.length === 0 ? (
          <Text style={{ color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
            No drilldown categories for this month.
          </Text>
        ) : (
          <View style={{ gap: 8 }}>
            <PieSeries
              points={props.incomeDrilldownPiePoints}
              theme={props.theme}
              selectedX={props.selectedIncomeDrilldown?.category ?? null}
              valueFormatter={(point) => `${props.resolveDisplayName(point.x)}: ${props.formatCad.format(point.y)}`}
              onSelectPoint={(point) => {
                props.setSelectedIncomeDrilldownCategory(point.x);
              }}
              onHoverPoint={(point) => {
                props.setHoveredIncomeDrilldownCategory(point?.x ?? null);
              }}
            />
            {props.hoveredIncomeDrilldownSummary ? (
              <Text style={{ color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
                Hover preview: {props.hoveredIncomeDrilldownSummary}
              </Text>
            ) : null}
            {props.selectedIncomeDrilldown ? (
              <View style={{ marginTop: 4, gap: 6 }}>
                <Text
                  style={{
                    color: props.theme.colors.textPrimary,
                    fontFamily: props.theme.typography.familyHeading,
                    fontWeight: "600",
                  }}
                >
                  Selected: {props.resolveDisplayName(props.selectedIncomeDrilldown.category)} (
                  {props.formatCad.format(props.selectedIncomeDrilldown.amount_cad)})
                </Text>
                {props.renderTransactionList(props.selectedIncomeDrilldown.transactions)}
              </View>
            ) : null}
          </View>
        )}
      </Card>
    </View>
  );
}
