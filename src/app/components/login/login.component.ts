import { Component, AfterViewInit, inject, effect, computed } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AutofocusDirective } from '../../directives/autofocus.directive';
import { SnackbarService } from '../../services/snackbar.service';
import { UserStore } from '../../stores/user/user.store';
import { GoogleSigninButtonComponent } from '../google-signin-button/google-signin-button.component';

@Component({
	selector: 'app-login',
	standalone: true,
	imports: [FormsModule, AutofocusDirective, RouterLink, GoogleSigninButtonComponent],
	templateUrl: './login.component.html',
	styleUrls: ['./login.component.scss'],
})
export class LoginComponent implements AfterViewInit {
	protected loading = true;
	email = '';
	password = '';
	showPassword = false;
	rememberMe = false;
	readonly isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
	readonly currentYear = new Date().getFullYear();

	protected userStore = inject(UserStore);
	private router = inject(Router);
	private route = inject(ActivatedRoute);
	private snackbarService = inject(SnackbarService);

	// Covers both the in-flight "remember me" silent restore (authInitialized still false) and
	// the brief window after it succeeds but before the effect below navigates away — in both
	// cases the login form itself must stay hidden so it never flashes on screen.
	protected checkingSession = computed(() => !this.userStore.authInitialized() || this.userStore.isLoggedIn());

	constructor() {
		this.userStore.clearError();

		effect(() => {
			if (this.userStore.user()) {
				const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
				this.router.navigateByUrl(returnUrl ?? '/lists');
			}
		});

		effect(() => {
			const error = this.userStore.error();
			if (error) {
				this.snackbarService.showMessage(error, 'error');
			}
		});
	}

	ngAfterViewInit(): void {
		setTimeout(() => this.loading = false, 100);
	}

	login() {
		this.userStore.login(this.email, this.password, this.rememberMe);
	}

	onGoogleCredential(credential: string) {
		this.userStore.loginWithGoogle(credential, this.rememberMe);
	}
}
