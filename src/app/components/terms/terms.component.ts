import { Component, inject, OnInit, AfterViewInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TitleService } from '../../services/title.service';
import { SeoService } from '../../services/seo.service';

@Component({
	selector: 'app-terms',
	standalone: true,
	imports: [RouterLink],
	templateUrl: './terms.component.html',
	styleUrls: ['./terms.component.scss'],
})
export class TermsComponent implements OnInit, AfterViewInit {
	protected loading = true;
	private titleService = inject(TitleService);
	private seoService = inject(SeoService);

	ngOnInit() {
		this.titleService.setTitle('Terms of Service');
		this.seoService.setPageSeo('Terms of Service — zChecklist', '/terms');
	}

	ngAfterViewInit(): void {
		setTimeout(() => this.loading = false, 100);
	}
}
