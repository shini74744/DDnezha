import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { defaults } from "@appearance/site/config";
import { AppearanceProvider } from "@appearance/site/context";
import { NativeSpeed } from "@appearance/site/widgets";

describe("overview speed alignment", () => {
  it.each([true, false])("shares icon/value layout with beautification %s", enabled => {
    const config = defaults();
    config.enabled = enabled;
    const view = render(<AppearanceProvider raw={JSON.stringify(config)}>
      {(["up", "down"] as const).map(direction => <NativeSpeed key={direction} overview direction={direction} bytes={1048576} icon={<svg />} />)}
    </AppearanceProvider>);
    const rates = view.container.querySelectorAll(".nz-network-speed");
    expect(rates).toHaveLength(2);
    for (const rate of rates) {
      expect(rate.querySelector("svg")).not.toBeNull();
      expect(rate.querySelector(".nz-rate-value")).toHaveTextContent(enabled ? "8.00Mbps" : "1.00 MiB/s");
    }
    expect(view.container.querySelectorAll("[data-native-speed]")).toHaveLength(enabled ? 2 : 0);
  });
});

it("schedules a fresh measurement for digits with equal widths without reading layout on commit", () => {
  const observe = vi.fn(), unobserve = vi.fn(), disconnect = vi.fn();
  const OriginalObserver = window.ResizeObserver;
  window.ResizeObserver = class { observe = observe; unobserve = unobserve; disconnect = disconnect; };
  vi.stubGlobal("CanvasRenderingContext2D", class {});
  const config = JSON.stringify(defaults());
  const speed = (bytes: number) => <AppearanceProvider raw={config}>
    <NativeSpeed direction="up" overview icon={<svg />} bytes={bytes} />
  </AppearanceProvider>;
  try {
    const view = render(speed(1048576));
    const value = view.container.querySelector(".nz-rate-value")!;
    const read = vi.spyOn(value, "getBoundingClientRect");
    observe.mockClear();
    unobserve.mockClear();
    view.rerender(speed(1179648));
    expect(read).not.toHaveBeenCalled();
    expect(unobserve).toHaveBeenCalledWith(value);
    expect(observe).toHaveBeenCalledWith(value);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  } finally {
    window.ResizeObserver = OriginalObserver;
    vi.unstubAllGlobals();
  }
});
