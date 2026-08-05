import { Component, OnInit, AfterViewInit, HostListener, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ListStore } from '../../stores/list/list.store';
import { UserStore } from '../../stores/user/user.store';
import { TitleService } from '../../services/title.service';
import { SnackbarService } from '../../services/snackbar.service';
import { RunHistorySummary, ListRunItem } from '../../../models/list.model';
import { getCompletedByColorMap } from '../../utils/completed-by-colors';

interface HistoryMonthGroup {
	key: string;
	label: string;
	runs: RunHistorySummary[];
	expanded: boolean;
}

interface ModalItem {
	id: number;
	itemName: string;
	itemDescription?: string;
	sortOrder: number;
	isComplete: boolean;
	isOneTime: boolean;
	completedByInitials?: string;
	completedByName?: string;
	parentId?: number;
	subtasks: ModalItem[];
}

@Component({
	selector: 'app-list-history',
	standalone: true,
	imports: [RouterLink],
	templateUrl: './list-history.component.html',
	styleUrls: ['./list-history.component.scss'],
})
export class ListHistoryComponent implements OnInit, AfterViewInit {
	private listStore = inject(ListStore);
	private userStore = inject(UserStore);
	private route = inject(ActivatedRoute);
	private router = inject(Router);
	private titleService = inject(TitleService);
	private snackbarService = inject(SnackbarService);

	listId = 0;
	listName = '';
	isOwner = false;
	history: RunHistorySummary[] = [];
	historyGroups: HistoryMonthGroup[] = [];
	loading = true;
	viewReady = false;
	confirmingDeleteRunId: number | null = null;

	modalRun: RunHistorySummary | null = null;
	modalItems: ModalItem[] = [];
	modalLoading = false;
	revealedItemId: number | null = null;

	ngAfterViewInit(): void {
		setTimeout(() => this.viewReady = true, 100);
	}

	async ngOnInit() {
		this.listId = Number(this.route.snapshot.paramMap.get('listId'));

		if (!this.listStore.lists().length) {
			await this.listStore.loadLists();
		}

		const list = this.listStore.lists().find(l => l.id === this.listId);
		if (!list) {
			this.router.navigate(['/lists']);
			return;
		}

		this.listName = list.listName;
		this.isOwner = list.isOwner ?? false;
		this.titleService.setTitle(`${list.listName} History`);

		this.loading = true;
		const history = await this.listStore.loadListRunHistory(this.listId);
		if (history !== null) {
			this.history = history.sort((a, b) => {
				const dateA = new Date(a.completedAt ?? a.createdAt).getTime();
				const dateB = new Date(b.completedAt ?? b.createdAt).getTime();
				return dateB - dateA;
			});
			this.historyGroups = this.buildMonthGroups(this.history);
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
		this.loading = false;
	}

	// Groups runs by month so a list with a long history doesn't render as one endless flat
	// list — only the most recent month starts expanded, since that's what anyone opening the
	// page actually wants to see first.
	private buildMonthGroups(history: RunHistorySummary[]): HistoryMonthGroup[] {
		const groups: HistoryMonthGroup[] = [];
		const byKey = new Map<string, HistoryMonthGroup>();
		for (const run of history) {
			const date = new Date(run.createdAt);
			const key = `${date.getFullYear()}-${date.getMonth()}`;
			let group = byKey.get(key);
			if (!group) {
				const label = date.toLocaleString(undefined, { month: 'long', year: 'numeric' });
				group = { key, label, runs: [], expanded: groups.length === 0 };
				byKey.set(key, group);
				groups.push(group);
			}
			group.runs.push(run);
		}
		return groups;
	}

	toggleGroup(group: HistoryMonthGroup) {
		group.expanded = !group.expanded;
	}

	formatDateTime(dateStr: string): string {
		return new Date(dateStr).toLocaleString(undefined, {
			month: 'short', day: 'numeric', year: 'numeric',
			hour: 'numeric', minute: '2-digit'
		});
	}

	get sortedModalItems(): ModalItem[] {
		const byOrder = (a: ModalItem, b: ModalItem) => a.sortOrder - b.sortOrder;
		if (this.userStore.user()?.sortCompletedToBottom ?? true) {
			const incomplete = this.modalItems.filter(i => !i.isComplete).sort(byOrder);
			const complete = this.modalItems.filter(i => i.isComplete).sort(byOrder);
			return [...incomplete, ...complete];
		}
		return [...this.modalItems].sort(byOrder);
	}

	private get allModalItemsFlat(): ModalItem[] {
		return this.modalItems.flatMap(i => [i, ...i.subtasks]);
	}

	get completedByColorMap(): Map<string, string> {
		return getCompletedByColorMap(this.allModalItemsFlat);
	}

	colorFor(item: ModalItem): string | null {
		return item.completedByName ? this.completedByColorMap.get(item.completedByName) ?? null : null;
	}

	sortedSubtasksFor(parent: ModalItem): ModalItem[] {
		const byOrder = (a: ModalItem, b: ModalItem) => a.sortOrder - b.sortOrder;
		if (this.userStore.user()?.sortCompletedToBottom ?? true) {
			const incomplete = parent.subtasks.filter(i => !i.isComplete).sort(byOrder);
			const complete = parent.subtasks.filter(i => i.isComplete).sort(byOrder);
			return [...incomplete, ...complete];
		}
		return [...parent.subtasks].sort(byOrder);
	}

	private toModalItem(i: ListRunItem): ModalItem {
		return {
			id: i.id,
			itemName: i.listItemName,
			itemDescription: i.listItemDescription,
			sortOrder: i.sortOrder,
			isComplete: !!i.completedAt,
			isOneTime: !i.listItemId,
			completedByInitials: i.completedByInitials,
			completedByName: i.completedByName,
			parentId: i.parentId,
			subtasks: [],
		};
	}

	private buildModalTree(items: ListRunItem[]): ModalItem[] {
		const byParent = new Map<number, ListRunItem[]>();
		const roots: ListRunItem[] = [];
		for (const i of items) {
			if (i.parentId) {
				const siblings = byParent.get(i.parentId);
				if (siblings) siblings.push(i);
				else byParent.set(i.parentId, [i]);
			} else {
				roots.push(i);
			}
		}
		return roots.map(r => {
			const root = this.toModalItem(r);
			root.subtasks = (byParent.get(r.id) ?? [])
				.sort((a, b) => a.sortOrder - b.sortOrder)
				.map(s => this.toModalItem(s));
			return root;
		});
	}

	toggleNameReveal(item: ModalItem, event: Event) {
		event.stopPropagation();
		this.revealedItemId = this.revealedItemId === item.id ? null : item.id;
	}

	@HostListener('document:click')
	closeNameReveal() {
		this.revealedItemId = null;
	}

	async openView(run: RunHistorySummary) {
		this.modalRun = run;
		this.modalLoading = true;
		this.revealedItemId = null;
		const fullRun = await this.listStore.loadListRun(this.listId, run.id);
		if (fullRun) {
			this.modalItems = this.buildModalTree(fullRun.items);
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
			this.modalRun = null;
		}
		this.modalLoading = false;
	}

	@HostListener('document:keydown.escape')
	closeModal() {
		this.modalRun = null;
		this.modalItems = [];
		this.revealedItemId = null;
	}

	startDeleteRun(run: RunHistorySummary, event: Event) {
		event.stopPropagation();
		this.confirmingDeleteRunId = run.id;
	}

	cancelDeleteRun(event: Event) {
		event.stopPropagation();
		this.confirmingDeleteRunId = null;
	}

	async deleteRun(run: RunHistorySummary, event: Event) {
		event.stopPropagation();
		this.confirmingDeleteRunId = null;
		const ok = await this.listStore.deleteListRun(run.id);
		if (ok) {
			this.history = this.history.filter(h => h.id !== run.id);
			for (const group of this.historyGroups) {
				group.runs = group.runs.filter(r => r.id !== run.id);
			}
			this.historyGroups = this.historyGroups.filter(g => g.runs.length > 0);
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
	}
}
