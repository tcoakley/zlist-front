import { Component, OnInit, OnDestroy, AfterViewInit, ViewChild, ElementRef, inject, HostListener } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AutofocusDirective } from '../../directives/autofocus.directive';
import { ListStore } from '../../stores/list/list.store';
import { UserStore } from '../../stores/user/user.store';
import { TitleService } from '../../services/title.service';
import { SnackbarService } from '../../services/snackbar.service';
import { RunHubService } from '../../services/run-hub.service';
import { ListRunItem } from '../../../models/list.model';
import { getCompletedByColorMap } from '../../utils/completed-by-colors';

interface RunItem {
	id: number;
	itemName: string;
	itemDescription?: string;
	sortOrder: number;
	isComplete: boolean;
	isExpanded: boolean;
	isToggling: boolean;
	isOneTime: boolean;
	completedByInitials?: string;
	completedByName?: string;
	parentId?: number;
	subtasks: RunItem[];
	displaySubtasks: RunItem[];
	confirmingSubtaskCascade: boolean;
}

@Component({
	selector: 'app-list-run',
	standalone: true,
	imports: [FormsModule, AutofocusDirective, RouterLink],
	templateUrl: './list-run.component.html',
	styleUrls: ['./list-run.component.scss'],
})
export class ListRunComponent implements OnInit, OnDestroy, AfterViewInit {
	protected listStore = inject(ListStore);
	private userStore = inject(UserStore);
	private route = inject(ActivatedRoute);
	private router = inject(Router);
	private titleService = inject(TitleService);
	private snackbarService = inject(SnackbarService);
	private runHubService = inject(RunHubService);

	@ViewChild('addItemSection') addItemSection?: ElementRef;

	listId = 0;
	runId = 0;
	listName = '';
	listDescription = '';
	ownerName = '';
	memberCount = 0;
	isOwner = false;
	loading = true;
	viewReady = false;
	runItems: RunItem[] = [];
	displayItems: RunItem[] = [];
	confirmingComplete = false;
	confirmingCheckAll = false;
	confirmingAutoComplete = false;
	confirmingDeleteRun = false;
	showAddItem = false;
	newItemName = '';
	isSavingItem = false;
	revealedItemId: number | null = null;

	private get sortedItems(): RunItem[] {
		const byOrder = (a: RunItem, b: RunItem) => a.sortOrder - b.sortOrder;
		if (this.userStore.user()?.sortCompletedToBottom ?? true) {
			const incomplete = this.runItems.filter(i => !i.isComplete).sort(byOrder);
			const complete = this.runItems.filter(i => i.isComplete).sort(byOrder);
			return [...incomplete, ...complete];
		}
		return [...this.runItems].sort(byOrder);
	}

	private refreshDisplay(delay = 0) {
		if (delay === 0) {
			this.displayItems = this.sortedItems;
		} else {
			setTimeout(() => this.displayItems = this.sortedItems, delay);
		}
	}

	// Subtasks aren't in the top-level runItems array — this flattens roots + their subtasks
	// for anything that needs to count/toggle across the whole run (checkAll totals, "N of M").
	private get allRunItemsFlat(): RunItem[] {
		return this.runItems.flatMap(i => [i, ...i.subtasks]);
	}

	get completedByColorMap(): Map<string, string> {
		return getCompletedByColorMap(this.allRunItemsFlat);
	}

	colorFor(item: RunItem): string | null {
		return item.completedByName ? this.completedByColorMap.get(item.completedByName) ?? null : null;
	}

	private sortedSubtasksFor(parent: RunItem): RunItem[] {
		const byOrder = (a: RunItem, b: RunItem) => a.sortOrder - b.sortOrder;
		if (this.userStore.user()?.sortCompletedToBottom ?? true) {
			const incomplete = parent.subtasks.filter(i => !i.isComplete).sort(byOrder);
			const complete = parent.subtasks.filter(i => i.isComplete).sort(byOrder);
			return [...incomplete, ...complete];
		}
		return [...parent.subtasks].sort(byOrder);
	}

	private refreshSubtaskDisplay(parent: RunItem, delay = 0) {
		const compute = () => parent.displaySubtasks = this.sortedSubtasksFor(parent);
		if (delay === 0) {
			compute();
		} else {
			setTimeout(compute, delay);
		}
	}

	// An item with subtasks stays forced open (can't be collapsed) while it's incomplete, so
	// its subtasks are always visible/checkable during a run. Once complete it defaults to
	// collapsed but stays openable. If a subtask cascades the parent back to incomplete,
	// isForcedOpen flips true again automatically — no separate re-expand logic needed.
	isForcedOpen(item: RunItem): boolean {
		return item.subtasks.length > 0 && !item.isComplete;
	}

	displayExpanded(item: RunItem): boolean {
		return this.isForcedOpen(item) || item.isExpanded;
	}

	get allComplete(): boolean {
		return this.runItems.length > 0 && this.runItems.every(i => i.isComplete);
	}

	get someComplete(): boolean {
		return this.runItems.some(i => i.isComplete);
	}

	ngAfterViewInit(): void {
		setTimeout(() => this.viewReady = true, 100);
	}

	ngOnInit() {
		this.listId = Number(this.route.snapshot.paramMap.get('listId'));
		this.runId = Number(this.route.snapshot.paramMap.get('runId'));

		if (!this.listStore.lists().length) {
			this.listStore.loadLists().then(() => this.initRun());
		} else {
			this.initRun();
		}
	}

	ngOnDestroy() {
		this.runHubService.disconnect();
	}

	private async initRun() {
		const list = this.listStore.lists().find(l => l.id === this.listId);
		if (!list) { this.router.navigate(['/lists']); return; }

		this.listName = list.listName;
		this.listDescription = list.listDescription ?? '';
		this.ownerName = list.ownerName ?? '';
		this.memberCount = list.memberCount ?? 1;
		this.isOwner = list.isOwner ?? false;
		this.titleService.setTitle(list.listName);

		let run = list.listRuns?.find(r => r.id === this.runId);
		if (!run) {
			run = await this.listStore.loadListRun(this.listId, this.runId) ?? undefined;
			if (!run) {
				this.snackbarService.showMessage(this.listStore.error(), 'error');
				this.router.navigate(['/lists']);
				return;
			}
		}

		this.runItems = this.buildRunTree(run.items);
		this.refreshDisplay();
		this.loading = false;

		this.connectHub();
	}

	private toRunItem(i: ListRunItem): RunItem {
		return {
			id: i.id,
			itemName: i.listItemName,
			itemDescription: i.listItemDescription,
			sortOrder: i.sortOrder,
			isComplete: !!i.completedAt,
			isExpanded: false,
			isToggling: false,
			isOneTime: !i.listItemId,
			completedByInitials: i.completedByInitials,
			completedByName: i.completedByName,
			parentId: i.parentId,
			subtasks: [],
			displaySubtasks: [],
			confirmingSubtaskCascade: false,
		};
	}

	private buildRunTree(items: ListRunItem[]): RunItem[] {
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
			const root = this.toRunItem(r);
			root.subtasks = (byParent.get(r.id) ?? [])
				.sort((a, b) => a.sortOrder - b.sortOrder)
				.map(s => this.toRunItem(s));
			root.displaySubtasks = this.sortedSubtasksFor(root);
			return root;
		});
	}

	private async connectHub() {
		const user = this.userStore.user();
		const initials = user
			? `${user.firstName?.charAt(0) ?? ''}${user.lastName?.charAt(0) ?? ''}`.toUpperCase()
			: '';
		const displayName = user
			? `${user.firstName ?? ''} ${user.lastName ?? ''} - ${user.email ?? ''}`.trim()
			: '';
		try {
			await this.runHubService.connect(this.runId, initials, displayName, {
				onItemToggled: (runItemId, isComplete, completedByInitials, completedByName) =>
					this.onHubItemToggled(runItemId, isComplete, completedByInitials, completedByName),
				onRunCompleted: () => this.onHubRunCompleted(),
				onItemAdded: (item) => this.onHubItemAdded(item),
				onRunDeleted: () => this.onHubRunDeleted(),
			});
		} catch (err) {
			console.error('[SignalR] Failed to connect:', err);
		}
	}

	// Searches roots and nested subtasks — the controller may broadcast ItemToggled for either
	// (including a second, ordinary broadcast for a parent that a subtask-uncheck cascaded back
	// to incomplete — that arrives here exactly like any other toggle, no special handling needed).
	private findRunItem(id: number): { item: RunItem; parent?: RunItem } | null {
		for (const root of this.runItems) {
			if (root.id === id) return { item: root };
			const sub = root.subtasks.find(s => s.id === id);
			if (sub) return { item: sub, parent: root };
		}
		return null;
	}

	private onHubItemToggled(runItemId: number, isComplete: boolean, completedByInitials: string, completedByName: string) {
		const found = this.findRunItem(runItemId);
		if (!found) return;
		const { item, parent } = found;
		item.isComplete = isComplete;
		item.completedByInitials = isComplete ? completedByInitials : undefined;
		item.completedByName = isComplete ? completedByName : undefined;
		item.isToggling = false;
		const delay = isComplete && (this.userStore.user()?.sortCompletedToBottom ?? true) ? 250 : 0;
		if (parent) {
			this.refreshSubtaskDisplay(parent, delay);
		} else {
			this.refreshDisplay(delay);
		}
	}

	private onHubRunCompleted() {
		this.snackbarService.showMessage('Run completed.', 'success');
		this.router.navigate(['/lists']);
	}

	private onHubRunDeleted() {
		this.snackbarService.showMessage('This run was deleted.', 'warning');
		this.router.navigate(['/lists']);
	}

	private onHubItemAdded(item: ListRunItem) {
		if (this.runItems.find(i => i.id === item.id)) return;
		const nextSort = this.runItems.length
			? Math.max(...this.runItems.map(i => i.sortOrder)) + 10
			: 10;
		this.runItems.push({
			id: item.id,
			itemName: item.listItemName,
			itemDescription: item.listItemDescription,
			sortOrder: nextSort,
			isComplete: !!item.completedAt,
			isExpanded: false,
			isToggling: false,
			isOneTime: !item.listItemId,
			completedByInitials: item.completedByInitials,
			completedByName: item.completedByName,
			subtasks: [],
			displaySubtasks: [],
			confirmingSubtaskCascade: false,
		});
		this.refreshDisplay();
	}

	toggleExpand(item: RunItem, event: Event) {
		event.stopPropagation();
		if (this.isForcedOpen(item)) return;
		item.isExpanded = !item.isExpanded;
	}

	toggleNameReveal(item: RunItem, event: Event) {
		event.stopPropagation();
		this.revealedItemId = this.revealedItemId === item.id ? null : item.id;
	}

	@HostListener('document:click')
	closeNameReveal() {
		this.revealedItemId = null;
	}

	async toggleItem(item: RunItem) {
		if (item.isToggling) return;

		if (!item.isComplete && item.subtasks.length && item.subtasks.some(s => !s.isComplete)) {
			item.confirmingSubtaskCascade = true;
			return;
		}

		item.isToggling = true;
		const wasComplete = item.isComplete;
		item.isComplete = !wasComplete;

		const delay = (this.userStore.user()?.sortCompletedToBottom ?? true) ? 250 : 0;
		this.refreshDisplay(delay);
		const ok = await this.listStore.toggleListRunItem(item.id, this.runId, !wasComplete);
		if (!ok) {
			item.isComplete = wasComplete;
			this.snackbarService.showMessage(this.listStore.error(), 'error');
			this.refreshDisplay();
		}
		item.isToggling = false;

		if (ok && this.allComplete) {
			this.confirmingAutoComplete = true;
		} else if (!this.allComplete) {
			// Unchecking an item (or a failed toggle reverting one) means the list is no longer
			// fully checked — treat that as an implicit "No" and drop any pending confirmation.
			this.confirmingAutoComplete = false;
		}
	}

	// "Not all subtasks are complete" inline prompt: Yes completes the remaining subtasks first
	// (sequential, aborting and leaving the parent untouched on any failure), then re-runs
	// toggleItem — which now passes both the client-mirrored check above and the server gate.
	async confirmSubtaskCascade(item: RunItem) {
		item.confirmingSubtaskCascade = false;
		for (const s of item.subtasks.filter(s => !s.isComplete)) {
			s.isComplete = true;
			const ok = await this.listStore.toggleListRunItem(s.id, this.runId, true);
			if (!ok) {
				s.isComplete = false;
				this.snackbarService.showMessage(this.listStore.error(), 'error');
				this.refreshSubtaskDisplay(item);
				return;
			}
		}
		this.refreshSubtaskDisplay(item);
		await this.toggleItem(item);
	}

	cancelSubtaskCascade(item: RunItem) {
		item.confirmingSubtaskCascade = false;
	}

	async toggleSubtask(subtask: RunItem, parent: RunItem) {
		if (subtask.isToggling) return;
		subtask.isToggling = true;
		const wasComplete = subtask.isComplete;
		subtask.isComplete = !wasComplete;

		const delay = (this.userStore.user()?.sortCompletedToBottom ?? true) ? 250 : 0;
		this.refreshSubtaskDisplay(parent, delay);
		const ok = await this.listStore.toggleListRunItem(subtask.id, this.runId, !wasComplete);
		if (!ok) {
			subtask.isComplete = wasComplete;
			this.snackbarService.showMessage(this.listStore.error(), 'error');
			this.refreshSubtaskDisplay(parent);
			subtask.isToggling = false;
			return;
		}
		subtask.isToggling = false;

		// Un-completing a subtask whose parent is already complete forces the parent back to
		// incomplete too (isForcedOpen then flips true, auto re-expanding it — no extra code).
		if (wasComplete && !subtask.isComplete && parent.isComplete) {
			parent.isComplete = false;
			const parentOk = await this.listStore.toggleListRunItem(parent.id, this.runId, false);
			if (!parentOk) {
				this.snackbarService.showMessage(this.listStore.error(), 'error');
			}
		}
	}

	async confirmAutoComplete() {
		this.confirmingAutoComplete = false;
		await this.finishRun();
	}

	cancelAutoComplete() {
		this.confirmingAutoComplete = false;
	}

	startDeleteRun() {
		this.confirmingDeleteRun = true;
	}

	cancelDeleteRun() {
		this.confirmingDeleteRun = false;
	}

	async confirmDeleteRun() {
		this.confirmingDeleteRun = false;
		const ok = await this.listStore.deleteListRun(this.runId);
		if (ok) {
			this.snackbarService.showMessage('Run deleted.', 'success');
			this.router.navigate(['/lists']);
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
	}

	startCheckAll() {
		if (this.allComplete) return;
		this.confirmingCheckAll = true;
	}

	cancelCheckAll() {
		this.confirmingCheckAll = false;
	}

	async checkAll() {
		this.confirmingCheckAll = false;
		if (this.allComplete) return;
		const flat = this.allRunItemsFlat.filter(i => !i.isComplete);
		const subtasks = flat.filter(i => i.parentId);
		const roots = flat.filter(i => !i.parentId);
		[...subtasks, ...roots].forEach(i => i.isComplete = true);
		this.refreshDisplay(0);
		this.runItems.forEach(r => this.refreshSubtaskDisplay(r, 0));
		// Subtasks must be persisted (and fully resolved) before their parents, since the
		// server gate rejects completing a parent while any direct subtask is still incomplete.
		await Promise.all(subtasks.map(i => this.listStore.toggleListRunItem(i.id, this.runId, true)));
		await Promise.all(roots.map(i => this.listStore.toggleListRunItem(i.id, this.runId, true)));
		await this.finishRun(this.allRunItemsFlat.length);
	}

	private async finishRun(completedCount?: number) {
		const total = this.allRunItemsFlat.length;
		const completed = completedCount ?? this.allRunItemsFlat.filter(i => i.isComplete).length;
		const ok = await this.listStore.completeListRun(this.listId, this.runId);
		if (ok) {
			this.snackbarService.showMessage(`List completed — ${completed} of ${total} items checked`, 'success');
			this.router.navigate(['/lists']);
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
	}

	startCompleteAll() {
		this.confirmingComplete = true;
	}

	cancelCompleteAll() {
		this.confirmingComplete = false;
	}

	openAddItem() {
		this.showAddItem = true;
		setTimeout(() => {
			this.addItemSection?.nativeElement?.scrollIntoView({ behavior: 'smooth', block: 'end' });
		}, 50);
	}

	cancelAddItem() {
		this.showAddItem = false;
		this.newItemName = '';
	}

	async saveRunItem(oneTime: boolean) {
		if (!this.newItemName.trim() || this.isSavingItem) return;
		this.isSavingItem = true;
		const nextSort = this.runItems.length ? Math.max(...this.runItems.map(i => i.sortOrder)) + 10 : 10;
		const result = await this.listStore.addRunItem(this.runId, this.listId, this.newItemName.trim(), oneTime);
		if (result) {
			if (!this.runItems.find(i => i.id === result.id)) {
				this.runItems.push({
					id: result.id,
					itemName: result.listItemName,
					itemDescription: result.listItemDescription,
					sortOrder: nextSort,
					isComplete: false,
					isExpanded: false,
					isToggling: false,
					isOneTime: !result.listItemId,
					subtasks: [],
					displaySubtasks: [],
					confirmingSubtaskCascade: false,
				});
			}
			this.refreshDisplay();
			this.showAddItem = false;
			this.newItemName = '';
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
		this.isSavingItem = false;
	}

	async confirmCompleteList() {
		this.confirmingComplete = false;
		await this.finishRun();
	}
}
