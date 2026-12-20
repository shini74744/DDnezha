// A direct atlas visit can start the configured wallpaper before the application bundle.
// Keep the original element for random media endpoints and no-store responses.
export interface EntryWallpaper {
	key: string;
	index: number;
	skipped?: number;
	deadline?: number;
	stop?: () => void;
	element: HTMLImageElement | HTMLVideoElement;
}
declare global {
	interface Window { atlasEntryWallpaper?: EntryWallpaper }
}
export function entryWallpaper(key: string) {
	const entry = window.atlasEntryWallpaper;
	return entry?.key === key ? entry : undefined;
}
