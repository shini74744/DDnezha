import { useScopedState } from "@/hooks/use-scoped-state";
import NetworkInterfaceSelect from "./NetworkInterfaceSelect";
import {HOME_NETWORK_SELECTION, networkInterfaceMetric, networkRate, networkRateHistory, networkHistoricalPoints} from "@/lib/network-interface-rates";
import OnlineHistoryPanel from "./OnlineHistoryPanel";
import { metricTimeWindow } from "@/lib/metric-time-window";
import RealtimeViewMenu from "./RealtimeViewMenu";
import { metricGrid, metricMargin, metricXAxis, percentAxis } from "./metric-chart-parts";
import ChartDetailButton from "@/components/ChartDetail";
import { useMetricHistory } from "@/hooks/use-metric-history";
import { HistoryError } from "./HistoryError";
import { IsolatedChildren } from "./LocalErrorBoundary";
import { useLoginUser } from "@/hooks/use-login-user";
import { useQuery } from "@tanstack/react-query";
import { useContext, useEffect, useMemo, useState } from "react";
import { NetworkRateContext } from "@/context/network-rate-context";
import { useFeature } from "@appearance/site/context";
import { formatSpeed } from "@appearance/site/widgets";
import { useTranslation } from "react-i18next";
import {
	Area,
	AreaChart,
	Line,
	LineChart,
	YAxis,
} from "recharts";
import { Card, CardContent } from "@/components/ui/card";
import {
	type ChartConfig,
	ChartContainer,
	ChartTooltip,
	ChartTooltipContent,
} from "@/components/ui/chart";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { useActiveIndicator } from "@/hooks/use-active-indicator";
import { useWebSocketContext } from "@/hooks/use-websocket-context";
import { formatBytes } from "@/lib/format";
import {
	fetchServerMetrics,
	fetchSetting,
} from "@/lib/nezha-api";
import {
	cn,
	formatCardInfo,
	formatTime,
} from "@/lib/utils";
import type {
	MetricPeriod,
	NezhaServer,
	NezhaWebsocketResponse,
} from "@/types/nezha-api";

import ChartSkeleton from "./loading/ChartSkeleton";
import DiskChart from "./ServerDiskChart";
import HardwareMetricCard from "./HardwareMetricCard";
import { ServerDetailChartLoading } from "./loading/ServerDetailLoading";
import AnimatedCircularProgressBar from "./ui/animated-circular-progress-bar";

type ChartPeriod = "realtime" | MetricPeriod;

type gpuChartData = {
	timeStamp: string;
	gpu: number;
};

type cpuChartData = {
	timeStamp: string;
	cpu: number;
};

type processChartData = {
	timeStamp: string;
	process: number;
};

type memChartData = {
	timeStamp: string;
	mem: number;
	swap: number;
};

type connectChartData = {
	timeStamp: string;
	tcp: number;
	udp: number;
};

const formatCardBits = (bytes: number) => formatSpeed(bytes, true);

export function PeriodSelector({
	selectedPeriod,
	onPeriodChange,
	isLogin,
	isTsdbEnabled,
	offline = false,
 onOnline,
}: {
	selectedPeriod: ChartPeriod;
	onPeriodChange: (period: ChartPeriod) => void;
	isLogin: boolean;
	isTsdbEnabled: boolean;
	offline?: boolean;
 onOnline?: () => void;
}) {
	const { t } = useTranslation();

	const periods = useMemo<{ value: ChartPeriod; label: string }[]>(
		() => [
			{ value: "realtime", label: offline ? "最后状态" : t("serverDetailChart.realtime") },
			{ value: "1d", label: t("serverDetailChart.period1d") },
			{ value: "7d", label: t("serverDetailChart.period7d") },
			{ value: "30d", label: t("serverDetailChart.period30d") },
		],
		[t, offline],
	);
	const periodValues = useMemo(
		() => periods.map((period) => period.value),
		[periods],
	);
	const { containerRef, enableIndicatorAnimation, indicator, setItemRef } =
		useActiveIndicator(periodValues, selectedPeriod);

	return (
		<TooltipProvider delayDuration={120}>
			<div
				ref={containerRef}
				data-metric-period-selector
				data-detail-segments
				className="relative flex gap-0.5 mb-3 flex-wrap sm:-mt-5 -mt-3 p-0.5 bg-muted dark:bg-muted/40 rounded-full w-fit border border-border/60 dark:border-border"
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
				{periods.map((period, index) => {
					const isHistoryPeriod = period.value !== "realtime";
					const isLockedByTsdb = !isTsdbEnabled && isHistoryPeriod;
					// Only realtime and 1d are available for non-logged-in users
					const isLockedByLogin =
						!isLockedByTsdb &&
						!isLogin &&
						period.value !== "realtime" &&
						period.value !== "1d";
					const isLocked = isLockedByTsdb || isLockedByLogin;

					const periodItem = (
						<button
							type="button"
							ref={setItemRef(index)}
							aria-disabled={isLocked}
							aria-pressed={selectedPeriod === period.value}
							tabIndex={isLocked ? -1 : 0}
							onClick={() => {
								if (!isLocked && !(period.value === "realtime" && onOnline)) {
									if (selectedPeriod !== period.value) {
										enableIndicatorAnimation();
									}
									onPeriodChange(period.value);
								}
							}}
							className={cn(
								"relative cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors duration-300",
								selectedPeriod === period.value
									? "text-foreground"
									: "text-muted-foreground hover:text-foreground",
								isLocked && "cursor-not-allowed opacity-40 grayscale",
							)}
						>
							<span className="relative z-20 flex items-center gap-1.5">
								{period.value === "realtime" && (
									<span className={cn("inline-flex rounded-full h-1.5 w-1.5", offline ? "bg-red-500" : "bg-emerald-500 dark:bg-emerald-400")}></span>
								)}
								{period.label}
							</span>
						</button>
					);

					if (isLockedByTsdb || isLockedByLogin) {
						return (
							<Tooltip key={period.value}>
								<TooltipTrigger asChild>{periodItem}</TooltipTrigger>
								<TooltipContent>
									{isLockedByTsdb
										? t(
												"serverDetailChart.tsdbRequired",
												"Enable TSDB to use historical data",
											)
										: t(
												"serverDetailChart.loginRequired",
												"Please login to view",
											)}
								</TooltipContent>
							</Tooltip>
						);
					}

					return <div key={period.value} className="flex">{period.value === "realtime" && onOnline ? <RealtimeViewMenu onOnline={onOnline!} offline={offline} onRealtime={() => { if(selectedPeriod !== "realtime") enableIndicatorAnimation(); onPeriodChange("realtime"); }}>{periodItem}</RealtimeViewMenu> : periodItem}</div>;
				})}
			</div>
		</TooltipProvider>
	);
}

// Use the socket's existing sample window; a chart does not observe every
// report while its tab is hidden, and React can batch multiple reports.
function realtimeResourceSeries(history: NezhaWebsocketResponse[], server: NezhaServer, now: number) {
	const frames = new Map<number, NezhaServer>();
	for (const message of history) {
		const node = message.servers.find(item => item.id === server.id);
		if (node && Number.isFinite(message.now)) frames.set(message.now, node);
	}
	if (Number.isFinite(now)) frames.set(now, server);

	const memory: memChartData[] = [];
	const processes: processChartData[] = [];
	const connections: connectChartData[] = [];
	for (const [ts, { host, state }] of [...frames].sort(([a], [b]) => a - b).slice(-30)) {
		const timeStamp = String(ts);
		memory.push({
			timeStamp,
			mem: host.mem_total > 0 ? state.mem_used / host.mem_total * 100 : 0,
			swap: host.swap_total > 0 ? state.swap_used / host.swap_total * 100 : 0,
		});
		processes.push({ timeStamp, process: state.process_count || 0 });
		connections.push({ timeStamp, tcp: state.tcp_conn_count || 0, udp: state.udp_conn_count || 0 });
	}
	return { memory, processes, connections };
}

export default function ServerDetailChart({
	server_id,
}: {
	server_id: string;
}) {
	const { lastData, messageHistory } = useWebSocketContext();
	const [selectedPeriod, setSelectedPeriod] = useState<ChartPeriod>("realtime");
 const [onlineView, setOnlineView] = useScopedState(server_id, false);

	// Check if user is logged in
	const { isLogin } = useLoginUser();

	const { data: settingData } = useQuery({
		queryKey: ["setting"],
		queryFn: () => fetchSetting(),
		refetchOnMount: true,
		refetchOnWindowFocus: true,
	});
	const isTsdbEnabled = settingData?.data?.tsdb_enabled ?? true;

	useEffect(() => {
		if (!isTsdbEnabled && selectedPeriod !== "realtime") {
			setSelectedPeriod("realtime");
		}
	}, [isTsdbEnabled, selectedPeriod]);

	// Reset period if user is not logged in and selected period is restricted
	useEffect(() => {
		if (
			isTsdbEnabled &&
			!isLogin &&
			selectedPeriod !== "realtime" &&
			selectedPeriod !== "1d"
		) {
			setSelectedPeriod("1d");
		}
	}, [isLogin, isTsdbEnabled, selectedPeriod]);

	const nezhaWsData = lastData;
	const server = lastData?.servers.find(s => s.id === Number(server_id));
	const realtime = !onlineView && (!isTsdbEnabled || selectedPeriod === "realtime");
	const resources = useMemo(() => {
		if (realtime && lastData && server) return realtimeResourceSeries(messageHistory, server, lastData.now);
	}, [realtime, lastData, server, messageHistory]);
	if (!nezhaWsData || !server) return <ServerDetailChartLoading />;

	const gpuStats = server.state.gpu || [];
	const gpuList = server.host.gpu || [];
	const gpuDetails = server.state.gpus || [];

	const activePeriod = !isTsdbEnabled ? "realtime" : !isLogin && selectedPeriod !== "realtime" ? "1d" : selectedPeriod;
	if (onlineView) return <OnlineHistoryPanel serverId={server_id} onRealtime={() => { setOnlineView(false); setSelectedPeriod("realtime"); }}/>;
	return (
		<section className="flex flex-col">
			<PeriodSelector
				selectedPeriod={activePeriod}
    onOnline={() => setOnlineView(true)}
				onPeriodChange={setSelectedPeriod}
				isLogin={isLogin}
				isTsdbEnabled={isTsdbEnabled}
			/>
			<section className="grid md:grid-cols-2 lg:grid-cols-3 grid-cols-1 gap-3 server-charts"><IsolatedChildren resetKey={server_id + ":" + activePeriod}>
    {activePeriod==="realtime"?<HardwareMetricCard id={server.id} now={nezhaWsData.now} state={server.state} history={messageHistory}/>:<CpuChart now={nezhaWsData.now} data={server} period={activePeriod}/>}
    {gpuStats.map((gpu,index)=>{
     const name=gpuDetails[index]?.name || (gpuList.length===gpuStats.length?gpuList[index]:undefined) || "#"+(index+1);
     return activePeriod==="realtime"?<HardwareMetricCard key={gpuDetails[index]?.name??index} id={server.id} now={nezhaWsData.now} state={server.state} index={index} identity={gpuDetails[index]?.name} name={name} history={messageHistory}/>:
      <GpuChart key={index} index={index} id={server.id} now={nezhaWsData.now} gpuStat={gpu} gpuName={name} period={activePeriod}/>;
    })}
				<MemChart
					now={nezhaWsData.now}
					data={server}
					realtimePoints={resources?.memory}
					period={activePeriod}
				/>
				<DiskChart
					now={nezhaWsData.now}
					data={server}
					messageHistory={messageHistory}
					period={activePeriod}
				/>
				<ProcessChart
					now={nezhaWsData.now}
					data={server}
					realtimePoints={resources?.processes}
					period={activePeriod}
				/>
				<NetworkChart
					now={nezhaWsData.now}
					data={server}
					messageHistory={messageHistory}
					period={activePeriod}
				/>
				<ConnectChart
					now={nezhaWsData.now}
					data={server}
					realtimePoints={resources?.connections}
					period={activePeriod}
				/>
			</IsolatedChildren>
</section>
		</section>
	);
}

function useHistoricalData<T>(
 serverId: number, metricName: Parameters<typeof fetchServerMetrics>[1], period: ChartPeriod,
 transformData: (timestamp: number, value: number) => T,
) {
 const history = useMetricHistory(serverId, [metricName], period);
 // Keep the same points for live header updates between history fetches.
 const points = history.series?.[0];
 const displayData = useMemo(() => (points ?? []).map(point => transformData(point.ts, point.value)), [points, transformData]);
 return { ...history, displayData };
}

const gpuConfig = {
	gpu: {
		label: "GPU",
	},
} satisfies ChartConfig;

function GpuChart({
	now,
	id,
	index,
	gpuStat,
	gpuName,
	period,
}: {
	now: number;
	id: number;
	index: number;
	gpuStat: number;
	gpuName?: string;
	period: MetricPeriod;
}) {
	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const transformGpuData = useMemo(
		() => (timestamp: number, value: number) => ({
			timeStamp: timestamp.toString(),
			gpu: value,
		}),
		[],
	);

	const { displayData, isLoading, error, retry } =
		useHistoricalData<gpuChartData>(id, "gpu", period, transformGpuData);

	return (
		<Card
			className={cn({
				"bg-card/70": customBackgroundImage,
			})}
		>
			<CardContent className="relative flex h-full flex-col px-6 py-3">
				<section className="flex flex-1 flex-col gap-1">
					<div className="flex min-w-0 items-center justify-between gap-2">
						<section className="flex min-w-0 flex-1 flex-col items-start gap-2">
							{!gpuName && <p className="text-md font-medium">GPU</p>}
							{gpuName && <p className="text-xs mt-1 mb-1.5 break-all">GPU: {gpuName}</p>}
						</section>
						<section className="flex shrink-0 items-center gap-2">
							<p className="text-xs text-end min-w-10 whitespace-nowrap font-medium tabular-nums">
								{gpuStat.toFixed(2)}%
							</p>
							<AnimatedCircularProgressBar
								className="size-3 text-[0px]"
								max={100}
								min={0}
								value={gpuStat}
								primaryColor="hsl(var(--chart-3))"
							/>
						</section>
					</div>
					<ChartContainer deferMount
						config={gpuConfig}
						className="mt-auto aspect-auto h-[130px] w-full shrink-0"
					>
						{error ? <HistoryError retry={retry} /> : isLoading ? (
							<ChartSkeleton />
						) : (
							<AreaChart
								syncId="serverDetailCharts"
								accessibilityLayer
								data={displayData}
								margin={metricMargin}
							>
								{metricGrid}
								{metricXAxis(period, now)}
								{percentAxis}
								<ChartTooltip
									isAnimationActive={false}
									content={
										<ChartTooltipContent
											indicator="dot"
											labelFormatter={(_, payload) => {
												return formatTime(
													Number(payload[0]?.payload?.timeStamp),
												);
											}}
											formatter={(value) => (
												<div className="flex flex-1 items-center justify-between leading-none">
													<span className="text-muted-foreground">GPU</span>
													<span className="ml-2 font-medium text-foreground tabular-nums">
														{Number(value).toFixed(1)}%
													</span>
												</div>
											)}
										/>
									}
								/>
								<Area
									isAnimationActive={false}
									dataKey="gpu"
									type="step"
									fill="hsl(var(--chart-3))"
									fillOpacity={0.3}
									stroke="hsl(var(--chart-3))"
								/>
							</AreaChart>
						)}
					</ChartContainer>
					<ChartDetailButton timeWindow={metricTimeWindow(period,now)} scopeKey={id+":"+period+":gpu:"+index} title={gpuName ? "GPU "+gpuName : "GPU 使用率"} data={displayData} period={period}
						series={[{key:"gpu",label:"GPU",color:"hsl(var(--chart-3))"}]} formatValue={value => value.toFixed(1)+"%"} disabled={isLoading || !!error}/>
				</section>
			</CardContent>
		</Card>
	);
}

const cpuConfig = {
	cpu: {
		label: "CPU",
	},
} satisfies ChartConfig;

function CpuChart({
	now,
	data,
	period,
}: {
	now: number;
	data: NezhaServer;
	period: MetricPeriod;
}) {
	const cpu = data.state.cpu || 0;

	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const transformCpuData = useMemo(
		() => (timestamp: number, value: number) => ({
			timeStamp: timestamp.toString(),
			cpu: value,
		}),
		[],
	);

	const { displayData, isLoading, error, retry } =
		useHistoricalData<cpuChartData>(data.id, "cpu", period, transformCpuData);

	return (
		<Card
			className={cn({
				"bg-card/70": customBackgroundImage,
			})}
		>
			<CardContent className="relative flex h-full flex-col px-6 py-3">
				<section className="flex flex-1 flex-col gap-1">
					<div className="flex items-center justify-between">
						<p className="text-md font-medium">CPU</p>
						<section className="flex items-center gap-2">
							<p className="text-xs text-end w-10 font-medium">
								{cpu.toFixed(2)}%
							</p>
							<AnimatedCircularProgressBar
								className="size-3 text-[0px]"
								max={100}
								min={0}
								value={cpu}
								primaryColor="hsl(var(--chart-1))"
							/>
						</section>
					</div>
					<ChartContainer deferMount
						config={cpuConfig}
						className="mt-auto aspect-auto h-[130px] w-full shrink-0"
					>
						{error ? <HistoryError retry={retry} /> : isLoading ? (
							<ChartSkeleton />
						) : (
							<AreaChart
								syncId="serverDetailCharts"
								accessibilityLayer
								data={displayData}
								margin={metricMargin}
							>
								{metricGrid}
								{metricXAxis(period, now)}
								{percentAxis}
								<ChartTooltip
									isAnimationActive={false}
									content={
										<ChartTooltipContent
											indicator="dot"
											labelFormatter={(_, payload) => {
												return formatTime(
													Number(payload[0]?.payload?.timeStamp),
												);
											}}
											formatter={(value) => (
												<div className="flex flex-1 items-center justify-between leading-none">
													<span className="text-muted-foreground">CPU</span>
													<span className="ml-2 font-medium text-foreground tabular-nums">
														{Number(value).toFixed(1)}%
													</span>
												</div>
											)}
										/>
									}
								/>
								<Area
									isAnimationActive={false}
									dataKey="cpu"
									type="step"
									fill="hsl(var(--chart-1))"
									fillOpacity={0.3}
									stroke="hsl(var(--chart-1))"
								/>
							</AreaChart>
						)}
					</ChartContainer>
					<ChartDetailButton history={{serverId:data.id,metrics:[{metric:"cpu",key:"cpu"}]}} timeWindow={metricTimeWindow(period,now)} scopeKey={data.id+":"+period+":cpu"} title="CPU 使用率" data={displayData} period={period}
						series={[{key:"cpu",label:"CPU",color:"hsl(var(--chart-1))"}]} formatValue={value => value.toFixed(1)+"%"} disabled={isLoading || !!error}/>
				</section>
			</CardContent>
		</Card>
	);
}

const processConfig = {
	process: {
		label: "Process",
	},
} satisfies ChartConfig;

function ProcessChart({
	now,
	data,
	realtimePoints,
	period,
}: {
	now: number;
	data: NezhaServer;
	realtimePoints?: processChartData[];
	period: ChartPeriod;
}) {
	const { t } = useTranslation();
	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const process = data.state.process_count || 0;

	const transformProcessData = useMemo(
		() => (timestamp: number, value: number) => ({
			timeStamp: timestamp.toString(),
			process: value,
		}),
		[],
	);

	const { displayData: processHistoricalData, isLoading, error, retry } =
		useHistoricalData<processChartData>(
			data.id,
			"process_count",
			period,
			transformProcessData,
		);

	const displayData =
		period === "realtime" ? realtimePoints ?? [] : processHistoricalData;

	return (
		<Card
			className={cn({
				"bg-card/70": customBackgroundImage,
			})}
		>
			<CardContent className="relative flex h-full flex-col px-6 py-3">
				<section className="flex flex-1 flex-col gap-1">
					<div className="flex items-center justify-between">
						<p className="text-md font-medium">
							{t("serverDetailChart.process")}
						</p>
						<section className="flex items-center gap-2">
							<p className="text-xs text-end w-10 font-medium">{process}</p>
						</section>
					</div>
					<ChartContainer deferMount
						config={processConfig}
						className="mt-auto aspect-auto h-[130px] w-full shrink-0"
					>
						{error ? <HistoryError retry={retry} /> : isLoading ? (
							<ChartSkeleton />
						) : (
							<AreaChart
								syncId="serverDetailCharts"
								accessibilityLayer
								data={displayData}
								margin={metricMargin}
							>
								{metricGrid}
								{metricXAxis(period, now)}
								<YAxis
									tickLine={false}
									axisLine={false}
									mirror={true}
									tickMargin={-15}
								/>
								<ChartTooltip
									isAnimationActive={false}
									content={
										<ChartTooltipContent
											indicator={"dot"}
											labelFormatter={(_, payload) => {
												return formatTime(
													Number(payload[0]?.payload?.timeStamp),
												);
											}}
											formatter={(value) => (
												<div className="flex flex-1 items-center justify-between leading-none">
													<span className="text-muted-foreground">
														{t("serverDetailChart.process")}
													</span>
													<span className="ml-2 font-medium text-foreground tabular-nums">
														{Number(value).toFixed(0)}
													</span>
												</div>
											)}
										/>
									}
								/>
								<Area
									isAnimationActive={false}
									dataKey="process"
									type="step"
									fill="hsl(var(--chart-2))"
									fillOpacity={0.3}
									stroke="hsl(var(--chart-2))"
								/>
							</AreaChart>
						)}
					</ChartContainer>
					<ChartDetailButton history={{serverId:data.id,metrics:[{metric:"process_count",key:"process"}]}} timeWindow={metricTimeWindow(period,now)} scopeKey={data.id+":"+period+":process"} title="进程数" data={displayData} period={period}
						series={[{key:"process",label:"进程数",color:"hsl(var(--chart-2))"}]} formatValue={value => value.toFixed(0)} disabled={isLoading || !!error}/>
				</section>
			</CardContent>
		</Card>
	);
}

const memConfig = {
	mem: {
		label: "Mem",
	},
	swap: {
		label: "Swap",
	},
} satisfies ChartConfig;

function MemChart({
	now,
	data,
	realtimePoints,
	period,
}: {
	now: number;
	data: NezhaServer;
	realtimePoints?: memChartData[];
	period: ChartPeriod;
}) {
	const { t } = useTranslation();
	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const { mem_total: memTotal, swap_total: swapTotal } = data.host;
	const { mem } = formatCardInfo(now, data);
	const swap = (data.state.swap_used / swapTotal) * 100 || 0;
	const history = useMetricHistory(data.id, ["memory", "swap"], period);
	const memHistoricalData = useMemo<memChartData[]>(() => {
		if (!history.series) return [];
		const byTime = new Map((history.series[1] ?? []).map(point =>
			[point.ts, swapTotal > 0 ? point.value / swapTotal * 100 : 0]));
		return (history.series[0] ?? []).map(point => ({
			timeStamp: String(point.ts),
			mem: memTotal > 0 ? point.value / memTotal * 100 : 0,
			swap: byTime.get(point.ts) ?? 0,
		}));
	}, [history.series, memTotal, swapTotal]);

	const displayData = period === "realtime" ? realtimePoints ?? [] : memHistoricalData;
	const isMemLoading = history.isLoading;

	return (
		<Card
			className={cn({
				"bg-card/70": customBackgroundImage,
			})}
		>
			<CardContent className="relative flex h-full flex-col px-6 py-3">
				<section className="flex flex-1 flex-col gap-1">
					<div className="flex items-center justify-between">
						<section className="flex items-center gap-4">
							<div className="flex flex-col">
								<p className=" text-xs text-muted-foreground">
									{t("serverDetailChart.mem")}
								</p>
								<div className="flex items-center gap-2">
									<AnimatedCircularProgressBar
										className="size-3 text-[0px]"
										max={100}
										min={0}
										value={mem}
										primaryColor="hsl(var(--chart-8))"
									/>
									<p className="text-xs font-medium">{mem.toFixed(0)}%</p>
								</div>
							</div>
							<div className="flex flex-col">
								<p className=" text-xs text-muted-foreground">
									{t("serverDetailChart.swap")}
								</p>
								<div className="flex items-center gap-2">
									<AnimatedCircularProgressBar
										className="size-3 text-[0px]"
										max={100}
										min={0}
										value={swap}
										primaryColor="hsl(var(--chart-10))"
									/>
									<p className="text-xs font-medium">{swap.toFixed(0)}%</p>
								</div>
							</div>
						</section>
						<section className="flex flex-col items-end gap-0.5">
							<div className="flex text-[11px] font-medium items-center gap-2">
								{formatBytes(data.state.mem_used)} /{" "}
								{formatBytes(data.host.mem_total)}
							</div>
							<div className="flex text-[11px] font-medium items-center gap-2">
								{data.host.swap_total ? (
									<>
										swap: {formatBytes(data.state.swap_used)} /{" "}
										{formatBytes(data.host.swap_total)}
									</>
								) : (
									<>no swap</>
								)}
							</div>
						</section>
					</div>
					<ChartContainer deferMount
						config={memConfig}
						className="mt-auto aspect-auto h-[130px] w-full shrink-0"
					>
						{history.error ? <HistoryError retry={history.retry} /> : isMemLoading ? (
							<ChartSkeleton />
						) : (
							<AreaChart
								syncId="serverDetailCharts"
								accessibilityLayer
								data={displayData}
								margin={metricMargin}
							>
								{metricGrid}
								{metricXAxis(period, now)}
								{percentAxis}
								<ChartTooltip
									isAnimationActive={false}
									content={
										<ChartTooltipContent
											indicator="dot"
											labelFormatter={(_, payload) => {
												return formatTime(
													Number(payload[0]?.payload?.timeStamp),
												);
											}}
											formatter={(value, name) => {
												const label =
													name === "mem"
														? t("serverDetailChart.mem")
														: t("serverDetailChart.swap");
												return (
													<div className="flex flex-1 items-center justify-between leading-none">
														<span className="text-muted-foreground">
															{label}
														</span>
														<span className="ml-2 font-medium text-foreground tabular-nums">
															{Number(value).toFixed(1)}%
														</span>
													</div>
												);
											}}
										/>
									}
								/>
								<Area
									isAnimationActive={false}
									dataKey="mem"
									type="step"
									fill="hsl(var(--chart-8))"
									fillOpacity={0.3}
									stroke="hsl(var(--chart-8))"
								/>
								<Area
									isAnimationActive={false}
									dataKey="swap"
									type="step"
									fill="hsl(var(--chart-10))"
									fillOpacity={0.3}
									stroke="hsl(var(--chart-10))"
								/>
							</AreaChart>
						)}
					</ChartContainer>
					<ChartDetailButton history={{serverId:data.id,metrics:[{metric:"memory",key:"mem",scale:data.host.mem_total>0?100/data.host.mem_total:0},{metric:"swap",key:"swap",scale:data.host.swap_total>0?100/data.host.swap_total:0}]}} timeWindow={metricTimeWindow(period,now)} scopeKey={data.id+":"+period+":memory"} title="内存" data={displayData} period={period}
						series={[{key:"mem",label:"内存",color:"hsl(var(--chart-8))"},{key:"swap",label:"虚拟内存",color:"hsl(var(--chart-10))"}]} formatValue={value => value.toFixed(1)+"%"} disabled={isMemLoading || !!history.error}/>
				</section>
			</CardContent>
		</Card>
	);
}

const networkConfig = {
	upload: {
		label: "Upload",
	},
	download: {
		label: "Download",
	},
} satisfies ChartConfig;

function NetworkChart({
	now,
	data,
	messageHistory,
	period,
}: {
	now: number;
	data: NezhaServer;
	messageHistory: NezhaWebsocketResponse[];
	period: ChartPeriod;
}) {
	const { t } = useTranslation();
	const themeRateFormatter = useContext(NetworkRateContext);
	const speed = useFeature("speed");
	const rateFormatter = themeRateFormatter ?? (speed.enabled && speed.cardEnabled && speed.bits ? formatCardBits : null);
 const {isAdmin}=useLoginUser();
 const defaults=data.home_network?.interfaces??[];
 const defaultKey=JSON.stringify(defaults);
 const [chosen,setChosen]=useScopedState<string|null>(JSON.stringify([data.id, isAdmin, defaultKey]), null);
 const selected=isAdmin?(chosen??(defaults.length===1?defaults[0]:defaults.length?HOME_NETWORK_SELECTION:"")):"";
 const selectedNames=selected===HOME_NETWORK_SELECTION?defaults:selected?[selected]:[];
 const scope=selectedNames.length?selectedNames:"";
 const names=(data.state.network_interfaces??[]).map(n=>n.name);
 const metrics=(selectedNames.length?selectedNames:[""]).flatMap(name=>[networkInterfaceMetric(name,"out"),networkInterfaceMetric(name,"in")]);
 const history=useMetricHistory(data.id,metrics,period);
 const rates=networkRate(data,scope);
 const { up, down } = formatCardInfo(now, data);
 const historicalRates = useMemo(() => period === "realtime" ? [] :
  networkHistoricalPoints(history.series, period === "7d" ? 1800000 : period === "30d" ? 7200000 : 30000),
  [history.series, period]);
 const displayData = period === "realtime"
  ? networkRateHistory(messageHistory, data, now, scope)
  : historicalRates;
 const isNetworkLoading=history.isLoading;
 const selection=isAdmin&&(names.length>0||!!selected)?{
  value:selected,names,homeNames:defaults,pending:history.isLoading,
  message:history.error?"记录读取失败，请重新选择网卡重试。":undefined,
  onChange:(name:string)=>{if(name===selected)history.retry();else setChosen(name);}
 }:undefined;
 const formatCurrent=(value:number|null,fallback:number)=>{
  if(value===null)return "—";
  if(rateFormatter)return rateFormatter(value);
  const speed=selected?value/1024**2:fallback;
  return speed>=1024?(speed/1024).toFixed(2)+"G/s":speed>=1?speed.toFixed(2)+"M/s":(speed*1024).toFixed(2)+"K/s";
 };
 const customBackgroundImage=(window.CustomBackgroundImage as string)!==""?window.CustomBackgroundImage:undefined;
	const maxDownload = useMemo(() => {
		let peak = 1;
		for (const { upload, download } of displayData) {
			if (upload !== null && Number.isFinite(upload)) peak = Math.max(peak, upload);
			if (download !== null && Number.isFinite(download)) peak = Math.max(peak, download);
		}
		return Math.ceil(peak);
	}, [displayData]);

	return (
		<Card
			className={cn({
				"bg-card/70": customBackgroundImage,
			})}
		>
			<CardContent className="relative flex h-full flex-col px-6 py-3">
				<section className="flex flex-1 flex-col gap-1">
					<div className="-mr-3 flex min-w-0 items-center gap-1">
						<section className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-4">
							<div className="flex min-w-[4.25rem] flex-col sm:min-w-20">
								<p className="text-xs text-muted-foreground">
									{t("serverDetailChart.upload")}
								</p>
								<div className="flex items-center gap-1">
									<span className="relative inline-flex  size-1.5 rounded-full bg-[hsl(var(--chart-1))]" />
									<p data-network-rate data-network-direction="up" className="whitespace-nowrap text-xs font-medium tabular-nums">
										{formatCurrent(rates.upload,up)}
</p>
								</div>
							</div>
							<div className="flex min-w-[4.25rem] flex-col sm:min-w-20">
								<p className=" text-xs text-muted-foreground">
									{t("serverDetailChart.download")}
								</p>
								<div className="flex items-center gap-1">
									<span className="relative inline-flex  size-1.5 rounded-full bg-[hsl(var(--chart-4))]" />
									<p data-network-rate data-network-direction="down" className="whitespace-nowrap text-xs font-medium tabular-nums">
										{formatCurrent(rates.download,down)}
</p>
								</div>
							</div>
						</section>
 {selection&&<NetworkInterfaceSelect selection={selection}/>}
					</div>
					<ChartContainer deferMount
						config={networkConfig}
						className="mt-auto aspect-auto h-[130px] w-full shrink-0"
					>
						{history.error ? <HistoryError retry={history.retry} /> : isNetworkLoading ? (
							<ChartSkeleton />
						) : (
							<LineChart
								syncId="serverDetailCharts"
								accessibilityLayer
								data={displayData}
								margin={metricMargin}
							>
								{metricGrid}
								{metricXAxis(period, now)}
								<YAxis
									tickLine={false}
									axisLine={false}
									mirror={true}
									tickMargin={-15}
									type="number"
									minTickGap={50}
									interval="preserveStartEnd"
									width={rateFormatter ? 100 : undefined}
                                    tick={rateFormatter ? {fontSize: 11} : undefined}
                                    domain={[0, maxDownload]}
									tickFormatter={(value) => rateFormatter ? rateFormatter(Number(value) * 1024 ** 2) : `${value.toFixed(0)}M/s`}
								/>
								<ChartTooltip
									isAnimationActive={false}
									content={
										<ChartTooltipContent
											indicator="dot"
											labelFormatter={(_, payload) => {
												return formatTime(
													Number(payload[0]?.payload?.timeStamp),
												);
											}}
											formatter={(value, name) => {
												const label =
													name === "upload"
														? t("serverDetailChart.upload")
														: t("serverDetailChart.download");
												return (
													<div className="flex flex-1 items-center justify-between leading-none">
														<span className="text-muted-foreground">
															{label}
														</span>
														<span className="ml-2 font-medium text-foreground tabular-nums">
															{rateFormatter ? rateFormatter(Number(value) * 1024 ** 2) : `${Number(value).toFixed(2)} MB/s`}
														</span>
													</div>
												);
											}}
										/>
									}
								/>
								<Line
									isAnimationActive={false}
									dataKey="upload"
									type="linear"
									stroke="hsl(var(--chart-1))"
									strokeWidth={1}
									dot={false}
								/>
								<Line
									isAnimationActive={false}
									dataKey="download"
									type="linear"
									stroke="hsl(var(--chart-4))"
									strokeWidth={1}
									dot={false}
								/>
							</LineChart>
						)}
					</ChartContainer>
					<ChartDetailButton selection={selection} history={{serverId:data.id,metrics:metrics.map((metric,i)=>({metric,key:i%2===0?"upload":"download",scale:1/1024**2}))}} timeWindow={metricTimeWindow(period,now)} scopeKey={data.id+":"+period+":network:"+isAdmin} title="网络速率" data={displayData} period={period}
						series={[{key:"upload",label:"上传",color:"hsl(var(--chart-1))"},{key:"download",label:"下载",color:"hsl(var(--chart-4))"}]} formatValue={value => rateFormatter ? rateFormatter(value * 1024 ** 2) : value.toFixed(2)+" MB/s"} disabled={isNetworkLoading || !!history.error}/>
				</section>
			</CardContent>
		</Card>
	);
}

const connectConfig = {
	tcp: {
		label: "TCP",
	},
	udp: {
		label: "UDP",
	},
} satisfies ChartConfig;

function ConnectChart({
	now,
	data,
	realtimePoints,
	period,
}: {
	now: number;
	data: NezhaServer;
	realtimePoints?: connectChartData[];
	period: ChartPeriod;
}) {
	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const tcp = data.state.tcp_conn_count || 0;
	const udp = data.state.udp_conn_count || 0;

	const history = useMetricHistory(data.id, ["tcp_conn", "udp_conn"], period);
	const connectHistoricalData = useMemo<connectChartData[]>(() => {
		if (!history.series) return [];
		const udpByTime = new Map((history.series[1] ?? []).map(point => [point.ts, point.value]));
		return (history.series[0] ?? []).map(point => ({
			timeStamp: String(point.ts),
			tcp: point.value,
			udp: udpByTime.get(point.ts) ?? 0,
		}));
	}, [history.series]);

	const displayData =
		period === "realtime" ? realtimePoints ?? [] : connectHistoricalData;
	const isConnectLoading = history.isLoading;

	return (
		<Card
			className={cn({
				"bg-card/70": customBackgroundImage,
			})}
		>
			<CardContent className="relative flex h-full flex-col px-6 py-3">
				<section className="flex flex-1 flex-col gap-1">
					<div className="flex items-center">
						<section className="flex items-center gap-4">
							<div className="flex flex-col w-12">
								<p className="text-xs text-muted-foreground">TCP</p>
								<div className="flex items-center gap-1">
									<span className="relative inline-flex  size-1.5 rounded-full bg-[hsl(var(--chart-1))]" />
									<p className="text-xs font-medium">{tcp}</p>
								</div>
							</div>
							<div className="flex flex-col w-12">
								<p className=" text-xs text-muted-foreground">UDP</p>
								<div className="flex items-center gap-1">
									<span className="relative inline-flex  size-1.5 rounded-full bg-[hsl(var(--chart-4))]" />
									<p className="text-xs font-medium">{udp}</p>
								</div>
							</div>
						</section>
					</div>
					<ChartContainer deferMount
						config={connectConfig}
						className="mt-auto aspect-auto h-[130px] w-full shrink-0"
					>
						{history.error ? <HistoryError retry={history.retry} /> : isConnectLoading ? (
							<ChartSkeleton />
						) : (
							<LineChart
								syncId="serverDetailCharts"
								accessibilityLayer
								data={displayData}
								margin={metricMargin}
							>
								{metricGrid}
								{metricXAxis(period, now)}
								<YAxis
									tickLine={false}
									axisLine={false}
									mirror={true}
									tickMargin={-15}
									type="number"
									interval="preserveStartEnd"
								/>
								<ChartTooltip
									isAnimationActive={false}
									content={
										<ChartTooltipContent
											indicator="dot"
											labelFormatter={(_, payload) => {
												return formatTime(
													Number(payload[0]?.payload?.timeStamp),
												);
											}}
											formatter={(value, name) => {
												const label = name === "tcp" ? "TCP" : "UDP";
												return (
													<div className="flex flex-1 items-center justify-between leading-none">
														<span className="text-muted-foreground">
															{label}
														</span>
														<span className="ml-2 font-medium text-foreground tabular-nums">
															{Number(value).toFixed(0)}
														</span>
													</div>
												);
											}}
										/>
									}
								/>
								<Line
									isAnimationActive={false}
									dataKey="tcp"
									type="linear"
									stroke="hsl(var(--chart-1))"
									strokeWidth={1}
									dot={false}
								/>
								<Line
									isAnimationActive={false}
									dataKey="udp"
									type="linear"
									stroke="hsl(var(--chart-4))"
									strokeWidth={1}
									dot={false}
								/>
							</LineChart>
						)}
					</ChartContainer>
					<ChartDetailButton history={{serverId:data.id,metrics:[{metric:"tcp_conn",key:"tcp"},{metric:"udp_conn",key:"udp"}]}} timeWindow={metricTimeWindow(period,now)} scopeKey={data.id+":"+period+":connections"} title="连接数" data={displayData} period={period}
						series={[{key:"tcp",label:"TCP",color:"hsl(var(--chart-1))"},{key:"udp",label:"UDP",color:"hsl(var(--chart-4))"}]} formatValue={value => value.toFixed(0)} disabled={isConnectLoading || !!history.error}/>
				</section>
			</CardContent>
		</Card>
	);
}
