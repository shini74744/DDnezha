import {useState} from "react";
import {afterEach,it,expect} from "vitest";
import {cleanup,render,screen,fireEvent} from "@testing-library/react";
import {BackgroundSettings} from "@appearance/admin/components/background-settings";
import {defaults,normalize,validate} from "@appearance/admin/settings/appearance-config";
import {backgroundLoadEffects,getBackgroundLoad} from "@appearance/admin/settings/background-load";
afterEach(cleanup);
it("applies timeouts per column, per entry and globally without changing media or schedules",()=>{
 render(<Harness/>);
 fireEvent.click(screen.getByRole("button",{name:"背景地址"}));
 const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
 const current=()=>normalize(screen.getByTestId("json").textContent!).features.background;
 const a="https://media.test/a.png", b="https://media.test/b.mp4", c="https://media.test/auto";
 change("电脑背景地址",[a,b,c].join("\n"));
 change("手机背景地址",a);
 const before=current();
 change("电脑背景地址加载超时（秒）","5");
 expect(current().mobileMedia).toEqual(before.mobileMedia);
 fireEvent.click(screen.getByRole("button",{name:"电脑背景地址逐条设置"}));
 change("电脑背景地址第 2 条加载超时（秒）","9");
 change("电脑背景地址",[b,c,a].join("\n"));
 expect(current().desktopMedia).toEqual([{src:b,type:"video",timeoutSeconds:9},{src:c,type:"auto",timeoutSeconds:5},{src:a,type:"image",timeoutSeconds:5}]);
 change("电脑背景地址第 1 条加载超时（秒）","");
 expect(current().desktopMedia[0]).toEqual({src:b,type:"video"});
 for(const invalid of ["-1","3601","1.5"]){
  change("电脑背景地址加载超时（秒）",invalid);
  expect(screen.getByTestId("validation").textContent).toContain("超时");
 }
 change("电脑背景地址加载超时（秒）","5");
 fireEvent.click(screen.getByRole("button",{name:"5 秒应用到全部背景"}));
 const all=current();
 expect(all.scheduleRules[0].start).toBe(before.scheduleRules[0].start);
 for(const list of [all.desktopMedia,all.mobileMedia,all.chinaMedia,all.regionMobileMedia,all.scheduleRules[0].desktopMedia,all.scheduleRules[0].mobileMedia]){
  for(const media of list)expect(media.timeoutSeconds).toBe(5);
 }
 change("电脑背景地址加载超时（秒）","0");
 fireEvent.click(screen.getByRole("button",{name:"不限时应用到全部背景"}));
 expect(JSON.stringify(current())).not.toContain("timeoutSeconds");
});
function Harness(){const [c,setC]=useState(defaults);return <><BackgroundSettings value={c.features.background} sound={c.features.video} onChange={f=>setC({...c,features:{...c.features,background:f}})} onSoundChange={()=>{}}/><output data-testid="validation">{validate(c)}</output><output data-testid="json">{JSON.stringify(c)}</output></>}
it("edits and roundtrips independent device effects and durations",()=>{
 render(<Harness/>);
 fireEvent.click(screen.getByRole("button",{name:"载入效果"}));
 const desktop=screen.getByLabelText("电脑载入效果"),mobile=screen.getByLabelText("手机载入效果");
 const duration=screen.getByLabelText("电脑载入时长（秒）") as HTMLInputElement;
 fireEvent.change(desktop,{target:{value:"left"}});fireEvent.change(duration,{target:{value:"4.5"}});
 fireEvent.change(mobile,{target:{value:"zoom"}});
 fireEvent.change(screen.getByLabelText("手机载入时长（秒）"),{target:{value:"0.8"}});
 const saved=normalize(screen.getByTestId("json").textContent!);
 expect(getBackgroundLoad(saved.features.background,false)).toEqual({effect:"left",duration:4.5});
 expect(getBackgroundLoad(saved.features.background,true)).toEqual({effect:"zoom",duration:0.8});
 fireEvent.change(desktop,{target:{value:"none"}});expect(duration.disabled).toBe(true);
 fireEvent.change(desktop,{target:{value:"fade"}});expect(duration.disabled).toBe(false);expect(duration.value).toBe("4.5");
 for(const value of ["","-1","10.1"]){fireEvent.change(duration,{target:{value}});expect(screen.getByTestId("validation").textContent).not.toBe("");}
 for(const value of ["0","10"]){fireEvent.change(duration,{target:{value}});expect(screen.getByTestId("validation").textContent).toBe("");}
});
it("accepts all effects, rejects unknown ones and preserves legacy defaults",()=>{
 const c=defaults();for(const {value} of backgroundLoadEffects){c.features.background.desktopLoadEffect=value;expect(validate(c)).toBe("");}
 c.features.background.mobileLoadEffect="bad";expect(validate(c)).not.toBe("");
 delete c.features.background.desktopLoadEffect;delete c.features.background.mobileLoadEffect;
 delete c.features.background.desktopLoadDuration;delete c.features.background.mobileLoadDuration;
 const old=normalize(JSON.stringify(c));expect(getBackgroundLoad(old.features.background,true)).toEqual({effect:"center",duration:1.2});
 expect(getBackgroundLoad(old.features.background,false)).toEqual({effect:"center",duration:1.2});
});
