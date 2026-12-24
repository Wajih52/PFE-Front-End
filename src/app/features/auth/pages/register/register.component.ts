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
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../../core/services/auth.service';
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

interface GenreOption {
  value: 'Homme' | 'Femme' | 'Autre';
  label: string;
  icon: string;
}

interface PasswordCriterion {
  label: string;
  met: boolean;
}

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './register.component.html',
  styleUrl: './register.component.scss'
})
export class RegisterComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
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

  protected readonly variables = variables;
  protected readonly currentYear = new Date().getFullYear();

  registerForm: FormGroup;

  // États UI
  isLoading = false;
  errorMessage = '';
  successMessage = '';
  showPassword = false;
  isPasswordFocused = false;
  capsLockActive = false;
  isFormShaking = false;
  logoFailed = false;

  // État post-inscription
  registrationComplete = false;
  registeredEmail = '';
  redirectCountdown = this.redirectDurationSec;

  // Options segmentées pour le genre (conformes à l'enum back-end)
  readonly genreOptions: GenreOption[] = [
    { value: 'Homme', label: 'Homme', icon: 'male' },
    { value: 'Femme', label: 'Femme', icon: 'female' },
    { value: 'Autre', label: 'Autre', icon: 'person' }
  ];

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 1;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Espace Privilège',
      title: 'Imaginez des réceptions à votre image',
      subtitle: 'Centralisez vos sélections déco, demandes de devis et confirmations depuis un seul compte.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Collection Prestige',
      title: 'Rejoignez l’univers Elegant Hive',
      subtitle: 'Accédez à notre catalogue complet de mobilier, arts de la table et mises en scène.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Ambiances Lumineuses',
      title: 'Des devis clairs, un suivi transparent',
      subtitle: 'Consultez l’état de vos réservations, paiements et livraisons en temps réel.'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Accompagnement Complet',
      title: 'De l’inspiration jusqu’au jour J',
      subtitle: 'Notre équipe orchestre la livraison, le montage et la reprise partout en Tunisie.'
    }
  ];

  // Particules déterministes (compatibles Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 10, bottom: 14, size: 4, duration: 11.5, delay: 0.3, drift: 16 },
    { left: 19, bottom: 26, size: 3, duration: 9.2, delay: 1.9, drift: -15 },
    { left: 28, bottom: 9, size: 5, duration: 13.4, delay: 3.0, drift: 20 },
    { left: 37, bottom: 24, size: 2.5, duration: 8.6, delay: 0.8, drift: -11 },
    { left: 46, bottom: 12, size: 4.5, duration: 12.2, delay: 4.0, drift: 18 },
    { left: 55, bottom: 7, size: 3.5, duration: 10.4, delay: 2.2, drift: -18 },
    { left: 63, bottom: 20, size: 5, duration: 13.8, delay: 1.3, drift: 14 },
    { left: 72, bottom: 11, size: 3, duration: 9.6, delay: 3.6, drift: -16 },
    { left: 81, bottom: 28, size: 4, duration: 11.2, delay: 0.5, drift: 22 },
    { left: 88, bottom: 15, size: 2.5, duration: 8.9, delay: 2.7, drift: -14 },
    { left: 92, bottom: 22, size: 4.5, duration: 12.6, delay: 1.7, drift: 12 },
    { left: 31, bottom: 36, size: 3, duration: 11.8, delay: 4.9, drift: 15 }
  ];

  constructor() {
    this.registerForm = this.fb.group({
      nom: ['', [Validators.required, this.trimmedMinLength(2), Validators.maxLength(50)]],
      prenom: ['', [Validators.required, this.trimmedMinLength(2), Validators.maxLength(50)]],
      pseudo: [
        '',
        [
          Validators.required,
          Validators.minLength(3),
          Validators.maxLength(20),
          Validators.pattern(/^[a-zA-Z0-9_-]+$/)
        ]
      ],
      email: [
        '',
        [
          Validators.required,
          Validators.email,
          Validators.pattern(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i)
        ]
      ],
      telephone: [
        '',
        [
          Validators.required,
          Validators.pattern(/^[2-9]\d{7}$/)
        ]
      ],
      genre: ['', [Validators.required]],
      adresse: ['', [Validators.maxLength(200)]],
      motDePasse: [
        '',
        [
          Validators.required,
          Validators.minLength(8),
          Validators.pattern(this.passwordRegex)
        ]
      ]
    });
  }

  ngOnInit(): void {
    if (this.authService.isLoggedIn()) {
      this.router.navigate(['/profile']);
      return;
    }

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
    if (this.isLoading || this.registrationComplete) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';

    if (this.registerForm.invalid) {
      this.registerForm.markAllAsTouched();
      this.triggerFormShake();
      return;
    }

    this.isLoading = true;

    const raw = this.registerForm.value;
    const normalizedEmail = String(raw.email ?? '').trim().toLowerCase();
    const cleanedPhone = String(raw.telephone ?? '').replace(/\D/g, '');
    const cleanedAddress = String(raw.adresse ?? '').trim();

    const userData = {
      nom: String(raw.nom ?? '').trim(),
      prenom: String(raw.prenom ?? '').trim(),
      pseudo: String(raw.pseudo ?? '').trim(),
      email: normalizedEmail,
      telephone: Number(cleanedPhone),
      genre: raw.genre,
      adresse: cleanedAddress,
      motDePasse: String(raw.motDePasse ?? '')
    };

    this.authService
      .register(userData)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response: { email?: string; message?: string }) => {
          this.isLoading = false;
          this.registrationComplete = true;
          this.registeredEmail = response?.email || normalizedEmail;
          this.successMessage =
            "Inscription réussie ! Un email d'activation vous a été envoyé. Vérifiez votre boîte email (y compris le dossier spam).";

          // Réinitialisation après avoir capturé l'email à transmettre au login
          this.registerForm.reset();
          this.startRedirectCountdown();
        },
        error: (error: HttpErrorResponse) => {
          console.error("Erreur d'inscription", error);
          this.isLoading = false;

          if (error.error?.message) {
            this.errorMessage = error.error.message;
          } else if (error.error?.errors && typeof error.error.errors === 'object') {
            this.errorMessage = Object.values(error.error.errors)
              .map(val => String(val))
              .join(' · ');
          } else if (typeof error.error === 'string' && error.error.trim()) {
            this.errorMessage = error.error;
          } else {
            this.errorMessage = "Une erreur est survenue lors de l'inscription.";
          }

          this.triggerFormShake();
        }
      });
  }

  goToLogin(): void {
    this.stopRedirectTimer();
    this.router.navigate(['/auth/login'], {
      queryParams: {
        registered: 'true',
        ...(this.registeredEmail ? { email: this.registeredEmail } : {})
      }
    });
  }

  // ==================== CONTRÔLES FORMULAIRE ====================

  onTelephoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    // Autorise le collage avec +, espaces ou tirets puis conserve uniquement les chiffres
    const sanitized = input.value.replace(/\D/g, '').slice(0, 15);
    if (input.value !== sanitized) {
      input.value = sanitized;
    }
    this.registerForm.get('telephone')?.setValue(sanitized);
  }

  markGenreTouched(): void {
    this.registerForm.get('genre')?.markAsTouched();
  }

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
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
    const field = this.registerForm.get(fieldName);
    return !!(field && field.invalid && (field.touched || field.dirty));
  }

  isFieldValid(fieldName: string): boolean {
    const field = this.registerForm.get(fieldName);
    if (!field || field.invalid) {
      return false;
    }
    if (fieldName === 'adresse') {
      return !!(String(field.value ?? '').trim() && (field.touched || field.dirty));
    }
    return (field.touched || field.dirty);
  }

  getErrorMessage(fieldName: string): string {
    const field = this.registerForm.get(fieldName);
    if (!field || !field.errors) {
      return '';
    }

    if (field.hasError('required')) {
      return fieldName === 'genre'
        ? 'Veuillez sélectionner une option.'
        : 'Ce champ est obligatoire.';
    }

    if (field.hasError('minlength')) {
      const minLength = field.errors['minlength'].requiredLength;
      return `Minimum ${minLength} caractères.`;
    }

    if (field.hasError('maxlength')) {
      const maxLength = field.errors['maxlength'].requiredLength;
      return `Maximum ${maxLength} caractères.`;
    }

    if (field.hasError('email')) {
      return "Format d'email invalide.";
    }

    if (field.hasError('pattern')) {
      if (fieldName === 'pseudo') {
        return 'Lettres, chiffres, tirets et underscores uniquement.';
      }
      if (fieldName === 'email') {
        return "Format d'email invalide.";
      }
      if (fieldName === 'telephone') {
        const val = String(field.value ?? '');
        return val.startsWith('0') || val.startsWith('1')
          ? 'Ne commencez pas par 0 ou 1 (8 chiffres).'
          : 'Numéro invalide (8 chiffres requis).';
      }
      if (fieldName === 'motDePasse') {
        return this.hasUnsupportedPasswordChar
          ? 'Caractère spécial non autorisé (utilisez : @$!%*?&.#_-).'
          : '1 majuscule, 1 minuscule, 1 chiffre et 1 spécial requis.';
      }
    }

    return '';
  }

  // ==================== INDICATEUR DE ROBUSTESSE ====================

  get passwordValue(): string {
    return String(this.registerForm.get('motDePasse')?.value ?? '');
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

  get adresseLength(): number {
    return String(this.registerForm.get('adresse')?.value ?? '').length;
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

  private trimmedMinLength(min: number): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      const value = control.value;
      if (value === null || value === undefined || value === '') {
        return null;
      }
      const trimmedLen = String(value).trim().length;
      return trimmedLen >= min
        ? null
        : { minlength: { requiredLength: min, actualLength: trimmedLen } };
    };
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
