import React, { useMemo, useState } from "react";
import { LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { lightTheme } from "../theme/tokens";
import { DashboardTheme } from "../theme/types";

export type MultiLineSeriesPoint = {
  x: string;
  y: number;
};

export type MultiLineSeriesSeries = {
  id: string;
  label: string;
  color: string;
  points: MultiLineSeriesPoint[];
};

type MultiLineSeriesProps = {
  series: MultiLineSeriesSeries[];
  height?: number;
  theme?: DashboardTheme;
  emptyText?: string;
  onHoverMonth?: (month: string | null) => void;
  onSelectMonth?: (month: string) => void;
  selectedMonth?: string | null;
  valueFormatter?: (value: number) => string;
};

type ChartGeometry = {
  months: string[];
  coordsBySeries: Array<{ color: string; points: Array<{ x: number; y: number }> }>;
  baselineY: string;
  paddingLeft: number;
  innerWidth: number;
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

export function MultiLineSeries(props: MultiLineSeriesProps) {
  const [width, setWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const window = useWindowDimensions();
  const theme = props.theme ?? lightTheme;
  const height = props.height ?? 220;
  const chartWidth = width > 0 ? width : Math.max(160, window.width - 96);

  const chart = useMemo<ChartGeometry | null>(() => {
    if (props.series.length === 0 || chartWidth <= 0) {
      return null;
    }

    const monthSet = new Set<string>();
    for (const series of props.series) {
      for (const point of series.points) {
        monthSet.add(point.x);
      }
    }
    const months = Array.from(monthSet).sort((a, b) => a.localeCompare(b));
    if (months.length === 0) {
      return null;
    }

    const monthIndex = new Map<string, number>();
    months.forEach((month, index) => {
      monthIndex.set(month, index);
    });

    const valuesBySeries = props.series.map((series) => {
      const values = new Array<number>(months.length).fill(0);
      for (const point of series.points) {
        const index = monthIndex.get(point.x);
        if (index !== undefined) {
          values[index] = point.y;
        }
      }
      return values;
    });

    let minY = 0;
    let maxY = 1;
    for (const values of valuesBySeries) {
      for (const value of values) {
        minY = Math.min(minY, value);
        maxY = Math.max(maxY, value);
      }
    }
    const range = Math.max(1, maxY - minY);

    const padding = { top: 12, right: 12, bottom: 20, left: 12 };
    const innerWidth = Math.max(1, chartWidth - padding.left - padding.right);
    const innerHeight = Math.max(1, height - padding.top - padding.bottom);

    const coordsBySeries = valuesBySeries.map((values, index) => {
      const coords = values.map((value, monthIdx) => {
        const x =
          padding.left + (months.length === 1 ? innerWidth / 2 : (monthIdx / (months.length - 1)) * innerWidth);
        const normalized = (value - minY) / range;
        const y = padding.top + (1 - normalized) * innerHeight;
        return { x, y };
      });
      return {
        color: props.series[index]?.color ?? theme.colors.accentPrimary,
        points: coords,
      };
    });

    const baselineY = (height - padding.bottom).toFixed(2);
    return {
      months,
      coordsBySeries,
      baselineY,
      paddingLeft: padding.left,
      innerWidth,
    };
  }, [chartWidth, height, props.series, theme.colors.accentPrimary]);

  const selectedMonthIndex =
    chart && props.selectedMonth ? chart.months.findIndex((month) => month === props.selectedMonth) : -1;
  const resolvedSelectedMonthIndex = selectedMonthIndex >= 0 ? selectedMonthIndex : null;
  const activeIndex = hoverIndex ?? keyboardIndex ?? resolvedSelectedMonthIndex;
  const activeMonth = chart && activeIndex !== null ? chart.months[activeIndex] ?? null : null;
  const activeRows = useMemo(() => {
    if (!activeMonth) return [];
    return props.series
      .map((series) => {
        const point = series.points.find((entry) => entry.x === activeMonth);
        return {
          label: series.label,
          color: series.color,
          value: point?.y ?? 0,
        };
      })
      .sort((a, b) => b.value - a.value);
  }, [activeMonth, props.series]);

  function onLayout(event: LayoutChangeEvent) {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth !== width) {
      setWidth(nextWidth);
    }
  }

  function indexFromX(rawX: number): number | null {
    if (!chart || chart.months.length === 0) {
      return null;
    }
    const clampedX = clamp(rawX, chart.paddingLeft, chart.paddingLeft + chart.innerWidth);
    const ratio = (clampedX - chart.paddingLeft) / chart.innerWidth;
    return chart.months.length === 1 ? 0 : Math.round(ratio * (chart.months.length - 1));
  }

  function updateHover(rawX: number) {
    const index = indexFromX(rawX);
    if (index === null || !chart) {
      setHoverIndex(null);
      props.onHoverMonth?.(null);
      return;
    }
    setHoverIndex(index);
    props.onHoverMonth?.(chart.months[index] ?? null);
  }

  function selectIndex(index: number | null) {
    if (index === null || !chart) {
      return;
    }
    const month = chart.months[index];
    if (!month) {
      return;
    }
    props.onSelectMonth?.(month);
  }

  function clearHover() {
    setHoverIndex(null);
    props.onHoverMonth?.(null);
  }

  const overlayHandlers: Record<string, unknown> = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHover(x);
    },
    onResponderMove: (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHover(x);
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
      if (x !== null) updateHover(x);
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
            if (!chart || chart.months.length === 0) {
              return;
            }
            const native = event as { key?: string; preventDefault?: () => void };
            const current = hoverIndex ?? keyboardIndex ?? resolvedSelectedMonthIndex ?? 0;
            if (native.key === "ArrowLeft" || native.key === "ArrowDown") {
              native.preventDefault?.();
              const next = clamp(current - 1, 0, chart.months.length - 1);
              setKeyboardIndex(next);
              props.onHoverMonth?.(chart.months[next] ?? null);
            } else if (native.key === "ArrowRight" || native.key === "ArrowUp") {
              native.preventDefault?.();
              const next = clamp(current + 1, 0, chart.months.length - 1);
              setKeyboardIndex(next);
              props.onHoverMonth?.(chart.months[next] ?? null);
            } else if (native.key === "Enter" || native.key === " ") {
              native.preventDefault?.();
              const month = chart.months[current];
              if (month) {
                props.onSelectMonth?.(month);
              }
            }
          },
        }
      : {};

  const emptyText = props.emptyText ?? "No data";
  if (props.series.length === 0 || !chart) {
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
        <Text style={{ color: theme.chart.emptyText, fontFamily: theme.typography.familyBody }}>{emptyText}</Text>
      </View>
    );
  }

  const activeCoordX =
    chart && activeIndex !== null && chart.coordsBySeries[0]?.points[activeIndex]
      ? chart.coordsBySeries[0].points[activeIndex].x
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
      <Svg width={chartWidth} height={height}>
        <Line
          x1="0"
          y1={chart.baselineY}
          x2={String(chartWidth)}
          y2={chart.baselineY}
          stroke={theme.chart.axis}
          strokeWidth="1"
        />
        {chart.coordsBySeries.map((seriesCoords, seriesIndex) => {
          const linePath = seriesCoords.points
            .map((coord, idx) => `${idx === 0 ? "M" : "L"} ${coord.x.toFixed(2)} ${coord.y.toFixed(2)}`)
            .join(" ");
          return (
            <Path key={`multi-line-path-${seriesIndex}`} d={linePath} fill="none" stroke={seriesCoords.color} strokeWidth="2.2" />
          );
        })}
        {activeCoordX !== null ? (
          <Line
            x1={String(activeCoordX)}
            y1="10"
            x2={String(activeCoordX)}
            y2={String(height - 20)}
            stroke={theme.colors.textSecondary}
            strokeOpacity="0.35"
            strokeWidth="1"
          />
        ) : null}
        {activeIndex !== null
          ? chart.coordsBySeries.map((seriesCoords, seriesIndex) => {
              const coord = seriesCoords.points[activeIndex];
              if (!coord) return null;
              return (
                <Circle
                  key={`multi-line-point-${seriesIndex}`}
                  cx={String(coord.x)}
                  cy={String(coord.y)}
                  r="3.5"
                  fill={seriesCoords.color}
                />
              );
            })
          : null}
      </Svg>

      {activeMonth ? (
        <View
          style={{
            position: "absolute",
            top: 8,
            left: clamp(activeCoordX !== null ? activeCoordX - 90 : 8, 8, Math.max(8, chartWidth - 220)),
            backgroundColor: theme.colors.tooltipBg,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: theme.colors.border,
            paddingVertical: 4,
            paddingHorizontal: 8,
            maxWidth: Math.max(180, chartWidth - 16),
          }}
        >
          <Text style={{ color: theme.colors.tooltipText, fontFamily: theme.typography.familyBody, fontSize: 12 }}>
            {activeMonth}
          </Text>
          {activeRows.map((row) => (
            <Text key={`tooltip-${row.label}`} style={{ color: theme.colors.tooltipText, fontFamily: theme.typography.familyBody, fontSize: 12 }}>
              {row.label}: {props.valueFormatter ? props.valueFormatter(row.value) : row.value.toFixed(0)}
            </Text>
          ))}
        </View>
      ) : null}

      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel="Multi-line chart"
        focusable
        style={StyleSheet.absoluteFill}
        pointerEvents="box-only"
        onFocus={() => {
          if (!chart || chart.months.length === 0) {
            return;
          }
          const fallback = resolvedSelectedMonthIndex ?? 0;
          setKeyboardIndex(fallback);
          props.onHoverMonth?.(chart.months[fallback] ?? null);
        }}
        {...(overlayHandlers as object)}
        {...(keyboardHandlers as object)}
      />
    </View>
  );
}
