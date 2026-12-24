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
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators
} from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, map, of, switchMap } from 'rxjs';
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

interface PasswordCriterion {
  label: string;
  met: boolean;
}

interface ResetPasswordResponse {
  message?: string;
}

type TokenCheckResult =
  | { status: 'missing' }
  | { status: 'valid' }
  | { status: 'invalid'; message: string };

@Component({
  selector: 'app-reset-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './reset-password.component.html',
  styleUrl: './reset-password.component.scss'
})
export class ResetPasswordComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly slideDurationMs = 6000;
  private readonly redirectDurationSec = 5;
  private readonly passwordRegex =
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&.#_-])[A-Za-z\d@$!%*?&.#_-]{8,}$/;

  private slideTimer: ReturnType<typeof setInterval> | null = null;
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private shakeTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly currentYear = new Date().getFullYear();

  resetPasswordForm: FormGroup;

  // États UI & sécurité
  isLoading = false;
  errorMessage = '';
  successMessage = '';
  showPassword = false;
  showConfirmPassword = false;
  isPasswordFocused = false;
  capsLockActive = false;
  isFormShaking = false;
  logoFailed = false;

  // État du token de réinitialisation
  token = '';
  tokenValid = false;
  isCheckingToken = true;

  // État post-réinitialisation
  resetComplete = false;
  redirectCountdown = this.redirectDurationSec;

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 3;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Protection du Compte',
      title: 'Choisissez une clé digne de vos projets',
      subtitle: 'Un mot de passe unique et robuste préserve vos devis, réservations et coordonnées.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Accès Restauré',
      title: 'Tout est prêt pour votre retour',
      subtitle: 'Dès validation, connectez-vous immédiatement à votre espace Elegant Hive.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Sécurité Renforcée',
      title: 'Chiffrement & jeton à usage unique',
      subtitle: 'Ce lien est automatiquement invalidé après réinitialisation ou expiration (30 min).'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Nouveau Départ',
      title: 'Reprenez la création de vos événements',
      subtitle: 'Définissez votre nouveau mot de passe en toute simplicité pour retrouver vos sélections.'
    }
  ];

  // Particules déterministes (compatibles Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 7, bottom: 11, size: 4, duration: 11.4, delay: 0.4, drift: 17 },
    { left: 17, bottom: 27, size: 3, duration: 9.1, delay: 1.7, drift: -14 },
    { left: 26, bottom: 9, size: 5, duration: 13.2, delay: 2.9, drift: 21 },
    { left: 35, bottom: 23, size: 2.5, duration: 8.6, delay: 0.8, drift: -12 },
    { left: 44, bottom: 13, size: 4.5, duration: 12.0, delay: 4.0, drift: 16 },
    { left: 53, bottom: 8, size: 3.5, duration: 10.2, delay: 2.2, drift: -18 },
    { left: 62, bottom: 20, size: 5, duration: 13.8, delay: 1.3, drift: 14 },
    { left: 71, bottom: 11, size: 3, duration: 9.7, delay: 3.6, drift: -17 },
    { left: 80, bottom: 25, size: 4, duration: 11.3, delay: 0.5, drift: 22 },
    { left: 88, bottom: 15, size: 2.5, duration: 8.8, delay: 2.8, drift: -15 },
    { left: 93, bottom: 22, size: 4.5, duration: 12.5, delay: 1.6, drift: 12 },
    { left: 30, bottom: 37, size: 3, duration: 11.8, delay: 4.9, drift: 14 }
  ];

  private readonly passwordMatchValidator: ValidatorFn = (
    group: AbstractControl
  ): ValidationErrors | null => {
    const password = String(group.get('nouveauMotDePasse')?.value ?? '');
    const confirmPassword = String(group.get('confirmMotDePasse')?.value ?? '');
    if (!confirmPassword) {
      return null;
    }
    return password === confirmPassword ? null : { passwordMismatch: true };
  };

  constructor() {
    this.resetPasswordForm = this.fb.group(
      {
        nouveauMotDePasse: [
          '',
          [
            Validators.required,
            Validators.minLength(8),
            Validators.pattern(this.passwordRegex)
          ]
        ],
        confirmMotDePasse: ['', [Validators.required]]
      },
      { validators: this.passwordMatchValidator }
    );
  }

  ngOnInit(): void {
    if (this.isBrowser) {
      this.startSlideTimer();
    }

    // Récupération et vérification immédiate du token (annule la requête précédente si l'URL change)
    this.route.queryParams
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        switchMap(params => {
          this.stopRedirectTimer();
          this.resetComplete = false;
          this.successMessage = '';
          this.errorMessage = '';

          const rawToken = String(params['token'] ?? '').trim();
          this.token = rawToken;

          if (!rawToken) {
            return of<TokenCheckResult>({ status: 'missing' });
          }

          this.isCheckingToken = true;
          this.tokenValid = false;
          this.resetPasswordForm.reset();
          this.resetPasswordForm.enable();

          return this.authService.verifyPasswordResetToken(rawToken).pipe(
            map((): TokenCheckResult => ({ status: 'valid' })),
            catchError((err: HttpErrorResponse) => {
              const message = this.extractErrorMessage(
                err,
                'Lien invalide ou expiré. Veuillez demander un nouveau lien.'
              );
              return of<TokenCheckResult>({ status: 'invalid', message });
            })
          );
        })
      )
      .subscribe(result => {
        this.isCheckingToken = false;

        if (result.status === 'valid') {
          this.tokenValid = true;
          this.errorMessage = '';
        } else if (result.status === 'missing') {
          this.tokenValid = false;
          this.errorMessage =
            'Aucun lien de réinitialisation détecté. Veuillez effectuer une nouvelle demande.';
        } else {
          this.tokenValid = false;
          this.errorMessage = result.message;
        }
      });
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
    if (this.isLoading || this.resetComplete || !this.tokenValid || !this.token) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';

    if (this.resetPasswordForm.invalid) {
      this.resetPasswordForm.markAllAsTouched();
      this.triggerFormShake();
      return;
    }

    this.isLoading = true;

    const payload = {
      token: this.token,
      nouveauMotDePasse: String(this.resetPasswordForm.value.nouveauMotDePasse ?? '')
    };

    this.authService
      .resetPassword(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response: ResetPasswordResponse | string) => {
          this.isLoading = false;
          this.resetComplete = true;
          this.successMessage =
            (typeof response === 'object' && response?.message) ||
            'Votre mot de passe a été réinitialisé avec succès !';

          this.resetPasswordForm.disable();
          this.startRedirectCountdown();
        },
        error: (error: HttpErrorResponse) => {
          console.error('Erreur réinitialisation mot de passe', error);
          this.isLoading = false;

          const message = this.extractErrorMessage(
            error,
            'Une erreur est survenue. Veuillez réessayer.'
          );
          const normalized = message.toLowerCase();

          const isTokenFailure =
            normalized.includes('token') ||
            normalized.includes('expir') ||
            normalized.includes('lien') ||
            (error.status === 400 && !normalized.includes('mot de passe'));

          if (isTokenFailure) {
            this.tokenValid = false;
            this.errorMessage =
              error.error?.message ||
              'Lien expiré ou invalide. Veuillez demander un nouveau lien.';
          } else {
            this.errorMessage = message;
          }

          this.triggerFormShake();
        }
      });
  }

  goToLogin(): void {
    this.stopRedirectTimer();
    this.router.navigate(['/auth/login'], {
      queryParams: {
        reset: 'true',
        message: 'Mot de passe modifié ! Vous pouvez vous connecter'
      }
    });
  }

  // ==================== CONTRÔLES FORMULAIRE ====================

  togglePasswordVisibility(field: 'password' | 'confirm'): void {
    if (field === 'password') {
      this.showPassword = !this.showPassword;
    } else {
      this.showConfirmPassword = !this.showConfirmPassword;
    }
  }

  checkCapsLock(event: Event): void {
    if (
      event instanceof KeyboardEvent &&
      typeof event.getModifierState === 'function'
    ) {
      this.capsLockActive = event.getModifierState('CapsLock');
    }
  }

  hasError(fieldName: string): boolean {
    const field = this.resetPasswordForm.get(fieldName);
    return !!(field && field.invalid && (field.touched || field.dirty));
  }

  hasMismatchError(): boolean {
    const confirm = this.resetPasswordForm.get('confirmMotDePasse');
    const hasValue = String(confirm?.value ?? '').length > 0;
    return !!(
      this.resetPasswordForm.hasError('passwordMismatch') &&
      hasValue &&
      (confirm?.touched || confirm?.dirty)
    );
  }

  get passwordsMatch(): boolean {
    const pwd = String(this.resetPasswordForm.get('nouveauMotDePasse')?.value ?? '');
    const confirm = String(this.resetPasswordForm.get('confirmMotDePasse')?.value ?? '');
    return pwd.length > 0 && confirm.length > 0 && pwd === confirm;
  }

  isFieldValid(fieldName: string): boolean {
    const field = this.resetPasswordForm.get(fieldName);
    if (!field || field.invalid) {
      return false;
    }
    if (fieldName === 'confirmMotDePasse') {
      return this.passwordsMatch;
    }
    return !!(field.touched || field.dirty);
  }

  getErrorMessage(fieldName: string): string {
    const field = this.resetPasswordForm.get(fieldName);
    if (!field || !field.errors) {
      return '';
    }

    if (field.hasError('required')) {
      return 'Ce champ est obligatoire.';
    }

    if (field.hasError('minlength')) {
      return 'Minimum 8 caractères requis.';
    }

    if (field.hasError('pattern')) {
      return this.hasUnsupportedPasswordChar
        ? 'Caractère spécial non autorisé (utilisez : @$!%*?&.#_-).'
        : '1 majuscule, 1 minuscule, 1 chiffre et 1 spécial requis.';
    }

    return '';
  }

  // ==================== INDICATEUR DE ROBUSTESSE ====================

  get passwordValue(): string {
    return String(this.resetPasswordForm.get('nouveauMotDePasse')?.value ?? '');
  }

  get showPasswordGuide(): boolean {
    return this.isPasswordFocused || this.passwordValue.length > 0;
  }

  get passwordCriteria(): PasswordCriterion[] {
    const value = this.passwordValue;
    return [
      { label: '8+ car.', met: value.length >= 8 },
      { label: 'Majuscule', met: /[A-Z]/.test(value) },
      { label: 'Minuscule', met: /[a-z]/.test(value) },
      { label: 'Chiffre', met: /\d/.test(value) },
      { label: 'Spécial (@$!%*?&.#_-)', met: /[@$!%*?&.#_-]/.test(value) }
    ];
  }

  get hasUnsupportedPasswordChar(): boolean {
    const value = this.passwordValue;
    return value.length > 0 && /[^A-Za-z\d@$!%*?&.#_-]/.test(value);
  }

  get passwordStrengthLevel(): number {
    if (!this.passwordValue) {
      return 0;
    }
    const metCount = this.passwordCriteria.filter(c => c.met).length;
    if (this.hasUnsupportedPasswordChar) {
      return Math.min(2, Math.max(1, metCount > 2 ? 2 : 1));
    }
    if (metCount === 5) return 4;
    if (metCount >= 4) return 3;
    if (metCount >= 3) return 2;
    return 1;
  }

  get passwordStrengthLabel(): string {
    switch (this.passwordStrengthLevel) {
      case 1: return 'Faible';
      case 2: return 'Moyen';
      case 3: return 'Bon';
      case 4: return 'Excellent';
      default: return '';
    }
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

  private extractErrorMessage(error: HttpErrorResponse, fallback: string): string {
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
