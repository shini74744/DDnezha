import { useCallback, useState, type SetStateAction } from "react";

// Switching servers or viewers must not paint the previous selection.
// Each visit has its own key so even A → B → A rejects callbacks from the first A.
export function useScopedState<T>(scope: string | number, initial: T) {
	const [state, setState] = useState(() => ({ key: { scope }, value: initial }));
	const { key } = state;
	const setValue = useCallback((update: SetStateAction<T>) => {
		setState((previous) => {
			if (previous.key !== key) return previous;
			const value = typeof update === "function"
				? (update as (v: T) => T)(previous.value)
				: update;
			return Object.is(value, previous.value) ? previous : { key, value };
		});
	}, [key]);
	if (!Object.is(key.scope, scope)) setState({ key: { scope }, value: initial });
	return [Object.is(key.scope, scope) ? state.value : initial, setValue] as const;
}
