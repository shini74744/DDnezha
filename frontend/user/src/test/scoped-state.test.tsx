import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useScopedState } from "@/hooks/use-scoped-state";

it("keeps edits on live updates and rejects late writes after switching back", () => {
	const { result, rerender } = renderHook(
		({ server, initial }) => useScopedState(server, initial),
		{ initialProps: { server: 1, initial: 10 } },
	);
	const first = result.current[1];
	act(() => first((value) => value + 1));
	rerender({ server: 1, initial: 12 });
	expect(result.current[0]).toBe(11);
	expect(result.current[1]).toBe(first);
	rerender({ server: 2, initial: 20 });
	act(() => first(42));
	expect(result.current[0]).toBe(20);
	rerender({ server: 1, initial: 30 });
	act(() => first(43));
	expect(result.current[0]).toBe(30);
	act(() => result.current[1](31));
	expect(result.current[0]).toBe(31);
});
