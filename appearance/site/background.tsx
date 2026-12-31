import {createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode} from "react";
import {AppearanceProvider, useFeature} from "./context";
import {FeatureScope} from "./scope";
import {BackgroundMedia} from "./background-media";
import {setBackgroundPeakCut} from "./background-state";
import {matchesRegion,selectBackground,type Media} from "./background-config";
import {entryWallpaper} from "./entry-wallpaper";
import {getBackgroundLoad,type BackgroundLoad} from "./background-load";

// Account changes must remount the viewer's data tree. Keep only the site's
// decorative media outside it, never a setting response or a user snapshot.
const Wallpaper = createContext<((raw: string) => void) | null>(null);
export function WallpaperHost({ children }: { children: ReactNode }) {
 const [raw, setRaw] = useState("");
 return <Wallpaper.Provider value={setRaw}>
  {raw && <AppearanceProvider raw={raw}><NativeBackground /></AppearanceProvider>}
  {children}
 </Wallpaper.Provider>;
}

export function useHostedWallpaper(pending: boolean, preview: boolean) {
 const publish = useContext(Wallpaper);
 const background = useFeature("background");
 const video = useFeature("video");
 useLayoutEffect(() => {
  if (!publish || pending) return;
  publish(!preview && background.enabled
   ? JSON.stringify({version: 1, enabled: true, features: {background, video}})
   : "");
 }, [publish, pending, preview, background, video]);
 return !!publish;
}

type Selection={items:Media[];key:string;label:string;index:number;load:BackgroundLoad};
export function NativeBackground(){
 const rawBackground=useFeature("background");
 const [selection,setSelection]=useState<Selection>(),[notice,setNotice]=useState("");
 const backgroundKey=JSON.stringify(rawBackground);
 const f=useMemo(()=>JSON.parse(backgroundKey) as typeof rawBackground,[backgroundKey]);
 const media=selection?.items[selection.index];
 useEffect(()=>{
  setNotice("");setBackgroundPeakCut(false);
  if(!f.enabled){setSelection(undefined);return;}
  const scope=new FeatureScope("background");
  let region=false,previous="",noticeTimer=0;
  const mobile=()=>/Android|iPhone|iPad|iPod|Windows Phone|Mobi/i.test(navigator.userAgent)||innerWidth<768;
  const update=()=>{
   if(!scope.active || document.hidden || !window.innerWidth || !window.innerHeight)return;
   const isMobile=mobile(),plan=selectBackground(f,isMobile,region),key=plan.key+JSON.stringify(plan.media);
   const load=getBackgroundLoad(f,isMobile),signature=key+JSON.stringify(load);
   setBackgroundPeakCut(plan.peak);
   if(signature===previous)return;
   previous=signature;
   const entry=entryWallpaper(key);
   entry?.stop?.();
   const start=entry?.index ?? Math.floor(Math.random()*plan.media.length);
   const items=plan.media.slice(start).concat(plan.media.slice(0,start)).slice(0,plan.media.length-(entry?.skipped??0));
   setSelection(s=>s?.key===key?{...s,load}:{items,key,label:plan.label,index:0,load});
   setNotice(f.showScheduleNotice&&plan.key.startsWith("schedule:")?plan.label:"");
   scope.clearTimeout(noticeTimer);
   if(plan.label)noticeTimer=scope.setTimeout(()=>setNotice(""),10000);
  };
  let pendingResize = 0;
  const stabilized = () => {
   scope.clearTimeout(pendingResize);
   if (!document.hidden) pendingResize = scope.setTimeout(update, 150);
  };
  update();scope.setInterval(update,1000);scope.listen(window,"resize",stabilized);
  scope.listen(document,"visibilitychange",stabilized);
  scope.listen(window,"pageshow",stabilized);
  void(async()=>{
   if(f.regionEnabled&&f.regionApi)try{
    const response=await scope.fetch(f.regionApi,{credentials:"omit"});
    if(response.ok!==false)region=matchesRegion(f,await response.json());
   }catch{}
   if(!scope.active)return;
   update();
  })();
  return()=>{scope.dispose();setBackgroundPeakCut(false)};
 },[f]);
 const next=()=>setSelection(s=>s && s.key===selection?.key && s.index===selection.index?{...s,index:s.index+1}:s);
 if(!f.enabled||!selection?.items.length)return null;
 // Keep blur behind the grid, separate from card contents. Use the original
 // filter until the layout observer supplies tiles or a shared outline.
 const grid = ".server-card-list[data-size-cards][data-grid-glass]";
 return <>
  <style data-nz-background-cards>{`
   html:not(.dark) .bg-card{background-color:rgba(255,255,255,${f.lightOpacity});backdrop-filter:blur(${f.lightBlur}px);-webkit-backdrop-filter:blur(${f.lightBlur}px);border-color:rgba(255,255,255,.3)}
   .dark .bg-card{background-color:rgba(13,11,9,${f.darkOpacity});backdrop-filter:blur(${f.darkBlur}px);border-color:rgba(13,11,9,.1)}
   .server-card-list[data-size-cards][data-card-glass]{position:relative;isolation:isolate}
   ${grid}{position:relative;isolation:isolate}
   .server-card-list[data-size-cards][data-card-glass] > [data-glass-tiles] > div{
    position:absolute;backdrop-filter:blur(${f.lightBlur}px)
   }
   .dark .server-card-list[data-size-cards][data-card-glass] > [data-glass-tiles] > div{
    backdrop-filter:blur(${f.darkBlur}px)
   }
   .server-card-list[data-size-cards][data-card-glass] > [data-server-card].bg-card{
    -webkit-backdrop-filter:none;backdrop-filter:none;content-visibility:visible
   }
   ${grid} > [data-server-card].bg-card{
    -webkit-backdrop-filter:none;backdrop-filter:none;content-visibility:visible
   }
   ${grid}::before{
    content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;
    clip-path:var(--server-glass-outline);
    -webkit-backdrop-filter:blur(${f.lightBlur}px);backdrop-filter:blur(${f.lightBlur}px)
   }
   .dark ${grid}::before{
    -webkit-backdrop-filter:blur(${f.darkBlur}px);backdrop-filter:blur(${f.darkBlur}px)
   }
  `}</style>
  <BackgroundMedia media={media} source={selection.key} attempt={selection.index} load={selection.load} onFailure={next}/>
  {notice&&<div className="nz-night-tip" translate="no">{notice}已开启</div>}
 </>;
}
