import React from "react";
import { ScrollView, ScrollViewProps } from "react-native";
import { DashboardTheme } from "../theme/types";

export function ScreenShell(props: ScrollViewProps & { theme: DashboardTheme }) {
  const { theme, style, contentContainerStyle, ...rest } = props;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      {...rest}
      style={[{ flex: 1, backgroundColor: theme.colors.background }, style]}
      contentContainerStyle={[
        {
          padding: theme.spacing.xl,
          gap: theme.spacing.lg,
          alignItems: "stretch",
        },
        contentContainerStyle,
      ]}
    />
  );
}
