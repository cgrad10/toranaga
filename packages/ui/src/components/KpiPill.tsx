import React from "react";
import { Text, View } from "react-native";
import { DashboardTheme } from "../theme/types";

export function KpiPill(props: { theme: DashboardTheme; label: string; value: string }) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: props.theme.colors.border,
        backgroundColor: props.theme.colors.backgroundAccent,
        borderRadius: props.theme.radius.md,
        paddingVertical: props.theme.spacing.sm,
        paddingHorizontal: props.theme.spacing.md,
        gap: 2,
      }}
    >
      <Text
        style={{
          color: props.theme.colors.textSecondary,
          fontFamily: props.theme.typography.familyBody,
          fontSize: props.theme.typography.captionSize,
        }}
      >
        {props.label}
      </Text>
      <Text
        style={{
          color: props.theme.colors.textPrimary,
          fontFamily: props.theme.typography.familyHeading,
          fontSize: props.theme.typography.bodySize,
        }}
      >
        {props.value}
      </Text>
    </View>
  );
}
