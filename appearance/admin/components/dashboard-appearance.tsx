import "./dashboard-appearance.css";
import { handleRocketContextMenu } from "@appearance/shared/rocket-scroll";
import { createParticlePool } from "@appearance/shared/particle-pool";
import {createContext,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {normalizeDashboard,dashboardDefaults,type DashboardAppearance,type DashboardFeature} from "@appearance/admin/settings/dashboard-appearance";
const Context=createContext<DashboardAppearance>(dashboardDefaults());
export const useDashboardAppearance=()=>useContext(Context);
export function useDashboardFeature(key:string):DashboardFeature{const c=useContext(Context);return {...c.features[key],enabled:c.enabled&&c.features[key].enabled}}
export function DashboardAppearanceProvider({raw,children}:{raw?:string;children:ReactNode}){
 const config=useMemo(()=>normalizeDashboard(raw),[raw]);
 return <Context.Provider value={config}><DashboardDecorations/>{children}</Context.Provider>;
}
const quote=(s:string)=>JSON.stringify(s).replace(/</g,"\\3c ");
export function dashboardCSS(c:DashboardAppearance){
 if(!c.enabled)return "";
 const {font:f,background:b,appearance:a}=c.features;let css="";
 if(f.enabled)css+='html[data-nz-dashboard]{font-size:'+f.size+'}html[data-nz-dashboard] body,html[data-nz-dashboard] #root,html[data-nz-dashboard] #root *:not(.terminal-shell):not(.terminal-shell *){font-family:'+quote(f.family)+',"PingFang SC","Microsoft YaHei",Arial,sans-serif!important}html[data-nz-dashboard] body{text-shadow:'+f.shadow+';font-variant-numeric:tabular-nums;'+(f.color?'color:'+f.color+'!important;':'')+'}';
 if(b.enabled)css+='html[data-nz-dashboard] body{height:auto;min-height:100dvh;background-image:'+(b.image?'url('+quote(b.image)+')':'none')+'!important;background-position:'+b.position+';background-size:'+b.size+';background-repeat:'+b.repeat+';background-attachment:'+b.attachment+'}html[data-nz-dashboard] #root{background:transparent!important}@media(max-width:768px){html[data-nz-dashboard] body{background-attachment:scroll}}';
 if(a.enabled)css+='html[data-nz-dashboard]{--background:0 0% 100% / '+a.lightBackgroundOpacity+';--card:0 0% 100% / '+a.lightCardOpacity+';--popover:0 0% 100% / '+a.lightPopoverOpacity+';--muted:0 0% 100% / '+a.lightMutedOpacity+';--secondary:0 0% 100% / .72;--accent:0 0% 100% / .78}html[data-nz-dashboard].dark{--background:0 0% 5% / '+a.darkBackgroundOpacity+';--card:0 0% 5% / '+a.darkCardOpacity+';--popover:0 0% 5% / '+a.darkPopoverOpacity+';--muted:0 0% 7% / '+a.darkMutedOpacity+';--secondary:0 0% 8% / .72;--accent:0 0% 10% / .78}html[data-nz-dashboard] #root header{background-color:hsl(var(--muted))!important;backdrop-filter:blur('+a.blur+');-webkit-backdrop-filter:blur('+a.blur+');box-shadow:'+(a.headerShadow?'0 4px 20px #0002':'none')+'!important}html[data-nz-dashboard] :is(.bg-card,.bg-popover,[role=dialog],[role=menu],[role=listbox]){backdrop-filter:blur('+a.blur+');-webkit-backdrop-filter:blur('+a.blur+')}';
 // Paint the whole page, including short-page whitespace and the footer, once.
 // Main opacity follows the saved value exactly; controls retain separate surfaces.
 // These rules are light-wallpaper-only; dark mode and public themes are unchanged.
 if(b.enabled&&b.image){
  const light="html[data-nz-dashboard]:not(.dark)";
  const opacity=(key:string,min:number)=>Math.max(min,a.enabled?a[key]:1);
  const pageOpacity=a.enabled?a.lightBackgroundOpacity:1;
  css+=`
   ${light}{
    --foreground:0 0% 4%;--muted-foreground:0 0% 5%;
    --border:215 16% 74%;--input:215 16% 36%;
    --background:0 0% 100% / ${pageOpacity};
    --card:0 0% 100% / ${opacity("lightCardOpacity",.82)};
    --popover:0 0% 100% / ${opacity("lightPopoverOpacity",.96)};
    --muted:210 20% 96% / ${opacity("lightMutedOpacity",.72)};
    --secondary:210 20% 96% / .94;--accent:210 20% 92% / .96;
   }
   ${light} .dashboard-page-frame{
    height:auto;min-height:100vh;min-height:100dvh;
    background-color:rgb(255 255 255 / ${pageOpacity});
    color:hsl(var(--foreground));text-shadow:none;
   }
   ${light} .dashboard-page-surface{
    flex:1 0 auto;background-color:transparent;
    backdrop-filter:none;-webkit-backdrop-filter:none;
   }
   ${light} #root footer{
    background-color:transparent;color:hsl(var(--muted-foreground));text-shadow:none;
   }
   ${light} #root header :is(a.opacity-50,p.opacity-50,p.opacity-45){opacity:.8}
  `;
  // Mobile background-attachment:scroll stretches cover images to long forms.
  // A viewport-sized layer preserves fixed wallpapers without iOS attachment quirks.
  if(b.attachment==="fixed")css+=`@media(max-width:768px){
   ${light} body{isolation:isolate;background-image:none!important}
   ${light} body::before{
    content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;
    background-image:url(${quote(b.image)});background-position:${b.position};
    background-size:${b.size};background-repeat:${b.repeat};
   }
  }`;
 }
 if(a.enabled&&a.hideFooter)css+="html[data-nz-dashboard] #root footer{display:none!important}";
 if(c.features.effects.enabled && c.features.effects.backToTop){
  css+=`
   body:has(#nz-dashboard-back-top.nz-show) [data-sonner-toaster][data-y-position="bottom"] {
    bottom:min(60vh,calc(${c.features.effects.backToTopBottom} + 72px)) !important;
   }
   @media(max-width:768px){
    body:has(#nz-dashboard-back-top.nz-show) [data-sonner-toaster][data-y-position="bottom"] {
     bottom:calc(82px + env(safe-area-inset-bottom)) !important;
    }
   }
  `;
 }
 return css;
}
const words=["❤富强❤","❤民主❤","❤文明❤","❤和谐❤","❤自由❤","❤平等❤","❤公正❤","❤法治❤","❤爱国❤","❤敬业❤","❤诚信❤","❤友善❤"];
function DashboardDecorations(){
 const config=useContext(Context),f=useDashboardFeature("effects"),font=useDashboardFeature("font");
 const [showTop,setShowTop]=useState(false);
 const particleHost=useRef<HTMLDivElement>(null),wordIndex=useRef(0);
 useEffect(()=>{
  if(!config.enabled)return;
  const root=document.documentElement,previous=root.getAttribute("data-nz-dashboard");
  root.setAttribute("data-nz-dashboard","true");
  return()=>{if(previous===null)root.removeAttribute("data-nz-dashboard");else root.setAttribute("data-nz-dashboard",previous)};
 },[config.enabled]);
 useEffect(()=>{
  if(!font.enabled||!font.cssUrl)return;
  const link=document.createElement("link");link.rel="stylesheet";link.href=font.cssUrl;link.dataset.nzDashboardFont="true";document.head.append(link);
  return()=>link.remove();
 },[font.enabled,font.cssUrl]);
 useEffect(() => {
  const host = particleHost.current;
  if (!host || !f.enabled || !f.clickEffect || (!f.shatter && !f.clickWord)) return;
  const count = f.shatter ? f.shatterCount : 0;
  // As before, keep at most 400 older particles plus the newest click.
  const pool = createParticlePool(host, 400 + count + Number(f.clickWord));
  const click = (event: MouseEvent) => {
   if (event.target instanceof Element && event.target.closest('a,button,input,textarea,select,option,label,[role=button],[role=menuitem],[role=option],[contenteditable=true]')) return;
   const expires = Date.now() + 1600;
   const make = (kind: "nz-dashboard-shatter" | "nz-dashboard-word") => {
    const node = pool.add(kind, event.clientX, event.clientY, expires);
    const { style } = node;
    style.setProperty("--nz-dx", `${(Math.random() - .5) * 290}px`);
    style.setProperty("--nz-dy", `${(Math.random() - .5) * 290}px`);
    style.setProperty("--nz-angle", `${Math.random() * 720 - 360}deg`);
    style.color = `hsl(${Math.floor(Math.random() * 360)},80%,65%)`;
    return node;
   };
   for (let i = 0; i < count; i++) make("nz-dashboard-shatter");
   if (f.clickWord) {
    const word = make("nz-dashboard-word");
    word.textContent = words[wordIndex.current++ % words.length];
   }
  };
  document.addEventListener("click", click, { passive: true });
  return () => {
   document.removeEventListener("click", click);
   pool.dispose();
  };
 }, [f.enabled, f.clickEffect, f.shatter, f.shatterCount, f.clickWord]);
 const scrollables=()=>Array.from(document.querySelectorAll<HTMLElement>('main,[data-radix-scroll-area-viewport]')).filter(el=>el.scrollHeight>el.clientHeight+30);
 useEffect(()=>{
  if(!f.enabled||!f.backToTop){setShowTop(false);return}
  const update=()=>setShowTop(Math.max(window.scrollY,...scrollables().map(el=>el.scrollTop))>300);
  update();document.addEventListener("scroll",update,true);window.addEventListener("resize",update);
  return()=>{document.removeEventListener("scroll",update,true);window.removeEventListener("resize",update)};
 },[f.enabled,f.backToTop]);
 if(!config.enabled)return null;
 return <>
  <style data-nz-dashboard-style>{dashboardCSS(config)}</style>
  {f.enabled && f.clickEffect && (f.shatter || f.clickWord) && (
   <div ref={particleHost} data-nz-dashboard-effects aria-hidden style={{ display: "contents" }} />
  )}
  {f.enabled&&f.backToTop&&<button id="nz-dashboard-back-top" type="button" aria-label="返回顶部" title="返回顶部" className={showTop?"nz-show":""} style={{right:f.backToTopRight,bottom:f.backToTopBottom,backdropFilter:"blur("+config.features.appearance.blur+")",WebkitBackdropFilter:"blur("+config.features.appearance.blur+")"}}
   onContextMenu={(event) => handleRocketContextMenu(event, scrollables)}
   onClick={()=>{const behavior=matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";window.scrollTo({top:0,behavior});scrollables().forEach(el=>el.scrollTo({top:0,behavior}))}}>{f.backToTopIcon||"🚀"}</button>}
 </>;
}
