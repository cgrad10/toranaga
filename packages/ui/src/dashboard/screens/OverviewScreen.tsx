import React from "react";
import { Pressable, Text, View } from "react-native";
import { Card, KpiPill, SectionHeader } from "../../components";
import { DashboardTheme } from "../../theme/types";

export function OverviewScreen(props: {
  theme: DashboardTheme;
  windowWidth: number;
  latestNetWorth: number;
  avgMonthlyExpense: number;
  avgMonthlyIncome: number;
  avgMonthlyNetSavings: number;
  formatCad: Intl.NumberFormat;
  resolveDisplayName: (category: string) => string;
  onOpenExpenses: () => void;
}) {
  const isWide = props.windowWidth >= 900;
  const cardWidth = isWide ? "48.5%" : "100%";
  const kpis = [
    { label: "Latest Net Worth", value: props.formatCad.format(props.latestNetWorth) },
    { label: "Avg Monthly Expenses", value: props.formatCad.format(props.avgMonthlyExpense) },
    { label: "Avg Monthly Income", value: props.formatCad.format(props.avgMonthlyIncome) },
    { label: "Avg Monthly Net Savings", value: props.formatCad.format(props.avgMonthlyNetSavings) },
  ];

  return (
    <View style={{ gap: 16 }}>
      <Card theme={props.theme} raised style={{ gap: props.theme.spacing.md }}>
        <SectionHeader
          theme={props.theme}
          title="Monthly Snapshot"
          subtitle="Start here, then drill into one area if something looks off."
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: props.theme.spacing.sm }}>
          {kpis.map((kpi) => (
            <View key={kpi.label} style={{ width: cardWidth }}>
              <KpiPill theme={props.theme} label={kpi.label} value={kpi.value} />
            </View>
          ))}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: props.theme.spacing.sm }}>
          <Pressable
            onPress={props.onOpenExpenses}
            style={{
              borderRadius: props.theme.radius.md,
              paddingVertical: props.theme.spacing.sm,
              paddingHorizontal: props.theme.spacing.md,
              borderWidth: 1,
              borderColor: props.theme.colors.border,
              backgroundColor: props.theme.colors.chipIdleBg,
            }}
          >
            <Text style={{ color: props.theme.colors.chipIdleText, fontFamily: props.theme.typography.familyBody }}>
              Review spending details
            </Text>
          </Pressable>
        </View>
      </Card>
    </View>
  );
}
