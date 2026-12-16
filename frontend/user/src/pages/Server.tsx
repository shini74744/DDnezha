import { Link } from "react-router-dom";
import { useHomeCardLive, useHomeListActive } from "@/context/home-list-active";
import { alignVisibleProviderLogos } from "@/components/ProviderLogo";
import { useServerGridSizing } from "@/hooks/use-server-grid-sizing";
import "@/components/server-grid-sizing.css";
import { HomeTrafficProvider } from "@appearance/site/traffic";
import "@appearance/site/overview-surfaces.css";
import {PaperControlGlyph} from "@appearance/themes/paper/PaperControlGlyph";
import { useQueryClient } from "@tanstack/react-query";
import { safeLocalStorage, safeSessionStorage } from "@/lib/storage";
import {
	ArrowDownIcon,
	ArrowsUpDownIcon,
	ArrowUpIcon,
	MapIcon,
	ServerStackIcon,
	ViewColumnsIcon,
} from "@heroicons/react/20/solid";
import { useQuery } from "@tanstack/react-query";
import { Activity, memo, useRef, useCallback, useEffect, useLayoutEffect, useMemo, useState, type ComponentType, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import GlobalMap from "@/components/GlobalMap";
import {NativeDesktopSponsor} from "@appearance/site/native-sponsor";
import {useAppearance, useFeature} from "@appearance/site/context";
import { visibleResourceCards } from "@appearance/shared/resource-cards";
import { useDoraResourceCards } from "@appearance/themes/doraemon/Appearance";
import { cpuBandFor, type CpuView } from "@/components/CpuDistribution";
import GroupSwitch from "@/components/GroupSwitch";
import { HomeConnecting } from "@/components/HomeConnecting";
import ServerCard from "@appearance/cards/ServerCard";
import ServerCardInline from "@appearance/cards/ServerCardInline";
import { warmDetailCharts } from "@/lib/detail-modules";
import ServerOverview from "@/components/ServerOverview";
import ResourceOverview, { type ResourceTotals } from "@/components/ResourceOverview";
import { ServiceTracker } from "@/components/ServiceTracker";
import StatisticsMenu from "@/components/StatisticsMenu";
import ServerPlanTraffic from "@appearance/cards/ServerPlanTraffic";
import { useStatisticsView } from "@/hooks/use-statistics-view";
import SortMetricSelect from "@/components/SortMetricSelect";
import { useSort } from "@/hooks/use-sort";
import { useStatus } from "@/hooks/use-status";
import { useWebSocketContext } from "@/hooks/use-websocket-context";
import { fetchServerGroup, fetchService, fetchSetting } from "@/lib/nezha-api";
import { cn } from "@/lib/utils";
import type { NezhaServer, ServerGroup } from "@/types/nezha-api";

function AtlasEntry() {
	return (
		<Link to="/link-atlas" className="overview-atlas-link" aria-label="链路星图" title="链路星图"
			onClick={(event) => event.stopPropagation()}>
			<svg aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none">
				<path d="M3.2 16.8 8.7 11l.2-6M8.7 11l5.7 3.3 5.7-8.5M14.4 14.3l3.4 5"
					stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
				<g fill="currentColor">
					<circle cx="3.2" cy="16.8" r="1.65" />
					<circle cx="8.7" cy="11" r="1.85" />
					<circle cx="8.9" cy="5" r="1.45" />
					<circle cx="14.4" cy="14.3" r="1.65" />
					<circle cx="17.8" cy="19.3" r="1.45" />
					<path d="M20.1 2.3q.45 2.9 3.25 3.5-2.8.5-3.25 3.45-.65-2.95-3.35-3.45 2.7-.6 3.35-3.5Z" />
				</g>
			</svg>
		</Link>
	);
}

type PreparedServer = {
	online: boolean;
	server: NezhaServer;
};

const EMPTY_SERVER_LIST: NezhaServer[] = [];

const isServerOnline = (now: number, server: NezhaServer) => {
	const lastActiveTime = server.last_active.startsWith("000")
		? 0
		: Date.parse(server.last_active);

	return now - lastActiveTime <= 30000;
};

const getUsagePercent = (used = 0, total = 0) => {
	if (!total) return 0;
	return (used / total) * 100;
};

const getErrorMessage = (error: unknown) => {
	if (!error) return "";
	if (error instanceof Error) return error.message;
	return String(error);
};

function BackendErrorState({ error }: { error: unknown }) {
 const client = useQueryClient();
 const { reconnect } = useWebSocketContext();
 const retry = () => { reconnect?.(); for (const key of ["setting", "server-group", "service"]) void client.refetchQueries({queryKey:[key]}); };
	const { t } = useTranslation();
	const message = getErrorMessage(error);

	return (
		<div data-home-pending className="flex min-h-96 flex-col items-center justify-center px-4 text-center">
			<div className="flex max-w-md flex-col items-center gap-2">
				<p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
					{t("error.backendUnavailableTitle")}
				</p>
				<p className="text-sm text-muted-foreground">
					{t("error.backendUnavailableDescription")}
				</p>
				<button type="button" className="underline text-sm" onClick={retry}>{t("statistics.retry")}</button>
				{message && (
					<p className="mt-1 max-w-full break-words rounded-md bg-stone-100 px-2 py-1 text-xs text-stone-500 dark:bg-stone-800 dark:text-stone-400">
						{message}
					</p>
				)}
			</div>
		</div>
	);
}

function ServerEmptyState({ filtered = false }: { filtered?: boolean }) {
	const { t } = useTranslation();

	return (
		<div
			className="server-empty-state mt-6 flex min-h-52 flex-col items-center justify-center gap-2 px-4 text-center"
			role="status"
		>
			<ServerStackIcon
				aria-hidden="true"
				className="size-7 text-stone-300 dark:text-stone-600"
			/>
			<p className="text-sm font-medium text-stone-500 dark:text-stone-400">
				{t(filtered ? "info.noMatchingServers" : "info.noServers")}
			</p>
		</div>
	);
}

export type ServerPresentation = {
 Card: ComponentType<ComponentProps<typeof ServerCard>>;
 InlineCard: ComponentType<ComponentProps<typeof ServerCard>>;
 Overview: ComponentType<ComponentProps<typeof ServerOverview> & {map?:ReactNode}>;
 Map: ComponentType<ComponentProps<typeof GlobalMap>>;
 Loading: ComponentType;
 storagePrefix: string;
};
type RowProps = { active: boolean; now: number; servers: NezhaServer[]; Card: ServerPresentation["Card"] };
type LiveRows = Pick<RowProps, "now" | "servers">;

function sameCardInventory(previous: LiveRows, next: LiveRows) {
	if (previous.servers.length !== next.servers.length) return false;
	return next.servers.every((server, i) => {
		const old = previous.servers[i];
		return old.id === server.id && old.name === server.name && old.public_note === server.public_note
			&& old.country_code === server.country_code && old.hide_for_display === server.hide_for_display
			&& old.home_network?.scope_key === server.home_network?.scope_key
			&& isServerOnline(previous.now, old) === isServerOnline(next.now, server);
	});
}

const ServerRows = memo(function ServerRows({now, servers, Card}: RowProps) {
	const live = useHomeCardLive();
	const last = useRef<LiveRows>({now, servers});
	const next = {now, servers};
	// Show the existing rows on the first frame back. Removals, filters, changes
	// of identity or display settings must take effect on that frame as well.
	const frame = !live && sameCardInventory(last.current, next) ? last.current : next;
	useLayoutEffect(() => { last.current = frame; }, [frame.now, frame.servers]);
	return <>{frame.servers.map(server => <Card key={server.id} now={frame.now} serverInfo={server} />)}</>;
}, (previous, next) => {
	if (next.active) return previous.active && previous.now === next.now && previous.servers === next.servers && previous.Card === next.Card;
	return previous.Card === next.Card && sameCardInventory(previous, next);
});
// Only offscreen cards need an intrinsic size hint during reordering. Changing
// paint containment on a visible glass card can rerasterize its text twice.
function markDistantSortCards(grid: HTMLElement) {
	if (!grid.hasAttribute("data-size-cards")) return;
	const margin = window.innerHeight;
	const cards = Array.from(grid.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute("data-server-card"));
	const distant = cards.map(card => {
		const bounds = card.getBoundingClientRect();
		return bounds.bottom < -margin || bounds.top > window.innerHeight + margin;
	});
	cards.forEach((card, i) => card.toggleAttribute("data-sort-distant", distant[i]));
}
export default function Servers({
 backendError, presentation, afterContent,
}: {
 backendError?: Error | null;
 presentation?: ServerPresentation;
 afterContent?: ReactNode;
}) {
 const homeActive = useHomeListActive();
 const sponsorFeature=useFeature("sponsor");
 const Overview=presentation?.Overview ?? ServerOverview;
 const CardView=presentation?.Card ?? ServerCard;
 const InlineCardView=presentation?.InlineCard ?? ServerCardInline;
 const MapView=presentation?.Map ?? GlobalMap;
 const preference=useCallback((key:string)=>(presentation?.storagePrefix ?? "")+key,[presentation?.storagePrefix]);
	const { t } = useTranslation();
	const { sortType, sortOrder, setSortOrder } = useSort();
	const { data: groupData, error: groupError } = useQuery({
		queryKey: ["server-group"], enabled: homeActive,
		queryFn: () => fetchServerGroup(),
		refetchInterval: 10000,
		refetchOnWindowFocus: true,
		retry: false,
	});
	const { data: serviceData, error: serviceError } = useQuery({
		queryKey: ["service"], enabled: homeActive,
		queryFn: () => fetchService(),
		refetchOnMount: true,
		refetchOnWindowFocus: true,
		refetchInterval: 10000,
		retry: false,
	});
	const { data: displaySettings, isPending: displaySettingsLoading } = useQuery({
		queryKey: ["setting"], enabled: homeActive, queryFn: fetchSetting, refetchOnWindowFocus: true, refetchInterval: 30000,
	});
	const statisticsSplit = displaySettings?.data?.config?.statistics_split !== false;
	const settingClient = useQueryClient();
	useEffect(() => {
		const saved = (event: StorageEvent) => {
			if (event.key === "ddnezha:appearance-updated") void settingClient.invalidateQueries({ queryKey: ["setting"] });
		};
		window.addEventListener("storage", saved);
		return () => window.removeEventListener("storage", saved);
	}, [settingClient]);
	const [statisticsView, selectStatisticsView] = useStatisticsView(
		presentation?.storagePrefix ?? "",
		!!serviceData,
		Object.keys(serviceData?.data?.cycle_transfer_stats ?? {}).length > 0,
	);
	const { lastData: rawData, inventoryData, connected, showDisplayHidden, setShowDisplayHidden } = useWebSocketContext();
	const lastData = inventoryData ?? rawData;
 const [initialTimedOut, setInitialTimedOut] = useState(false);
 useEffect(() => {
  setInitialTimedOut(false);
  if (lastData) return;
  const timer = window.setTimeout(() => setInitialTimedOut(true), 15000);
  return () => window.clearTimeout(timer);
 }, [lastData]);

	const { status, setStatus } = useStatus();
	const [cpuView, setCpuView] = useState<CpuView>("average");
	const standardCards = useAppearance().features.resourceCards;
	const doraCards = useDoraResourceCards();
	const visibleCards = visibleResourceCards(import.meta.env.VITE_THEME_VARIANT === "doraemon" ? doraCards : standardCards);
	const cpuVisible = !!displaySettings?.data?.config && visibleCards.includes("averageCpu");
	const cpuBand = cpuVisible && status !== "offline" && cpuView !== "average" && cpuView !== "distribution" ? cpuView : null;
	useEffect(() => {
		if (!cpuVisible) setCpuView("average");
		else if (status === "offline") setCpuView(view => view === "average" ? view : "distribution");
	}, [cpuVisible, status]);
	const changeCpuView = (view: CpuView) => {
		if (status === "offline" && view !== "average" && view !== "distribution") setStatus("online");
		setCpuView(view);
	};
	const [showMap, setShowMap] = useState<string>(() => presentation ? "0" : window.ForceShowMap ? "1" : safeLocalStorage.getItem(preference("showMap")) || "0");
	const [inline, setInline] = useState<string>(() => window.innerWidth < 768 ? "0" : window.ForceCardInline ? "1" : safeLocalStorage.getItem(preference("inline")) || "0");
	const [currentGroup, setCurrentGroup] = useState<string>(() => safeSessionStorage.getItem(preference("selectedGroup")) || "All");
	const nezhaWsData = lastData;

	const customBackgroundImage =
		(window.CustomBackgroundImage as string) !== ""
			? window.CustomBackgroundImage
			: undefined;

	const restoreScrollPosition = useCallback(() => {
		const isFromMainPage = safeSessionStorage.getItem("fromMainPage") === "true";
		const savedPosition = safeSessionStorage.getItem("scrollPosition");
		const scrollTop = savedPosition ? Number(savedPosition) : Number.NaN;

		if (
			!isFromMainPage ||
			!Number.isFinite(scrollTop)
		) {
			return;
		}

		window.scrollTo({ top: scrollTop, left: 0, behavior: "instant" });
		safeSessionStorage.removeItem("fromMainPage");
	}, []);

	const handleTagChange = (newGroup: string) => {
		setCurrentGroup(newGroup);
		safeSessionStorage.setItem(preference("selectedGroup"), newGroup);
		safeSessionStorage.setItem("scrollPosition", String(window.scrollY || 0));
	};


	useEffect(() => {
		const checkInlineSettings = () => {
			const isMobile = window.innerWidth < 768;

			if (!isMobile) {
				const inlineState = safeLocalStorage.getItem(preference("inline"));
				if (window.ForceCardInline) {
					setInline("1");
				} else if (inlineState !== null) {
					setInline(inlineState);
				}
			}
		};

		checkInlineSettings();

		window.addEventListener("resize", checkInlineSettings);

		return () => {
			window.removeEventListener("resize", checkInlineSettings);
		};
	}, [preference]);

	useEffect(() => {
		// The Doraemon map is opt-in on each visit; old saved/forced state must not open it.
		if (presentation) return;
		const showMapState = safeLocalStorage.getItem(preference("showMap"));
		if (window.ForceShowMap) {
			setShowMap("1");
		} else if (showMapState !== null) {
			setShowMap(showMapState);
		}
	}, [preference, presentation]);

	useEffect(() => {
		const savedGroup = safeSessionStorage.getItem(preference("selectedGroup")) || "All";
		setCurrentGroup(savedGroup);
	}, [preference]);

	useLayoutEffect(() => {
		if (homeActive && nezhaWsData) {
			restoreScrollPosition();
		}
	}, [homeActive, nezhaWsData, restoreScrollPosition]);

	const groupServerIdSets = useMemo(() => {
		const sets = new Map<string, Set<number>>();

		for (const item of groupData?.data ?? []) {
			if (Array.isArray(item.servers)) {
				sets.set(item.group.name, new Set(item.servers));
			}
		}

		return sets;
	}, [groupData?.data]);

	const groupTabs = useMemo(
		() => [
			"All",
			...(groupData?.data?.map((item: ServerGroup) => item.group.name) || []),
		],
		[groupData?.data],
	);
	// The page owns theme-scoped selection; wait for groups before validating it.
	useEffect(() => {
		if (groupData?.success && !groupTabs.includes(currentGroup)) {
			setCurrentGroup("All");
			safeSessionStorage.setItem(preference("selectedGroup"), "All");
		}
	}, [groupData?.success, groupTabs, currentGroup, preference]);
	const {
		down,
		downSpeed,
		filteredServers,
		resources,
		offlineServers,
		onlineServers,
		totalServers,
		up,
		upSpeed,
	} = useMemo(() => {
		const resources: ResourceTotals = {
			tcp: 0, udp: 0, reporters: [], cpuSum: 0, samples: 0, cpuBands: { low: 0, medium: 0, high: 0 },
			memUsed: 0, memTotal: 0, diskUsed: 0, diskTotal: 0,
			swapUsed: 0, swapTotal: 0, swapHosts: 0, readSpeed: 0, writeSpeed: 0, ioHosts: 0,
		};
		if (!nezhaWsData) {
			return {
				resources,
				down: 0,
				downSpeed: 0,
				filteredServers: EMPTY_SERVER_LIST,
				offlineServers: 0,
				onlineServers: 0,
				totalServers: 0,
				up: 0,
				upSpeed: 0,
			};
		}

		const currentGroupServerIds = groupServerIdSets.get(currentGroup);
		const groupFilteredServers: PreparedServer[] = [];
		const overview = {
			resources,
			down: 0,
			downSpeed: 0,
			offlineServers: 0,
			onlineServers: 0,
			up: 0,
			upSpeed: 0,
		};

		for (const server of nezhaWsData.servers) {
			if (currentGroup !== "All" && !currentGroupServerIds?.has(server.id)) {
				continue;
			}

			const online = isServerOnline(nezhaWsData.now, server);

			groupFilteredServers.push({
				online,
				server,
			});

			if (!online) {
				overview.offlineServers += 1;
				continue;
			}

			overview.onlineServers += 1;
			overview.up += server.state?.net_out_transfer ?? 0;
			overview.down += server.state?.net_in_transfer ?? 0;
			overview.upSpeed += server.state?.net_out_speed ?? 0;
			overview.downSpeed += server.state?.net_in_speed ?? 0;
			const { state, host } = server;
			if (!state) continue;
			// Zero-valued metrics are omitted from the Agent's JSON.
			resources.samples += 1;
			resources.reporters.push(server.id);
			resources.cpuSum += state.cpu ?? 0;
			resources.cpuBands[cpuBandFor(state.cpu)]++;
			resources.tcp += state.tcp_conn_count ?? 0;
			resources.udp += state.udp_conn_count ?? 0;
			if (host?.mem_total > 0) {
				resources.memUsed += state.mem_used ?? 0;
				resources.memTotal += host.mem_total;
			}
			if (host?.disk_total > 0) {
				resources.diskUsed += state.disk_used ?? 0;
				resources.diskTotal += host.disk_total;
			}
			if (host?.mem_total > 0 || host?.swap_total > 0) {
				resources.swapHosts++;
				if (host.swap_total > 0) {
					resources.swapTotal += host.swap_total;
					resources.swapUsed += state.swap_used ?? 0;
				}
			}
			if (state.disk_io_available) {
				resources.ioHosts++;
				resources.readSpeed += state.disk_read_speed ?? 0;
				resources.writeSpeed += state.disk_write_speed ?? 0;
			}
		}

		// A display-order change is still the same set of reporting machines.
		resources.reporters.sort((a, b) => a - b);
		const statusFilteredServers =
			status === "all" && !cpuBand
				? groupFilteredServers
				: groupFilteredServers.filter(({ online, server }) => {
						if (status === "online" && !online || status === "offline" && online) return false;
						return !cpuBand || (online && server.state && cpuBandFor(server.state.cpu) === cpuBand);
					});

		if (sortType === "default") {
			const onlineServers: NezhaServer[] = [];
			const offlineServers: NezhaServer[] = [];

			for (const item of statusFilteredServers) {
				if (item.online) {
					onlineServers.push(item.server);
				} else {
					offlineServers.push(item.server);
				}
			}

			return {
				...overview,
				filteredServers: [...onlineServers, ...offlineServers],
				totalServers: groupFilteredServers.length,
			};
		}

		const sortedServers = [...statusFilteredServers].sort((a, b) => {
			if (sortType !== "name") {
				if (!a.online && b.online) return 1;
				if (a.online && !b.online) return -1;
				if (!a.online && !b.online) {
					return 0;
				}
			}

			let comparison = 0;

			switch (sortType) {
				case "name":
					comparison = a.server.name.localeCompare(b.server.name);
					break;
				case "uptime":
					comparison =
						(a.server.state?.uptime ?? 0) - (b.server.state?.uptime ?? 0);
					break;
				case "system":
					comparison = (a.server.host?.platform ?? "").localeCompare(
						b.server.host?.platform ?? "",
					);
					break;
				case "cpu":
					comparison = (a.server.state?.cpu ?? 0) - (b.server.state?.cpu ?? 0);
					break;
				case "mem":
					comparison =
						getUsagePercent(
							a.server.state?.mem_used,
							a.server.host?.mem_total,
						) -
						getUsagePercent(b.server.state?.mem_used, b.server.host?.mem_total);
					break;
				case "disk":
					comparison =
						getUsagePercent(
							a.server.state?.disk_used,
							a.server.host?.disk_total,
						) -
						getUsagePercent(
							b.server.state?.disk_used,
							b.server.host?.disk_total,
						);
					break;
				case "disk read":
				case "disk write": {
					const aReports = !!a.server.state?.disk_io_available;
					const bReports = !!b.server.state?.disk_io_available;
					if (aReports !== bReports) return aReports ? -1 : 1;
					if (!aReports) return 0;
					const field = sortType === "disk read" ? "disk_read_speed" : "disk_write_speed";
					// The Agent omits zero rates from reports.
					comparison = (a.server.state[field] ?? 0) - (b.server.state[field] ?? 0);
					break;
				}
				case "tcp":
				case "udp": {
					const field = sortType === "tcp" ? "tcp_conn_count" : "udp_conn_count";
					comparison = (a.server.state?.[field] ?? 0) - (b.server.state?.[field] ?? 0);
					break;
				}
				case "up":
					comparison =
						(a.server.state?.net_out_speed ?? 0) -
						(b.server.state?.net_out_speed ?? 0);
					break;
				case "down":
					comparison =
						(a.server.state?.net_in_speed ?? 0) -
						(b.server.state?.net_in_speed ?? 0);
					break;
				case "up total":
					comparison =
						(a.server.state?.net_out_transfer ?? 0) -
						(b.server.state?.net_out_transfer ?? 0);
					break;
				case "down total":
					comparison =
						(a.server.state?.net_in_transfer ?? 0) -
						(b.server.state?.net_in_transfer ?? 0);
					break;
				default:
					comparison = 0;
			}

			return sortOrder === "asc" ? comparison : -comparison;
		});

		return {
			...overview,
			filteredServers: sortedServers.map((item) => item.server),
			totalServers: groupFilteredServers.length,
		};
	}, [
		currentGroup,
		groupServerIdSets,
		nezhaWsData,
		cpuBand,
		sortOrder,
		sortType,
		status,
	]);

	const sizeCards = import.meta.env.VITE_THEME_VARIANT !== "paper" && !presentation && inline !== "1" && filteredServers.length >= 20;
	const background = useFeature("background");
	const serverGrid = useServerGridSizing(sizeCards, background.enabled);
	const finishSort = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const prepareSort = useCallback((open: boolean) => {
		clearTimeout(finishSort.current);
		const grid = serverGrid.current;
		if (!grid) return;
		if (window.matchMedia("(max-width: 767px)").matches) {
			if (grid.hasAttribute("data-changing-order")) grid.removeAttribute("data-changing-order");
			return;
		}
		if (open) {
			markDistantSortCards(grid);
			grid.setAttribute("data-changing-order", "");
		} else {
			finishSort.current = setTimeout(() => grid.removeAttribute("data-changing-order"), 200);
		}
	}, [serverGrid]);
	// Reclassify the new order before paint, including a card moved into view
	// from the very end of the list.
	useLayoutEffect(() => {
		const grid = serverGrid.current;
		if (grid?.hasAttribute("data-changing-order")) markDistantSortCards(grid);
	}, [filteredServers, serverGrid]);
	// A live CPU, traffic or connection sample can reorder the same keyed cards
	// again without changing the selected menu item. Align their logos in that commit.
	const lastSort = useRef({ sortType, sortOrder, servers: filteredServers });
	useLayoutEffect(() => {
		const previous = lastSort.current;
		lastSort.current = { sortType, sortOrder, servers: filteredServers };
		const grid = serverGrid.current;
		if (!grid || !homeActive) return;
		const metricChanged = previous.sortType !== sortType || previous.sortOrder !== sortOrder;
		const orderChanged = previous.servers !== filteredServers && (
			previous.servers.length !== filteredServers.length ||
			filteredServers.some((server, i) => previous.servers[i].id !== server.id)
		);
		if (metricChanged || orderChanged) alignVisibleProviderLogos(grid);
	}, [sortType, sortOrder, filteredServers, homeActive, serverGrid]);
	// Allow the first frame back to reuse the card heights from before navigation.
	// Resume normal layout after the route settles so late data and images can resize every row.
	useLayoutEffect(() => {
		const grid = serverGrid.current;
		if (!grid || !sizeCards) return;
		let settled: ReturnType<typeof setTimeout> | undefined;
		if (!homeActive) grid.removeAttribute("data-changing-order");
		else if (grid.hasAttribute("data-returning")) {
			settled = setTimeout(() => grid.removeAttribute("data-returning"), 160);
		}
		return () => {
			clearTimeout(settled);
			clearTimeout(finishSort.current);
			if (homeActive) grid.setAttribute("data-returning", "");
		};
	}, [homeActive, sizeCards, serverGrid]);
	const currentBackendError = backendError || groupError || serviceError;

	if (!homeActive && !nezhaWsData) return null;
	if (!nezhaWsData && (currentBackendError || initialTimedOut)) {
		return <BackendErrorState error={currentBackendError || new Error(t("info.websocketConnecting"))} />;
	}

	if (!nezhaWsData) {
		if (presentation) return <presentation.Loading />;
		return <HomeConnecting language={displaySettings?.data?.config?.language} pending={displaySettingsLoading} />;
	}

	const hasServers = nezhaWsData.servers.length > 0;

	return (
        <>
		<div data-parked-home={homeActive ? undefined : ""} aria-hidden={homeActive ? undefined : true} inert={!homeActive} className="mx-auto w-full max-w-5xl px-0">
			<Activity mode={homeActive ? "visible" : "hidden"}>
			<Overview
				atlasEntry={<AtlasEntry />}
                map={presentation && hasServers && showMap === "1" ? <MapView now={nezhaWsData.now} serverList={nezhaWsData.servers}/> : undefined}
                displayHiddenExpanded={!!showDisplayHidden}
                onToggleDisplayHidden={() => {
                    setShowDisplayHidden?.(!showDisplayHidden);
                    setCurrentGroup("All");
                    safeSessionStorage.removeItem(preference("selectedGroup"));
                    setStatus("all");
                }}
				total={totalServers}
				online={onlineServers}
				offline={offlineServers}
				up={up}
				down={down}
				upSpeed={upSpeed}
				downSpeed={downSpeed}
			/>
			{displaySettings?.data?.config && <ResourceOverview totals={resources} online={onlineServers} visible={visibleCards}
				cpuView={cpuView} onCpuViewChange={changeCpuView} group={currentGroup} time={nezhaWsData.now} connected={connected} />}
			<div
				hidden={!hasServers}
				className={cn("flex mt-6 items-center justify-between gap-2 server-overview-controls",{"nz-controls-with-sponsor":sponsorFeature.enabled&&sponsorFeature.desktop})}
			>
				<section className="flex items-center gap-2 w-full overflow-hidden">
					<button data-overview-view-control aria-pressed={showMap === "1"}
						onClick={() => {
							setShowMap(showMap === "0" ? "1" : "0");
							if (!presentation) safeLocalStorage.setItem(preference("showMap"), showMap === "0" ? "1" : "0");
						}}
						className={cn(
							"inset-shadow-2xs inset-shadow-white/20 flex cursor-pointer flex-col items-center gap-0 rounded-[50px] bg-blue-100 p-2.5 text-blue-600 transition-all dark:bg-blue-900 dark:text-blue-100",
							{
								"inset-shadow-black/20 bg-blue-600 text-white dark:bg-blue-100 dark:text-blue-600":
									showMap === "1",
							},
							{
								"bg-opacity-70 dark:bg-opacity-70": customBackgroundImage,
							},
						)}
					>
						<span className="sr-only">切换地区地图</span>{import.meta.env.VITE_THEME_VARIANT==="paper"?<><PaperControlGlyph kind="map"/><span aria-hidden="true">地图</span></>:<MapIcon className="size-[13px]" />}
					</button>
					<StatisticsMenu value={statisticsView} onChange={selectStatisticsView} split={statisticsSplit} disabled={displaySettingsLoading} />
					<button data-overview-view-control aria-pressed={inline === "1"}
						onClick={() => {
							setInline(inline === "0" ? "1" : "0");
							safeLocalStorage.setItem(preference("inline"), inline === "0" ? "1" : "0");
						}}
						className={cn(
							"inset-shadow-2xs inset-shadow-white/20 flex cursor-pointer flex-col items-center gap-0 rounded-[50px] bg-blue-100 p-2.5 text-blue-600 transition-all dark:bg-blue-900 dark:text-blue-100",
							{
								"inset-shadow-black/20 bg-blue-600 text-white dark:bg-blue-100 dark:text-blue-600":
									inline === "1",
							},
							{
								"bg-opacity-70 dark:bg-opacity-70": customBackgroundImage,
							},
						)}
					>
						<span className="sr-only">切换卡片列表布局</span>{import.meta.env.VITE_THEME_VARIANT==="paper"?<><PaperControlGlyph kind={inline==="1"?"rows":"cards"}/><span aria-hidden="true">{inline==="1"?"列表":"卡片"}</span></>:<ViewColumnsIcon className="size-[13px]" />}
					</button>
					<GroupSwitch
						tabs={groupTabs}
						currentTab={currentGroup}
						setCurrentTab={handleTagChange}
					/>
				</section>
				<NativeDesktopSponsor/>
				<div data-sort-control
					className={cn(
						"flex h-8 items-center rounded-full border border-stone-200 bg-white text-sm text-stone-600 shadow-xs transition-all dark:border-stone-800 dark:bg-stone-800 dark:text-stone-300 dark:shadow-none shrink-0",
						{
							"dark:border-stone-600/80 dark:bg-stone-800/80 bg-white/75":
								customBackgroundImage,
						},
						{
							" text-blue-600  dark:text-blue-400": sortType !== "default",
						},
					)}
				>
					<button
						aria-label="Toggle sort direction"
						onClick={() => { prepareSort(false); setSortOrder(sortOrder === "asc" ? "desc" : "asc"); }}
						disabled={sortType === "default"}
						className="flex h-full cursor-pointer items-center gap-1.5 pl-3 pr-1.5 disabled:cursor-not-allowed disabled:opacity-40"
					>
						<div className="text-stone-900 dark:text-stone-100">
							{sortOrder === "asc" && sortType !== "default" ? (
								import.meta.env.VITE_THEME_VARIANT==="paper" ? <PaperControlGlyph kind="up"/> : <ArrowUpIcon className="size-3.5 shrink-0" />
							) : sortOrder === "desc" && sortType !== "default" ? (
								import.meta.env.VITE_THEME_VARIANT==="paper" ? <PaperControlGlyph kind="down"/> : <ArrowDownIcon className="size-3.5 shrink-0" />
							) : (
								import.meta.env.VITE_THEME_VARIANT==="paper" ? <PaperControlGlyph kind="sort"/> : <ArrowsUpDownIcon className="size-3.5 shrink-0" />
							)}
						</div>

						<span className="font-medium text-stone-900 dark:text-stone-100">
							{t("sort.label")}
						</span>
					</button>
					<span className="text-stone-300 dark:text-stone-600 mb-0.5">|</span>
					<SortMetricSelect onOpenChange={prepareSort} />
				</div>
			</div>
			{!presentation && hasServers && showMap === "1" && (
				<GlobalMap now={nezhaWsData.now} serverList={nezhaWsData.servers} />
			)}
			{hasServers && !displaySettingsLoading && statisticsView !== "closed" && (
				statisticsView === "cycle"
					? <ServerPlanTraffic serverList={filteredServers} onClose={() => selectStatisticsView("closed")} />
					: <ServiceTracker serverList={filteredServers} view={statisticsSplit ? statisticsView : "both"} onClose={() => selectStatisticsView("closed")} />
			)}
			</Activity>
			<HomeTrafficProvider enabled={homeActive && status !== "offline" && onlineServers > 0 && filteredServers.length > 0}>{!hasServers ? (
				<ServerEmptyState />
			) : filteredServers.length > 0 ? (
				inline === "1" ? (
					<section onPointerDownCapture={warmDetailCharts} onFocusCapture={warmDetailCharts} className="flex flex-col gap-2 overflow-x-scroll p-px scrollbar-hidden mt-6 server-inline-list">
						<ServerRows active={homeActive} now={nezhaWsData.now} servers={filteredServers} Card={InlineCardView} />
					</section>
				) : (
					<section ref={serverGrid} data-size-cards={sizeCards || undefined} onPointerDownCapture={warmDetailCharts} onFocusCapture={warmDetailCharts} className="grid grid-cols-1 gap-2 md:grid-cols-2 mt-6 server-card-list">
						<ServerRows active={homeActive} now={nezhaWsData.now} servers={filteredServers} Card={CardView} />
					</section>
				)
			) : (
				<ServerEmptyState filtered />
			)}</HomeTrafficProvider>
		</div>
        {afterContent && <Activity mode={homeActive ? "visible" : "hidden"}>{afterContent}</Activity>}
        </>
	);
}
