import { preloadableView } from "@/lib/preloadable-view";
import { useLoginUser } from "@/hooks/use-login-user";
import { useNetworkCardView } from "@/hooks/use-network-card-view";
import { startTransition, Suspense, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { fetchSetting } from "@/lib/nezha-api";
import { PreloadedServerDetailChart as ServerDetailChart, PreloadedServerNetworkSection as ServerNetworkSection, PreloadedServerConnectivity as ServerConnectivity, PreloadedServerNetworkInsight as ServerNetworkInsight } from "@/lib/detail-modules";
import { usePrimaryDetailPreload } from "@/hooks/use-primary-detail-preload";
import { loadServerDetailChart, loadNetworkChart, loadServerNetworkSection } from "@/lib/detail-modules";
import ServerDetailOverview from "@/components/ServerDetailOverview";
import DetailSectionLoading from "@/components/loading/DetailSectionLoading";
import { LocalErrorBoundary } from "@/components/LocalErrorBoundary";
import TabSwitch from "@/components/TabSwitch";
import DetailPanel, { VisitedChartPanel, VisitedNetworkPanel } from "@/components/DetailPanel";
import { useStableDetailViewport } from "@/hooks/use-stable-detail-viewport";
import { Separator } from "@/components/ui/separator";
import { useWebSocketContext } from "@/hooks/use-websocket-context";
import { formatNezhaInfo } from "@/lib/utils";
const { View: ServerLatency } = preloadableView(() => import("@/components/ServerLatency"));
const { View: ServerReturnRoute } = preloadableView(() => import("@/components/ServerReturnRoute"));
const { View: OfflineServerDetail } = preloadableView(async () => ({default: (await import("@/components/OfflineServerDetail")).OfflineServerDetail}));

// Returning to the list keeps the cards mounted. Give the browser a paint
// to park that list and show the live overview, then attach the controls
// before committing the much larger chart trees. Data and module preloads
// begin immediately and are independent of rendering.
function useDetailEntry() {
	const [stage, setStage] = useState<"overview" | "tabs" | "charts">("overview");
	useEffect(() => {
		if (stage === "charts") return;
		const next = () => startTransition(() => setStage(stage === "overview" ? "tabs" : "charts"));
		let cancel: (() => void) | undefined;
		const frame = requestAnimationFrame(() => {
			// Leave the first idle slice after navigation for input. Limit the
			// wait on busy dashboards, including continuous live updates.
			if (stage === "tabs" && typeof window.requestIdleCallback === "function") {
				const idle = window.requestIdleCallback(next, { timeout: 300 });
				cancel = () => window.cancelIdleCallback(idle);
			} else {
				const timer = window.setTimeout(next, 0);
				cancel = () => window.clearTimeout(timer);
			}
		});
		return () => {
			cancelAnimationFrame(frame);
			cancel?.();
		};
	}, [stage]);
	return stage;
}

export default function ServerDetail() {
	const entry = useDetailEntry();
	useLayoutEffect(() => {
		window.scrollTo({ top: 0, left: 0, behavior: "instant" });
	}, []);

	const [selectedTab, setCurrentTab] = useState("Detail");
	const { data: setting, isPending: settingPending, isError: settingError, refetch: refetchSetting } = useQuery({queryKey: ["setting"], queryFn: fetchSetting, refetchOnWindowFocus: true, refetchInterval: 30000});
	const combinedNetwork = setting?.data?.config?.show_network_in_detail === true;
	useEffect(() => { if (combinedNetwork && selectedTab === "Network") setCurrentTab("Detail"); }, [combinedNetwork, selectedTab]);

	const { id: server_id } = useParams();
	const { lastData, reconnect } = useWebSocketContext();
	const validServerId = !!server_id && /^[1-9]\d*$/.test(server_id) && Number.isSafeInteger(Number(server_id));
	useEffect(() => {
		if (validServerId) void Promise.allSettled([loadServerDetailChart(), loadServerNetworkSection(), loadNetworkChart()]);
	}, [validServerId]);
	const server = validServerId ? lastData?.servers.find(s => s.id === Number(server_id)) : undefined;
	const member = useLoginUser();
	const chartScope = JSON.stringify([server_id, member.session, member.viewer, member.isAdmin]);
	const networkCard = useNetworkCardView(server);
	const [initialLoadTimedOut, setInitialLoadTimedOut] = useState(false);
	const [retryAttempt, setRetryAttempt] = useState(0);
	const waitingForInitialData = !lastData || settingPending;
// biome-ignore lint/correctness/useExhaustiveDependencies: Each node or explicit retry starts a fresh initial-data timeout.
	useEffect(() => {
		setInitialLoadTimedOut(false);
		if (!validServerId || !waitingForInitialData) return;
		const timer = window.setTimeout(() => setInitialLoadTimedOut(true), 15000);
		return () => window.clearTimeout(timer);
	}, [server_id, validServerId, waitingForInitialData, retryAttempt]);
	const retryInitialLoad = () => {
		setInitialLoadTimedOut(false);
		setRetryAttempt(attempt => attempt + 1);
		reconnect();
		void refetchSetting();
	};
	const warmTab = usePrimaryDetailPreload(server?.id, {
		connectivity: !!server && (!server.connectivity_disabled || !!server.connectivity_local_only),
		bgp: !!server && !server.bgp_disabled,
		streaming: !!server && !server.streaming_disabled,
	});
	const tabs = useMemo(() => ["Detail", ...(!combinedNetwork ? ["Network"] : []), ...(networkCard.visible ? ["Connectivity"] : []), ...(!server?.bgp_disabled ? ["BGP"] : []), ...(!server?.return_route_disabled ? ["ReturnRoute"] : []), ...(!server?.streaming_disabled ? ["Streaming"] : [])], [combinedNetwork, networkCard.visible, server?.bgp_disabled, server?.return_route_disabled, server?.streaming_disabled]);
	const currentTab = tabs.includes(selectedTab) ? selectedTab : "Detail";
	const { viewportRef, preserveScroll } = useStableDetailViewport(server_id || "", currentTab);
	const selectTab = (next: string) => {
		if (next === currentTab) { if (next === "Connectivity") { preserveScroll(); networkCard.toggle(); } return; }
		preserveScroll();
		setCurrentTab(next);
	};
	if (!server_id) return <Navigate to="/404" replace />;
	const nodeUnavailable = !validServerId || (!!lastData && !server);
	const initialLoadFailed = (waitingForInitialData && initialLoadTimedOut) || (!setting && settingError) || setting?.success === false;
	if (nodeUnavailable || initialLoadFailed) {
		return <div data-detail-unavailable className="mx-auto w-full max-w-5xl server-info">
			<section role="status" className="rounded-xl border bg-card/70 p-5 text-sm">
				<p>{nodeUnavailable ? "节点不存在或无权查看" : "暂时无法加载节点信息，请稍后重试"}</p>
				<div className="mt-4 flex flex-wrap gap-2">
					<Button asChild variant="outline" size="sm"><Link to="/">返回列表</Link></Button>
					{validServerId && <Button type="button" variant="outline" size="sm" onClick={retryInitialLoad}>重新加载</Button>}
				</div>
			</section>
		</div>;
	}
	// The overview depends on the first node frame. Do not place interactive tabs
	// below a shorter skeleton and then move them when the real summary arrives.
	if (server_id && (!server || settingPending)) {
		return <div data-detail-initializing className="mx-auto w-full max-w-5xl px-0 server-info">
			<ServerDetailOverview server_id={server_id} />
			<DetailSectionLoading />
		</div>;
	}
	if (server && lastData && !formatNezhaInfo(lastData.now, server).online) {
		return <Suspense fallback={<div className="mx-auto w-full max-w-5xl server-info"><ServerDetailOverview server_id={server_id!}/><DetailSectionLoading /></div>}><OfflineServerDetail key={server.id} server={server} now={lastData.now} initialTab={currentTab} onTabIntent={warmTab} /></Suspense>;
	}

	return (
		<div className="mx-auto w-full max-w-5xl px-0 flex flex-col gap-4 server-info">
			<ServerDetailOverview server_id={server_id} />
			<section className="flex items-center my-2 w-full">
				<Separator className="flex-1" />
				<div className="flex justify-center w-full max-w-sm">
					{entry === "overview" ? <div aria-hidden="true" className="invisible p-[3px] text-[13px]"><div className="py-2">&nbsp;</div></div> : <TabSwitch
						tabs={tabs}
                        labels={{Connectivity:networkCard.label}}
						currentTab={currentTab}
						setCurrentTab={selectTab}
						onTabIntent={warmTab}
					/>}
				</div>
				<Separator className="flex-1" />
			</section>

			{/* <section>
				<ServerDetailSummary server_id={Number(server_id)} />
			</section> */}

			<div ref={viewportRef} data-detail-viewport className={`detail-viewport flex flex-col gap-4 min-w-0${currentTab === "Connectivity" ? " -mt-6" : ""}`}>
			{entry !== "charts" && currentTab === "Detail" ? <DetailSectionLoading /> : <>
			<VisitedChartPanel key={chartScope + ":detail"} active={currentTab === "Detail"}>
				<Suspense fallback={<DetailSectionLoading />}>
					<div className="flex min-w-0 flex-col gap-4">
						<LocalErrorBoundary resetKey={server_id}>
							<ServerDetailChart server_id={server_id} />
						</LocalErrorBoundary>
					</div>
				</Suspense>
			</VisitedChartPanel>
			{/* Keep the same chart instance when live settings move it between views. */}
			<VisitedNetworkPanel key={chartScope + ":network"} active={currentTab === "Network" || (currentTab === "Detail" && combinedNetwork)}>
				<ServerNetworkSection server_id={Number(server_id)} standalone={!combinedNetwork} />
			</VisitedNetworkPanel>
			</>}
			{currentTab !== "Detail" && currentTab !== "Network" && <DetailPanel key={server_id + ":" + currentTab}>
			{(currentTab === "BGP" || currentTab === "Streaming") && <Suspense fallback={<DetailSectionLoading />}><ServerNetworkInsight key={server_id+currentTab} serverId={Number(server_id)} kind={currentTab === "BGP" ? "bgp" : "streaming"}/></Suspense>}
			{currentTab === "ReturnRoute" && <ServerReturnRoute key={server_id} serverId={Number(server_id)}/>}
			{currentTab === "Connectivity" && <Suspense fallback={<DetailSectionLoading />}>{networkCard.view === "latency" ? <ServerLatency key={server_id} serverId={Number(server_id)}/> : <ServerConnectivity key={server_id} serverId={Number(server_id)} countryCode={server?.country_code} localOnly={!!server?.connectivity_disabled && !!server?.connectivity_local_only} />}</Suspense>}
			</DetailPanel>}
			</div>
		</div>
	);
}
