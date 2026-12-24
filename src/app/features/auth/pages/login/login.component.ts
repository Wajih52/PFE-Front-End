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
import { StorageService } from '../../../../core/services/storage.service';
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

type BannerType = 'success' | 'info' | 'warning';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss'
})
export class LoginComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly storage = inject(StorageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly slideDurationMs = 6000;
  private slideTimer: ReturnType<typeof setInterval> | null = null;
  private shakeTimer: ReturnType<typeof setTimeout> | null = null;
  private messageTimer: ReturnType<typeof setTimeout> | null = null;
  private returnUrl: string | null = null;

  protected readonly variables = variables;
  protected readonly currentYear = new Date().getFullYear();

  loginForm: FormGroup;
  isLoading = false;
  errorMessage = '';
  successMessage = '';
  bannerType: BannerType = 'success';
  showPassword = false;
  capsLockActive = false;
  isFormShaking = false;
  logoFailed = false;

  showResendButton = false;
  userEmail = '';
  isResending = false;

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 0;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Scénographie Signature',
      title: 'L’art de sublimer vos instants d’exception',
      subtitle: 'Arches dorées, compositions florales et drapés sur-mesure pour des réceptions inoubliables.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Mobilier de Prestige',
      title: 'Chaque détail façonne l’émotion',
      subtitle: 'Chaises Napoléon, tables d’honneur et salons lounge orchestrés avec raffinement.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Éclairage d’Atmosphère',
      title: 'Des lumières pensées pour émerveiller',
      subtitle: 'Ciels étoilés, guirlandes guinguette et mises en scène architecturales nocturnes.'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Structures Éphémères',
      title: 'Des espaces majestueux à ciel ouvert',
      subtitle: 'Tentes nomades, chapiteaux cristal et pistes de danse modulables partout en Tunisie.'
    }
  ];

  // Particules déterministes (évite toute erreur d'hydratation Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 8, bottom: 12, size: 4, duration: 11, delay: 0, drift: 18 },
    { left: 16, bottom: 28, size: 3, duration: 9, delay: 1.8, drift: -14 },
    { left: 24, bottom: 8, size: 5, duration: 13, delay: 3.1, drift: 22 },
    { left: 33, bottom: 22, size: 2.5, duration: 8.5, delay: 0.7, drift: -12 },
    { left: 41, bottom: 15, size: 4.5, duration: 12, delay: 4.2, drift: 16 },
    { left: 49, bottom: 6, size: 3.5, duration: 10, delay: 2.4, drift: -20 },
    { left: 58, bottom: 18, size: 5, duration: 14, delay: 1.1, drift: 15 },
    { left: 66, bottom: 10, size: 3, duration: 9.5, delay: 3.8, drift: -18 },
    { left: 74, bottom: 26, size: 4, duration: 11.5, delay: 0.4, drift: 24 },
    { left: 82, bottom: 14, size: 2.5, duration: 8.8, delay: 2.9, drift: -16 },
    { left: 89, bottom: 20, size: 4.5, duration: 12.5, delay: 1.5, drift: 12 },
    { left: 93, bottom: 6, size: 3, duration: 10.5, delay: 4.6, drift: -15 },
    { left: 29, bottom: 38, size: 3, duration: 12, delay: 5.2, drift: 14 },
    { left: 71, bottom: 34, size: 3.5, duration: 11, delay: 3.4, drift: -12 }
  ];

  constructor() {
    // Sur le login, seul Validators.required est appliqué au mot de passe
    // pour ne pas bloquer d'anciens comptes ni exposer la politique de sécurité.
    this.loginForm = this.fb.group({
      identifiant: ['', [Validators.required, Validators.minLength(3)]],
      motDePasse: ['', [Validators.required]]
    });
  }

  ngOnInit(): void {
    // Si déjà connecté, rediriger vers le profil
    if (this.authService.isLoggedIn()) {
      this.router.navigate(['/menu-principal']);
      return;
    }

    this.route.queryParams
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.clearMessageTimer();

        const candidateUrl = params['returnUrl'];
        this.returnUrl = this.isSafeReturnUrl(candidateUrl) ? candidateUrl : null;

        // CAS 1 : Vient de s'inscrire
        if (params['registered'] === 'true') {
          this.setBanner(
            "Inscription réussie ! Un email d'activation vous a été envoyé. Vérifiez votre boîte email.",
            'success'
          );
          if (params['email']) {
            this.loginForm.patchValue({ identifiant: String(params['email']).trim() });
          }
        }
        // CAS 2 : Vient de l'activation du compte
        else if (params['activated'] === 'true') {
          this.setBanner(
            'Compte activé avec succès ! Vous pouvez maintenant vous connecter.',
            'success'
          );
          if (params['email']) {
            this.loginForm.patchValue({ identifiant: String(params['email']).trim() });
          }
        }
        // CAS 3 : Erreur d'activation
        else if (params['activated'] === 'false') {
          this.errorMessage = params['error']
            ? this.safeDecode(params['error'])
            : "Erreur lors de l'activation du compte";
        }
        // CAS 4 : Token expiré
        else if (params['expired'] === 'true') {
          this.storage.clear();
          this.errorMessage = 'Votre session a expiré. Veuillez vous reconnecter.';
          this.scheduleBannerClear(2000);
        }
        // CAS 5 : Déconnecté
        else if (params['logout'] === 'true') {
          this.setBanner('Vous avez été déconnecté avec succès.', 'info');
          this.scheduleBannerClear(3000);
        }
        // CAS 6 : Erreur d'accès (ex. collision OAuth2 Google / compte classique)
        else if (params['access'] === 'false') {
          this.errorMessage = params['message']
            ? this.safeDecode(params['message'])
            : 'Cet identifiant est déjà inscrit avec un mot de passe. Veuillez utiliser la connexion classique.';

          if (params['email']) {
            this.loginForm.patchValue({ identifiant: String(params['email']).trim() });
          }
        }
        // CAS 7 : Mot de passe réinitialisé
        else if (params['reset'] === 'true') {
          this.setBanner(
            'Votre mot de passe a été réinitialisé avec succès. Vous pouvez vous connecter.',
            'success'
          );
        }
        // cas 8 : un message informatif
        else if (params['message']) {
          this.setBanner(this.safeDecode(params['message']), 'info');
        }
        // CAS 9 : Erreur générique transmise en query param
        else if (params['error']) {
          this.errorMessage = this.safeDecode(params['error']);
        }

        // Pré-remplissage additionnel de l'identifiant (pseudo ou email)
        const prefillIdentifier = params['pseudo'] || params['email'];
        if (prefillIdentifier && !this.loginForm.get('identifiant')?.value) {
          this.loginForm.patchValue({ identifiant: String(prefillIdentifier).trim() });
        }
      });

    if (this.isBrowser) {
      this.startSlideTimer();
    }
  }

  ngOnDestroy(): void {
    this.stopSlideTimer();
    this.clearMessageTimer();
    if (this.shakeTimer) {
      clearTimeout(this.shakeTimer);
      this.shakeTimer = null;
    }
  }

  // ==================== SOUMISSION ====================

  onSubmit(): void {
    if (this.isLoading) {
      return;
    }

    this.clearMessageTimer();
    this.errorMessage = '';
    this.successMessage = '';
    this.showResendButton = false;

    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      this.triggerFormShake();
      return;
    }

    this.isLoading = true;

    const credentials = {
      identifiant: String(this.loginForm.value.identifiant ?? '').trim(),
      motDePasse: String(this.loginForm.value.motDePasse ?? '')
    };

    this.authService
      .login(credentials)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (user) => {
          this.isLoading = false;

          if (user?.doitChangerMotDePasse) {
            this.router.navigate(['/auth/first-login']);
            return;
          }

          if (this.returnUrl) {
            this.router.navigateByUrl(this.returnUrl);
            return;
          }

          this.router.navigate(['/menu-principal']);
        },
        error: (error: HttpErrorResponse) => {
          console.error('Erreur de connexion', error);
          this.isLoading = false;

          // CAS 1 : Compte non activé
          if (error.error?.error === 'ACCOUNT_NOT_ACTIVATED') {
            this.errorMessage =
              error.error?.message ||
              "Votre compte n'est pas encore activé. Vérifiez votre boîte email.";
            this.showResendButton = true;
            this.userEmail =
              error.error?.email ||
              (credentials.identifiant.includes('@') ? credentials.identifiant : '');
          }
          // CAS 2 : Autres erreurs
          else {
            this.errorMessage =
              error.error?.message || 'Identifiant ou mot de passe incorrect';
            this.showResendButton = false;
          }

          this.triggerFormShake();
        }
      });
  }

  /**
   * Renvoyer l'email d'activation
   */
  resendActivationEmail(): void {
    const emailToUse = (
      this.userEmail || String(this.loginForm.value.identifiant ?? '')
    ).trim();

    if (!emailToUse || this.isResending) {
      return;
    }

    this.clearMessageTimer();
    this.isResending = true;
    this.errorMessage = '';
    this.successMessage = '';

    this.authService
      .resendActivationEmail(emailToUse)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.setBanner(
            "Email d'activation renvoyé ! Vérifiez votre boîte email.",
            'success'
          );
          this.showResendButton = false;
          this.isResending = false;
        },
        error: (error: HttpErrorResponse) => {
          console.error('Erreur lors du renvoi', error);
          this.errorMessage =
            error.error?.message ||
            error.error?.error ||
            "Erreur lors du renvoi de l'email";
          this.isResending = false;
        }
      });
  }

  // ==================== CONTRÔLES FORMULAIRE ====================

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
  }

  clearIdentifiant(): void {
    this.loginForm.get('identifiant')?.setValue('');
    this.loginForm.get('identifiant')?.markAsTouched();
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
    const field = this.loginForm.get(fieldName);
    return !!(field && field.invalid && (field.touched || field.dirty));
  }

  isFieldValid(fieldName: string): boolean {
    const field = this.loginForm.get(fieldName);
    return !!(field && field.valid && (field.touched || field.dirty));
  }

  getErrorMessage(fieldName: string): string {
    const field = this.loginForm.get(fieldName);
    if (field?.hasError('required')) {
      return 'Ce champ est obligatoire';
    }
    if (field?.hasError('minlength')) {
      const minLength = field.errors?.['minlength'].requiredLength;
      return `Minimum ${minLength} caractères`;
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

  private scheduleBannerClear(delayMs: number): void {
    if (!this.isBrowser) {
      return;
    }
    this.clearMessageTimer();
    this.messageTimer = setTimeout(() => {
      this.errorMessage = '';
      this.successMessage = '';
    }, delayMs);
  }

  private clearMessageTimer(): void {
    if (this.messageTimer) {
      clearTimeout(this.messageTimer);
      this.messageTimer = null;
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

  private setBanner(message: string, type: BannerType): void {
    this.successMessage = message;
    this.bannerType = type;
  }

  private safeDecode(value: string): string {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  private isSafeReturnUrl(url: unknown): url is string {
    return (
      typeof url === 'string' &&
      url.startsWith('/') &&
      !url.startsWith('//') &&
      !url.startsWith('/auth/')
    );
  }
}
