import { Component, ElementRef, EventEmitter, Input, Output, ViewChild, AfterViewInit, OnDestroy, NgZone, inject, HostListener } from '@angular/core';
import { environment } from '../../../environments/environment';

declare const google: any;

@Component({
	selector: 'app-google-signin-button',
	standalone: true,
	template: `<div #container></div>`,
	// overflow: hidden is a safety net — GIS renders to a fixed pixel width we compute below,
	// so if that measurement is ever off, this clips instead of overflowing the page.
	styles: `:host { display: block; width: 100%; overflow: hidden; }`,
})
export class GoogleSigninButtonComponent implements AfterViewInit, OnDestroy {
	// GIS-supported values: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
	@Input() text: 'signin_with' | 'signup_with' | 'continue_with' | 'signin' = 'signin_with';
	@Output() credential = new EventEmitter<string>();
	@ViewChild('container', { static: true }) container!: ElementRef<HTMLDivElement>;

	private ngZone = inject(NgZone);
	private initialized = false;
	private resizeTimeout?: ReturnType<typeof setTimeout>;

	ngAfterViewInit(): void {
		this.waitForGoogle();
	}

	ngOnDestroy(): void {
		clearTimeout(this.resizeTimeout);
	}

	// Re-render on resize/orientation change (debounced) — GIS takes a fixed pixel width, it
	// doesn't reflow on its own, so without this a phone rotation would leave a stale-width button.
	@HostListener('window:resize')
	onResize(): void {
		if (!this.initialized) return;
		clearTimeout(this.resizeTimeout);
		this.resizeTimeout = setTimeout(() => this.renderButton(), 150);
	}

	// Google Identity Services loads asynchronously (deferred <script> in index.html), so poll
	// until it's ready — same pattern already used for the reCAPTCHA widget elsewhere in the app.
	private waitForGoogle(): void {
		if (typeof google !== 'undefined' && google.accounts?.id) {
			google.accounts.id.initialize({
				client_id: environment.googleClientId,
				callback: (response: { credential: string }) => {
					// Google invokes this outside Angular's zone, so change detection wouldn't
					// otherwise pick up whatever the (credential) handler ends up doing.
					this.ngZone.run(() => this.credential.emit(response.credential));
				},
			});
			this.initialized = true;
			this.renderButton();
		} else {
			setTimeout(() => this.waitForGoogle(), 100);
		}
	}

	private renderButton(): void {
		this.container.nativeElement.innerHTML = '';

		// GIS needs a literal pixel width (no "100%"), so match whatever the host actually
		// renders at, shaved down slightly as a rounding/sub-pixel safety margin so it can
		// never overflow onto smaller (e.g. mobile) viewports.
		const measuredWidth = this.container.nativeElement.getBoundingClientRect().width;
		const safeWidth = Math.floor(measuredWidth) - 2;
		const width = Math.min(400, Math.max(200, safeWidth || 360));

		google.accounts.id.renderButton(this.container.nativeElement, {
			theme: 'outline',
			size: 'large',
			width,
			text: this.text,
		});
	}
}
