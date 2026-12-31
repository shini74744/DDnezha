import { NetworkPanelActive } from "@/context/network-panel-active";
import { memo, Suspense, useContext, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fetchSetting } from "@/lib/nezha-api";
import DetailSectionLoading from "@/components/loading/DetailSectionLoading";
import { Separator } from "./ui/separator";

import { PreloadedNetworkChart as NetworkChart } from "@/lib/detail-modules";


// Fetching starts on detail entry. Build the combined page's history table and
// SVG when the section approaches the viewport; keep its filters once mounted.
function NetworkHistoryView({ serverId, standalone }: { serverId: number; standalone: boolean }) {
 const active = useContext(NetworkPanelActive);
 const marker = useRef<HTMLDivElement>(null);
 const [near, setNear] = useState(standalone);
 useEffect(() => {
  if (!active) return;
  // Once the standalone view is open, merging must not replace the live
  // chart with a placeholder and discard its selected monitors.
  if (standalone) { setNear(true); return; }
  if (near || !marker.current) return;
  const el = marker.current;
  if (typeof IntersectionObserver === "undefined" || el.getBoundingClientRect().top <= window.innerHeight + 96) {
   setNear(true);
   return;
  }
  const observer = new IntersectionObserver(entries => {
   if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); setNear(true); }
  }, { rootMargin: "96px 0px" });
  observer.observe(el);
  return () => observer.disconnect();
 }, [active, standalone, near]);
 return standalone || near
  ? <Suspense fallback={<DetailSectionLoading />}><NetworkChart server_id={serverId} show={active} /></Suspense>
  : <div ref={marker}><DetailSectionLoading /></div>;
}

// Both views use one chart instance, so changing tabs preserves its filters
// and never creates a second polling request.
function ServerNetworkSection({
	server_id, standalone,
}: { server_id: number; standalone: boolean }) {
	const { t } = useTranslation();
	const active = useContext(NetworkPanelActive);
	const { data } = useQuery({
		queryKey: ["setting"],
		queryFn: fetchSetting,
		enabled: active,
		// The detail shell already observes settings; tab mounts must not start a duplicate refresh.
		refetchOnMount: false,
		refetchOnWindowFocus: true,
		refetchInterval: 30000,
	});
	// No optimistic default: a disabled or not-yet-loaded setting must not flash.
	if (!standalone && data?.data?.config?.show_network_in_detail !== true) return null;
	return (
		<section data-server-network aria-label={t("tabSwitch.Network")} className="min-w-0 w-full">
			{!standalone && (
				<div className="mb-8 flex items-center gap-3">
					<h2 className="shrink-0 text-sm font-semibold">{t("tabSwitch.Network")}</h2>
					<Separator className="flex-1" />
				</div>
			)}
			<NetworkHistoryView key={server_id} serverId={server_id} standalone={standalone} />
		</section>
	);
}

export default memo(ServerNetworkSection);
