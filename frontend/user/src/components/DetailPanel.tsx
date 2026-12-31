import { Activity, Suspense, useEffect, useState, type ReactNode } from "react";
import { NetworkPanelActive } from "@/context/network-panel-active";
import { LocalErrorBoundary } from "./LocalErrorBoundary";
import DetailSectionLoading from "./loading/DetailSectionLoading";

export default function DetailPanel({ children }: { children: ReactNode }) {
 return <div className="detail-pane-enter min-w-0 w-full">
  <LocalErrorBoundary><Suspense fallback={<DetailSectionLoading />}>{children}</Suspense></LocalErrorBoundary>
 </div>;
}

// Keep the mounted chart axes and current filters for this visit. Activity
// disconnects effects (including chart observers and polling) while away.
export function VisitedChartPanel({ active, children }: { active: boolean; children: ReactNode }) {
 const [visited, setVisited] = useState(false);
 useEffect(() => { if (active) setVisited(true); }, [active]);
 if (!active && !visited) return null;
 return <Activity mode={active ? "visible" : "hidden"}><DetailPanel>{children}</DetailPanel></Activity>;
}

// Keep the network SVG at its measured width. Re-attaching all axes and line
// effects on every return blocks input with dense histories. The network
// observers explicitly opt out of polling and portals while parked.
export function VisitedNetworkPanel({ active, children }: { active: boolean; children: ReactNode }) {
 const [visited, setVisited] = useState(active);
 useEffect(() => { if (active) setVisited(true); }, [active]);
 if (!active && !visited) return null;
 return <NetworkPanelActive.Provider value={active}>
  <div data-parked-network={active ? undefined : ""} style={active ? undefined : { visibility: "hidden" }} inert={!active} aria-hidden={!active || undefined}>
   <DetailPanel>{children}</DetailPanel>
  </div>
 </NetworkPanelActive.Provider>;
}
