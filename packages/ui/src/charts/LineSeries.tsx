import React, { useMemo, useState } from "react";
import { LayoutChangeEvent, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { lightTheme } from "../theme/tokens";
import { DashboardTheme } from "../theme/types";

export type LineSeriesPoint = {
  x: string;
  y: number;
};

type LineSeriesProps = {
  points: LineSeriesPoint[];
  color?: string;
  fillColor?: string;
  height?: number;
  theme?: DashboardTheme;
  valueFormatter?: (point: LineSeriesPoint, index: number) => string;
  onHoverPoint?: (point: LineSeriesPoint | null) => void;
  onSelectPoint?: (point: LineSeriesPoint) => void;
};

type ChartGeometry = {
  areaPath: string;
  linePath: string;
  baselineY: string;
  coords: Array<{ x: number; y: number }>;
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

export function LineSeries(props: LineSeriesProps) {
  const [width, setWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const window = useWindowDimensions();
  const theme = props.theme ?? lightTheme;
  const height = props.height ?? 180;
  const color = props.color ?? theme.semantic.savings;
  const fillColor = props.fillColor ?? `${color}26`;
  const chartWidth = width > 0 ? width : Math.max(160, window.width - 96);

  const chart = useMemo<ChartGeometry | null>(() => {
    if (props.points.length === 0 || chartWidth <= 0) {
      return null;
    }

    const padding = { top: 12, right: 10, bottom: 20, left: 10 };
    const innerWidth = Math.max(1, chartWidth - padding.left - padding.right);
    const innerHeight = Math.max(1, height - padding.top - padding.bottom);

    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const point of props.points) {
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
      return null;
    }

    const range = maxY - minY;
    const coords = props.points.map((point, index) => {
      const x =
        padding.left +
        (props.points.length === 1 ? innerWidth / 2 : (index / (props.points.length - 1)) * innerWidth);
      const normalizedY = range === 0 ? 0.5 : (point.y - minY) / range;
      const y = padding.top + (1 - normalizedY) * innerHeight;
      return { x, y };
    });

    const linePath = coords
      .map((coord, index) => `${index === 0 ? "M" : "L"} ${coord.x.toFixed(2)} ${coord.y.toFixed(2)}`)
      .join(" ");
    const baselineY = (height - padding.bottom).toFixed(2);
    const firstX = coords[0].x.toFixed(2);
    const lastX = coords[coords.length - 1].x.toFixed(2);
    const areaPath = `${linePath} L ${lastX} ${baselineY} L ${firstX} ${baselineY} Z`;

    return {
      areaPath,
      linePath,
      baselineY,
      coords,
      paddingLeft: padding.left,
      innerWidth,
    };
  }, [chartWidth, height, props.points]);

  function onLayout(event: LayoutChangeEvent) {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth !== width) {
      setWidth(nextWidth);
    }
  }

  function indexFromX(rawX: number): number | null {
    if (!chart || props.points.length === 0) {
      return null;
    }
    const clampedX = clamp(rawX, chart.paddingLeft, chart.paddingLeft + chart.innerWidth);
    const ratio = (clampedX - chart.paddingLeft) / chart.innerWidth;
    return props.points.length === 1 ? 0 : Math.round(ratio * (props.points.length - 1));
  }

  function updateHoverFromX(rawX: number) {
    const index = indexFromX(rawX);
    if (index === null) {
      setHoverIndex(null);
      props.onHoverPoint?.(null);
      return;
    }
    setHoverIndex(index);
    props.onHoverPoint?.(props.points[index]);
  }

  function clearHover() {
    setHoverIndex(null);
    props.onHoverPoint?.(null);
  }

  function selectFromX(rawX: number) {
    const index = indexFromX(rawX);
    if (index === null) {
      return;
    }
    props.onSelectPoint?.(props.points[index]);
  }

  const overlayHandlers: Record<string, unknown> = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) {
        updateHoverFromX(x);
        selectFromX(x);
      }
    },
    onResponderMove: (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHoverFromX(x);
    },
    onResponderRelease: clearHover,
    onResponderTerminate: clearHover,
  };

  if (Platform.OS === "web") {
    overlayHandlers.onMouseMove = (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) updateHoverFromX(x);
    };
    overlayHandlers.onMouseLeave = clearHover;
    overlayHandlers.onMouseDown = (event: unknown) => {
      const x = eventLocationX(event);
      if (x !== null) {
        updateHoverFromX(x);
        selectFromX(x);
      }
    };
  }

  const keyboardHandlers =
    Platform.OS === "web"
      ? {
          onKeyDown: (event: unknown) => {
            if (props.points.length === 0) {
              return;
            }
            const native = event as { key?: string; preventDefault?: () => void };
            const current = hoverIndex ?? keyboardIndex ?? 0;
            if (native.key === "ArrowLeft" || native.key === "ArrowDown") {
              native.preventDefault?.();
              const next = clamp(current - 1, 0, props.points.length - 1);
              setKeyboardIndex(next);
              props.onHoverPoint?.(props.points[next]);
            } else if (native.key === "ArrowRight" || native.key === "ArrowUp") {
              native.preventDefault?.();
              const next = clamp(current + 1, 0, props.points.length - 1);
              setKeyboardIndex(next);
              props.onHoverPoint?.(props.points[next]);
            } else if (native.key === "Enter" || native.key === " ") {
              native.preventDefault?.();
              props.onSelectPoint?.(props.points[current]);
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

  const activeIndex = hoverIndex ?? keyboardIndex;
  const activeCoord = chart && activeIndex !== null ? chart.coords[activeIndex] : null;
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
      {chart ? (
        <Svg width={chartWidth} height={height}>
          <Line
            x1="0"
            y1={chart.baselineY}
            x2={String(chartWidth)}
            y2={chart.baselineY}
            stroke={theme.chart.axis}
            strokeWidth="1"
          />
          <Path d={chart.areaPath} fill={fillColor} />
          <Path d={chart.linePath} fill="none" stroke={color} strokeWidth="2.5" />
          {activeCoord ? (
            <>
              <Line
                x1={String(activeCoord.x)}
                y1="10"
                x2={String(activeCoord.x)}
                y2={String(height - 20)}
                stroke={theme.colors.textSecondary}
                strokeOpacity="0.4"
                strokeWidth="1"
              />
              <Circle cx={String(activeCoord.x)} cy={String(activeCoord.y)} r="4" fill={color} />
            </>
          ) : null}
        </Svg>
      ) : null}

      {activeCoord && activeLabel ? (
        <View
          style={{
            position: "absolute",
            top: 8,
            left: clamp(activeCoord.x - 70, 8, Math.max(8, chartWidth - 150)),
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
        accessibilityLabel="Line chart"
        focusable
        style={StyleSheet.absoluteFill}
        pointerEvents="box-only"
        onFocus={() => {
          if (keyboardIndex === null && props.points.length > 0) {
            setKeyboardIndex(0);
            props.onHoverPoint?.(props.points[0]);
          }
        }}
        {...(overlayHandlers as object)}
        {...(keyboardHandlers as object)}
      />
    </View>
  );
}
