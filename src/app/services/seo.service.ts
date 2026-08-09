import { Injectable, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Title } from '@angular/platform-browser';

const SITE_ORIGIN = 'https://zchecklist.com';

// Every route is served the same static index.html shell (SPA fallback), which hardcodes one
// <title> and one <link rel="canonical" href="https://zchecklist.com/"> for the root page. Left
// unset, every public route effectively tells Google "the canonical version of this page is the
// homepage" — which is what caused /about, /signup, /terms, and /privacy to show up in Search
// Console as "Alternate page with proper canonical tag" instead of being indexed on their own.
// This overrides both per-route on the public pages that need their own identity.
@Injectable({
	providedIn: 'root',
})
export class SeoService {
	private titleService = inject(Title);
	private document = inject(DOCUMENT);

	setPageSeo(title: string, canonicalPath: string) {
		this.titleService.setTitle(title);

		let link: HTMLLinkElement | null = this.document.querySelector('link[rel="canonical"]');
		if (!link) {
			link = this.document.createElement('link');
			link.setAttribute('rel', 'canonical');
			this.document.head.appendChild(link);
		}
		link.setAttribute('href', `${SITE_ORIGIN}${canonicalPath}`);
	}
}
