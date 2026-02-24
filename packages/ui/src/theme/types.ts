export type ThemeMode = "light" | "dark";

export type ThemeColors = {
  background: string;
  backgroundAccent: string;
  surface: string;
  surfaceElevated: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  accentPrimary: string;
  accentSecondary: string;
  success: string;
  warning: string;
  danger: string;
  chartGrid: string;
  tooltipBg: string;
  tooltipText: string;
  chipActiveBg: string;
  chipActiveText: string;
  chipIdleBg: string;
  chipIdleText: string;
};

export type ThemeTypography = {
  displaySize: number;
  titleSize: number;
  headingSize: number;
  bodySize: number;
  captionSize: number;
  familyDisplay: string;
  familyHeading: string;
  familyBody: string;
  familyMono: string;
};

export type DashboardTheme = {
  mode: ThemeMode;
  colors: ThemeColors;
  spacing: {
    xs: number;
    sm: number;
    md: number;
    lg: number;
    xl: number;
    xxl: number;
  };
  radius: {
    sm: number;
    md: number;
    lg: number;
    xl: number;
  };
  elevation: {
    card: {
      shadowColor: string;
      shadowOpacity: number;
      shadowRadius: number;
      shadowOffset: { width: number; height: number };
      elevation: number;
    };
    raised: {
      shadowColor: string;
      shadowOpacity: number;
      shadowRadius: number;
      shadowOffset: { width: number; height: number };
      elevation: number;
    };
  };
  typography: ThemeTypography;
  chart: {
    surface: string;
    emptyText: string;
    axis: string;
    tooltipBg: string;
    tooltipText: string;
    defaultPieColors: string[];
  };
  semantic: {
    income: string;
    expenses: string;
    savings: string;
    forecasting: string;
  };
};
