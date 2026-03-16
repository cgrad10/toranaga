import { useEffect, useState } from "react";
import { TimeRangeKey } from "../types";

const RANGE_CONFIG: Array<{ key: TimeRangeKey; months: number | null }> = [
  { key: "3M", months: 3 },
  { key: "6M", months: 6 },
  { key: "12M", months: 12 },
  { key: "ALL", months: null },
];

function monthKeyFromDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-");
  const value = Number(year) * 12 + Number(mon) - 1 + delta;
  const nextYear = Math.floor(value / 12);
  const nextMonth = (value % 12) + 1;
  return `${nextYear.toString().padStart(4, "0")}-${nextMonth.toString().padStart(2, "0")}`;
}

export function useRangeSelection(defaultRange: TimeRangeKey) {
  const [timeRange, setTimeRange] = useState<TimeRangeKey>(defaultRange);
  const [fromMonth, setFromMonth] = useState<string | null>(null);
  const [toMonth, setToMonth] = useState<string | null>(null);

  useEffect(() => {
    const range = RANGE_CONFIG.find((entry) => entry.key === timeRange);
    if (!range || range.months === null) {
      setFromMonth(null);
      setToMonth(null);
      return;
    }

    const currentMonth = monthKeyFromDate(new Date());
    const from = shiftMonth(currentMonth, -(range.months - 1));
    setFromMonth(from);
    setToMonth(currentMonth);
  }, [timeRange]);

  return {
    timeRange,
    setTimeRange,
    fromMonth,
    toMonth,
  };
}
