import React from "react";
import { View, ViewProps } from "react-native";
import { DashboardTheme } from "../theme/types";

export function Card(props: ViewProps & { theme: DashboardTheme; raised?: boolean }) {
  const { theme, raised, style, ...rest } = props;
  return (
    <View
      {...rest}
      style={[
        {
          width: "100%",
          padding: theme.spacing.lg,
          backgroundColor: raised ? theme.colors.surfaceElevated : theme.colors.surface,
          borderRadius: theme.radius.lg,
          borderWidth: 1,
          borderColor: theme.colors.border,
        },
        raised ? theme.elevation.raised : theme.elevation.card,
        style,
      ]}
    />
  );
}
