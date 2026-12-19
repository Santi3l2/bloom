import { useEffect, useState } from "react";

// Synced lyrics for the current track, from LRCLIB (free, no key). Only the
// current track's lines are kept, and the line index only changes state when
// the line changes, so this costs almost nothing while music plays.

export interface LyricLine {
	t: number; // ms from track start
	text: string;
}

const TAG = /\[(\d+):(\d+(?:\.\d+)?)\]/g;

export function parseLrc(lrc: string): LyricLine[] {
	const out: LyricLine[] = [];
	for (const raw of lrc.split("\n")) {
		const tags = [...raw.matchAll(TAG)];
		if (tags.length === 0) continue;
		const last = tags[tags.length - 1];
		const text = raw.slice((last.index ?? 0) + last[0].length).trim() || "♪";
		for (const m of tags) out.push({ t: Number(m[1]) * 60_000 + Number(m[2]) * 1000, text });
	}
	return out.sort((a, b) => a.t - b.t);
}

/** Index of the last line that starts at or before `ms`, or -1 before the first line. */
export function lineAt(lines: LyricLine[], ms: number): number {
	let lo = 0;
	let hi = lines.length - 1;
	let found = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (lines[mid].t <= ms) {
			found = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return found;
}

interface LrcLibHit {
	duration?: number;
	syncedLyrics?: string | null;
}

async function findLyrics(artist: string, title: string, durationMs: number): Promise<LyricLine[] | null> {
	try {
		const q = `artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`;
		const res = await fetch(`https://lrclib.net/api/search?${q}`);
		if (!res.ok) return null;
		const hits = ((await res.json()) as LrcLibHit[]).filter((h) => h.syncedLyrics);
		if (hits.length === 0) return [];
		// Same song can have several uploads; take the one whose length matches.
		const target = durationMs / 1000;
		hits.sort((a, b) => Math.abs((a.duration ?? 0) - target) - Math.abs((b.duration ?? 0) - target));
		return parseLrc(hits[0].syncedLyrics ?? "");
	} catch {
		return null;
	}
}

interface MediaLike {
	title: string;
	artist: string;
	is_playing: boolean;
	position_ms?: number;
	duration_ms?: number;
	position_updated_at?: number;
}

/** The lyric line playing right now, or null (no lyrics, paused, or before the first line). */
export function useLyrics(media: MediaLike, enabled: boolean): string | null {
	const [lines, setLines] = useState<LyricLine[]>([]);
	// shortcut: temporary diagnostic, shows where lyrics stop (… loading, × request failed, ∅ none found, · before first line); remove once lyrics work
	const [status, setStatus] = useState("…");
	const [index, setIndex] = useState(-1);
	const { title, artist, is_playing, position_ms, duration_ms, position_updated_at } = media;

	useEffect(() => {
		setLines([]);
		setIndex(-1);
		setStatus("…");
		if (!enabled || !title) return;
		let cancelled = false;
		findLyrics(artist, title, duration_ms ?? 0).then((found) => {
			if (cancelled) return;
			setLines(found ?? []);
			setStatus(found === null ? "×" : found.length === 0 ? "∅" : "·");
		});
		return () => {
			cancelled = true;
		};
		// duration only breaks ties between uploads; a new track always changes title or artist
	}, [enabled, artist, title]);

	useEffect(() => {
		if (lines.length === 0 || !is_playing) return;
		const start = position_ms ?? 0;
		const at = position_updated_at || Date.now();
		// Show each line ~0.3 s early so it lands with the vocal.
		const tick = () => setIndex(lineAt(lines, start + Date.now() - at + 300));
		tick();
		const id = setInterval(tick, 250);
		return () => clearInterval(id);
	}, [lines, is_playing, position_ms, position_updated_at]);

	return index >= 0 ? lines[index].text : `♪${status}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** Rendered width of a line in the notch's `.time` font (13px, weight 500, 0.3px tracking). */
export function lyricTextWidth(text: string): number {
	measureCtx ??= document.createElement("canvas").getContext("2d");
	if (!measureCtx) return text.length * 7;
	measureCtx.font = '500 13px Inter, -apple-system, "Segoe UI", sans-serif';
	return Math.ceil(measureCtx.measureText(text).width + text.length * 0.3);
}
