import React, { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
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
  ariaLabel?: string;
  testIDPrefix?: string;
}) {
  const [focusedKey, setFocusedKey] = useState<T | null>(null);

  function moveSelection(delta: number) {
    const index = props.options.findIndex((option) => option.key === props.value);
    if (index < 0) {
      return;
    }
    const nextIndex = (index + delta + props.options.length) % props.options.length;
    const next = props.options[nextIndex];
    if (next) {
      props.onChange(next.key);
    }
  }

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={props.ariaLabel}
      testID={props.testIDPrefix ? `${props.testIDPrefix}-container` : undefined}
      style={{ flexDirection: "row", flexWrap: "wrap", gap: props.theme.spacing.sm }}
    >
      {props.options.map((option) => {
        const active = props.value === option.key;
        const webKeyHandlers =
          Platform.OS === "web"
            ? {
                // Web keyboard parity for segmented controls.
                onKeyDown: (event: unknown) => {
                  const native = event as { key?: string; preventDefault?: () => void };
                  if (native.key === "ArrowRight" || native.key === "ArrowDown") {
                    native.preventDefault?.();
                    moveSelection(1);
                  } else if (native.key === "ArrowLeft" || native.key === "ArrowUp") {
                    native.preventDefault?.();
                    moveSelection(-1);
                  }
                },
              }
            : {};

        return (
          <Pressable
            key={option.key}
            onPress={() => {
              props.onChange(option.key);
            }}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected: active }}
            aria-selected={active}
            focusable
            onFocus={() => {
              setFocusedKey(option.key);
            }}
            onBlur={() => {
              setFocusedKey((current) => (current === option.key ? null : current));
            }}
            testID={props.testIDPrefix ? `${props.testIDPrefix}-${option.key}` : undefined}
            style={() => ({
              borderRadius: props.theme.radius.md,
              paddingVertical: props.theme.spacing.sm,
              paddingHorizontal: props.theme.spacing.md,
              borderWidth: focusedKey === option.key ? 2 : 1,
              borderColor: focusedKey === option.key
                ? props.theme.colors.accentSecondary
                : active
                  ? props.theme.colors.accentPrimary
                  : props.theme.colors.border,
              backgroundColor: active ? props.theme.colors.chipActiveBg : props.theme.colors.chipIdleBg,
            })}
            {...(webKeyHandlers as object)}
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
