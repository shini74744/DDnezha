import { useEffect, useRef, type ReactNode } from "react";
import { observeBadgeText, refreshBadgeText } from "@/lib/badge-ink-alignment";
import "./plan-badge.css";

// The icon and the visible glyphs each use the badge, not each other, as their centre.
export default function PlanBadgeContents({
	icon,
	children,
}: {
	icon?: ReactNode;
	children?: string;
}) {
	const textRef = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (textRef.current) return observeBadgeText(textRef.current);
	}, []);
	useEffect(() => {
		if (textRef.current) refreshBadgeText(textRef.current);
	});
	return (
		<>
			{icon && (
				<span
					data-plan-badge-icon
					className="plan-badge-icon"
					aria-hidden="true"
				>
					{icon}
				</span>
			)}
			<span ref={textRef} data-plan-badge-text className="plan-badge-text">
				{children}
				<canvas data-badge-paint aria-hidden="true" tabIndex={-1} />
			</span>
		</>
	);
}
