// The framework owns the host. This pool owns only its transient children.
// Both sites keep their own styles, spawn rules and maximum visible count.
export function createParticlePool<Kind extends string>(
	host: HTMLElement,
	limit: number,
	initialize?: (node: HTMLSpanElement, kind: Kind) => void,
) {
	const free = new Map<string, HTMLSpanElement[]>();
	const active = new Map<HTMLSpanElement, number>();
	const pending = new Map<HTMLSpanElement, number>();
	let pooled = 0,
		frame = 0,
		timer = 0,
		nextExpiry = Infinity;

	function recycle(node: HTMLSpanElement) {
		node.remove();
		const bucket = free.get(node.className);
		if (bucket && pooled < limit) {
			bucket.push(node);
			pooled++;
		}
	}

	function finish(event: AnimationEvent) {
		const node = event.target;
		if (!(node instanceof HTMLSpanElement) || !active.delete(node)) return;
		recycle(node);
		if (!active.size) {
			window.clearTimeout(timer);
			nextExpiry = Infinity;
		}
	}

	// A single fallback covers cancelled CSS animations and hidden tabs.
	// Normal animationend events disarm it when the last particle finishes.
	function schedule(deadline: number) {
		if (deadline >= nextExpiry) return;
		window.clearTimeout(timer);
		nextExpiry = deadline;
		timer = window.setTimeout(expire, Math.max(0, deadline - Date.now()));
	}

	function expire() {
		nextExpiry = Infinity;
		const now = Date.now();
		let next = Infinity;
		for (const [node, deadline] of active) {
			if (deadline <= now) {
				active.delete(node);
				recycle(node);
			} else next = Math.min(next, deadline);
		}
		schedule(next);
	}

	function evictOldest(list: Map<HTMLSpanElement, number>) {
		const oldest = list.keys().next().value;
		if (oldest) {
			list.delete(oldest);
			recycle(oldest);
		}
	}

	function flush() {
		frame = 0;
		while (active.size + pending.size > limit) evictOldest(active);
		const batch = document.createDocumentFragment();
		let next = Infinity;
		for (const [node, deadline] of pending) {
			active.set(node, deadline);
			next = Math.min(next, deadline);
			batch.appendChild(node);
		}
		pending.clear();
		host.appendChild(batch);
		schedule(next);
	}

	function add(kind: Kind, x: number, y: number, expires: number) {
		if (pending.size === limit) evictOldest(pending);
		let bucket = free.get(kind);
		if (!bucket) {
			bucket = [];
			free.set(kind, bucket);
		}
		let node = bucket.pop();
		if (node) pooled--;
		else {
			node = document.createElement("span");
			node.className = kind;
			initialize?.(node, kind);
		}
		node.style.left = `${x}px`;
		node.style.top = `${y}px`;
		pending.set(node, expires);
		if (!frame) frame = requestAnimationFrame(flush);
		return node;
	}

	host.addEventListener("animationend", finish);
	function dispose() {
		host.removeEventListener("animationend", finish);
		cancelAnimationFrame(frame);
		window.clearTimeout(timer);
		host.replaceChildren();
	}
	return { add, dispose };
}
