import { Component, OnInit, OnDestroy, inject, computed, ViewChildren, QueryList, ElementRef } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { CdkDragDrop, CdkDrag, CdkDropList, CdkDragHandle, moveItemInArray } from '@angular/cdk/drag-drop';
import { AutofocusDirective } from '../../directives/autofocus.directive';
import { SnackbarService } from '../../services/snackbar.service';
import { TitleService } from '../../services/title.service';
import { ListStore } from '../../stores/list/list.store';
import { ListItem, ListMember, ListPendingInvite } from '../../../models/list.model';
import { UserStore } from '../../stores/user/user.store';
import { ListService } from '../../services/list.service';
import { SubscriptionService } from '../../services/subscription.service';

interface EditableItem {
	id: number;
	listId: number;
	itemName: string;
	itemDescription: string | undefined;
	sortOrder: number;
	parentId: number | null;
	subtasks: EditableItem[];
	isDirty: boolean;
	isExpanded: boolean;
	isSaving: boolean;
}

@Component({
	selector: 'app-list-detail',
	standalone: true,
	imports: [FormsModule, AutofocusDirective, CdkDropList, CdkDrag, CdkDragHandle, RouterLink],
	templateUrl: './list-detail.component.html',
	styleUrls: ['./list-detail.component.scss'],
})
export class ListDetailComponent implements OnInit, OnDestroy {
	protected listStore = inject(ListStore);
	protected userStore = inject(UserStore);
	protected loading = true;
	private route = inject(ActivatedRoute);
	private router = inject(Router);
	private titleService = inject(TitleService);
	private snackbarService = inject(SnackbarService);
	private listService = inject(ListService);
	private subscriptionService = inject(SubscriptionService);

	@ViewChildren('itemNameInput') itemNameInputs!: QueryList<ElementRef<HTMLInputElement>>;
	@ViewChildren('subtaskNameInput') subtaskNameInputs!: QueryList<ElementRef<HTMLInputElement>>;

	readonly isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

	private beforeUnloadHandler = (e: BeforeUnloadEvent) => {
		if (this.hasDirty) e.preventDefault();
	};

	listId = 0;
	isLaunching = false;

	editingHeader = false;
	editedName = '';
	editedDesc = '';
	isSavingHeader = false;

	editableItems: EditableItem[] = [];
	confirmingDeleteItemId: number | null = null;

	activeTab: 'items' | 'members' = 'items';

	// Members
	members: ListMember[] = [];
	pendingInvites: ListPendingInvite[] = [];
	membersLoading = false;
	showInviteForm = false;
	inviteEmail = '';
	isSendingInvite = false;
	confirmingRemoveMemberId: number | null = null;

	// Sponsor confirmation prompt
	sponsorPromptEmail: string | null = null;
	isConfirmingSponsor = false;

	// Invite autocomplete
	inviteSuggestions: string[] = [];
	filteredSuggestions: string[] = [];
	showSuggestions = false;

	protected list = computed(() => this.listStore.lists().find(l => l.id === this.listId));

	get nameDirty(): boolean {
		return this.editingHeader && this.editedName.trim() !== (this.list()?.listName ?? '');
	}

	get descDirty(): boolean {
		return this.editingHeader && (this.editedDesc.trim() || '') !== (this.list()?.listDescription ?? '');
	}

	get headerDirty(): boolean {
		return this.nameDirty || this.descDirty;
	}

	private get allItemsFlat(): EditableItem[] {
		return this.editableItems.flatMap(i => [i, ...i.subtasks]);
	}

	get hasDirty(): boolean {
		return this.headerDirty || this.allItemsFlat.some(i => i.isDirty && i.itemName.trim().length > 0);
	}

	get isSavingAny(): boolean {
		return this.isSavingHeader || this.allItemsFlat.some(i => i.isSaving);
	}

	get saveDisabled(): boolean {
		return this.isSavingAny || (this.editingHeader && !this.editedName.trim());
	}

	ngOnInit() {
		window.addEventListener('beforeunload', this.beforeUnloadHandler);
		this.listId = Number(this.route.snapshot.paramMap.get('id'));
		this.titleService.setHelpContext('edit-list');

		this.titleService.setActionButton({
			label: 'Save',
			show: () => this.hasDirty,
			disabled: () => this.saveDisabled,
			loading: () => this.isSavingAny,
			action: () => this.saveAll(),
		});

		// If cached items exist show them immediately — no loading spinner needed
		const cached = this.list();
		if (cached?.items?.length) {
			this.loading = false;
			this.titleService.setTitle(cached.listName);
			this.editableItems = this.buildEditableTree(cached.items);
		}

		if (!this.listStore.lists().length) {
			this.listStore.loadLists().then(() => this.initItems());
		} else {
			this.initItems();
		}
	}

	ngOnDestroy() {
		window.removeEventListener('beforeunload', this.beforeUnloadHandler);
		this.titleService.setActionButton(null);
		this.titleService.setHelpContext(null);
	}

	private async initItems() {
		const list = await this.listStore.loadList(this.listId);
		if (!list) {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
			this.router.navigate(['/lists']);
			return;
		}
		this.titleService.setTitle(list.listName);
		this.editableItems = this.buildEditableTree(list.items);
		this.loading = false;
		this.focusDraftItem();
		this.loadMembers();
	}

	async loadMembers() {
		this.membersLoading = true;
		const [members, invites] = await Promise.all([
			this.listStore.getListMembers(this.listId),
			this.listStore.getPendingInvitations(this.listId),
		]);
		if (members) this.members = members;
		if (invites) this.pendingInvites = invites;
		this.membersLoading = false;
	}

	getMemberInitials(member: ListMember): string {
		return (member.firstName.charAt(0) + member.lastName.charAt(0)).toUpperCase();
	}

	isCurrentUser(member: ListMember): boolean {
		return member.userId === this.userStore.user()?.id;
	}

	get isOwner(): boolean {
		return this.list()?.isOwner ?? false;
	}

	openInviteForm() {
		this.showInviteForm = true;
		this.inviteEmail = '';
		this.inviteSuggestions = [];
		this.filteredSuggestions = [];
		this.showSuggestions = false;
		this.loadInviteSuggestions();
	}

	private loadInviteSuggestions() {
		const emails = new Set<string>();
		let pending = 2;
		const done = () => {
			if (--pending === 0) this.inviteSuggestions = [...emails].sort();
		};
		this.listService.getKnownCollaborators().subscribe({
			next: members => members.forEach(m => emails.add(m.email.toLowerCase())),
			error: () => {},
			complete: done,
		});
		this.subscriptionService.getCollaborators().subscribe({
			next: collaborators => collaborators.forEach(c => emails.add(c.email.toLowerCase())),
			error: () => done(),
			complete: done,
		});
	}

	onInviteInput() {
		const val = this.inviteEmail.trim().toLowerCase();
		if (!val) {
			this.filteredSuggestions = [];
			this.showSuggestions = false;
			return;
		}
		this.filteredSuggestions = this.inviteSuggestions.filter(e => e.includes(val));
		this.showSuggestions = this.filteredSuggestions.length > 0;
	}

	selectSuggestion(email: string) {
		this.inviteEmail = email;
		this.showSuggestions = false;
		this.filteredSuggestions = [];
	}

	cancelInvite() {
		this.showInviteForm = false;
		this.inviteEmail = '';
		this.showSuggestions = false;
		this.filteredSuggestions = [];
	}

	async sendInvite() {
		if (!this.inviteEmail.trim() || this.isSendingInvite) return;
		const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
		if (!emailRegex.test(this.inviteEmail.trim())) {
			this.snackbarService.showMessage('Please enter a valid email address.', 'error');
			return;
		}
		this.isSendingInvite = true;
		const result = await this.listStore.inviteToList(this.listId, this.inviteEmail.trim());
		if (result === null) {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		} else if (result.requiresSponsor) {
			this.sponsorPromptEmail = this.inviteEmail.trim();
			this.showInviteForm = false;
			this.inviteEmail = '';
		} else {
			const msg = result.message ?? 'Invitation sent!';
			this.snackbarService.showMessage(msg, result.message ? 'warning' : 'success');
			this.showInviteForm = false;
			this.inviteEmail = '';
			const invites = await this.listStore.getPendingInvitations(this.listId);
			if (invites) this.pendingInvites = invites;
		}
		this.isSendingInvite = false;
	}

	async confirmSponsor() {
		if (!this.sponsorPromptEmail || this.isConfirmingSponsor) return;
		this.isConfirmingSponsor = true;
		const result = await this.listStore.inviteToList(this.listId, this.sponsorPromptEmail, true);
		if (result === null) {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		} else {
			this.snackbarService.showMessage('Invitation sent! $1/month added to your subscription.', 'success');
			this.sponsorPromptEmail = null;
			const invites = await this.listStore.getPendingInvitations(this.listId);
			if (invites) this.pendingInvites = invites;
		}
		this.isConfirmingSponsor = false;
	}

	async declineSponsor() {
		if (!this.sponsorPromptEmail || this.isConfirmingSponsor) return;
		this.isConfirmingSponsor = true;
		const result = await this.listStore.inviteToList(this.listId, this.sponsorPromptEmail, false);
		if (result === null) {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		} else {
			this.snackbarService.showMessage('Invitation sent. Recipient will need a Premium account to accept.', 'warning');
			this.sponsorPromptEmail = null;
			const invites = await this.listStore.getPendingInvitations(this.listId);
			if (invites) this.pendingInvites = invites;
		}
		this.isConfirmingSponsor = false;
	}

	cancelSponsorPrompt() {
		this.sponsorPromptEmail = null;
	}

	startRemoveMember(userId: number) {
		this.confirmingRemoveMemberId = userId;
	}

	cancelRemoveMember() {
		this.confirmingRemoveMemberId = null;
	}

	async confirmRemoveMember(userId: number) {
		this.confirmingRemoveMemberId = null;
		const ok = await this.listStore.removeListMember(this.listId, userId);
		if (ok) {
			this.members = this.members.filter(m => m.userId !== userId);
			this.snackbarService.showMessage('Member removed.', 'success');
		} else {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
		}
	}

	private focusDraftItem() {
		if (this.isMobile && !this.userStore.user()?.autofocusEnabled) return;
		setTimeout(() => {
			const inputs = this.itemNameInputs?.toArray();
			if (inputs?.length) {
				inputs[inputs.length - 1].nativeElement.focus();
			}
		});
	}

	private focusSubtaskDraft(parent: EditableItem) {
		if (this.isMobile && !this.userStore.user()?.autofocusEnabled) return;
		setTimeout(() => {
			const inputs = this.subtaskNameInputs?.toArray().filter(el => el.nativeElement.dataset['parentId'] === String(parent.id));
			if (inputs?.length) {
				inputs[inputs.length - 1].nativeElement.focus();
			}
		});
	}

	private toEditable(item: ListItem): EditableItem {
		return {
			id: item.id,
			listId: item.listId,
			itemName: item.itemName,
			itemDescription: item.itemDescription,
			sortOrder: item.sortOrder,
			parentId: item.parentId ?? null,
			subtasks: [],
			isDirty: false,
			isExpanded: false,
			isSaving: false,
		};
	}

	private createDraft(parentId: number | null = null): EditableItem {
		return {
			id: 0, listId: this.listId, itemName: '', itemDescription: undefined, sortOrder: 0,
			parentId, subtasks: [], isDirty: false, isExpanded: false, isSaving: false,
		};
	}

	// Groups the flat wire array into a root-with-nested-subtasks tree. One level of nesting
	// only (server-enforced) — a subtask never gets its own subtasks array populated. A parent's
	// subtasks stay empty (not even a trailing draft) until "+ Create Subtasks" is clicked, so
	// the button shows exactly when there are zero subtasks.
	private buildEditableTree(items: ListItem[]): EditableItem[] {
		const byParent = new Map<number, ListItem[]>();
		const roots: ListItem[] = [];
		for (const i of items) {
			if (i.parentId) {
				const siblings = byParent.get(i.parentId);
				if (siblings) siblings.push(i);
				else byParent.set(i.parentId, [i]);
			} else {
				roots.push(i);
			}
		}

		const editableRoots = roots.map(r => {
			const editable = this.toEditable(r);
			const kids = (byParent.get(r.id) ?? [])
				.sort((a, b) => a.sortOrder - b.sortOrder)
				.map(s => this.toEditable(s));
			editable.subtasks = kids.length ? [...kids, this.createDraft(r.id)] : [];
			// Items with existing subtasks default to expanded on load, unlike a plain
			// description — still manually collapsible/re-expandable afterward via the arrow.
			if (kids.length) editable.isExpanded = true;
			return editable;
		});

		return [...editableRoots, this.createDraft()];
	}

	async launchList() {
		this.isLaunching = true;
		try {
			const run = await this.listStore.createListRun(this.listId);
			if (run) {
				this.router.navigate(['/lists', this.listId, 'run', run.id]);
			} else {
				this.snackbarService.showMessage(this.listStore.error(), 'error');
			}
		} finally {
			this.isLaunching = false;
		}
	}

	// --- Header editing ---

	toggleHeaderEdit() {
		if (this.editingHeader) {
			this.editingHeader = false;
		} else {
			this.editedName = this.list()?.listName ?? '';
			this.editedDesc = this.list()?.listDescription ?? '';
			this.editingHeader = true;
		}
	}

	private async saveHeader(): Promise<boolean> {
		const l = this.list();
		if (!l || !this.editedName.trim()) return false;
		this.isSavingHeader = true;
		const ok = await this.listStore.editList({
			...l,
			listName: this.editedName.trim(),
			listDescription: this.editedDesc.trim() || undefined,
		});
		this.isSavingHeader = false;
		if (!ok) {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
			return false;
		}
		this.titleService.setTitle(this.editedName.trim());
		this.editingHeader = false;
		return true;
	}

	// --- Drag and drop ---

	onDragStart() {
		(document.activeElement as HTMLElement)?.blur();
	}

	onDrop(event: CdkDragDrop<EditableItem[]>) {
		if (event.previousIndex === event.currentIndex) return;
		const draftIndex = this.editableItems.length - 1;
		const targetIndex = Math.min(event.currentIndex, draftIndex - 1);
		if (event.previousIndex === targetIndex) return;
		moveItemInArray(this.editableItems, event.previousIndex, targetIndex);
		this.editableItems.filter(i => i.itemName.trim()).forEach((item, i) => {
			item.sortOrder = i + 1;
			item.isDirty = true;
		});
		this.editableItems = [...this.editableItems];
	}

	// Mirrors onDrop exactly, scoped to one parent's subtasks. The nested cdkDropList this is
	// bound to is intentionally NOT connected to the root list or any other parent's subtask
	// list, so CDK itself enforces "reorder siblings only" — no manual guard needed here.
	onSubtaskDrop(event: CdkDragDrop<EditableItem[]>, parent: EditableItem) {
		if (event.previousIndex === event.currentIndex) return;
		const draftIndex = parent.subtasks.length - 1;
		const targetIndex = Math.min(event.currentIndex, draftIndex - 1);
		if (event.previousIndex === targetIndex) return;
		moveItemInArray(parent.subtasks, event.previousIndex, targetIndex);
		parent.subtasks.filter(i => i.itemName.trim()).forEach((s, i) => {
			s.sortOrder = i + 1;
			s.isDirty = true;
		});
		parent.subtasks = [...parent.subtasks];
	}

	// --- Item editing ---

	onItemNameTab(event: Event, index: number) {
		event.preventDefault();
		setTimeout(() => {
			const inputs = this.itemNameInputs.toArray();
			const next = inputs[index + 1];
			if (next) {
				next.nativeElement.focus();
			}
		});
	}

	onItemNameChange(item: EditableItem, index: number) {
		item.isDirty = true;
		if (index === this.editableItems.length - 1 && item.itemName.trim()) {
			this.editableItems = [...this.editableItems, this.createDraft()];
		}
	}

	// Subtask entry mirrors the master item list exactly: typing in the last blank subtask row
	// auto-appends the next one, Tab advances focus to it, Enter saves everything (unchanged,
	// still bound to saveAll() in the template) — scoped to just this parent's siblings.
	// The parent no longer needs to be saved before this is clickable — if it's still a draft
	// (id === 0), it's saved as part of this same flow before the subtask draft is opened.
	async startSubtasks(item: EditableItem) {
		if (item.id === 0) {
			await this.saveItem(item);
			if (item.id === 0) {
				this.snackbarService.showMessage(this.listStore.error(), 'error');
				return;
			}
		}
		item.subtasks = [this.createDraft(item.id)];
		this.focusSubtaskDraft(item);
	}

	onSubtaskNameTab(event: Event, parent: EditableItem, index: number) {
		event.preventDefault();
		setTimeout(() => {
			const inputs = this.subtaskNameInputs.toArray().filter(el => el.nativeElement.dataset['parentId'] === String(parent.id));
			const next = inputs[index + 1];
			if (next) {
				next.nativeElement.focus();
			}
		});
	}

	onSubtaskNameChange(subtask: EditableItem, parent: EditableItem, index: number) {
		subtask.isDirty = true;
		if (index === parent.subtasks.length - 1 && subtask.itemName.trim()) {
			parent.subtasks = [...parent.subtasks, this.createDraft(parent.id)];
		}
	}

	onItemDescChange(item: EditableItem) {
		item.isDirty = true;
	}

	async onItemBlur(item: EditableItem, parent?: EditableItem) {
		if (this.isMobile && item.isDirty && item.itemName.trim()) {
			await this.saveItem(item, parent);
		}
	}

	async onHeaderBlur() {
		if (this.isMobile && this.headerDirty && this.editedName.trim()) {
			await this.saveHeader();
		}
	}

	toggleExpand(item: EditableItem) {
		item.isExpanded = !item.isExpanded;
	}

	// `subtaskParent` is passed when Enter was pressed inside a subtask row, so focus returns
	// to that parent's own trailing blank draft afterward instead of jumping to the root list's.
	async saveAll(subtaskParent?: EditableItem) {
		if (this.headerDirty) {
			const ok = await this.saveHeader();
			if (!ok) return;
		}

		const dirtyRoots = this.editableItems.filter(i => i.isDirty && i.itemName.trim());
		for (const item of dirtyRoots) {
			await this.saveItem(item);
			if (this.listStore.error()) { this.focusAfterSave(subtaskParent); return; }
		}

		for (const parent of this.editableItems) {
			const dirtySubtasks = parent.subtasks.filter(s => s.isDirty && s.itemName.trim());
			for (const sub of dirtySubtasks) {
				await this.saveItem(sub, parent);
				if (this.listStore.error()) { this.focusAfterSave(subtaskParent); return; }
			}
		}

		this.focusAfterSave(subtaskParent);
	}

	private focusAfterSave(subtaskParent?: EditableItem) {
		if (subtaskParent) {
			this.focusSubtaskDraft(subtaskParent);
		} else {
			this.focusDraftItem();
		}
	}

	async saveItem(item: EditableItem, parent?: EditableItem) {
		if (!item.itemName.trim() || item.isSaving) return;
		item.isSaving = true;

		if (item.id === 0) {
			// Matches the index-among-named-siblings formula onDrop/onSubtaskDrop use, so a
			// pre-save drag reorder is reflected here instead of being overwritten by a stale count.
			const siblings = parent ? parent.subtasks : this.editableItems;
			const namedSiblings = siblings.filter(i => i.itemName.trim());
			const sortOrder = namedSiblings.indexOf(item) + 1;
			const newItem = await this.listStore.addListItem({
				id: 0,
				listId: this.listId,
				itemName: item.itemName.trim(),
				itemDescription: item.itemDescription?.trim() || undefined,
				sortOrder,
				parentId: parent ? parent.id : undefined,
			});
			if (newItem) {
				item.id = newItem.id;
				item.sortOrder = newItem.sortOrder;
				item.isDirty = false;
			} else {
				this.snackbarService.showMessage(this.listStore.error(), 'error');
			}
		} else {
			const ok = await this.listStore.editListItem({
				id: item.id,
				listId: item.listId,
				itemName: item.itemName.trim(),
				itemDescription: item.itemDescription?.trim() || undefined,
				sortOrder: item.sortOrder,
				parentId: parent ? parent.id : undefined,
			});
			if (ok) {
				item.isDirty = false;
			} else {
				this.snackbarService.showMessage(this.listStore.error(), 'error');
			}
		}

		item.isSaving = false;
	}

	startDeleteItem(item: EditableItem) {
		this.confirmingDeleteItemId = item.id;
	}

	cancelDeleteItem() {
		this.confirmingDeleteItemId = null;
	}

	async deleteItem(item: EditableItem, parent?: EditableItem) {
		this.confirmingDeleteItemId = null;
		await this.listStore.deleteListItem(item.id);
		if (this.listStore.error()) {
			this.snackbarService.showMessage(this.listStore.error(), 'error');
			return;
		}
		if (parent) {
			parent.subtasks = parent.subtasks.filter(i => i !== item);
		} else {
			this.editableItems = this.editableItems.filter(i => i !== item);
		}
	}
}
