import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useServerGridSizing } from "@/hooks/use-server-grid-sizing";

afterEach(cleanup);

function Grid({ ranks }: { ranks?: number[] }) {
	const ref = useServerGridSizing(!!ranks, false, ranks);
	return (
		<section ref={ref}>
			<div data-server-card="">A</div>
			<div data-server-card="">B</div>
			<div data-server-card="">C</div>
		</section>
	);
}

it("updates only visual positions and clears stale ranks when the grid switches back to DOM order", () => {
	const view = render(<Grid ranks={[0, 1, 2]} />);
	const grid = view.container.querySelector("section")!;
	const cards = Array.from(grid.querySelectorAll<HTMLElement>("[data-server-card]"));
	const changes = new MutationObserver(() => {});
	changes.observe(grid, { childList: true });
	try {
		view.rerender(<Grid ranks={[2, 0, 1]} />);
		expect(cards.map((card) => card.style.order)).toEqual(["2", "0", "1"]);
		expect(changes.takeRecords()).toHaveLength(0);
		view.rerender(<Grid />);
		expect(cards.map((card) => card.style.order)).toEqual(["", "", ""]);
		expect(grid.firstElementChild).toBe(cards[0]);
	} finally {
		changes.disconnect();
	}
});
