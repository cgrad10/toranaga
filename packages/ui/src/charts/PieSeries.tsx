import React, { useEffect, useMemo, useState } from "react";
import { LayoutChangeEvent, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { lightTheme } from "../theme/tokens";
import { DashboardTheme } from "../theme/types";

export type PieSeriesPoint = {
  x: string;
  y: number;
};

type PieSlice = {
  index: number;
  point: PieSeriesPoint;
  value: number;
  startAngle: number;
  endAngle: number;
};

type PieSeriesProps = {
  points: PieSeriesPoint[];
  selectedX?: string | null;
  size?: number;
  colors?: string[];
  theme?: DashboardTheme;
  onSelectPoint?: (point: PieSeriesPoint) => void;
  onHoverPoint?: (point: PieSeriesPoint | null) => void;
  valueFormatter?: (point: PieSeriesPoint, index: number) => string;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAngle(angle: number): number {
  const mod = angle % 360;
  return mod < 0 ? mod + 360 : mod;
}

function toRad(angle: number): number {
  return (angle * Math.PI) / 180;
}

function eventLocation(event: unknown): { x: number; y: number } | null {
  const e = event as {
    nativeEvent?: {
      locationX?: number;
      locationY?: number;
      offsetX?: number;
      offsetY?: number;
      layerX?: number;
      layerY?: number;
    };
  };
  const n = e?.nativeEvent;
  const x = n?.locationX ?? n?.offsetX ?? n?.layerX;
  const y = n?.locationY ?? n?.offsetY ?? n?.layerY;
  if (typeof x !== "number" || typeof y !== "number") {
    return null;
  }
  return { x, y };
}

function buildArcPath(center: number, radius: number, startAngle: number, endAngle: number): string {
  const sweep = endAngle - startAngle;
  if (sweep >= 359.999) {
    // Full circle fallback.
    return "";
  }
  const start = toRad(startAngle);
  const end = toRad(endAngle);
  const x1 = center + radius * Math.cos(start);
  const y1 = center + radius * Math.sin(start);
  const x2 = center + radius * Math.cos(end);
  const y2 = center + radius * Math.sin(end);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

function isAngleInSlice(angle: number, startAngle: number, endAngle: number): boolean {
  const span = endAngle - startAngle;
  if (span >= 359.999) {
    return true;
  }
  const start = normalizeAngle(startAngle);
  const end = normalizeAngle(endAngle);
  if (start <= end) {
    return angle >= start && angle < end;
  }
  return angle >= start || angle < end;
}

export function PieSeries(props: PieSeriesProps) {
  const [width, setWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [keyboardIndex, setKeyboardIndex] = useState<number | null>(null);
  const window = useWindowDimensions();
  const theme = props.theme ?? lightTheme;
  const targetSize = props.size ?? 260;
  const chartWidth = width > 0 ? width : Math.max(200, window.width - 96);
  const chartSize = Math.max(180, Math.min(targetSize, chartWidth));
  const center = chartSize / 2;
  const radius = chartSize / 2 - 8;
  const horizontalOffset = Math.max(0, (chartWidth - chartSize) / 2);

  const slices = useMemo(() => {
    const positive = props.points
      .map((point, index) => ({ point, index, value: Math.max(0, point.y) }))
      .filter((item) => item.value > 0);
    const total = positive.reduce((acc, item) => acc + item.value, 0);
    if (positive.length === 0 || total <= 0) {
      return [] as PieSlice[];
    }

    const out: PieSlice[] = [];
    let current = -90;
    for (const item of positive) {
      const sweep = (item.value / total) * 360;
      const startAngle = current;
      const endAngle = current + sweep;
      out.push({
        index: item.index,
        point: item.point,
        value: item.value,
        startAngle,
        endAngle,
      });
      current = endAngle;
    }
    return out;
  }, [props.points]);

  const selectedIndex = useMemo(() => {
    if (!props.selectedX) {
      return null;
    }
    const index = props.points.findIndex((point) => point.x === props.selectedX);
    return index >= 0 ? index : null;
  }, [props.points, props.selectedX]);
  const selectableIndexes = useMemo(() => slices.map((slice) => slice.index), [slices]);

  useEffect(() => {
    if (!props.onHoverPoint) {
      return;
    }
    if (hoverIndex === null) {
      props.onHoverPoint(null);
      return;
    }
    props.onHoverPoint(props.points[hoverIndex] ?? null);
  }, [hoverIndex, props]);

  function onLayout(event: LayoutChangeEvent) {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth !== width) {
      setWidth(nextWidth);
    }
  }

  function findSliceIndex(rawX: number, rawY: number): number | null {
    if (slices.length === 0) {
      return null;
    }
    const dx = rawX - center;
    const dy = rawY - center;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > radius) {
      return null;
    }
    const angle = normalizeAngle((Math.atan2(dy, dx) * 180) / Math.PI);
    const matched = slices.find((slice) => isAngleInSlice(angle, slice.startAngle, slice.endAngle));
    return matched ? matched.index : null;
  }

  function updateHover(rawX: number, rawY: number) {
    const x = clamp(rawX, 0, chartSize);
    const y = clamp(rawY, 0, chartSize);
    setHoverIndex(findSliceIndex(x, y));
  }

  function clearHover() {
    setHoverIndex(null);
  }

  function selectByIndex(index: number | null) {
    if (index === null || !props.onSelectPoint) {
      return;
    }
    setKeyboardIndex(index);
    props.onSelectPoint(props.points[index]);
  }

  function moveKeyboard(delta: number) {
    if (selectableIndexes.length === 0) {
      return;
    }
    const current = keyboardIndex ?? selectedIndex ?? selectableIndexes[0] ?? null;
    if (current === null) {
      return;
    }
    const currentPos = selectableIndexes.findIndex((index) => index === current);
    const safeCurrentPos = currentPos >= 0 ? currentPos : 0;
    const nextPos = (safeCurrentPos + delta + selectableIndexes.length) % selectableIndexes.length;
    const nextIndex = selectableIndexes[nextPos];
    if (nextIndex === undefined) {
      return;
    }
    setKeyboardIndex(nextIndex);
    props.onHoverPoint?.(props.points[nextIndex] ?? null);
  }

  const overlayHandlers: Record<string, unknown> = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (event: unknown) => {
      const loc = eventLocation(event);
      if (loc) updateHover(loc.x, loc.y);
    },
    onResponderMove: (event: unknown) => {
      const loc = eventLocation(event);
      if (loc) updateHover(loc.x, loc.y);
    },
    onResponderRelease: () => {
      selectByIndex(hoverIndex);
      clearHover();
    },
    onResponderTerminate: clearHover,
  };

  if (Platform.OS === "web") {
    overlayHandlers.onMouseMove = (event: unknown) => {
      const loc = eventLocation(event);
      if (loc) updateHover(loc.x, loc.y);
    };
    overlayHandlers.onMouseLeave = clearHover;
    overlayHandlers.onClick = () => {
      selectByIndex(hoverIndex);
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
              selectByIndex(keyboardIndex ?? selectedIndex);
            }
          },
        }
      : {};

  if (slices.length === 0) {
    return (
      <View
        style={{
          width: "100%",
          height: chartSize,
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
  const activePoint = activeIndex !== null ? props.points[activeIndex] ?? null : null;
  const activeLabel =
    activePoint && activeIndex !== null
      ? props.valueFormatter?.(activePoint, activeIndex) ?? `${activePoint.x}: ${activePoint.y.toFixed(2)}`
      : null;

  return (
    <View
      style={{
        width: "100%",
        height: chartSize,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.chart.surface,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
      onLayout={onLayout}
    >
      <Svg width={chartSize} height={chartSize}>
        {slices.length === 1 ? (
          <Circle
            cx={String(center)}
            cy={String(center)}
            r={String(radius)}
            fill={props.colors?.[0] ?? theme.chart.defaultPieColors[0] ?? theme.colors.accentPrimary}
          />
        ) : (
          slices.map((slice, idx) => {
            const path = buildArcPath(center, radius, slice.startAngle, slice.endAngle);
            const baseColor =
              props.colors?.[idx % (props.colors?.length ?? 1)] ??
              theme.chart.defaultPieColors[idx % theme.chart.defaultPieColors.length] ??
              theme.colors.accentSecondary;
            const isSelected = selectedIndex === slice.index;
            const isHovered = hoverIndex === slice.index;
            const fillOpacity = isSelected ? 1 : isHovered ? 0.95 : 0.85;
            const strokeWidth = isSelected ? 3 : 1;
            return (
              <Path
                key={`slice-${slice.point.x}`}
                d={path}
                fill={baseColor}
                fillOpacity={fillOpacity}
                stroke={theme.colors.surfaceElevated}
                strokeWidth={strokeWidth}
              />
            );
          })
        )}
      </Svg>

      {activeLabel ? (
        <View
          style={{
            position: "absolute",
            top: 8,
            backgroundColor: theme.colors.tooltipBg,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: theme.colors.border,
            paddingVertical: 4,
            paddingHorizontal: 8,
            maxWidth: chartSize - 16,
          }}
        >
          <Text style={{ color: theme.colors.tooltipText, fontSize: 12, fontFamily: theme.typography.familyBody }}>
            {activeLabel}
          </Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel="Pie chart"
        focusable
        style={{
          position: "absolute",
          top: 0,
          left: horizontalOffset,
          width: chartSize,
          height: chartSize,
        }}
        pointerEvents="box-only"
        onFocus={() => {
          if (keyboardIndex === null) {
            const fallback = selectedIndex ?? selectableIndexes[0] ?? null;
            if (fallback !== null) {
              setKeyboardIndex(fallback);
              props.onHoverPoint?.(props.points[fallback] ?? null);
            }
          }
        }}
        {...(overlayHandlers as object)}
        {...(keyboardHandlers as object)}
      />
    </View>
  );
}
