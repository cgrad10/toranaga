import React, { useEffect, useMemo, useState } from "react";
import { LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Line, Rect } from "react-native-svg";
import { lightTheme } from "../theme/tokens";
import { DashboardTheme } from "../theme/types";

export type BarSeriesPoint = {
  x: string;
  y: number;
};

type BarSeriesProps = {
  points: BarSeriesPoint[];
  color?: string;
  height?: number;
  selectedX?: string | null;
  theme?: DashboardTheme;
  valueFormatter?: (point: BarSeriesPoint, index: number) => string;
  onSelectPoint?: (point: BarSeriesPoint) => void;
  onHoverPoint?: (point: BarSeriesPoint | null) => void;
};

type BarGeometry = {
  rows: Array<{ x: number; y: number; barHeight: number; centerX: number }>;
  barWidth: number;
  baselineY: number;
  paddingLeft: number;
  innerWidth: number;
  bucketWidth: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function eventLocationX(event: unknown): number | null {
  const e = event as {
    nativeEvent?: {
      locationX?: number;
      offsetX?: number;
      layerX?: number;
    };
  };
  const n = e?.nativeEvent;
  const value = n?.locationX ?? n?.offsetX ?? n?.layerX;
  return typeof value === "number" ? value : null;
}

export function BarSeries(props: BarSeriesProps) {
  const [width, setWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const window = useWindowDimensions();
  const theme = props.theme ?? lightTheme;
  const height = props.height ?? 180;
  const color = props.color ?? theme.semantic.expenses;
  const chartWidth = width > 0 ? width : Math.max(160, window.width - 96);

  const bars = useMemo<BarGeometry | null>(() => {
    if (props.points.length === 0 || chartWidth <= 0) {
      return null;
    }

    const padding = { top: 12, right: 10, bottom: 20, left: 10 };
    const innerWidth = Math.max(1, chartWidth - padding.left - padding.right);
    const innerHeight = Math.max(1, height - padding.top - padding.bottom);

    let maxY = 0;
    for (const point of props.points) {
      maxY = Math.max(maxY, point.y);
    }
    const safeMax = Math.max(1, maxY);
    const gap = 8;
    const bucketWidth = innerWidth / props.points.length;
    const barWidth = Math.max(4, bucketWidth - gap);

    const rows = props.points.map((point, index) => {
      const ratio = Math.max(0, point.y) / safeMax;
      const barHeight = ratio * innerHeight;
      const x = padding.left + index * bucketWidth + (bucketWidth - barWidth) / 2;
      const y = padding.top + innerHeight - barHeight;
      return { x, y, barHeight, centerX: x + barWidth / 2 };
    });

    const baselineY = padding.top + innerHeight;
    return {
      rows,
      barWidth,
      baselineY,
      paddingLeft: padding.left,
      innerWidth,
      bucketWidth,
    };
  }, [chartWidth, height, props.points]);

  const selectedIndex = useMemo(() => {
    if (!props.selectedX) {
      return null;
    }
    const index = props.points.findIndex((point) => point.x === props.selectedX);
    return index >= 0 ? index : null;
  }, [props.points, props.selectedX]);

  useEffect(() => {
    if (!props.onHoverPoint) {
      return;
    }
    props.onHoverPoint(hoverIndex === null ? null : props.points[hoverIndex]);
  }, [hoverIndex, props]);

  useEffect(() => {
    if (props.points.length === 0) {
      setKeyboardIndex(null);
      return;
    }
    if (selectedIndex !== null) {
      setKeyboardIndex(selectedIndex);
      return;
    }
    setKeyboardIndex(0);
  }, [props.points.length, selectedIndex]);

  function onLayout(event: LayoutChangeEvent) {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth !== width) {
      setWidth(nextWidth);
    }
  }

  function updateHoverFromX(rawX: number) {
    if (!bars || props.points.length === 0) {
      setHoverIndex(null);
      return;
    }
    const clampedX = clamp(rawX, bars.paddingLeft, bars.paddingLeft + bars.innerWidth);
    const rawIndex = Math.floor((clampedX - bars.paddingLeft) / bars.bucketWidth);
    const index = clamp(rawIndex, 0, props.points.length - 1);
    setHoverIndex(index);
  }

  function clearHover() {
    setHoverIndex(null);
  }

  function selectIndex(index: number | null) {
    if (index === null || !props.onSelectPoint) {
      return;
    }
    setKeyboardIndex(index);
    props.onSelectPoint(props.points[index]);
  }

  function moveKeyboard(delta: number) {
    if (props.points.length === 0) {
      return;
    }
    const current = keyboardIndex ?? selectedIndex ?? 0;
    const next = clamp(current + delta, 0, props.points.length - 1);
    setKeyboardIndex(next);
    props.onHoverPoint?.(props.points[next]);
  }

  const overlayHandlers: Record<string, unknown> = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHoverFromX(x);
    },
    onResponderMove: (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHoverFromX(x);
    },
    onResponderRelease: () => {
      selectIndex(hoverIndex);
      clearHover();
    },
    onResponderTerminate: clearHover,
  };

  if (Platform.OS === "web") {
    overlayHandlers.onMouseMove = (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHoverFromX(x);
    };
    overlayHandlers.onMouseLeave = clearHover;
    overlayHandlers.onClick = () => {
      selectIndex(hoverIndex);
    };
  }

  const keyboardHandlers =
    Platform.OS === "web"
      ? {
          onKeyDown: (event: unknown) => {
            const native = event as { key?: string; preventDefault?: () => void };
            if (native.key === "ArrowLeft" || native.key === "ArrowDown") {
              native.preventDefault?.();
              moveKeyboard(-1);
            } else if (native.key === "ArrowRight" || native.key === "ArrowUp") {
              native.preventDefault?.();
              moveKeyboard(1);
            } else if (native.key === "Enter" || native.key === " ") {
              native.preventDefault?.();
              const active = keyboardIndex ?? selectedIndex ?? null;
              selectIndex(active);
            }
          },
        }
      : {};

  if (props.points.length === 0) {
    return (
      <View
        style={{
          height,
          backgroundColor: theme.chart.surface,
          borderRadius: theme.radius.md,
          borderWidth: 1,
          borderColor: theme.colors.border,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: theme.chart.emptyText, fontFamily: theme.typography.familyBody }}>No data</Text>
      </View>
    );
  }

  const activeIndex = hoverIndex ?? keyboardIndex ?? selectedIndex;
  const activeRow = bars && activeIndex !== null ? bars.rows[activeIndex] : null;
  const activeLabel =
    activeIndex !== null
      ? props.valueFormatter?.(props.points[activeIndex], activeIndex) ??
        `${props.points[activeIndex].x}: ${props.points[activeIndex].y.toFixed(2)}`
      : null;

  return (
    <View
      style={{
        width: "100%",
        height,
        backgroundColor: theme.chart.surface,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
      onLayout={onLayout}
    >
      {bars ? (
        <Svg width={chartWidth} height={height}>
          <Line
            x1="0"
            y1={String(bars.baselineY)}
            x2={String(chartWidth)}
            y2={String(bars.baselineY)}
            stroke={theme.chart.axis}
            strokeWidth="1"
          />
          {bars.rows.map((bar, index) => {
            const isSelected = selectedIndex === index;
            const isHovered = activeIndex === index;
            const fill = isSelected ? theme.colors.accentPrimary : isHovered ? theme.colors.accentSecondary : color;
            return (
              <Rect
                key={`bar-${index}`}
                x={bar.x}
                y={bar.y}
                width={bars.barWidth}
                height={bar.barHeight}
                rx={4}
                fill={fill}
                onPress={() => {
                  selectIndex(index);
                }}
              />
            );
          })}
        </Svg>
      ) : null}

      {activeRow && activeLabel ? (
        <View
          style={{
            position: "absolute",
            top: 8,
            left: clamp(activeRow.centerX - 70, 8, Math.max(8, chartWidth - 160)),
            backgroundColor: theme.colors.tooltipBg,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: theme.colors.border,
            paddingVertical: 4,
            paddingHorizontal: 8,
          }}
        >
          <Text style={{ color: theme.colors.tooltipText, fontSize: 12, fontFamily: theme.typography.familyBody }}>
            {activeLabel}
          </Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel="Bar chart"
        focusable
        style={StyleSheet.absoluteFill}
        pointerEvents="box-only"
        onFocus={() => {
          if (keyboardIndex === null && props.points.length > 0) {
            setKeyboardIndex(selectedIndex ?? 0);
          }
        }}
        {...(overlayHandlers as object)}
        {...(keyboardHandlers as object)}
      />
    </View>
  );
}
