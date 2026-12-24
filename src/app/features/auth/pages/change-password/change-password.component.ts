import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  inject
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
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
import { variables } from '../../../../core/environement/variables';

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

interface ActivationResponse {
  message?: string;
}

@Component({
  selector: 'app-change-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './change-password.component.html',
  styleUrl: './change-password.component.scss'
})
export class ChangePasswordComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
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

  changePasswordForm: FormGroup;

  // États UI & sécurité
  isLoading = false;
  errorMessage = '';
  successMessage = '';
  showNewPassword = false;
  showConfirmPassword = false;
  isPasswordFocused = false;
  capsLockActive = false;
  isFormShaking = false;
  logoFailed = false;

  // État du token d'activation
  activationToken = '';
  tokenValid = false;
  tokenMissing = false;

  // État post-activation
  activationComplete = false;
  redirectCountdown = this.redirectDurationSec;

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 1;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Bienvenue',
      title: 'Votre espace Elegant Hive vous attend',
      subtitle: 'Finalisez l’activation de votre compte en créant un mot de passe personnel et sécurisé.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Activation de Compte',
      title: 'Dernière étape avant de commencer',
      subtitle: 'Créez votre accès pour découvrir notre univers événementiel et gérer vos projets.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Sécurité Renforcée',
      title: 'Un jeton personnel à usage unique',
      subtitle: 'Ce lien d’invitation est invalidé automatiquement dès la validation de votre mot de passe.'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Accès Immédiat',
      title: 'Prêt pour vos prochains événements',
      subtitle: 'Une fois votre compte activé, connectez-vous directement avec votre identifiant.'
    }
  ];

  // Particules déterministes (compatibles Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 8, bottom: 13, size: 4, duration: 11.2, delay: 0.5, drift: 16 },
    { left: 18, bottom: 26, size: 3, duration: 9.4, delay: 1.8, drift: -15 },
    { left: 27, bottom: 10, size: 5, duration: 13.0, delay: 2.6, drift: 20 },
    { left: 36, bottom: 22, size: 2.5, duration: 8.8, delay: 0.9, drift: -13 },
    { left: 45, bottom: 14, size: 4.5, duration: 12.1, delay: 3.9, drift: 17 },
    { left: 54, bottom: 9, size: 3.5, duration: 10.4, delay: 2.1, drift: -17 },
    { left: 63, bottom: 19, size: 5, duration: 13.5, delay: 1.2, drift: 13 },
    { left: 72, bottom: 12, size: 3, duration: 9.8, delay: 3.4, drift: -16 },
    { left: 81, bottom: 24, size: 4, duration: 11.5, delay: 0.6, drift: 21 },
    { left: 89, bottom: 16, size: 2.5, duration: 8.9, delay: 2.7, drift: -14 },
    { left: 94, bottom: 23, size: 4.5, duration: 12.4, delay: 1.5, drift: 12 },
    { left: 32, bottom: 36, size: 3, duration: 11.6, delay: 4.6, drift: 15 }
  ];

  private readonly passwordMatchValidator: ValidatorFn = (
    group: AbstractControl
  ): ValidationErrors | null => {
    const newPassword = String(group.get('nouveauMotDePasse')?.value ?? '');
    const confirmPassword = String(group.get('confirmationMotDePasse')?.value ?? '');
    if (!confirmPassword) {
      return null;
    }
    return newPassword === confirmPassword ? null : { passwordMismatch: true };
  };

  constructor() {
    this.changePasswordForm = this.fb.group(
      {
        nouveauMotDePasse: [
          '',
          [
            Validators.required,
            Validators.minLength(8),
            Validators.pattern(this.passwordRegex)
          ]
        ],
        confirmationMotDePasse: ['', [Validators.required]]
      },
      { validators: this.passwordMatchValidator }
    );
  }

  ngOnInit(): void {
    if (this.isBrowser) {
      this.startSlideTimer();
    }

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.stopRedirectTimer();
        this.activationComplete = false;
        this.successMessage = '';
        this.errorMessage = '';

        const rawToken = String(params.get('token') ?? '').trim();
        this.activationToken = rawToken;

        if (!rawToken) {
          this.tokenMissing = true;
          this.tokenValid = false;
          this.errorMessage =
            'Aucun lien d’activation n’a été détecté. Veuillez utiliser le lien reçu par e-mail.';
          return;
        }

        this.tokenMissing = false;
        this.tokenValid = true;
        this.changePasswordForm.reset();
        this.changePasswordForm.enable();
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
    if (this.isLoading || this.activationComplete || !this.tokenValid || !this.activationToken) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';

    if (this.changePasswordForm.invalid) {
      this.changePasswordForm.markAllAsTouched();
      this.triggerFormShake();
      return;
    }

    this.isLoading = true;

    const payload = {
      token: this.activationToken,
      nouveauMotDePasse: String(this.changePasswordForm.value.nouveauMotDePasse ?? '')
    };

    this.http
      .post<ActivationResponse>(`${variables.apiUrl}/utilisateurs/activer-compte`, payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.isLoading = false;
          this.activationComplete = true;
          this.successMessage =
            (typeof response === 'object' && response?.message) ||
            'Votre compte a été activé avec succès !';

          this.changePasswordForm.disable();
          this.startRedirectCountdown();
        },
        error: (error: HttpErrorResponse) => {
          console.error('Erreur activation du compte', error);
          this.isLoading = false;

          const message = this.extractErrorMessage(
            error,
            'Une erreur est survenue lors de l’activation. Veuillez réessayer.'
          );
          const normalized = message.toLowerCase();

          const isTokenFailure =
            normalized.includes('token') ||
            normalized.includes('expir') ||
            normalized.includes('lien') ||
            normalized.includes('introuvable') ||
            normalized.includes('déjà activé') ||
            normalized.includes('deja active') ||
            (error.status === 400 && !normalized.includes('mot de passe'));

          if (isTokenFailure) {
            this.tokenValid = false;
            this.errorMessage =
              error.error?.message ||
              'Ce lien d’activation est invalide ou a expiré.';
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
        activated: 'true',
        message: 'Compte activé ! Vous pouvez maintenant vous connecter'
      }
    });
  }

  // ==================== CONTRÔLES FORMULAIRE ====================

  togglePasswordVisibility(field: 'new' | 'confirm'): void {
    if (field === 'new') {
      this.showNewPassword = !this.showNewPassword;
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
    const field = this.changePasswordForm.get(fieldName);
    return !!(field && field.invalid && (field.touched || field.dirty));
  }

  hasMismatchError(): boolean {
    const confirm = this.changePasswordForm.get('confirmationMotDePasse');
    const hasValue = String(confirm?.value ?? '').length > 0;
    return !!(
      this.changePasswordForm.hasError('passwordMismatch') &&
      hasValue &&
      (confirm?.touched || confirm?.dirty)
    );
  }

  get passwordsMatch(): boolean {
    const pwd = String(this.changePasswordForm.get('nouveauMotDePasse')?.value ?? '');
    const confirm = String(this.changePasswordForm.get('confirmationMotDePasse')?.value ?? '');
    return pwd.length > 0 && confirm.length > 0 && pwd === confirm;
  }

  isFieldValid(fieldName: string): boolean {
    const field = this.changePasswordForm.get(fieldName);
    if (!field || field.invalid) {
      return false;
    }
    if (fieldName === 'confirmationMotDePasse') {
      return this.passwordsMatch;
    }
    return !!(field.touched || field.dirty);
  }

  getErrorMessage(fieldName: string): string {
    const field = this.changePasswordForm.get(fieldName);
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
    return String(this.changePasswordForm.get('nouveauMotDePasse')?.value ?? '');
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
