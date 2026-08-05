import { Component, OnInit, AfterViewInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ListStore } from '../../stores/list/list.store';
import { TitleService } from '../../services/title.service';
import { SnackbarService } from '../../services/snackbar.service';
import { AllListsRunSummary } from '../../../models/list.model';

interface CalendarDayCell {
	date: string;
	day: number;
	count: number;
	level: 0 | 1 | 2 | 3;
}

interface CalendarMonth {
	key: string;
	label: string;
	year: number;
	month: number;
	cells: (CalendarDayCell | null)[];
}

interface HistoryDayGroup {
	key: string;
	label: string;
	runs: AllListsRunSummary[];
}

const HISTORY_DAYS = 365;

@Component({
	selector: 'app-all-history',
	standalone: true,
	imports: [RouterLink],
	templateUrl: './all-history.component.html',
	styleUrls: ['./all-history.component.scss'],
})
export class AllHistoryComponent implements OnInit, AfterViewInit {
	private listStore = inject(ListStore);
	private titleService = inject(TitleService);
	private snackbarService = inject(SnackbarService);

	readonly weekdayLabels = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

	loading = true;
	viewReady = false;
	calendarMonths: CalendarMonth[] = [];
	highlightedDay: string | null = null;
	private history: AllListsRunSummary[] = [];

	// Index into calendarMonths (most-recent-first) of the month currently on screen — 0 is the
	// current month, higher indices are further in the past.
	currentIndex = 0;

	get currentMonth(): CalendarMonth | null {
		return this.calendarMonths[this.currentIndex] ?? null;
	}

	get canGoOlder(): boolean {
		return this.currentIndex < this.calendarMonths.length - 1;
	}

	get canGoNewer(): boolean {
		return this.currentIndex > 0;
	}

	get hasActivity(): boolean {
		return this.history.length > 0;
	}

	// The feed only shows the currently-displayed month's runs, recomputed as you page through
	// the calendar rather than showing the whole fetched year at once.
	get visibleDayGroups(): HistoryDayGroup[] {
		const current = this.currentMonth;
		if (!current) return [];
		const monthRuns = this.history.filter(run => {
			const d = new Date(run.createdAt);
			return d.getFullYear() === current.year && d.getMonth() === current.month;
		});
		return this.buildDayGroups(monthRuns);
	}

	ngAfterViewInit(): void {
		setTimeout(() => this.viewReady = true, 100);
	}

	async ngOnInit() {
		this.titleService.setTitle('Activity');
		const history = await this.listStore.loadAllRunHistory(HISTORY_DAYS);
		if (history !== null) {
			this.history = history;
			this.calendarMonths = this.buildCalendarMonths(history);
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
		this.loading = false;
	}

	private dateKey(d: Date): string {
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}

	private levelFor(count: number): 0 | 1 | 2 | 3 {
		if (count === 0) return 0;
		if (count === 1) return 1;
		if (count <= 3) return 2;
		return 3;
	}

	// Builds every month from today back to the edge of the fetched history window, most-recent
	// first — only one is displayed at a time (see currentIndex/currentMonth), navigated via
	// prevMonth/nextMonth/prevYear/nextYear, so a single 7-column grid always fits any screen
	// regardless of how much history exists.
	private buildCalendarMonths(history: AllListsRunSummary[]): CalendarMonth[] {
		const countByDate = new Map<string, number>();
		for (const run of history) {
			const key = this.dateKey(new Date(run.createdAt));
			countByDate.set(key, (countByDate.get(key) ?? 0) + 1);
		}

		const today = new Date();
		today.setHours(0, 0, 0, 0);
		const windowStart = new Date(today);
		windowStart.setDate(windowStart.getDate() - (HISTORY_DAYS - 1));

		const months: CalendarMonth[] = [];
		let year = today.getFullYear();
		let month = today.getMonth();
		const endYear = windowStart.getFullYear();
		const endMonth = windowStart.getMonth();

		while (year > endYear || (year === endYear && month >= endMonth)) {
			months.push(this.buildMonth(year, month, countByDate));
			month--;
			if (month < 0) {
				month = 11;
				year--;
			}
		}

		// Trim trailing (older) months with zero activity — back-navigation stops at the first
		// month that actually has runs, not the raw fetch window's edge.
		let lastContentIndex = 0;
		for (let i = 0; i < months.length; i++) {
			if (months[i].cells.some(c => c && c.count > 0)) lastContentIndex = i;
		}
		return months.slice(0, lastContentIndex + 1);
	}

	private buildMonth(year: number, month: number, countByDate: Map<string, number>): CalendarMonth {
		const firstOfMonth = new Date(year, month, 1);
		const daysInMonth = new Date(year, month + 1, 0).getDate();
		const label = firstOfMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

		const cells: (CalendarDayCell | null)[] = [];
		for (let i = 0; i < firstOfMonth.getDay(); i++) cells.push(null);
		for (let day = 1; day <= daysInMonth; day++) {
			const key = this.dateKey(new Date(year, month, day));
			const count = countByDate.get(key) ?? 0;
			cells.push({ date: key, day, count, level: this.levelFor(count) });
		}
		while (cells.length % 7 !== 0) cells.push(null);

		return { key: `${year}-${month}`, label, year, month, cells };
	}

	private dayLabel(date: Date): string {
		const today = new Date();
		today.setHours(0, 0, 0, 0);
		const yesterday = new Date(today);
		yesterday.setDate(yesterday.getDate() - 1);
		const d = new Date(date);
		d.setHours(0, 0, 0, 0);
		if (d.getTime() === today.getTime()) return 'Today';
		if (d.getTime() === yesterday.getTime()) return 'Yesterday';
		return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
	}

	// Backend already orders by CreatedAt DESC, so grouping preserves that order — no re-sort needed.
	private buildDayGroups(history: AllListsRunSummary[]): HistoryDayGroup[] {
		const groups: HistoryDayGroup[] = [];
		const byKey = new Map<string, HistoryDayGroup>();
		for (const run of history) {
			const date = new Date(run.createdAt);
			const key = this.dateKey(date);
			let group = byKey.get(key);
			if (!group) {
				group = { key, label: this.dayLabel(date), runs: [] };
				byKey.set(key, group);
				groups.push(group);
			}
			group.runs.push(run);
		}
		return groups;
	}

	prevMonth() {
		if (this.canGoOlder) this.currentIndex++;
	}

	nextMonth() {
		if (this.canGoNewer) this.currentIndex--;
	}

	prevYear() {
		this.currentIndex = Math.min(this.currentIndex + 12, this.calendarMonths.length - 1);
	}

	nextYear() {
		this.currentIndex = Math.max(this.currentIndex - 12, 0);
	}

	formatTime(dateStr: string): string {
		return new Date(dateStr).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	}

	jumpToDay(cell: CalendarDayCell) {
		if (cell.count === 0) return;
		const el = document.getElementById('day-' + cell.date);
		if (!el) return;
		el.scrollIntoView({ behavior: 'smooth', block: 'start' });
		this.highlightedDay = cell.date;
		setTimeout(() => {
			if (this.highlightedDay === cell.date) this.highlightedDay = null;
		}, 1500);
	}
}
