import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NetworkChart, NetworkChartClient, formatData } from "@/components/NetworkChart";
import type { ChartConfig } from "@/components/ui/chart";
import { createTestQueryClient } from "@/test/utils";
import type { NezhaMonitor, ServerMonitorChart } from "@/types/nezha-api";

const apiMocks = vi.hoisted(() => ({
	fetchLoginUser: vi.fn(),
	fetchMonitor: vi.fn(),
}));

vi.mock("@/lib/nezha-api", () => ({
	fetchLoginUser: apiMocks.fetchLoginUser,
	fetchMonitor: apiMocks.fetchMonitor,
}));

vi.mock("recharts", () => {
	const createElement =
		(testId: string) =>
		({
			children,
			data,
			dataKey,
            stroke,
		}: {
			children?: ReactNode;
			data?: unknown[];
			dataKey?: string;
            stroke?: string;
		}) => (
			<div data-stroke={stroke} data-key={dataKey} data-values={data ? JSON.stringify(data) : undefined} data-points={data?.length} data-testid={testId}>
				{children}
			</div>
		);

	const ComposedChart = createElement("composed-chart");
	const genericChart = createElement("generic-chart");

	return {
		Area: createElement("area"),
		AreaChart: genericChart,
		BarChart: genericChart,
		CartesianGrid: createElement("grid"),
		ComposedChart,
		FunnelChart: genericChart,
		Legend: ({ content }: { content?: ReactNode }) => (
			<div data-testid="chart-legend">{content}</div>
		),
		Line: createElement("line"),
		LineChart: genericChart,
		PieChart: genericChart,
		RadarChart: genericChart,
		RadialBarChart: genericChart,
		ResponsiveContainer: ({ children }: { children?: ReactNode }) => (
			<div data-testid="responsive-chart">{children}</div>
		),
		Sankey: genericChart,
		ScatterChart: genericChart,
		Tooltip: ({ content }: { content?: ReactNode }) => (
			<div data-testid="chart-tooltip">{content}</div>
		),
		Treemap: genericChart,
		XAxis: createElement("x-axis"),
		YAxis: createElement("y-axis"),
	};
});

const times = Array.from(
	{ length: 12 },
	(_, index) => Date.parse("2025-01-01T00:00:00.000Z") + index * 60 * 60 * 1000,
);

const monitorData: NezhaMonitor[] = [
	{
		monitor_id: 2,
		monitor_name: "Beta",
		display_index: 1,
		server_id: 7,
		server_name: "edge-chart",
		created_at: times,
		avg_delay: [15, 18, 0, 45, 48, 52, 4000, 65, 70, 75, 80, 85],
	},
	{
		monitor_id: 1,
		monitor_name: "Alpha",
		display_index: 3,
		server_id: 7,
		server_name: "edge-chart",
		created_at: times,
		avg_delay: [30, 32, 35, 36, 38, 40, 42, 44, 46, 48, 50, 52],
		packet_loss: [0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 4, 5],
	},
];

const clientChartData: ServerMonitorChart = {
	Alpha: times.map((created_at, index) => ({
		created_at,
		avg_delay: 30 + index,
		packet_loss: index,
	})),
	Beta: times.map((created_at, index) => ({
		created_at,
		avg_delay: 60 + index,
		packet_loss: index % 2,
	})),
};

const clientFormattedData = times.map((created_at, index) => ({
	created_at,
	Alpha: 30 + index,
	Alpha_packet_loss: index,
	Beta: 60 + index,
	Beta_packet_loss: index % 2,
}));

const chartConfig = {
	avg_delay: { label: "monitor.avgDelay" },
	Alpha: { label: "Alpha" },
	Beta: { label: "Beta" },
} satisfies ChartConfig;

function loginResponse() {
	return {
		success: true,
		data: {
			id: 1,
			username: "admin",
			password: "",
			created_at: "2025-01-01T00:00:00.000Z",
			updated_at: "2025-01-01T00:00:00.000Z",
		},
	};
}

function renderWithQuery(ui: ReactElement) {
	return render(
		<QueryClientProvider client={createTestQueryClient()}>
			{ui}
		</QueryClientProvider>,
	);
}

describe("NetworkChart", () => {
	beforeEach(() => {
		apiMocks.fetchLoginUser.mockReset();
		apiMocks.fetchMonitor.mockReset();
		apiMocks.fetchLoginUser.mockRejectedValue(new Error("anonymous"));
		Object.defineProperty(document, "cookie", {
			configurable: true,
			value: "",
		});
	});

	it("renders the loading state while monitor data is unavailable", () => {
		apiMocks.fetchMonitor.mockReturnValue(new Promise(() => undefined));

		renderWithQuery(<NetworkChart server_id={7} show={false} />);

		expect(screen.getByRole("status")).toHaveTextContent("serverDetail.loading");
		expect(apiMocks.fetchMonitor).not.toHaveBeenCalled();
	});

	it("renders the no-data state from the monitor API", async () => {
		apiMocks.fetchMonitor.mockResolvedValue({
			success: true,
			data: null,
		});

		renderWithQuery(<NetworkChart server_id={7} show={true} />);

		expect(await screen.findByText("monitor.noData")).toBeInTheDocument();
	});

	it.each([{data:[]}, {data:[{...monitorData[0],created_at:[],avg_delay:[]}]}])("handles empty monitor histories without crashing", async ({data}) => {
		apiMocks.fetchMonitor.mockResolvedValue({success:true,data});
		const {container}=renderWithQuery(<NetworkChart server_id={7} show />);
		expect(await screen.findByText("monitor.noData")).toBeInTheDocument();
		expect(container.querySelector("[data-chart]")).not.toBeInTheDocument();
	});

	it("shows an error and can retry without leaving a permanent skeleton", async () => {
		apiMocks.fetchMonitor.mockResolvedValue({success:false});
		renderWithQuery(<NetworkChart server_id={7} show />);
		expect(await screen.findByRole("alert")).toHaveTextContent("monitor.loadError");
		apiMocks.fetchMonitor.mockResolvedValue({success:true,data:monitorData});
		await userEvent.setup().click(screen.getByRole("button",{name:"statistics.retry"}));
		expect(await screen.findByText("edge-chart")).toBeInTheDocument();
	});

	it("fetches monitor data, transforms chart series, and allows logged-in period changes", async () => {
		const user = userEvent.setup();
		Object.defineProperty(document, "cookie", {
			configurable: true,
			value: "session=1",
		});
		apiMocks.fetchLoginUser.mockResolvedValue(loginResponse());
		apiMocks.fetchMonitor.mockResolvedValue({
			success: true,
			data: monitorData,
		});

		renderWithQuery(<NetworkChart server_id={7} show={true} />);

		expect(await screen.findByText("edge-chart")).toBeInTheDocument();
		expect(apiMocks.fetchMonitor).toHaveBeenCalledWith(7, "1d", expect.any(AbortSignal));
		expect(screen.getByText("2 monitor.monitorCount")).toBeInTheDocument();
		expect(screen.getByText("Alpha")).toBeInTheDocument();
		expect(screen.getByText("Beta")).toBeInTheDocument();
		expect(await screen.findByTestId("composed-chart")).toHaveAttribute(
			"data-points",
			"12",
		);

		await user.click(screen.getByText("monitor.period7d"));

		await waitFor(() => {
			expect(apiMocks.fetchMonitor).toHaveBeenCalledWith(7, "7d", expect.any(AbortSignal));
		});
	});
});

describe("NetworkChartClient", () => {
	it("locks longer periods for anonymous users and manages chart selection state", async () => {
		const user = userEvent.setup();
		const onPeriodChange = vi.fn();

		render(
			<NetworkChartClient
				chartDataKey={["Alpha", "Beta"]}
				chartConfig={chartConfig}
				chartData={clientChartData}
				serverName="edge-client"
				formattedData={clientFormattedData}
				isPeriodLoading={false}
				period="1d"
				onPeriodChange={onPeriodChange}
				isLogin={false}
			/>,
		);

		expect(screen.getByText("edge-client")).toBeInTheDocument();
		expect(screen.getByText("2 monitor.monitorCount")).toBeInTheDocument();

		await user.click(screen.getByText("monitor.period7d"));
		expect(onPeriodChange).not.toHaveBeenCalled();

		await user.click(screen.getByText("Alpha"));
		expect(
			screen.getByRole("button", { name: /monitor.clearSelections/ }),
		).toBeInTheDocument();
		expect(screen.getByTestId("area")).toHaveAttribute(
			"data-key",
			"packet_loss",
		);

		await user.click(screen.getByText("Beta"));
		expect(screen.queryByTestId("area")).not.toBeInTheDocument();

		await user.click(
			screen.getByRole("button", { name: /monitor.clearSelections/ }),
		);
		expect(
			screen.queryByRole("button", { name: /monitor.clearSelections/ }),
		).not.toBeInTheDocument();
	});

	it("shows period loading and honors the forced peak-cut global", async () => {
		const user = userEvent.setup();
		Object.assign(window, { ForcePeakCutEnabled: true });
		const onPeriodChange = vi.fn();

		const { container } = render(
			<NetworkChartClient
				chartDataKey={["Alpha", "Beta"]}
				chartConfig={chartConfig}
				chartData={clientChartData}
				serverName="edge-client"
				formattedData={clientFormattedData}
				isPeriodLoading={true}
				period="1d"
				onPeriodChange={onPeriodChange}
				isLogin={true}
			/>,
		);

		expect(container.querySelector(".opacity-60")).toBeInTheDocument();
		expect(
			screen.getByRole("switch", { name: "monitor.peakCut" }),
		).toHaveAttribute("data-state", "checked");

		await user.click(screen.getByText("monitor.period30d"));
		expect(onPeriodChange).toHaveBeenCalledWith("30d");

		await user.click(screen.getByRole("switch", { name: "monitor.peakCut" }));
		expect(
			screen.getByRole("switch", { name: "monitor.peakCut" }),
		).toHaveAttribute("data-state", "unchecked");
	});
});

describe("network timestamp index preserves chart data", () => {
 it("keeps gaps, ordering, loss and the first duplicate timestamp unchanged", () => {
  const input = [
   {...monitorData[0],monitor_name:"A",created_at:[30,10,10],avg_delay:[3,1,99],packet_loss:[.3,.1,.9]},
   {...monitorData[1],monitor_name:"B",created_at:[20,30],avg_delay:[2,4],packet_loss:[.2,.4]},
  ];
  expect(formatData(input)).toEqual([
   {created_at:10,A:1,A_packet_loss:.1,B:null,B_packet_loss:null},
   {created_at:20,A:null,A_packet_loss:null,B:2,B_packet_loss:.2},
   {created_at:30,A:3,A_packet_loss:.3,B:4,B_packet_loss:.4},
  ]);
 });
 it("does not linearly scan every history array for every timestamp", () => {
  const input=monitorData.map(row=>({...row,created_at:[...row.created_at]}));
  const scans=input.map(row=>vi.spyOn(row.created_at,"indexOf"));
  expect(formatData(input)).toHaveLength(times.length);
  for(const scan of scans)expect(scan).not.toHaveBeenCalled();
 });
});

it("preserves every point in a dense history while avoiding quadratic timestamp scans",()=>{
 const rows=Array.from({length:12},(_,n)=>({...monitorData[0],monitor_name:"line"+n,created_at:Array.from({length:6000},(_,i)=>i*1000),avg_delay:Array.from({length:6000},(_,i)=>i+n),packet_loss:Array(6000).fill(0)}));
 const before=performance.now();
 const legacy=rows[0].created_at.map(time=>{
  const point:Record<string,number>={created_at:time};
  for(const row of rows){const i=row.created_at.indexOf(time);point[row.monitor_name]=row.avg_delay[i];point[row.monitor_name+"_packet_loss"]=row.packet_loss![i];}
  return point;
 });
 const middle=performance.now(), indexed=formatData(rows),after=performance.now();
 expect(indexed).toEqual(legacy);
 console.log("NETWORK_HISTORY_BENCH",JSON.stringify({points:72000,legacy_ms:middle-before,indexed_ms:after-middle}));
});

it("reuses peak calculations without changing samples, selection, or refreshed data", async () => {
 const user = userEvent.setup();
 const props = {chartDataKey:["Alpha","Beta"],chartConfig,chartData:clientChartData,serverName:"cache-check",formattedData:clientFormattedData,isPeriodLoading:false,period:"1d" as const,onPeriodChange:vi.fn(),isLogin:true};
 const data = () => JSON.parse(screen.getByTestId("composed-chart").getAttribute("data-values")!);
 let view = render(<NetworkChartClient {...props}/>);
 await screen.findByTestId("composed-chart");
 if (screen.getByRole("switch").getAttribute("aria-checked") !== "true") await user.click(screen.getByRole("switch"));
 const cold = data();
 expect(cold).toHaveLength(12);
 expect(cold[0]).toEqual(clientFormattedData[0]);
 view.unmount();
 view = render(<NetworkChartClient {...props}/>);
 await screen.findByTestId("composed-chart");
 if (screen.getByRole("switch").getAttribute("aria-checked") !== "true") await user.click(screen.getByRole("switch"));
 expect(data()).toEqual(cold);
 await user.click(screen.getByText("Alpha"));
 expect(data()[0].avg_delay).toBe(30);
 expect(data()[0].packet_loss).toBe(0);
 await user.click(screen.getByRole("button",{name:/monitor.clearSelections/}));
 expect(data()).toEqual(cold);
 const chartData = {...clientChartData,Alpha:clientChartData.Alpha.map(point=>({...point,avg_delay:point.avg_delay+100}))};
 const formattedData = clientFormattedData.map(point=>({...point,Alpha:point.Alpha+100}));
 view.rerender(<NetworkChartClient {...props} chartData={chartData} formattedData={formattedData}/>);
 expect(data()[11].Alpha).toBeCloseTo(cold[11].Alpha+100,8);
 expect(data()[11].Beta).toBe(cold[11].Beta);
 await user.click(screen.getByRole("switch"));
 expect(data()).toEqual(formattedData);
 expect(clientFormattedData[0].Alpha).toBe(30);
 expect(clientChartData.Alpha[0].avg_delay).toBe(30);
});

it("keeps selected lines across missing history, errors and recovery", async () => {
 const props = {chartDataKey:["Alpha","Beta"],chartConfig,chartData:clientChartData,serverName:"retry-check",formattedData:clientFormattedData,isPeriodLoading:false,period:"1d" as const,onPeriodChange:vi.fn(),isLogin:true};
 const view = render(<NetworkChartClient {...props}/>);
 await userEvent.setup().click(screen.getByText("Alpha"));
 for (const unavailable of [<p key="loading" role="status">loading</p>, <p key="retry" role="alert">retry</p>]) {
  view.rerender(<NetworkChartClient {...props} chartDataKey={[]} chartData={{}} formattedData={[]} unavailable={unavailable}/>);
  expect(screen.getByText("monitor.period1d")).toBeVisible();
  expect(screen.queryByTestId("composed-chart")).toBeNull();
 }
 view.rerender(<NetworkChartClient {...props}/>);
 expect(screen.getByRole("button",{name:/^Alpha/})).toHaveAttribute("data-active","true");
 expect(await screen.findByTestId("composed-chart")).toHaveAttribute("data-points","12");
 expect(screen.getByTestId("area")).toHaveAttribute("data-key","packet_loss");
});

it("uses saved service colors, including single-line tooltip and duplicate names",async()=>{
 apiMocks.fetchLoginUser.mockResolvedValue(loginResponse());
 const rows=Array.from({length:18},(_,i)=>({monitor_id:i+1,monitor_name:i<2?"同名服务":"线路"+i,chart_color:"#"+(0x305070+i*1003).toString(16),server_id:19,server_name:"测试",display_index:18-i,created_at:times,avg_delay:times.map(()=>i+10)}));
 apiMocks.fetchMonitor.mockResolvedValue({success:true,data:rows});
 renderWithQuery(<NetworkChart server_id={19} show/>);
 await waitFor(()=>expect(screen.getAllByTestId("line")).toHaveLength(18));
 const lines=screen.getAllByTestId("line");
 expect(new Set(lines.map(line=>line.getAttribute("data-stroke"))).size).toBe(18);
 for(const row of rows)expect(lines.some(line=>line.getAttribute("data-stroke")===row.chart_color)).toBe(true);
 expect(screen.getByRole("button",{name:/同名服务 #1/})).toBeInTheDocument();
 expect(screen.getByRole("button",{name:/同名服务 #2/})).toBeInTheDocument();
});

it("finishes a large sliced peak calculation with every timestamp and ignores superseded inputs", async () => {
 const user = userEvent.setup();
 const first = Array.from({length: 560}, (_,i) => ({ created_at: i * 1000, Alpha: 20, Beta: 80 }));
 const second = first.map(row => ({...row, Alpha: 91}));
 const props = {chartDataKey:["Alpha","Beta"], chartConfig, chartData:clientChartData, serverName:"test",
  formattedData:first, isPeriodLoading:false, period:"1d" as const, onPeriodChange:vi.fn(), isLogin:true};
 const view = render(<NetworkChartClient {...props}/>);
 const toggle = screen.getByRole("switch");
 if (toggle.getAttribute("aria-checked") !== "true") await user.click(toggle);
 view.rerender(<NetworkChartClient {...props} formattedData={second}/>);
 const rendered = await screen.findByTestId("composed-chart", {}, {timeout: 5000});
 const rows = JSON.parse(rendered.getAttribute("data-values")!);
 expect(rows).toHaveLength(second.length);
 rows.forEach((row: {created_at: number; Alpha: number; Beta: number}, i: number) => {
  expect(row.created_at).toBe(second[i].created_at);
  expect(row.Alpha).toBeCloseTo(91, 9);
  expect(row.Beta).toBeCloseTo(80, 9);
 });
});


it("keeps the mounted plot when adding lines and while the single-line view is being prepared", async () => {
	const peakTasks = await import("@/lib/network-peak-task");
	const jobs: Array<() => void> = [];
	const worker = vi.spyOn(peakTasks, "startPeakTask").mockImplementation((data, keys, done) => {
		let active = true;
		jobs.push(() => { if (active) done(peakTasks.smoothSmallHistory(data, keys)); });
		return () => { active = false; };
	});
	const keys = ["Alpha", "Beta", "Gamma"];
	const history = Array.from({length: 535}, (_, i) => ({ created_at: i * 1000, Alpha: i, Beta: i + 2, Gamma: i + 3 }));
	const chartData = Object.fromEntries(keys.map((key, j) => [key, history.map((row, i) =>
		({ created_at: row.created_at, avg_delay: i + j, packet_loss: i % 3 }))]));
	try {
		const user = userEvent.setup();
		render(<NetworkChartClient chartDataKey={keys} chartConfig={chartConfig} chartData={chartData}
			historyScope="test" serverName="test" formattedData={history} isPeriodLoading={false}
			period="1d" onPeriodChange={vi.fn()} isLogin={true} />);
		const toggle = screen.getByRole("switch");
		if (toggle.getAttribute("aria-checked") !== "true") await user.click(toggle);
		await waitFor(() => expect(jobs).toHaveLength(1));
		act(() => jobs[0]());
		const plot = await screen.findByTestId("composed-chart");
		await user.click(screen.getByRole("button", {name: /^Alpha/}));
		expect(jobs).toHaveLength(2);
		expect(screen.getByTestId("composed-chart")).toBe(plot);
		expect(screen.getAllByTestId("line")).toHaveLength(3);
		act(() => jobs[1]());
		expect(screen.getByTestId("area")).toBeInTheDocument();
		for (const [name, count] of [[/^Beta/, 2], [/^Gamma/, 3]] as const) {
			await user.click(screen.getByRole("button", {name}));
			expect(screen.getByTestId("composed-chart")).toBe(plot);
			expect(screen.getAllByTestId("line")).toHaveLength(count);
		}
		expect(jobs).toHaveLength(2);
	} finally { worker.mockRestore(); }
});
