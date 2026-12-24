import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  inject
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../../core/services/auth.service';

interface AmbientSlide {
  image: string;
  badge: string;
  title: string;
  subtitle: string;
  imageFailed?: boolean;
}

interface GoldParticle {
  left: number;
  bottom: number;
  size: number;
  duration: number;
  delay: number;
  drift: number;
}

interface ForgotPasswordResponse {
  message?: string;
  detail?: string;
}

type ErrorType = 'error' | 'warning';

@Component({
  selector: 'app-forgot-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './forgot-password.component.html',
  styleUrl: './forgot-password.component.scss'
})
export class ForgotPasswordComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly slideDurationMs = 6000;
  private readonly redirectDurationSec = 10;

  private slideTimer: ReturnType<typeof setInterval> | null = null;
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private shakeTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly currentYear = new Date().getFullYear();

  forgotPasswordForm: FormGroup;

  // États UI
  isLoading = false;
  errorMessage = '';
  errorType: ErrorType = 'error';
  successMessage = '';
  successDetail = '';
  isFormShaking = false;
  logoFailed = false;

  // Renvoi d'activation si compte non activé
  showResendButton = false;
  isResending = false;
  resendSuccessMessage = '';

  // État post-envoi
  resetRequestSent = false;
  sentEmail = '';
  redirectCountdown = this.redirectDurationSec;
  isRedirectPaused = false;

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 2;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Récupération Sécurisée',
      title: 'Retrouvez votre espace en quelques instants',
      subtitle: 'Un lien personnel à usage unique vous est envoyé directement par e-mail.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Vos Projets Préservés',
      title: 'Vos devis et réservations vous attendent',
      subtitle: 'Réinitialisez votre mot de passe sans perdre aucune demande ni sélection.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Accès Protégé',
      title: 'Gardez la lumière sur vos événements',
      subtitle: 'Chaque lien de réinitialisation expire automatiquement après 30 minutes.'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Support Elegant Hive',
      title: 'Une assistance rapide et fiable',
      subtitle: 'Vérifiez vos courriers indésirables si le message n’apparaît pas immédiatement.'
    }
  ];

  // Particules déterministes (compatibles Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 9, bottom: 10, size: 4, duration: 11.2, delay: 0.2, drift: 16 },
    { left: 18, bottom: 26, size: 3, duration: 9.4, delay: 1.6, drift: -14 },
    { left: 27, bottom: 8, size: 5, duration: 13.0, delay: 2.8, drift: 20 },
    { left: 36, bottom: 22, size: 2.5, duration: 8.7, delay: 0.9, drift: -12 },
    { left: 45, bottom: 14, size: 4.5, duration: 12.1, delay: 4.1, drift: 18 },
    { left: 54, bottom: 7, size: 3.5, duration: 10.3, delay: 2.3, drift: -19 },
    { left: 63, bottom: 19, size: 5, duration: 13.6, delay: 1.2, drift: 14 },
    { left: 72, bottom: 11, size: 3, duration: 9.5, delay: 3.5, drift: -16 },
    { left: 81, bottom: 25, size: 4, duration: 11.4, delay: 0.6, drift: 22 },
    { left: 89, bottom: 16, size: 2.5, duration: 8.9, delay: 2.6, drift: -15 },
    { left: 93, bottom: 24, size: 4, duration: 12.4, delay: 1.8, drift: 11 },
    { left: 31, bottom: 36, size: 3, duration: 11.9, delay: 4.8, drift: 15 }
  ];

  constructor() {
    this.forgotPasswordForm = this.fb.group({
      email: [
        '',
        [
          Validators.required,
          Validators.email,
          Validators.pattern(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i)
        ]
      ]
    });
  }

  ngOnInit(): void {
    // Pré-remplissage facultatif si ?email=... est transmis depuis la connexion
    this.route.queryParams
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const prefillEmail = params['email'];
        if (prefillEmail && !this.forgotPasswordForm.get('email')?.value) {
          this.forgotPasswordForm.patchValue({
            email: String(prefillEmail).trim().toLowerCase()
          });
        }
      });

    if (this.isBrowser) {
      this.startSlideTimer();
    }
  }

  ngOnDestroy(): void {
    this.stopSlideTimer();
    this.stopRedirectTimer();
    if (this.shakeTimer) {
      clearTimeout(this.shakeTimer);
      this.shakeTimer = null;
    }
  }

  // ==================== SOUMISSION ====================

  onSubmit(): void {
    if (this.isLoading || this.resetRequestSent) {
      return;
    }

    this.errorMessage = '';
    this.resendSuccessMessage = '';
    this.showResendButton = false;

    if (this.forgotPasswordForm.invalid) {
      this.forgotPasswordForm.markAllAsTouched();
      this.triggerFormShake();
      return;
    }

    this.isLoading = true;

    const normalizedEmail = String(this.forgotPasswordForm.value.email ?? '')
      .trim()
      .toLowerCase();

    this.authService
      .requestPasswordReset({ email: normalizedEmail })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response: ForgotPasswordResponse) => {
          this.isLoading = false;
          this.resetRequestSent = true;
          this.sentEmail = normalizedEmail;
          this.successMessage =
            response?.message ||
            'Un email de réinitialisation vous a été envoyé. Vérifiez votre boîte mail.';
          this.successDetail =
            response?.detail ||
            'Ce lien personnel est valable 30 minutes.';
          this.isRedirectPaused = false;
          this.forgotPasswordForm.disable();
          this.startRedirectCountdown();
        },
        error: (error: HttpErrorResponse) => {
          console.error('Erreur demande de réinitialisation', error);
          this.isLoading = false;

          const message = this.extractErrorMessage(error);
          this.errorMessage = message;

          const normalized = message.toLowerCase();
          const isUnactivated =
            (normalized.includes('pas encore activ') ||
              normalized.includes('non activ')) &&
            !normalized.includes('désactiv') &&
            !normalized.includes('desactiv');
          const isRateLimited =
            normalized.includes('patienter') ||
            normalized.includes('délai') ||
            normalized.includes('delai');

          if (isUnactivated) {
            this.errorType = 'warning';
            this.showResendButton = true;
          } else if (isRateLimited) {
            this.errorType = 'warning';
          } else {
            this.errorType = 'error';
          }

          this.triggerFormShake();
        }
      });
  }

  resendActivationEmail(): void {
    const emailToUse = String(this.forgotPasswordForm.get('email')?.value ?? '')
      .trim()
      .toLowerCase();

    if (!emailToUse || this.isResending) {
      return;
    }

    this.isResending = true;
    this.errorMessage = '';
    this.resendSuccessMessage = '';

    this.authService
      .resendActivationEmail(emailToUse)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isResending = false;
          this.showResendButton = false;
          this.resendSuccessMessage =
            "E-mail d'activation renvoyé ! Activez d'abord votre compte depuis votre boîte mail.";
        },
        error: (error: HttpErrorResponse) => {
          console.error("Erreur lors du renvoi d'activation", error);
          this.isResending = false;
          this.errorType = 'error';
          this.errorMessage = this.extractErrorMessage(
            error,
            "Erreur lors du renvoi de l'e-mail d'activation."
          );
        }
      });
  }

  // ==================== ACTIONS POST-ENVOI ====================

  pauseRedirect(): void {
    this.isRedirectPaused = true;
    this.stopRedirectTimer();
  }

  useAnotherEmail(): void {
    this.stopRedirectTimer();
    this.resetRequestSent = false;
    this.isRedirectPaused = false;
    this.successMessage = '';
    this.successDetail = '';
    this.errorMessage = '';
    this.resendSuccessMessage = '';
    this.showResendButton = false;
    this.forgotPasswordForm.enable();
  }

  goToLogin(): void {
    this.stopRedirectTimer();
    this.router.navigate(['/auth/login'], {
      queryParams: {
        message: 'Vérifiez vos emails pour réinitialiser votre mot de passe',
        ...(this.sentEmail ? { email: this.sentEmail } : {})
      }
    });
  }

  // ==================== CONTRÔLES FORMULAIRE ====================

  clearEmail(): void {
    this.forgotPasswordForm.get('email')?.setValue('');
    this.forgotPasswordForm.get('email')?.markAsTouched();
  }

  hasError(fieldName: string): boolean {
    const field = this.forgotPasswordForm.get(fieldName);
    return !!(field && field.invalid && (field.touched || field.dirty));
  }

  isFieldValid(fieldName: string): boolean {
    const field = this.forgotPasswordForm.get(fieldName);
    return !!(field && field.valid && (field.touched || field.dirty));
  }

  getErrorMessage(fieldName: string): string {
    const field = this.forgotPasswordForm.get(fieldName);
    if (field?.hasError('required')) {
      return 'Ce champ est obligatoire.';
    }
    if (field?.hasError('email') || field?.hasError('pattern')) {
      return "Format d'email invalide.";
    }
    return '';
  }

  // ==================== SCÈNE ARTISTIQUE ====================

  selectSlide(index: number): void {
    if (index === this.currentSlideIndex || index < 0 || index >= this.slides.length) {
      return;
    }
    this.currentSlideIndex = index;
    if (this.isBrowser) {
      this.restartSlideTimer();
    }
  }

  onVisualMouseMove(event: MouseEvent): void {
    if (!this.isBrowser) {
      return;
    }
    const target = event.currentTarget as HTMLElement | null;
    if (!target) {
      return;
    }
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return;
    }
    const offsetX = (event.clientX - rect.left) / rect.width - 0.5;
    const offsetY = (event.clientY - rect.top) / rect.height - 0.5;
    this.parallaxX = Number((offsetX * 16).toFixed(2));
    this.parallaxY = Number((offsetY * 12).toFixed(2));
  }

  onVisualMouseEnter(): void {
    this.isShowcasePaused = true;
    this.stopSlideTimer();
  }

  onVisualMouseLeave(): void {
    this.isShowcasePaused = false;
    this.parallaxX = 0;
    this.parallaxY = 0;
    if (this.isBrowser) {
      this.startSlideTimer();
    }
  }

  onSlideImageError(slide: AmbientSlide): void {
    slide.imageFailed = true;
  }

  // ==================== HELPERS PRIVÉS ====================

  private extractErrorMessage(
    error: HttpErrorResponse,
    fallback = "Une erreur est survenue lors de l'envoi."
  ): string {
    if (error.status === 0) {
      return 'Impossible de contacter le serveur. Vérifiez votre connexion.';
    }
    if (error.error?.message && typeof error.error.message === 'string') {
      return error.error.message;
    }
    if (error.error?.error && typeof error.error.error === 'string') {
      return error.error.error;
    }
    if (typeof error.error === 'string' && error.error.trim()) {
      return error.error;
    }
    return fallback;
  }

  private startRedirectCountdown(): void {
    if (!this.isBrowser) {
      return;
    }
    this.stopRedirectTimer();
    this.redirectCountdown = this.redirectDurationSec;
    this.redirectTimer = setInterval(() => {
      this.redirectCountdown -= 1;
      if (this.redirectCountdown <= 0) {
        this.goToLogin();
      }
    }, 1000);
  }

  private stopRedirectTimer(): void {
    if (this.redirectTimer) {
      clearInterval(this.redirectTimer);
      this.redirectTimer = null;
    }
  }

  private startSlideTimer(): void {
    this.stopSlideTimer();
    this.slideTimer = setInterval(() => {
      this.currentSlideIndex = (this.currentSlideIndex + 1) % this.slides.length;
    }, this.slideDurationMs);
  }

  private restartSlideTimer(): void {
    if (!this.isShowcasePaused) {
      this.startSlideTimer();
    }
  }

  private stopSlideTimer(): void {
    if (this.slideTimer) {
      clearInterval(this.slideTimer);
      this.slideTimer = null;
    }
  }

  private triggerFormShake(): void {
    if (!this.isBrowser) {
      return;
    }
    this.isFormShaking = false;
    if (this.shakeTimer) {
      clearTimeout(this.shakeTimer);
    }
    this.shakeTimer = setTimeout(() => {
      this.isFormShaking = true;
      this.shakeTimer = setTimeout(() => {
        this.isFormShaking = false;
      }, 520);
    }, 10);
  }
}
