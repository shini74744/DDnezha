import {logoPlacement} from "../../../shared/logo-layout";
import type {CSSProperties} from "react";
import {useLayoutEffect,useRef,useState} from "react";
import {safeLogoSource} from "../../../shared/other-routes";
import type {LogoValue} from "../../../shared/logo";
// The logo boxes are absolutely positioned. Read the old layout of every
// affected card, then update their boxes together before the same paint.
type ReadPlacement = () => (() => void) | undefined;
const pendingPlacements = new Set<ReadPlacement>();
let placementFrame = 0;
let microtaskPending = false;
function flushPlacements() {
 if (placementFrame) cancelAnimationFrame(placementFrame);
 placementFrame = 0;
 microtaskPending = false;
 const batch = Array.from(pendingPlacements);
 pendingPlacements.clear();
 const writes = batch.map(read => read());
 for (const write of writes) write?.();
}
function schedulePlacement(read: ReadPlacement, initial = false) {
 pendingPlacements.add(read);
 if (microtaskPending) return;
 if (initial) {
  microtaskPending = true;
  queueMicrotask(flushPlacements);
 } else if (!placementFrame) {
  placementFrame = requestAnimationFrame(flushPlacements);
 }
}
// Deliver all resized cards together. ResizeObserver already runs after layout
// and before paint; waiting for another animation frame exposes the old position.
const placementsByElement = new Map<Element, Set<ReadPlacement>>();
let placementObserver: ResizeObserver | undefined;
function watchPlacement(elements: Element[], read: ReadPlacement) {
	placementObserver ??= new ResizeObserver(entries => {
		for (const {target} of entries) {
			for (const callback of placementsByElement.get(target) ?? []) pendingPlacements.add(callback);
		}
		if (pendingPlacements.size) flushPlacements();
	});
	for (const el of elements) {
		let callbacks = placementsByElement.get(el);
		if (!callbacks) {
			callbacks = new Set();
			placementsByElement.set(el, callbacks);
			placementObserver.observe(el);
		}
		callbacks.add(read);
	}
	return () => {
		for (const el of elements) {
			const callbacks = placementsByElement.get(el);
			callbacks?.delete(read);
			if (callbacks?.size === 0) {
				placementsByElement.delete(el);
				placementObserver?.unobserve(el);
			}
		}
		if (!placementsByElement.size) {
			placementObserver?.disconnect();
			placementObserver = undefined;
		}
	};
}
// Resorting an existing grid can move the heading within its row before a size
// notification arrives. Resolve visible logos while that layout is being committed.
export function alignVisibleProviderLogos(grid: HTMLElement) {
	const viewportHeight = window.innerHeight;
	for (const card of grid.children) {
		const placements = placementsByElement.get(card);
		if (!placements) continue;
		const rect = card.getBoundingClientRect();
		// Large grids can have a different visual and DOM order.
		if (rect.top > viewportHeight) {
			if (!(card as HTMLElement).style.order) break;
			continue;
		}
		if (rect.height && rect.bottom >= 0) {
			for (const read of placements) pendingPlacements.add(read);
		}
	}
	if (pendingPlacements.size) flushPlacements();
}

export default function ProviderLogo({value,mobileSlot=false,offline=false}:{value?:LogoValue;mobileSlot?:boolean;offline?:boolean}){
 const src=safeLogoSource(value?.logo),[failed,setFailed]=useState(""),ref=useRef<HTMLSpanElement>(null);
// biome-ignore lint/correctness/useExhaustiveDependencies: Re-measure when the logo image or its fallback mounts, not only when placement changes.
 useLayoutEffect(()=>{const box=ref.current,card=box?.closest<HTMLElement>("[data-server-card]"),heading=box?.parentElement;if(!box||!card||!heading)return;let disposed=false;
  const measure=()=>{if(disposed||!card.getClientRects().length)return;const c=card.getBoundingClientRect(),h=heading.getBoundingClientRect(),progress=heading.querySelector<HTMLElement>("[data-expiry-progress]"),name=heading.querySelector<HTMLElement>("[data-server-name]"),anchor=progress?.getBoundingClientRect().width?progress:name;
   const properties = new Map<string, string>();
   const set = (property: string, value: string) => properties.set(property, value);
   let fallbackLeft = false;
   const apply = () => {
    if (disposed) return;
    for (const [key, value] of properties) {
     if (box.style.getPropertyValue(key) !== value) box.style.setProperty(key, value);
    }
    box.toggleAttribute("data-logo-ready", imageReady);
    if (fallbackLeft && box.dataset.desktopLogoPlacement !== "left") box.dataset.desktopLogoPlacement = "left";
    if (!fallbackLeft && box.hasAttribute("data-desktop-logo-placement")) delete box.dataset.desktopLogoPlacement;
   };
   let anchorWidth=70;
   if(anchor){const a=anchor.getBoundingClientRect();anchorWidth=anchor===progress?a.width:70;set("--nz-logo-desktop-width",anchorWidth+"px");set("--nz-logo-desktop-center",(a.left-h.left+anchorWidth/2)+"px")}
   const desktopTop=c.top+card.clientTop,desktopBottom=Math.max(desktopTop,h.top-4),desktopHeight=Math.min(28,desktopBottom-desktopTop);
   set("--nz-logo-desktop-height",desktopHeight+"px");set("--nz-logo-desktop-gap",(h.top-(desktopTop+desktopBottom)/2-desktopHeight/2-3)+"px");

   // Offline cards may have no room above a multiline name. Use only the
   // existing space below the status/flag, never move text or resize the card.
   const logoImg=box.querySelector("img"),logoRatio=logoImg?.naturalWidth&&logoImg.naturalHeight?logoImg.naturalWidth/logoImg.naturalHeight:1;
   const imageReady=!!(logoImg?.complete && logoImg.naturalWidth && logoImg.naturalHeight);
   const desiredHeight=Math.min(28,logoImg?.naturalHeight||28,anchorWidth/logoRatio);
   if(offline&&window.matchMedia("(min-width: 1024px)").matches&&name&&desktopHeight<desiredHeight){
    const n=name.getBoundingClientRect(),padding=getComputedStyle(card);
    const left=c.left+card.clientLeft+parseFloat(padding.paddingLeft),right=n.left-6;
    const top=Math.max(n.bottom,...[...heading.querySelectorAll<HTMLElement>("[data-server-status],[data-server-flag]")].map(e=>e.getBoundingClientRect().bottom))+4;
    const bottom=c.bottom-card.clientTop-parseFloat(padding.paddingBottom);
    const width=Math.min(right-left,70),height=Math.min(28,bottom-top);
    if(width>=16&&height>=16){
     fallbackLeft=true;
     set("--nz-logo-desktop-width",width+"px");
     set("--nz-logo-desktop-center",((left+right)/2-h.left)+"px");
     set("--nz-logo-desktop-height",height+"px");
     set("--nz-logo-desktop-fallback-top",((top+bottom-height)/2-h.top)+"px");
    }
   }
   if(!mobileSlot)return apply;const a=card.querySelector<HTMLElement>('[data-metric-label="cpu"]'),b=card.querySelector<HTMLElement>('[data-metric-label="memory"]');let left=12,width=92;
   if(a&&b){const start=a.getBoundingClientRect();const range=document.createRange();range.selectNodeContents(b);const end=range.getBoundingClientRect();left=start.left-c.left-card.clientLeft;width=Math.max(24,end.right-start.left)}
   set("--nz-logo-slot-left",left+"px");set("--nz-logo-slot-width",width+"px");
   const img=box.querySelector("img"),ratio=(img?.naturalWidth&&img.naturalHeight)?img.naturalWidth/img.naturalHeight:1;
   const obstacles=[...card.querySelectorAll<HTMLElement>("[data-server-name],[data-server-status],[data-server-flag],[data-mobile-billing] [data-billing-expiry],[data-mobile-billing] [data-billing-price],[data-mobile-billing] [data-expiry-progress],[data-mobile-billing] [data-server-link-tags]")].map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height).map(r=>({left:r.left-c.left-card.clientLeft,right:r.right-c.left-card.clientLeft,top:r.top-c.top-card.clientTop,bottom:r.bottom-c.top-card.clientTop}));
   const limit=a?a.getBoundingClientRect().top-c.top-card.clientTop-4:48;
   let fit:{top:number;width:number;height:number}|undefined;
   for(let cap=24;cap>=8&&!fit;cap--){
    const w=Math.min(64,width,img?.naturalWidth||64,cap*ratio),height=w/ratio,l=left+(width-w)/2;
    let gaps=[{top:12,bottom:limit}];
    for(const r of obstacles.filter(r=>l<r.right+2&&l+w>r.left-2)){
     gaps=gaps.flatMap(g=>r.bottom+2<=g.top||r.top-2>=g.bottom?[g]:[{top:g.top,bottom:Math.min(g.bottom,r.top-2)},{top:Math.max(g.top,r.bottom+2),bottom:g.bottom}]).filter(g=>g.bottom-g.top>=height);
    }
    const gap=gaps.filter(g=>g.bottom-g.top>=height).sort((a,b)=>(b.bottom-b.top)-(a.bottom-a.top)||a.top-b.top)[0];
    if(gap)fit={top:(gap.top+gap.bottom-height)/2,width:w,height};
   }
   set("--nz-logo-mobile-top",(fit?.top??12)+"px");
   set("--nz-logo-mobile-width",(fit?.width??0)+"px");
   set("--nz-logo-mobile-height",(fit?.height??0)+"px");
   set("--nz-logo-mobile-visible",fit?"visible":"hidden");

   return apply;
  };
  const schedule = () => { if (!disposed) schedulePlacement(measure); };
  const unwatch = watchPlacement([card, heading, ...card.querySelectorAll("[data-metric-label]")], measure);
  const img = box.querySelector("img");
  // Resolve the intrinsic dimensions before the newly downloaded image is painted.
  const imageLoaded = () => { if (!disposed) schedulePlacement(measure, true); };
  img?.addEventListener("load", imageLoaded);
  window.addEventListener("resize", schedule);
  document.fonts?.ready.then(schedule);
  schedulePlacement(measure, true);
  return () => {
   disposed = true;
   img?.removeEventListener("load", imageLoaded);
   unwatch();
   pendingPlacements.delete(measure);
   window.removeEventListener("resize", schedule);
  };
 },[src,mobileSlot,failed,offline]);
 if(!src||failed===src)return null;
 const desktop=logoPlacement(value?.logoLayout,"desktop"),mobile=logoPlacement(value?.logoLayout,"mobile");
 const vars={"--nz-logo-dx":desktop.x+"px","--nz-logo-dy":desktop.y+"px","--nz-logo-ds":desktop.scale/100,"--nz-logo-mx":mobile.x+"px","--nz-logo-my":mobile.y+"px","--nz-logo-ms":mobile.scale/100} as CSSProperties;
 return <span key={src} ref={ref} data-provider-logo-box data-mobile-slot={mobileSlot?"true":undefined} style={{...vars,display:"flex",alignItems:"center",justifyContent:"center",width:"var(--nz-logo-desktop-width,70px)",maxWidth:"var(--nz-logo-desktop-width,70px)",height:28,alignSelf:"center",marginBottom:4}}>
  <img data-provider-logo src={src} alt={value?.logoLibraryName||"服务器厂商 Logo"} referrerPolicy="no-referrer" onError={()=>setFailed(src)} style={{width:"auto",height:"auto",maxWidth:"100%",maxHeight:28,objectFit:"scale-down",objectPosition:"center",backgroundColor:value?.logoBackground||undefined,borderRadius:2}}/>
 </span>;
}
