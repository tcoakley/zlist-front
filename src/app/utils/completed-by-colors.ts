// Fixed, hand-picked palette for disambiguating collaborators who share the same initials —
// deliberately avoids green ($primary) and red ($danger) since those already carry meaning
// elsewhere in the UI (checkmarks, delete/error states).
const PALETTE = [
	'#4C9AFF', // blue
	'#B47CFF', // purple
	'#FF6B9D', // pink
	'#FFB020', // amber
	'#2DD4BF', // teal
	'#FF8A3D', // orange
	'#22D3EE', // cyan
	'#E8D44D', // yellow
];

interface CompletedByLike {
	completedByInitials?: string;
	completedByName?: string;
}

// Only assigns a color when two or more distinct people share the same initials within the
// given item set — a lone "JD" stays neutral, no color noise for the common case. Keyed by
// completedByName (unique per person — the server includes email in that string) rather than
// initials, so each person keeps one consistent color throughout the run/history view even as
// more items complete over time.
export function getCompletedByColorMap(items: CompletedByLike[]): Map<string, string> {
	const namesByInitials = new Map<string, Set<string>>();
	for (const item of items) {
		if (!item.completedByInitials || !item.completedByName) continue;
		const names = namesByInitials.get(item.completedByInitials) ?? new Set<string>();
		names.add(item.completedByName);
		namesByInitials.set(item.completedByInitials, names);
	}

	const colorByName = new Map<string, string>();
	for (const names of namesByInitials.values()) {
		if (names.size < 2) continue;
		[...names].sort().forEach((name, i) => colorByName.set(name, PALETTE[i % PALETTE.length]));
	}
	return colorByName;
}
