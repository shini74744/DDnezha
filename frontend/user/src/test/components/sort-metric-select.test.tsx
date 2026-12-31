import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import SortMetricSelect from "@/components/SortMetricSelect";
import { SORT_MENU_TYPES } from "@/context/sort-context";
import { SortProvider } from "@/context/sort-provider";
import { useSort } from "@/hooks/use-sort";

function State() {
	const { sortType, sortOrder, setSortOrder } = useSort();
	return <><output data-testid="sort-state">{sortType}:{sortOrder}</output><button onClick={() => setSortOrder("asc")}>ascending</button></>;
}
function setup() {
	const user = userEvent.setup();
	render(<SortProvider><SortMetricSelect /><State /><button>outside</button></SortProvider>);
	return { user, trigger: screen.getByRole("button", { name: "Sort metric" }) };
}
describe("non-modal sorting menu", () => {
	it("keeps document scrolling and pointer events unchanged and supports repeated toggling", async () => {
		const { user, trigger } = setup();
		const initialStyle = document.body.style.cssText;
		for (let i = 0; i < 3; i++) {
			await user.click(trigger);
			expect(screen.getAllByRole("menuitemradio")).toHaveLength(SORT_MENU_TYPES.length);
			expect(document.body).not.toHaveAttribute("data-scroll-locked");
			expect(document.body.style.cssText).toBe(initialStyle);
			await user.keyboard("{Escape}");
			await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
			expect(trigger).toHaveFocus();
		}
		await user.click(trigger);
		await user.click(trigger);
		await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
	});
	it("does not chase mouse movement with focus and resumes keyboard navigation at the hovered row", async () => {
		const { user, trigger } = setup();
		await user.click(trigger);
		const items = screen.getAllByRole("menuitemradio");
		for (const item of items) {
			await user.hover(item);
			expect(item).not.toHaveFocus();
		}
		expect(items[0]).toHaveAttribute("aria-checked", "true");
		await user.hover(items[4]);
		await user.keyboard("{ArrowDown}");
		expect(items[5]).toHaveFocus();
		await user.keyboard("{ArrowUp}");
		expect(items[4]).toHaveFocus();
		await user.hover(items[1]);
		await user.keyboard("{Enter}");
		await waitFor(() => expect(trigger).toHaveFocus());
		expect(screen.getByTestId("sort-state")).toHaveTextContent("name:desc");
	});
	it("flips when needed, stays stable near the midpoint and stays open off screen", async () => {
		const portal = document.createElement("div");
		portal.id = "sort-menu-portal";
		document.body.appendChild(portal);
		const { user, trigger } = setup();
		const rect = vi.spyOn(trigger, "getBoundingClientRect");
		const center = window.innerHeight / 2;
		const scroll = (top: number) => {
			vi.stubGlobal("scrollY", center - top + 100);
			rect.mockReturnValue(new DOMRect(190, top - 16, 80, 32));
			fireEvent.scroll(window);
		};
		try {
			scroll(center - 80);
			await user.click(trigger);
			const menu = screen.getByRole("menu");
			for (const [offset, side] of [
				[-80, "bottom"], [4, "bottom"], [80, "top"],
				[-4, "top"], [-80, "bottom"], [-2000, "bottom"],
			] as const) {
				scroll(center + offset);
				fireEvent.scroll(menu);
				await waitFor(() => expect(menu).toHaveAttribute("data-side", side));
				expect(screen.getByRole("menu")).toBe(menu);
				// The anchor remains in document space even thousands of pixels off screen.
				expect(portal.style.getPropertyValue("--sort-below")).toBe(`${center + 124}px`);
				expect(portal.style.getPropertyValue("--sort-end")).toBe("270px");
			}
			const focus = vi.spyOn(trigger, "focus");
			await user.keyboard("{Escape}");
			await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
			expect(focus).toHaveBeenCalledWith({ preventScroll: true });
			focus.mockRestore();
		} finally {
			rect.mockRestore();
			vi.unstubAllGlobals();
			portal.remove();
		}
	});
	it.each(["pointer", "keyboard"])("restores focus after %s selection without moving the page", async (input) => {
		const { user, trigger } = setup();
		await user.click(trigger);
		const focus = vi.spyOn(trigger, "focus");
		const cpu = screen.getByRole("menuitemradio", { name: "sort.types.cpu" });
		if (input === "pointer") await user.click(cpu);
		else {
			act(() => cpu.focus());
			await user.keyboard("{Enter}");
		}
		await waitFor(() => expect(trigger).toHaveFocus());
		expect(focus).toHaveBeenCalledWith({ preventScroll: true });
		expect(screen.getByTestId("sort-state")).toHaveTextContent("cpu:desc");
		focus.mockRestore();
	});
	it("preserves all metric choices and descending reset for default sorting", async () => {
		const { user, trigger } = setup();
		await user.click(screen.getByText("ascending"));
		await user.click(trigger);
		await user.click(screen.getByRole("menuitemradio", { name: "sort.types.cpu" }));
		expect(screen.getByTestId("sort-state")).toHaveTextContent("cpu:asc");
		expect(trigger).toHaveTextContent("sort.types.cpu");
		await user.click(trigger);
		expect(screen.getByRole("menuitemradio", { name: "sort.types.cpu" })).toHaveAttribute("aria-checked", "true");
		await user.click(screen.getByRole("menuitemradio", { name: "sort.types.default" }));
		expect(screen.getByTestId("sort-state")).toHaveTextContent("default:desc");
		await user.click(screen.getByText("ascending"));
		await user.click(trigger);
		await user.click(screen.getByRole("menuitemradio", { name: "sort.types.default" }));
		expect(screen.getByTestId("sort-state")).toHaveTextContent("default:asc");
	});
	it("dismisses with outside interaction without swallowing the outside click", async () => {
		const { user, trigger } = setup();
		await user.click(trigger);
		await user.click(screen.getByText("ascending"));
		await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
		expect(screen.getByTestId("sort-state")).toHaveTextContent("default:asc");
	});
});
