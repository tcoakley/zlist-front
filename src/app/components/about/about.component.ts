import { Component, inject, signal, effect, OnInit, AfterViewInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TitleService } from '../../services/title.service';
import { SeoService } from '../../services/seo.service';
import { VersionService } from '../../services/version.service';
import { AppVersion } from '../../../models/list.model';
import { UserStore } from '../../stores/user/user.store';

@Component({
	selector: 'app-about',
	standalone: true,
	imports: [RouterLink],
	templateUrl: './about.component.html',
	styleUrls: ['./about.component.scss'],
})
export class AboutComponent implements OnInit, AfterViewInit {
	protected loading = true;
	protected versions: AppVersion[] = [];
	protected userStore = inject(UserStore);
	private titleService = inject(TitleService);
	private seoService = inject(SeoService);
	private versionService = inject(VersionService);

	// Defaults to the version tab for a logged-in user, about for a logged-out one — but only
	// until the user explicitly picks a tab themselves, and only once auth state is known (avoids
	// snapping from "about" to "version" mid-render if a remember-me restore is still in flight).
	protected activeTab = signal<'about' | 'version'>('about');
	private tabAutoSet = false;

	constructor() {
		effect(() => {
			if (this.tabAutoSet || !this.userStore.authInitialized()) return;
			this.tabAutoSet = true;
			this.activeTab.set(this.userStore.isLoggedIn() ? 'version' : 'about');
		});
	}

	selectTab(tab: 'about' | 'version'): void {
		this.tabAutoSet = true;
		this.activeTab.set(tab);
	}

	ngOnInit() {
		this.titleService.setTitle('About');
		this.seoService.setPageSeo('About — zChecklist', '/about');
		this.loadVersions();
	}

	ngAfterViewInit(): void {
		setTimeout(() => this.loading = false, 100);
	}

	private async loadVersions() {
		try {
			this.versions = await firstValueFrom(this.versionService.getVersions());
		} catch {
			// Non-critical — about page still works without version info
		}
	}

	get currentVersion(): AppVersion | null {
		return this.versions[0] ?? null;
	}

	getNoteLines(notes: string): string[] {
		return notes.split('\n').map(l => l.trim()).filter(l => l.length > 0);
	}

	formatDate(dateStr: string): string {
		return new Date(dateStr).toLocaleDateString(undefined, {
			year: 'numeric', month: 'long', day: 'numeric'
		});
	}

}
