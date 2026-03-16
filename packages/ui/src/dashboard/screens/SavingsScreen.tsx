import React from "react";
import { MonthlyCashflowPoint } from "@beancount/domain";
import { Pressable, Text, View } from "react-native";
import { LineSeries } from "../../charts/LineSeries";
import { Card, SectionHeader } from "../../components";
import { DashboardTheme } from "../../theme/types";
import { XYPoint } from "../types";

export function SavingsScreen(props: {
  theme: DashboardTheme;
  netSavingsSeries: XYPoint[];
  savingsRateSeries: XYPoint[];
  cashflow: MonthlyCashflowPoint[];
  savingsTableOpen: boolean;
  setSavingsTableOpen: React.Dispatch<React.SetStateAction<boolean>>;
  formatCad: Intl.NumberFormat;
  formatPercent: Intl.NumberFormat;
  resolveDisplayName: (category: string) => string;
}) {
  return (
    <View style={{ gap: 16 }}>
      <Card theme={props.theme} raised>
        <SectionHeader theme={props.theme} title="Net Savings by Month" />
        <LineSeries
          points={props.netSavingsSeries}
          color={props.theme.semantic.savings}
          fillColor={`${props.theme.semantic.savings}2b`}
          theme={props.theme}
          valueFormatter={(point) => `${point.x}: ${props.formatCad.format(point.y)}`}
        />
        <Text style={{ marginTop: 8, color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
          Net savings = income - expenses (paired reimbursements excluded).
        </Text>
      </Card>

      <Card theme={props.theme} raised>
        <SectionHeader theme={props.theme} title="Savings Rate by Month" />
        <LineSeries
          points={props.savingsRateSeries}
          color={props.theme.semantic.income}
          fillColor={`${props.theme.semantic.income}2b`}
          theme={props.theme}
          valueFormatter={(point) => `${point.x}: ${point.y.toFixed(1)}%`}
        />
        <Text style={{ marginTop: 8, color: props.theme.colors.textSecondary, fontFamily: props.theme.typography.familyBody }}>
          Savings rate = net / income when income {" > "} 0; otherwise N/A.
        </Text>
        <Pressable
          onPress={() => {
            props.setSavingsTableOpen((current) => !current);
          }}
          style={{
            marginTop: props.theme.spacing.sm,
            borderRadius: props.theme.radius.md,
            borderWidth: 1,
            borderColor: props.theme.colors.border,
            backgroundColor: props.theme.colors.chipIdleBg,
            paddingVertical: props.theme.spacing.sm,
            paddingHorizontal: props.theme.spacing.md,
            alignSelf: "flex-start",
          }}
        >
          <Text style={{ color: props.theme.colors.chipIdleText, fontFamily: props.theme.typography.familyBody }}>
            {props.savingsTableOpen ? "Hide monthly table" : "View monthly table"}
          </Text>
        </Pressable>
        {props.savingsTableOpen ? (
          <View style={{ marginTop: 8, gap: 4 }}>
            {props.cashflow.map((point) => (
              <Text
                key={`cashflow-${point.month}`}
                style={{ color: props.theme.colors.textMuted, fontFamily: props.theme.typography.familyBody }}
              >
                {point.month}: income {props.formatCad.format(point.income_cad)} | expenses{" "}
                {props.formatCad.format(point.expenses_cad)} | net {props.formatCad.format(point.net_savings_cad)} | rate{" "}
                {point.savings_rate === null ? "N/A" : props.formatPercent.format(point.savings_rate)}
              </Text>
            ))}
          </View>
        ) : null}
      </Card>
    </View>
  );
}
