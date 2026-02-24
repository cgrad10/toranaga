import React from "react";
import { Pressable, Text, View } from "react-native";
import { DashboardTheme } from "../theme/types";

export type SegmentOption<T extends string> = {
  key: T;
  label: string;
};

export function SegmentedControl<T extends string>(props: {
  theme: DashboardTheme;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: props.theme.spacing.sm }}>
      {props.options.map((option) => {
        const active = props.value === option.key;
        return (
          <Pressable
            key={option.key}
            onPress={() => {
              props.onChange(option.key);
            }}
            style={{
              borderRadius: props.theme.radius.md,
              paddingVertical: props.theme.spacing.sm,
              paddingHorizontal: props.theme.spacing.md,
              borderWidth: 1,
              borderColor: active ? props.theme.colors.accentPrimary : props.theme.colors.border,
              backgroundColor: active ? props.theme.colors.chipActiveBg : props.theme.colors.chipIdleBg,
            }}
          >
            <Text
              style={{
                color: active ? props.theme.colors.chipActiveText : props.theme.colors.chipIdleText,
                fontFamily: props.theme.typography.familyBody,
                fontSize: props.theme.typography.bodySize,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
