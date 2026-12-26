import { BarChart, CustomChart, HeatmapChart, LineChart, PieChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { memo, useMemo, type ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import { useThemeColors } from "../../theme/index.ts";
import { type ChartSpec, type ChartTheme } from "./options.ts";

echarts.use([BarChart, CustomChart, HeatmapChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent, SVGRenderer]);

/** Chart colors that follow the page: the CSS variables when they exist, else light or dark defaults. */
export function useChartTheme(): ChartTheme {
  // Follows the in-app theme switch (System, Light, Dark) live.
  const t = useThemeColors();
  return useMemo(() => ({ dark: t.mode === "dark", fg: t.fg, muted: t.fgMuted, line: t.line, surface: t.surface, bg: t.bg }), [t.mode, t.fg, t.fgMuted, t.line, t.surface, t.bg]);
}

interface ChartProps {
  spec: ChartSpec;
  title: string;
  className?: string;
  testId?: string;
  /** The surrounding panel already shows the title. */
  hideTitle?: boolean;
}

/** An ECharts chart with a visible title and a one-sentence description for screen readers. */
export const Chart = memo(function Chart({ spec, title, className, testId, hideTitle }: ChartProps) {
  return (
    <div className={cn("min-w-0", className)} data-testid={testId ?? "chart"}>
      {hideTitle ? null : <h3 className="mb-2 text-base font-bold">{title}</h3>}
      <div role="img" aria-label={`${title}. ${spec.summary}`}>
        <ReactEChartsCore
          echarts={echarts}
          option={spec.option}
          notMerge
          lazyUpdate
          opts={{ renderer: "svg" }}
          style={{ height: spec.height, width: "100%" }}
        />
      </div>
    </div>
  );
});

/** The framed block around a chart or a group of them. */
export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("min-w-0 rounded-card border border-line bg-surface p-5", className)}>{children}</section>;
}
