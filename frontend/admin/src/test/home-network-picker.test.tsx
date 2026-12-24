import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { HomeNetworkPicker } from "@/components/home-network-picker"
const api = vi.hoisted(() => ({ get:vi.fn(), set:vi.fn() }))
vi.mock("@/api/server", () => ({getHomeNetwork:api.get,setHomeNetwork:api.set}))
vi.mock("sonner", () => ({toast:{success:vi.fn(),error:vi.fn()}}))
beforeEach(()=>{api.get.mockReset().mockResolvedValue({interfaces:["ens18"]});api.set.mockReset().mockImplementation((_id,interfaces)=>Promise.resolve({interfaces}))})
const inventory={available:true,interfaces:["ens18","wg0"].map(name=>({name,kind:"virtual",state:"up",default_monitored:true,monitored:true}))}
it("loads saved multi selection, preserves dirty draft on inventory refresh and saves only display scope",async()=>{
 const r=render(<HomeNetworkPicker sid={19} inventory={inventory}/>)
 await waitFor(()=>expect(screen.getByLabelText("首页统计 ens18").getAttribute("aria-checked")).toBe("true"))
 fireEvent.click(screen.getByText(/首页显示网卡/))
 fireEvent.click(screen.getByLabelText("首页统计 wg0"))
 r.rerender(<HomeNetworkPicker sid={19} inventory={{...inventory,interfaces:inventory.interfaces.slice(0,1)}}/>)
 expect(screen.getByLabelText("首页统计 wg0").getAttribute("aria-checked")).toBe("true")
 fireEvent.click(screen.getByRole("button",{name:"保存首页设置"}))
 await waitFor(()=>expect(api.set).toHaveBeenCalledWith(19,["ens18","wg0"]))
 fireEvent.click(screen.getByRole("button",{name:"全部"}))
 fireEvent.click(screen.getByRole("button",{name:"保存首页设置"}))
 await waitFor(()=>expect(api.set).toHaveBeenLastCalledWith(19,[]))
})
it("does not turn a read failure into an editable default",async()=>{
 api.get.mockRejectedValueOnce(new Error("offline"));render(<HomeNetworkPicker sid={19}/>)
 await waitFor(()=>expect(screen.getByText(/暂时无法读取首页设置/)).not.toBeNull())
 expect(api.set).not.toHaveBeenCalled();expect(screen.queryByRole("button",{name:"保存首页设置"})).toBeNull()
})

it("checks the monitored subset for 全部 without changing the saved selection", async () => {
    api.get.mockResolvedValueOnce({ interfaces: [] })
    const wan = { ...inventory.interfaces[0], egress_ipv4: true }
    const bridge = { ...inventory.interfaces[1], name: "br0", kind: "bridge", forward_to: [wan.name] }
    const view = render(
        <HomeNetworkPicker sid={19} inventory={{ available: true, interfaces: [wan, bridge] }} />,
    )
    fireEvent.click(screen.getByText(/首页显示网卡/))
    await screen.findByText("首页合计可能包含重复流量")
    expect(screen.getByText("虚拟网卡")).toBeTruthy()
    expect(screen.getByText("网桥")).toBeTruthy()
    expect(screen.getByText("公网出口 · IPv4")).toBeTruthy()
    view.rerender(
        <HomeNetworkPicker
            sid={19}
            inventory={{ available: true, interfaces: [wan, { ...bridge, monitored: false }] }}
        />,
    )
    expect(screen.queryByText(/重复流量/)).toBeNull()
    expect(api.set).not.toHaveBeenCalled()
})

it("uses reported types, with a separate fallback for missing and unrecognised interfaces", async () => {
    api.get.mockResolvedValueOnce({ interfaces: ["missing"] })
    const lo = { ...inventory.interfaces[0], name: "lo", kind: "loopback", monitored: false }
    const unknown = { ...inventory.interfaces[1], kind: "constructor" }
    render(<HomeNetworkPicker sid={19} inventory={{ available: true, interfaces: [lo, unknown] }} />)
    await screen.findByText("暂未检测到")
    expect(screen.getByText("回环接口")).toBeTruthy()
    expect(screen.getByText("类型未知")).toBeTruthy()
    expect(screen.getByLabelText("首页统计 lo").hasAttribute("disabled")).toBe(true)
    expect(api.set).not.toHaveBeenCalled()
})
