import { type ClassValue, clsx } from "clsx";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import { parseBillingTime } from "../../../shared/billing-time";
dayjs.extend(utc);
const billingDayjs = (value: string | number) => dayjs.utc(typeof value === "string" ? parseBillingTime(value) ?? NaN : value).utcOffset(480);
import { twMerge } from "tailwind-merge";
import type { NezhaServer } from "@/types/nezha-api";

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}

// The list never displays formatted dates, load averages or host details.
export function formatCardInfo(now: number, serverInfo: NezhaServer) {
	return cardMetrics(now, serverInfo, lastActiveMillis(serverInfo));
}

function lastActiveMillis(serverInfo: NezhaServer) {
	return serverInfo.last_active.startsWith("000") ? 0 : parseISOTimestamp(serverInfo.last_active);
}

function cardMetrics(now: number, serverInfo: NezhaServer, lastActiveTime: number) {
	return {
		name: serverInfo.name,
		cpu: serverInfo.state.cpu || 0,
		up: (serverInfo.state.net_out_speed ?? 0) / 1024 / 1024,
		down: (serverInfo.state.net_in_speed ?? 0) / 1024 / 1024,
		online: now - lastActiveTime <= 30000,
		uptime: serverInfo.state.uptime || 0,
		mem: (serverInfo.state.mem_used / serverInfo.host.mem_total) * 100 || 0,
		stg: (serverInfo.state.disk_used / serverInfo.host.disk_total) * 100 || 0,
		country_code: serverInfo.country_code,
		platform: serverInfo.host.platform || "",
		net_out_transfer: serverInfo.state.net_out_transfer ?? 0,
		net_in_transfer: serverInfo.state.net_in_transfer ?? 0,
		public_note: serverInfo.public_note || "",
	};
}

export function formatNezhaInfo(now: number, serverInfo: NezhaServer) {
	const lastActiveTime = lastActiveMillis(serverInfo);
	return {
		...serverInfo,
		...cardMetrics(now, serverInfo, lastActiveTime),
		gpu: serverInfo.state.gpu || [],
		process: serverInfo.state.process_count || 0,
		last_active_time_string: lastActiveTime
			? dayjs(lastActiveTime).format("YYYY-MM-DD HH:mm:ss")
			: "",
		version: serverInfo.host.version || null,
		tcp: serverInfo.state.tcp_conn_count || 0,
		udp: serverInfo.state.udp_conn_count || 0,
		swap: (serverInfo.state.swap_used / serverInfo.host.swap_total) * 100 || 0,
		disk: (serverInfo.state.disk_used / serverInfo.host.disk_total) * 100 || 0,
		arch: serverInfo.host.arch || "",
		mem_total: serverInfo.host.mem_total || 0,
		swap_total: serverInfo.host.swap_total || 0,
		disk_total: serverInfo.host.disk_total || 0,
		boot_time: serverInfo.host.boot_time || 0,
		boot_time_string: serverInfo.host.boot_time
			? dayjs(serverInfo.host.boot_time * 1000).format("YYYY-MM-DD HH:mm:ss")
			: "",
		platform_version: serverInfo.host.platform_version || "",
		cpu_info: serverInfo.host.cpu || [],
		gpu_info: serverInfo.host.gpu || [],
		load_1: serverInfo.state.load_1?.toFixed(2) || 0.0,
		load_5: serverInfo.state.load_5?.toFixed(2) || 0.0,
		load_15: serverInfo.state.load_15?.toFixed(2) || 0.0,
	};
}

export function getDaysBetweenDatesWithAutoRenewal({
	autoRenewal,
	cycle,
	startDate,
	endDate,
}: BillingData): {
	days: number;
	cycleLabel: string;
	remainingPercentage: number;
} {
	let months = 1;
	// 套餐资费
	let cycleLabel = cycle;

	switch (cycle.toLowerCase()) {
		case "月":
		case "m":
		case "mo":
		case "month":
		case "monthly":
			cycleLabel = "月";
			months = 1;
			break;
		case "年":
		case "y":
		case "yr":
		case "year":
		case "annual":
			cycleLabel = "年";
			months = 12;
			break;
		case "季":
		case "q":
		case "qr":
		case "quarterly":
			cycleLabel = "季";
			months = 3;
			break;
		case "半":
		case "半年":
		case "h":
		case "half":
		case "semi-annually":
			cycleLabel = "半年";
			months = 6;
			break;
		default:
			cycleLabel = cycle;
			break;
	}

	const nowTime = Date.now();
	const endTime = billingDayjs(endDate).valueOf();

	if (autoRenewal !== "1" || nowTime < endTime) {
		const days = Math.round((endTime - nowTime) / 86400000);
		const periodDays = autoRenewal === "1"
			? 30 * months
			: billingDayjs(endDate).diff(billingDayjs(startDate), "day");
		return {
			days,
			cycleLabel,
			remainingPercentage: Math.min(1, days / periodDays),
		};
	}

	const nextTime = getNextCycleTime(endTime, months, nowTime);
	const diff = dayjs(nextTime).diff(dayjs(), "day") + 1;
	const remainingPercentage =
		diff / (30 * months) > 1 ? 1 : diff / (30 * months);

	return {
		days: diff,
		cycleLabel: cycleLabel,
		remainingPercentage: remainingPercentage,
	};
}

// Thanks to hi2shark for the code
// https://github.com/hi2shark/nazhua/blob/main/src/utils/date.js#L86
export function getNextCycleTime(
	startDate: number,
	months: number,
	specifiedDate: number,
): number {
	// Perform calendar arithmetic on a UTC clock shifted to Beijing wall time.
	// This avoids the browser timezone and its daylight-saving transitions.
	const beijingOffset = 8 * 60 * 60 * 1000;
	const start = dayjs.utc(startDate + beijingOffset);
	const checkDate = dayjs.utc(specifiedDate + beijingOffset);

	if (!start.isValid() || months <= 0) {
		throw new Error("参数无效：请检查起始日期、周期月份数和指定日期。");
	}

	let nextDate = start;

	// 循环增加周期直到大于当前日期
	let whileStatus = true;
	while (whileStatus) {
		nextDate = nextDate.add(months, "month");
		whileStatus = nextDate.valueOf() <= checkDate.valueOf();
	}

	return nextDate.valueOf() - beijingOffset; // Return the actual instant.
}

export function getDaysBetweenDates(date1: string, date2: string): number {
	const oneDay = 24 * 60 * 60 * 1000; // 一天的毫秒数
	const firstDate = parseBillingTime(date1) || new Date(NaN);
	const secondDate = parseBillingTime(date2) || new Date(NaN);

	// 计算两个日期之间的天数差异
	return Math.round((firstDate.getTime() - secondDate.getTime()) / oneDay);
}

export const fetcher = (url: string) =>
	fetch(url)
		.then((res) => {
			if (!res.ok) {
				throw new Error(res.statusText);
			}
			return res.json();
		})
		.then((data) => data.data)
		.catch((err) => {
			console.error(err);
			throw err;
		});

export const nezhaFetcher = async (url: string) => {
	const res = await fetch(url);

	if (!res.ok) {
		const error = new Error("An error occurred while fetching the data.");
		// @ts-expect-error - res.json() returns a Promise<any>
		error.info = await res.json();
		// @ts-expect-error - res.status is a number
		error.status = res.status;
		throw error;
	}

	return res.json();
};

export function parseISOTimestamp(isoString: string): number {
	return new Date(isoString).getTime();
}

export function formatRelativeTime(timestamp: number): string {
	const now = Date.now();
	const diff = now - timestamp;
	const hours = Math.floor(diff / (1000 * 60 * 60));
	const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
	const seconds = Math.floor((diff % (1000 * 60)) / 1000);

	if (hours > 24) {
		const days = Math.floor(hours / 24);
		return `${days}d`;
	} else if (hours > 0) {
		return `${hours}h`;
	} else if (minutes > 0) {
		return `${minutes}m`;
	} else if (seconds >= 0) {
		return `${seconds}s`;
	}
	return "0s";
}

export function formatTime(timestamp: number): string {
	const date = new Date(timestamp);
	const year = date.getFullYear();
	const month = date.getMonth() + 1;
	const day = date.getDate();
	const hours = date.getHours().toString().padStart(2, "0");
	const minutes = date.getMinutes().toString().padStart(2, "0");
	const seconds = date.getSeconds().toString().padStart(2, "0");
	return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

interface BillingData {
	startDate: string;
	endDate: string;
	autoRenewal: string;
	cycle: string;
	amount: string;
	showPrice?: "0" | "1";
	showExpiry?: "0" | "1";
}

interface PlanData {
	linkTags?: import("../../../shared/link-tags").LinkTag[];
	networkRouteEntries?: import("../../../shared/other-routes").OtherRouteEntry[];
	networkRoutes?: import("./network-routes").NetworkRoutes;
	networkRouteColors?: Record<string,string>;
	providerLogo?: import("../../../shared/logo").LogoValue;
	networkRouteLogos?: Record<string,import("../../../shared/logo").LogoValue>;
	bandwidth: string;
	trafficVol: string;
	trafficType: string;
	IPv4: string;
	IPv6: string;
	networkRoute: string;
	extra: string;
	extraColors?: string[];
}

export interface PublicNoteData {
	billingDataMod?: BillingData;
	planDataMod?: PlanData;
}

export function parsePublicNote(publicNote: string): PublicNoteData | null {
	try {
		if (!publicNote) {
			return null;
		}
		const data = JSON.parse(publicNote);
		if (!data.billingDataMod && !data.planDataMod) {
			return null;
		}
		if (data.billingDataMod && !data.planDataMod) {
			return {
				billingDataMod: {
					startDate: data.billingDataMod.startDate || "",
					endDate: data.billingDataMod.endDate,
					autoRenewal: data.billingDataMod.autoRenewal || "",
					cycle: data.billingDataMod.cycle || "",
					amount: data.billingDataMod.amount || "",
					showPrice: data.billingDataMod.showPrice === "0" || data.billingDataMod.showPrice === false ? "0" : "1",
					showExpiry: data.billingDataMod.showExpiry === "0" || data.billingDataMod.showExpiry === false ? "0" : "1",
				},
			};
		}
		if (!data.billingDataMod && data.planDataMod) {
			return {
				planDataMod: {
					bandwidth: data.planDataMod.bandwidth || "",
					trafficVol: data.planDataMod.trafficVol || "",
					trafficType: data.planDataMod.trafficType || "",
					IPv4: data.planDataMod.IPv4 || "",
					IPv6: data.planDataMod.IPv6 || "",
					networkRoute: data.planDataMod.networkRoute || "",
					...(Array.isArray(data.planDataMod.linkTags) ? { linkTags: data.planDataMod.linkTags } : {}),
					...(Array.isArray(data.planDataMod.networkRouteEntries) ? { networkRouteEntries: data.planDataMod.networkRouteEntries } : {}),
					...(data.planDataMod.networkRoutes ? { networkRoutes: data.planDataMod.networkRoutes } : {}),
                    ...(data.planDataMod.networkRouteColors ? { networkRouteColors: data.planDataMod.networkRouteColors } : {}),
                    ...(data.planDataMod.providerLogo ? {providerLogo:data.planDataMod.providerLogo}:{}),
                    ...(data.planDataMod.networkRouteLogos ? {networkRouteLogos:data.planDataMod.networkRouteLogos}:{}),
					extra: data.planDataMod.extra || "",
                    ...(Array.isArray(data.planDataMod.extraColors)?{extraColors:data.planDataMod.extraColors}:{}),
				},
			};
		}

		return {
			billingDataMod: {
				startDate: data.billingDataMod.startDate || "",
				endDate: data.billingDataMod.endDate,
				autoRenewal: data.billingDataMod.autoRenewal || "",
				cycle: data.billingDataMod.cycle || "",
				amount: data.billingDataMod.amount || "",
				showPrice: data.billingDataMod.showPrice === "0" || data.billingDataMod.showPrice === false ? "0" : "1",
				showExpiry: data.billingDataMod.showExpiry === "0" || data.billingDataMod.showExpiry === false ? "0" : "1",
			},
			planDataMod: {
				bandwidth: data.planDataMod.bandwidth || "",
				trafficVol: data.planDataMod.trafficVol || "",
				trafficType: data.planDataMod.trafficType || "",
				IPv4: data.planDataMod.IPv4 || "",
				IPv6: data.planDataMod.IPv6 || "",
				networkRoute: data.planDataMod.networkRoute || "",
				...(Array.isArray(data.planDataMod.linkTags) ? { linkTags: data.planDataMod.linkTags } : {}),
				...(Array.isArray(data.planDataMod.networkRouteEntries) ? { networkRouteEntries: data.planDataMod.networkRouteEntries } : {}),
				...(data.planDataMod.networkRoutes ? { networkRoutes: data.planDataMod.networkRoutes } : {}),
                    ...(data.planDataMod.networkRouteColors ? { networkRouteColors: data.planDataMod.networkRouteColors } : {}),
                    ...(data.planDataMod.providerLogo ? {providerLogo:data.planDataMod.providerLogo}:{}),
                    ...(data.planDataMod.networkRouteLogos ? {networkRouteLogos:data.planDataMod.networkRouteLogos}:{}),
				extra: data.planDataMod.extra || "",
                    ...(Array.isArray(data.planDataMod.extraColors)?{extraColors:data.planDataMod.extraColors}:{}),
			},
		};
	} catch (error) {
		console.error("Error parsing public note:", error);
		return null;
	}
}
