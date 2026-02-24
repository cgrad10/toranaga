import React from "react";
import { Text, View } from "react-native";
import { DashboardTheme } from "../theme/types";

export function SectionHeader(props: { theme: DashboardTheme; title: string; subtitle?: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text
        style={{
          color: props.theme.colors.textPrimary,
          fontFamily: props.theme.typography.familyHeading,
          fontSize: props.theme.typography.headingSize,
        }}
      >
        {props.title}
      </Text>
      {props.subtitle ? (
        <Text
          style={{
            color: props.theme.colors.textSecondary,
            fontFamily: props.theme.typography.familyBody,
            fontSize: props.theme.typography.bodySize,
          }}
        >
          {props.subtitle}
        </Text>
      ) : null}
    </View>
  );
}
