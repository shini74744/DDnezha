import { CartesianGrid, XAxis, YAxis } from "recharts";
import { metricTimeAxis } from "@/lib/metric-time-window";
import { formatRelativeTime, formatTime } from "@/lib/utils";
import MetricTimeTick from "./MetricTimeTick";

// Reuse invariant Recharts inputs across WebSocket frames. Each chart still
// owns its own context, current data, and dynamic historical time window.
export const metricMargin = { top: 12, left: 12, right: 12 };
export const metricGrid = <CartesianGrid vertical={false} />;
const timeProps = {
	tick: <MetricTimeTick />,
	dataKey: "timeStamp",
	tickLine: false,
	axisLine: false,
	tickMargin: 8,
	minTickGap: 200,
	interval: "preserveStartEnd",
} as const;
export const realtimeAxis = (
	<XAxis {...timeProps} tickFormatter={formatRelativeTime} />
);
export const recordedAxis = (
	<XAxis {...timeProps} tickFormatter={(value) => formatTime(Number(value))} />
);
export function metricXAxis(period: string, now: number) {
	return period === "realtime" ? (
		realtimeAxis
	) : (
		<XAxis
			{...timeProps}
			tickFormatter={formatRelativeTime}
			{...metricTimeAxis(period, now)}
		/>
	);
}
export const percentAxis = (
	<YAxis
		tickLine={false}
		axisLine={false}
		mirror
		tickMargin={-15}
		domain={[0, 100]}
		tickFormatter={(value) => `${value}%`}
	/>
);
