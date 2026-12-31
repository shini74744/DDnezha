import { ArrowLeftRight, ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NEXT_DISK_SORT, SORT_MENU_TYPES } from "@/context/sort-context";
import { useSort } from "@/hooks/use-sort";

function SortScrollHint() {
	const endRef = useRef<HTMLDivElement>(null);
	const [moreBelow, setMoreBelow] = useState(false);

	useEffect(() => {
		const end = endRef.current;
		if (!end?.parentElement || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(([entry]) => setMoreBelow(!entry.isIntersecting), {
			root: end.parentElement,
		});
		observer.observe(end);
		return () => observer.disconnect();
	}, []);

	return <>
		<div ref={endRef} aria-hidden="true" className="pointer-events-none h-0" />
		{moreBelow && <div aria-hidden="true" className="pointer-events-none sticky bottom-0 z-10 h-0">
			<ChevronDown data-sort-scroll-hint className="absolute inset-x-0 bottom-0 mx-auto size-[18px] text-blue-600 opacity-75 dark:text-blue-400" />
		</div>}
	</>;
}

export default function SortMetricSelect() {
	const { t } = useTranslation();
	const { sortType, setSortType, setSortOrder } = useSort();
	const triggerRef = useRef<HTMLButtonElement>(null);
	const pointerSelection = useRef(false);
	const mouseItem = useRef<HTMLDivElement | null>(null);
	const restoreWithoutScroll = useRef(false);
	const [open, setOpen] = useState(false);
	const [side, setSide] = useState<"top" | "bottom">("bottom");

	useLayoutEffect(() => {
		const trigger = triggerRef.current;
		if (!open || !trigger) return;
		const portal = document.getElementById("sort-menu-portal");
		const viewport = window.visualViewport;
		let middle = 0;
		let current: "top" | "bottom" | undefined;

		// The menu shares the button’s document position. Only change sides
		// after the button has cleared the midpoint, not on every scroll tick.
		const chooseSide = () => {
			const height = viewport?.height ?? window.innerHeight;
			const distance = middle - window.scrollY - (viewport?.offsetTop ?? 0) - height / 2;
			if (current && Math.abs(distance) < Math.min(28, height / 10)) return;
			const next = distance > 0 ? "top" : "bottom";
			if (current === next) return;
			current = next;
			setSide(next);
		};
		const measure = () => {
			const rect = trigger.getBoundingClientRect();
			const y = window.scrollY;
			middle = y + (rect.top + rect.bottom) / 2;
			portal?.style.setProperty("--sort-end", `${rect.right}px`);
			portal?.style.setProperty("--sort-above", `${y + rect.top - 8}px`);
			portal?.style.setProperty("--sort-below", `${y + rect.bottom + 8}px`);
			chooseSide();
		};
		measure();
		const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		resize?.observe(trigger);
		resize?.observe(document.body);
		window.addEventListener("scroll", chooseSide, { passive: true });
		window.addEventListener("resize", measure);
		viewport?.addEventListener("resize", measure);
		return () => {
			resize?.disconnect();
			window.removeEventListener("scroll", chooseSide);
			window.removeEventListener("resize", measure);
			viewport?.removeEventListener("resize", measure);
		};
	}, [open]);

	const diskMode = sortType === "disk read" || sortType === "disk write" ? sortType : "disk";
	const selectedItem = sortType === diskMode ? "disk" : sortType;
	return (
		// Sorting is a toolbar action, not a modal: keep page scrolling and its gutter intact.
		<DropdownMenu modal={false} open={open} onOpenChange={(nextOpen) => {
			mouseItem.current = null;
			setOpen(nextOpen);
			if (!nextOpen) return;
			restoreWithoutScroll.current = false;
		}}>
			<DropdownMenuTrigger asChild>
				<button
					ref={triggerRef}
					type="button"
					data-sort-trigger
					data-sort-active={sortType !== "default" || undefined}
					onBlur={(event) => { delete event.currentTarget.dataset.pointerFocus; }}
					onKeyDown={() => {
						pointerSelection.current = false;
						if (triggerRef.current) delete triggerRef.current.dataset.pointerFocus;
					}}
					onPointerDown={() => { pointerSelection.current = true; }}
					aria-label="Sort metric"
					className="flex h-full w-auto min-w-0 items-center justify-between gap-1 rounded-r-full rounded-l-none border-0 bg-transparent py-0 pl-1.5 pr-3 text-sm text-inherit shadow-none data-[sort-active]:ring-2 data-[sort-active]:ring-blue-400/60 data-[sort-active]:ring-offset-0 outline-none -outline-offset-2 outline-current [&:focus-visible:not([data-pointer-focus])]:outline-2"
				>
					<span className="line-clamp-1">{t(`sort.types.${sortType.replace(/ /g, "_")}`)}</span>
					<ChevronDown className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				container={document.getElementById("sort-menu-portal")}
				onEscapeKeyDown={() => { restoreWithoutScroll.current = true; }}
				onCloseAutoFocus={(event) => {
					if (!restoreWithoutScroll.current) return;
					restoreWithoutScroll.current = false;
					// The user may have scrolled during the menu's exit animation.
					// Restoring focus must not pull the toolbar back into view.
					event.preventDefault();
					const focused = document.activeElement;
					if (!focused || focused === document.body || focused.closest(".server-sort-menu")) {
						triggerRef.current?.focus({ preventScroll: true });
					}
				}}
				align="end"
				side={side}
				avoidCollisions={false}
				sideOffset={8}
				collisionPadding={12}
				onPointerDownCapture={() => { pointerSelection.current = true; }}
				onKeyDownCapture={(event) => {
					pointerSelection.current = false;
					const item = mouseItem.current;
					if (!item || event.altKey || event.ctrlKey || event.metaKey) return;
					// Resume keyboard navigation from the hovered row on the first key only.
					const { key } = event;
					if (key === "Enter" || key === " " || key === "ArrowDown" || key === "ArrowUp") {
						event.preventDefault();
						mouseItem.current = null;
						if (key === "Enter" || key === " ") {
							item.click();
						} else {
							const next = key === "ArrowDown" ? item.nextElementSibling : item.previousElementSibling;
							(next instanceof HTMLElement ? next : item).focus();
						}
					} else if (key === "Home" || key === "End" || key.length === 1) {
						mouseItem.current = null;
					}
				}}
				onInteractOutside={(event) => {
					// Avoid a second dismissal when focus returns to a rapidly toggled trigger.
					if (triggerRef.current?.contains(event.target as Node)) event.preventDefault();
				}}
				className="server-sort-menu scrollbar-hidden z-[1001] max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-20 max-w-[calc(100vw-24px)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border-stone-200/80 bg-white/95 p-1 text-stone-800 shadow-xl backdrop-blur-xl dark:border-white/15 dark:bg-stone-900/95 dark:text-stone-100"
			>
				<DropdownMenuRadioGroup value={selectedItem}>
					{SORT_MENU_TYPES.map((type) => (
						<DropdownMenuRadioItem
							key={type}
							value={type}
							onPointerMove={(event) => {
								if (event.pointerType !== "mouse") return;
								// CSS handles hover. Avoid roving focus and re-rendering every row on mousemove.
								event.preventDefault();
								if (mouseItem.current === event.currentTarget) return;
								mouseItem.current = event.currentTarget;
								const group = event.currentTarget.parentElement;
								if (group?.contains(document.activeElement)) {
									group.closest<HTMLElement>('[role="menu"]')?.focus({ preventScroll: true });
								}
							}}
							onPointerLeave={(event) => {
								if (event.pointerType !== "mouse") return;
								event.preventDefault();
								if (mouseItem.current === event.currentTarget) mouseItem.current = null;
							}}
							onSelect={() => {
								restoreWithoutScroll.current = true;
								if (pointerSelection.current && triggerRef.current) triggerRef.current.dataset.pointerFocus = "";
								if (type === "disk" && selectedItem === "disk") {
									setSortType(NEXT_DISK_SORT[diskMode]);
								} else if (type !== sortType) {
									setSortType(type);
									if (type === "default") setSortOrder("desc");
								}
							}}
							className="my-0.5 min-h-8 cursor-pointer rounded-md py-1 px-2 font-medium [&>span.absolute]:hidden transition-none focus:bg-blue-50 focus:text-blue-700 data-[state=checked]:bg-blue-50 data-[state=checked]:text-blue-700 dark:focus:bg-white/10 dark:focus:text-white dark:data-[state=checked]:bg-blue-400/15 dark:data-[state=checked]:text-blue-200 [@media(pointer:coarse)]:min-h-11"
						>
							{t(`sort.types.${(type === "disk" ? diskMode : type).replace(/ /g, "_")}`)}
							{type === "disk" && <ArrowLeftRight aria-hidden="true" className="size-3 shrink-0 opacity-60" />}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
				<SortScrollHint />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
