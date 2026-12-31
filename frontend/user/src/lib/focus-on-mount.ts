// Only used for fields revealed by an explicit edit action. A stable ref
// gives them focus once, without re-focusing on every keystroke.
export function focusOnMount(element: HTMLElement | null) {
 element?.focus({ preventScroll: true });
}
