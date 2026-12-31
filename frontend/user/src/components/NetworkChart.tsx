import DetailSectionLoading from "@/components/loading/DetailSectionLoading";
import "@appearance/site/overview-surfaces.css";
import { ViewportChartTooltip } from "./ViewportChartTooltip";
import {networkSeriesColor} from "@/lib/network-series-color";
import {PaperClip} from "@appearance/themes/paper/PaperStationery";
import { useLoginUser } from "@/hooks/use-login-user";
"use client";

import { useQuery } from "@tanstack/react-query";
import { usePeakCutDefault } from "@appearance/site/peak-cut";
import * as React from "react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
	Area,
	CartesianGrid,
	ComposedChart,
	Line,
	XAxis,
	YAxis,
} from "recharts";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	type ChartConfig,
	ChartContainer,
	ChartLegend,
	ChartLegendContent,
	ChartTooltip,
} from "@/components/ui/chart";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { useActiveIndicator } from "@/hooks/use-active-indicator";
import {
	type MonitorPeriod,
} from "@/lib/nezha-api";
import { cn, formatTime } from "@/lib/utils";
import { monitorQueryOptions, MONITOR_REFRESH_INTERVAL } from "@/lib/monitor-query";
import type { NezhaMonitor, ServerMonitorChart } from "@/types/nezha-api";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";

import type { ResultItem } from "@/lib/network-peak-data";
import { smoothSmallHistory, startPeakTask } from "@/lib/network-peak-task";

// Recharts requests coordinates even for a disabled grid direction.
const noVerticalGridLines = (): number[] => [];

function timeTicks(data: ResultItem[]) {
	if (data.length < 6) return data.filter((_, i) => i === 0 || i === data.length - 1).map(p => p.created_at);
	const shortRange = data[data.length - 1].created_at - data[0].created_at <= 12 * 60 * 60 * 1000;
	return data.filter((point, i) => {
		if (shortRange && (i === 0 || i === data.length - 1)) return true;
		const date = new Date(point.created_at);
		return date.getMinutes() === 0 && (shortRange || date.getHours() % 2 === 0);
	}).map(point => point.created_at);
}

const MIN_PERIOD_LOADING_MS = 500;

// Keep completed calculations across interrupted initial renders. React may
// discard useMemo before the first commit; immutable query data remains stable.
const historyCache = new WeakMap<NezhaMonitor[], {
	monitors: NezhaMonitor[];
	transformedData: ServerMonitorChart;
	formattedData: ResultItem[];
}>();
const smoothingCache = new WeakMap<ResultItem[], WeakMap<ServerMonitorChart, Map<string, ResultItem[]>>>();
function networkHistory(raw: NezhaMonitor[]) {
	let cached = historyCache.get(raw);
	if (!cached) {
		const names = new Map<string,number>();
        for(const item of raw) names.set(item.monitor_name,(names.get(item.monitor_name) || 0)+1);
        const monitors = raw.filter(item => item.created_at?.length && item.avg_delay?.length).map(item => (names.get(item.monitor_name) || 0)>1 ? {...item,monitor_name:item.monitor_name+" #"+item.monitor_id} : item);
		// Both representations use the same loss samples for a monitor.
		const samples = monitors.map(monitor => monitor.packet_loss ? monitor : {
			...monitor, packet_loss: calculatePacketLoss(monitor.avg_delay),
		});
		cached = { monitors, transformedData: transformData(samples), formattedData: formatData(samples) };
		historyCache.set(raw, cached);
	}
	return cached;
}

/**
 * Helper method to calculate packet loss from delay data
 */
const calculatePacketLoss = (delays: number[]): number[] => {
	if (!delays || delays.length === 0) return [];

	const packetLossRates: number[] = [];
	const windowSize = Math.min(10, Math.max(3, Math.floor(delays.length / 10)));
	const timeoutThreshold = 3000;
	const extremeDelayThreshold = 10000;

	for (let i = 0; i < delays.length; i++) {
		const currentDelay = delays[i];
		let lossRate = 0;

		if (
			currentDelay === 0 ||
			currentDelay === null ||
			currentDelay === undefined
		) {
			lossRate = 100;
		} else if (currentDelay >= extremeDelayThreshold) {
			lossRate = Math.min(
				95,
				60 + (currentDelay - extremeDelayThreshold) / 1000,
			);
		} else if (currentDelay >= timeoutThreshold) {
			lossRate = Math.min(50, (currentDelay - timeoutThreshold) / 200);
		} else {
			const start = Math.max(0, i - Math.floor(windowSize / 2));
			const end = Math.min(delays.length, i + Math.ceil(windowSize / 2));
			const windowDelays = delays.slice(start, end).filter((d) => d > 0);

			if (windowDelays.length > 2) {
				const mean =
					windowDelays.reduce((sum, d) => sum + d, 0) / windowDelays.length;
				const variance =
					windowDelays.reduce((sum, d) => sum + (d - mean) ** 2, 0) /
					windowDelays.length;
				const standardDeviation = Math.sqrt(variance);
				const coefficientOfVariation = standardDeviation / mean;

				if (coefficientOfVariation > 0.8) {
					lossRate = Math.min(25, coefficientOfVariation * 15);
				} else if (coefficientOfVariation > 0.5) {
					lossRate = Math.min(10, coefficientOfVariation * 8);
				} else if (coefficientOfVariation > 0.3) {
					lossRate = Math.min(5, coefficientOfVariation * 5);
				}

				if (currentDelay > mean * 2.5) {
					lossRate += Math.min(15, (currentDelay / mean - 2.5) * 10);
				}
			}
		}

		if (i > 0) {
			const alpha = 0.3;
			lossRate = alpha * lossRate + (1 - alpha) * packetLossRates[i - 1];
		}

		packetLossRates.push(Math.max(0, Math.min(100, lossRate)));
	}

	return packetLossRates.map((rate) => Number(rate.toFixed(2)));
};

export function NetworkChart({
	server_id,
	show,
}: {
	server_id: number;
	show: boolean;
}) {
	const { t } = useTranslation();
	const [requestedPeriod, setPeriod] = React.useState<MonitorPeriod>();
	const period = requestedPeriod ?? "1d";
	const { isLogin } = useLoginUser();

	React.useEffect(() => {
		if (!isLogin && period !== "1d") {
			setPeriod("1d");
		}
	}, [isLogin, period]);

	const { data: monitorData, isPlaceholderData, isError, isFetching, isFetched, refetch } = useQuery({
		...monitorQueryOptions(server_id, isLogin ? period : "1d"),
		enabled: show,
		refetchOnMount: true,
		refetchOnWindowFocus: true,
		refetchInterval: MONITOR_REFRESH_INTERVAL,
	});

	const { monitors, transformedData, formattedData, chartDataKey, initChartConfig } = useMemo(() => {
		const { monitors, transformedData, formattedData } = Array.isArray(monitorData?.data)
			? networkHistory(monitorData.data)
			: { monitors: [], transformedData: {}, formattedData: [] };
		const monitorInfoByName = new Map(
			monitors.map((item) => [
				item.monitor_name,
				{ id: item.monitor_id, displayIndex: item.display_index, color: item.chart_color },
			]),
		);
		const chartDataKey = Object.keys(transformedData).sort((a, b) => {
			const aInfo = monitorInfoByName.get(a);
			const bInfo = monitorInfoByName.get(b);
			if (!aInfo && !bInfo) return a.localeCompare(b);
			if (!aInfo) return 1;
			if (!bInfo) return -1;

			const indexDiff = (bInfo.displayIndex ?? 0) - (aInfo.displayIndex ?? 0);
			if (indexDiff !== 0) return indexDiff;

			return aInfo.id - bInfo.id;
		});

		const initChartConfig = {
			avg_delay: {
				label: t("monitor.avgDelay"),
			},
			...chartDataKey.reduce((acc, key) => {
				acc[key] = {
					label: key,
 color: /^#[0-9a-f]{6}$/i.test(monitorInfoByName.get(key)?.color ?? "") ? monitorInfoByName.get(key)!.color : networkSeriesColor(monitorInfoByName.get(key)?.id ?? key),
				};
				return acc;
			}, {} as ChartConfig),
		} satisfies ChartConfig;

		return { monitors, transformedData, formattedData, chartDataKey, initChartConfig };
	}, [monitorData?.data, t]);

	// Only the initial request should replace the entire chart. A new period
	// has its own query and a retry clears the error before data arrives.
	// Keep the controls mounted during both transitions to retain selections.
	const waiting = !monitorData && !isError;
	if (waiting && requestedPeriod === undefined && !isFetched) return <DetailSectionLoading />;

	const unavailable = isError || monitorData?.success === false ? (<div role="alert" className="rounded-lg border p-4 text-sm text-muted-foreground">
			{t("monitor.loadError")}
			<button type="button" className="ml-2 underline" disabled={isFetching} onClick={() => refetch()}>
				{t("statistics.retry")}
			</button>
		</div>) : !monitors.length ? <div role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">{t("monitor.noData")}</div> : null;

	return (
		<NetworkChartClient
			key={JSON.stringify([server_id, isLogin])}
			historyScope={JSON.stringify([server_id, monitors.map(m => [m.monitor_id, m.monitor_name])])}
			chartDataKey={chartDataKey}
			chartConfig={initChartConfig}
			chartData={transformedData}
			serverName={monitors[0]?.server_name ?? ""}
			formattedData={formattedData}
			unavailable={waiting ? <DetailSectionLoading /> : unavailable}
			isPeriodLoading={isPlaceholderData}
			period={isLogin ? period : "1d"}
			onPeriodChange={setPeriod}
			isLogin={isLogin}
		/>
	);
}

export const NetworkChartClient = React.memo(function NetworkChart({
	historyScope,
	chartDataKey,
	chartConfig,
	chartData,
	serverName,
	formattedData,
	isPeriodLoading,
	period,
	onPeriodChange,
	isLogin,
	unavailable,
}: {
	historyScope?: string;
	chartDataKey: string[];
	chartConfig: ChartConfig;
	chartData: ServerMonitorChart;
	serverName: string;
	formattedData: ResultItem[];
	isPeriodLoading: boolean;
	period: MonitorPeriod;
	onPeriodChange: (period: MonitorPeriod) => void;
	isLogin: boolean;
	unavailable?: React.ReactNode;
}) {
	const chartAnchor = React.useRef<HTMLDivElement>(null);
	const [tooltipHeld, setTooltipHeld] = React.useState(false);
	const { t } = useTranslation();
	const [showPeriodLoading, setShowPeriodLoading] = React.useState(false);
	const loadingStartedAtRef = React.useRef<number | null>(null);

	const TIME_RANGE_OPTIONS = useMemo<{ value: MonitorPeriod; label: string }[]>(
		() => [
			{ value: "1d", label: t("monitor.period1d") },
			{ value: "7d", label: t("monitor.period7d") },
			{ value: "30d", label: t("monitor.period30d") },
		],
		[t],
	);
	const timeRangeValues = useMemo(
		() => TIME_RANGE_OPTIONS.map((option) => option.value),
		[TIME_RANGE_OPTIONS],
	);
	const { containerRef, enableIndicatorAnimation, indicator, setItemRef } =
		useActiveIndicator(timeRangeValues, period);

	React.useEffect(() => {
		let timeoutId: number | undefined;

		if (isPeriodLoading) {
			loadingStartedAtRef.current = Date.now();
			setShowPeriodLoading(true);
			return;
		}

		const loadingStartedAt = loadingStartedAtRef.current;
		if (loadingStartedAt === null) {
			setShowPeriodLoading(false);
			return;
		}

		const elapsed = Date.now() - loadingStartedAt;
		const remaining = Math.max(0, MIN_PERIOD_LOADING_MS - elapsed);

		timeoutId = window.setTimeout(() => {
			setShowPeriodLoading(false);
			loadingStartedAtRef.current = null;
		}, remaining);

		return () => {
			if (timeoutId !== undefined) {
				window.clearTimeout(timeoutId);
			}
		};
	}, [isPeriodLoading]);

	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const forcePeakCutEnabled = usePeakCutDefault();

	// Change from string to string array for multi-selection
	const [activeCharts, setActiveCharts] = React.useState<string[]>([]);
	const [isPeakEnabled, setIsPeakEnabled] = React.useState(forcePeakCutEnabled);
	React.useEffect(() => {
		setIsPeakEnabled(forcePeakCutEnabled);
	}, [forcePeakCutEnabled]);

	// Function to clear all selected charts
	const clearAllSelections = useCallback(() => {
		setActiveCharts([]);
	}, []);

	// Updated to handle multiple selections
	const handleButtonClick = useCallback((chart: string) => {
		setActiveCharts((prev) => {
			// If chart is already selected, remove it
			if (prev.includes(chart)) {
				return prev.filter((c) => c !== chart);
			}
			// Otherwise, add it to selected charts
			return [...prev, chart];
		});
	}, []);

	const getColorByIndex = useCallback(
		(chart: string) => {
			return chartConfig[chart]?.color || networkSeriesColor(chart);
		},
		[chartConfig],
	);

	const chartStats = useMemo(() => {
		const stats: { [key: string]: { minDelay: number; maxDelay: number } } = {};

		for (const key of chartDataKey) {
			const data = chartData[key] || [];
			if (data.length > 0) {
				const delays = data.map((item) => item.avg_delay);
				const minDelay = Math.min(...delays);
				const maxDelay = Math.max(...delays);
				stats[key] = { minDelay, maxDelay };
			} else {
				stats[key] = { minDelay: 0, maxDelay: 0 };
			}
		}

		return stats;
	}, [chartDataKey, chartData]);

	const chartButtons = useMemo(
		() =>
			chartDataKey.map((key) => {
				const monitorData = chartData[key];
				const lastDelay = monitorData[monitorData.length - 1].avg_delay;
				const stats = chartStats[key];

				// Calculate average packet loss if available
				const packetLossData = monitorData.reduce<number[]>((acc, item) => {
					if (item.packet_loss !== undefined) {
						acc.push(item.packet_loss);
					}
					return acc;
				}, []);
				const avgPacketLoss =
					packetLossData.length > 0
						? packetLossData.reduce((sum, loss) => sum + loss, 0) /
							packetLossData.length
						: null;

				return (
					<button
						key={key}
						data-active={activeCharts.includes(key)}
						className={`relative z-30 flex cursor-pointer grow basis-0 flex-col justify-center gap-1 border-b border-neutral-200 dark:border-neutral-800 px-6 py-4 text-left data-[active=true]:bg-muted/50 sm:border-l sm:border-t-0 sm:px-6`}
						onClick={() => handleButtonClick(key)}
					>
						<span className="whitespace-nowrap text-xs text-muted-foreground">
							{key}
						</span>
						<div className="flex flex-col gap-0.5">
							<span className="text-md font-semibold leading-none sm:text-xl">
								{lastDelay.toFixed(2)}ms
							</span>
							<div className="flex items-center gap-2 text-[12px]">
								<span className="text-green-600 dark:text-green-400">
									↓{stats.minDelay.toFixed(0)}
								</span>
								<span className="text-red-600 dark:text-red-500">
									↑{stats.maxDelay.toFixed(0)}
								</span>
								{avgPacketLoss !== null && (
									<span className="text-muted-foreground flex items-center gap-1">
										{avgPacketLoss.toFixed(2)}%
									</span>
								)}
							</div>
						</div>
					</button>
				);
			}),
		[chartDataKey, activeCharts, chartData, chartStats, handleButtonClick],
	);

	const chartElements = useMemo(() => {
		const elements = [];

		// If exactly one chart is selected, show delay line and packet loss area
		if (activeCharts.length === 1) {
			const chart = activeCharts[0];
			elements.push(
				<Area
					key="packet-loss-area"
					isAnimationActive={false}
					dataKey="packet_loss"
					stroke="none"
					fill="hsl(45, 100%, 60%)"
					fillOpacity={0.3}
					yAxisId="packet-loss"
				/>,
				<Line
					key="delay-line"
					isAnimationActive={false}
					strokeWidth={1}
					type="linear"
					dot={false}
					dataKey="avg_delay"
					stroke={getColorByIndex(chart)}
					yAxisId="delay"
					connectNulls={true}
				/>,
			);
		} else if (activeCharts.length > 1) {
			// Multiple charts selected - show only delay lines for selected monitors
			elements.push(
				...activeCharts.map((chart) => (
					<Line
						key={chart}
						isAnimationActive={false}
						strokeWidth={1}
						type="linear"
						dot={false}
						dataKey={chart}
						stroke={getColorByIndex(chart)}
						name={chart}
						connectNulls={true}
						yAxisId="delay"
					/>
				)),
			);
		} else {
			// No selection - show all charts (default view)
			elements.push(
				...chartDataKey.map((key) => (
					<Line
						key={key}
						isAnimationActive={false}
						strokeWidth={1}
						type="linear"
						dot={false}
						dataKey={key}
						stroke={getColorByIndex(key)}
						connectNulls={true}
						yAxisId="delay"
					/>
				)),
			);
		}

		return elements;
	}, [activeCharts, chartDataKey, getColorByIndex]);

	// All multi-line selections use the same time grid. Peak filtering is independent
	// for each series, so selecting another line can reuse the full processed history.
	const single = activeCharts.length === 1 ? activeCharts[0] : undefined;
	const baseData = useMemo(() => single === undefined ? formattedData :
		(chartData[single] ?? []).map(({ created_at, avg_delay, packet_loss }) =>
			({ created_at, avg_delay, packet_loss: packet_loss ?? 0 })), [single, chartData, formattedData]);

	const prepared = useMemo(() => {
		if (!isPeakEnabled || !baseData.length) return { data: baseData };
		let byChart = smoothingCache.get(formattedData);
		if (!byChart) { byChart = new WeakMap(); smoothingCache.set(formattedData, byChart); }
		let cache = byChart.get(chartData);
		if (!cache) { cache = new Map(); byChart.set(chartData, cache); }
		const keys = single === undefined ? chartDataKey : ["avg_delay"];
		const key = single === undefined ? JSON.stringify(["all", chartDataKey]) : JSON.stringify(["single", single]);
		const data = cache.get(key);
		if (data) return { data };
		const results = cache;
		function save(points: ResultItem[]) {
			if (results.size >= 8) results.delete(results.keys().next().value!);
			results.set(key, points);
		}
		if (baseData.length * keys.length <= 512) {
			const points = smoothSmallHistory(baseData, keys);
			save(points);
			return { data: points };
		}
		return { keys, save };
	}, [single, chartDataKey, baseData, chartData, formattedData, isPeakEnabled]);

	const [completed, setCompleted] = React.useState<{ source: typeof prepared; data: ResultItem[] } | null>(null);
	React.useEffect(() => {
		const { keys, save } = prepared;
		if (!keys || !save) return;
		return startPeakTask(baseData, keys, points => {
			save(points);
			setCompleted({ source: prepared, data: points });
		});
	}, [prepared, baseData]);

	const data = prepared.data ?? (completed?.source === prepared ? completed.data : undefined);
	const ticks = useMemo(() => data ? timeTicks(data) : [], [data]);
	const scope = historyScope ?? formattedData;
	const readyPlot = useMemo(() => data && ({
		scope, period, isLogin, data, ticks, single: single !== undefined,
		series: chartElements,
		config: single === undefined ? chartConfig : {
			...chartConfig, avg_delay: { label: chartConfig.avg_delay?.label, color: getColorByIndex(single) },
		},
	}), [data, ticks, single, chartElements, chartConfig, getColorByIndex, scope, period, isLogin]);

	// Keep the last committed axes, series and values together while a new view of
	// this history is being prepared. A change in server, visible services, period or
	// authentication invalidates the retained view.
	const previousPlot = React.useRef<typeof readyPlot>(undefined);
	React.useLayoutEffect(() => {
		if (unavailable) previousPlot.current = undefined;
		else if (readyPlot) previousPlot.current = readyPlot;
	}, [readyPlot, unavailable]);
	const previous = previousPlot.current;
	const plot = readyPlot ?? (previous?.scope === scope && previous.period === period &&
		previous.isLogin === isLogin ? previous : undefined);

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center gap-3 sm:-mt-5 -mt-3 flex-wrap">
				<TooltipProvider delayDuration={120}>
					<div
						ref={containerRef}
						data-network-period-selector
						data-detail-segments
						className="relative flex items-center gap-1 rounded-full bg-muted dark:bg-muted/40 p-0.5 border border-border/60 dark:border-border"
					>
						{indicator && (
							<div
								className="active-indicator-fade-in absolute left-0 top-0 z-10 bg-white dark:bg-background rounded-full ring-1 ring-border/60 dark:ring-border/40"
								style={{
									height: indicator.height,
									transform: `translate(${indicator.x}px, ${indicator.y}px)`,
									transition: indicator.shouldAnimate
										? "transform 0.5s var(--timing), width 0.5s var(--timing), height 0.5s var(--timing)"
										: "none",
									width: indicator.width,
								}}
							/>
						)}
						{TIME_RANGE_OPTIONS.map((option, index) => {
							const isLocked = !isLogin && option.value !== "1d";
							const optionItem = (
								<button
									type="button"
									ref={setItemRef(index)}
									data-period-option
									aria-pressed={period === option.value}
									aria-disabled={isLocked}
									tabIndex={isLocked ? -1 : 0}
									onClick={() => {
										if (!isLocked) {
											if (period !== option.value) {
												enableIndicatorAnimation();
											}
											onPeriodChange(option.value);
										}
									}}
									className={cn(
										"relative cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors duration-300",
										period === option.value
											? "text-foreground"
											: "text-muted-foreground hover:text-foreground",
										isLocked && "cursor-not-allowed opacity-40 grayscale",
									)}
								>
									<span className="relative z-20">{option.label}</span>
								</button>
							);

							if (isLocked) {
								return (
									<Tooltip key={option.value}>
										<TooltipTrigger asChild>{optionItem}</TooltipTrigger>
										<TooltipContent>
											{t("monitor.loginRequired", "Please login to view")}
										</TooltipContent>
									</Tooltip>
								);
							}

							return <div key={option.value}>{optionItem}</div>;
						})}
					</div>
				</TooltipProvider>
				<div className="flex items-center space-x-2">
					<Switch
						id="Peak"
						checked={isPeakEnabled}
						onCheckedChange={setIsPeakEnabled}
					/>
					<Label className="text-xs" htmlFor="Peak">
						{t("monitor.peakCut")}
					</Label>
				</div>
			</div>
			{unavailable || 			<Card
				className={cn({
					"bg-card/70": customBackgroundImage,
				})}
			>
				<CardHeader data-network-note-header className="flex flex-col items-stretch space-y-0 overflow-hidden rounded-t-lg p-0 sm:flex-row">
					<div className="flex flex-none flex-col justify-center gap-1 border-b px-6 py-4">
						{import.meta.env.VITE_THEME_VARIANT === "paper" && <PaperClip/>}
						<CardTitle className="flex flex-none items-center gap-0.5 text-md">
							{serverName}
						</CardTitle>
						<CardDescription className="text-xs">
							{chartDataKey.length} {t("monitor.monitorCount")}
						</CardDescription>
					</div>
					<div data-network-note-list className="flex flex-wrap w-full">{chartButtons}</div>
				</CardHeader>
				<CardContent className="pr-2 pl-0 py-4 sm:pt-6 sm:pb-6 sm:pr-6 sm:pl-2">
					<div className="relative">
						{activeCharts.length > 0 && (
							<button
								className="absolute -top-2 right-1 z-10 text-xs px-2 py-1 bg-stone-100/80 dark:bg-stone-800/80 backdrop-blur-xs rounded-[5px] text-muted-foreground hover:text-foreground transition-colors"
								onClick={clearAllSelections}
							>
								{t("monitor.clearSelections", "Clear")} ({activeCharts.length})
							</button>
						)}
						{!plot ? <div className="h-105 sm:h-62.5 w-full"><DetailSectionLoading /></div> :
      <ChartContainer deferMount ref={chartAnchor}
							config={plot.config}
							className={cn(
								"aspect-auto h-105 sm:h-62.5 w-full transition-opacity",
								showPeriodLoading && "opacity-60",
							)}
						>
							<ComposedChart
								accessibilityLayer
								data={plot.data}
								margin={{ left: 12, right: 12 }}
							>
								<CartesianGrid vertical={false} verticalCoordinatesGenerator={noVerticalGridLines} />
								<XAxis
									dataKey="created_at"
									tickLine={true}
									tickSize={3}
									axisLine={false}
									tickMargin={8}
									minTickGap={80}
									ticks={plot.ticks}
									tickFormatter={(value) => {
										const date = new Date(value);
										const minutes = date.getMinutes();
										return minutes === 0
											? `${date.getHours()}:00`
											: `${date.getHours()}:${minutes}`;
									}}
								/>
								<YAxis
									yAxisId="delay"
									tickLine={false}
									axisLine={false}
									tickMargin={15}
									minTickGap={20}
									tickFormatter={(value) => `${value}ms`}
								/>
								{plot.single && (
									<YAxis
										yAxisId="packet-loss"
										orientation="right"
										tickLine={false}
										axisLine={false}
										tickMargin={15}
										minTickGap={20}
										tickFormatter={(value) => `${value}%`}
									/>
								)}
								<ChartTooltip active={tooltipHeld ? true : undefined}
									isAnimationActive={false}
									content={
										<ViewportChartTooltip anchor={chartAnchor} onHoldChange={setTooltipHeld}
											indicator={"line"}
											labelKey="created_at"
											labelFormatter={(_, payload) => {
												return formatTime(payload[0].payload.created_at);
											}}
											formatter={(value, name) => {
												let formattedValue: string;
												let label: string;

												if (name === "packet_loss") {
													formattedValue = `${Number(value).toFixed(2)}%`;
													label = t("monitor.packetLoss", "Packet Loss");
												} else if (name === "avg_delay") {
													formattedValue = `${Number(value).toFixed(2)}ms`;
													label = t("monitor.avgDelay", "Avg Delay");
												} else {
													// For monitor names (in multi-chart view) - delay data
													formattedValue = `${Number(value).toFixed(2)}ms`;
													label = name as string;
												}

												return (
													<div className="flex flex-1 items-center justify-between leading-none">
														<span className="text-muted-foreground">
															{label}
														</span>
														<span className="ml-2 font-medium text-foreground tabular-nums">
															{formattedValue}
														</span>
													</div>
												);
											}}
										/>
									}
								/>
								{!plot.single && (
									<ChartLegend content={<ChartLegendContent className="nz-network-legend scrollbar-hidden" />} />
								)}
								{plot.series}
							</ComposedChart>
						</ChartContainer>}
						{showPeriodLoading && (
							<div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-md backdrop-blur-[1px]">
								<div className="flex size-9 items-center justify-center">
									<div className="absolute inset-0 flex items-center justify-center">
										<div className="size-4 rounded-full border-2 border-muted-foreground/20 border-t-muted-foreground/70 animate-spin" />
									</div>
								</div>
							</div>
						)}
					</div>
				</CardContent>
			</Card>}
		</div>
	);
});

const transformData = (data: NezhaMonitor[]) => {
	const monitorData: ServerMonitorChart = {};

	data.forEach((item) => {
		const monitorName = item.monitor_name;

		if (!monitorData[monitorName]) {
			monitorData[monitorName] = [];
		}

		// Calculate packet loss from delay data if not provided
		const packetLoss = item.packet_loss || calculatePacketLoss(item.avg_delay);

		for (let i = 0; i < item.created_at.length; i++) {
			monitorData[monitorName].push({
				created_at: item.created_at[i],
				avg_delay: item.avg_delay[i],
				packet_loss: packetLoss[i],
			});
		}
	});

	return monitorData;
};

export const formatData = (rawData: NezhaMonitor[]) => {
	const result: { [time: number]: ResultItem } = {};

	const allTimes = new Set<number>();
	rawData.forEach((item) => {
		item.created_at.forEach((time) => {
			allTimes.add(time);
		});
	});

	const allTimeArray = Array.from(allTimes).sort((a, b) => a - b);

	rawData.forEach((item) => {
		const { monitor_name, created_at, avg_delay } = item;

		// Calculate packet loss if not provided
		const packetLoss = item.packet_loss || calculatePacketLoss(avg_delay);

		// Preserve indexOf semantics for duplicate timestamps: the first value wins.
		const timeIndices = new Map<number, number>();
		created_at.forEach((time, index) => { if (!timeIndices.has(time)) timeIndices.set(time, index); });
		allTimeArray.forEach((time) => {
			if (!result[time]) {
				result[time] = { created_at: time };
			}

			const timeIndex = timeIndices.get(time) ?? -1;
			// @ts-expect-error - avg_delay is an array
			result[time][monitor_name] =
				timeIndex !== -1 ? avg_delay[timeIndex] : null;
			// Add packet loss data if available
			if (packetLoss) {
				// @ts-expect-error - packet_loss is calculated
				result[time][`${monitor_name}_packet_loss`] =
					timeIndex !== -1 ? packetLoss[timeIndex] : null;
			}
		});
	});

	return allTimeArray.map(time => result[time]);
};
