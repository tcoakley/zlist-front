import { Directive, ElementRef, AfterViewInit, Renderer2, Input, inject } from '@angular/core';
import { UserStore } from '../stores/user/user.store';

@Directive({
	selector: '[appAutofocus]',
	standalone: true
})
export class AutofocusDirective implements AfterViewInit {
	@Input('appAutofocus') enabled: boolean | '' = true;

	private userStore = inject(UserStore);

	constructor(private el: ElementRef, private renderer: Renderer2) {}

	ngAfterViewInit() {
		if (this.enabled === false) return;
		const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
		// On mobile, only autofocus (and pop the keyboard) if the user has explicitly
		// opted in via Profile > Settings. Logged-out pages (login/signup) have no user
		// yet, so they fall through to the safe default of staying skipped on mobile.
		if (isMobile && !this.userStore.user()?.autofocusEnabled) return;
		setTimeout(() => {
			this.renderer.selectRootElement(this.el.nativeElement).focus();
		});
	}
}
