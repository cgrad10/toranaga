import React from "react";
import { DashboardTheme, ThemeMode } from "../theme/types";
import { SegmentedControl } from "./SegmentedControl";

export function ThemeToggle(props: { theme: DashboardTheme; mode: ThemeMode; onChange: (mode: ThemeMode) => void }) {
  return (
    <SegmentedControl
      theme={props.theme}
      value={props.mode}
      onChange={props.onChange}
      ariaLabel="Color theme"
      options={[
        { key: "light", label: "Light" },
        { key: "dark", label: "Dark" },
      ]}
    />
  );
}
