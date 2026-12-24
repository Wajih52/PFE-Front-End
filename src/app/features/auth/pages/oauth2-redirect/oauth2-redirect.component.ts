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
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, map, merge, of, switchMap } from 'rxjs';
import { StorageService } from '../../../../core/services/storage.service';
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

type OAuthViewState = 'loading' | 'success' | 'missing' | 'oauth' | 'invalid';

type OAuthResult =
  | { status: 'success' }
  | {
  status: 'error';
  state: 'missing' | 'oauth' | 'invalid';
  message: string;
  isNetworkError: boolean;
};

@Component({
  selector: 'app-oauth2-redirect',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './oauth2-redirect.component.html',
  styleUrl: './oauth2-redirect.component.scss'
})
export class OAuth2RedirectComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly storage = inject(StorageService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly retryTrigger$ = new Subject<void>();
  private readonly slideDurationMs = 6000;
  private readonly redirectDurationSec = 2;

  private slideTimer: ReturnType<typeof setInterval> | null = null;
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private isRedirecting = false;

  protected readonly currentYear = new Date().getFullYear();

  // États OAuth2
  authState: OAuthViewState = 'loading';
  errorMessage = '';
  isNetworkError = false;
  redirectCountdown = this.redirectDurationSec;
  logoFailed = false;

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 0;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Connexion Google',
      title: 'Bienvenue dans votre espace Elegant Hive',
      subtitle: 'Finalisation sécurisée de votre authentification Google en cours.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Accès Instantané',
      title: 'Retrouvez tous vos événements',
      subtitle: 'Vos réservations, devis et favoris sont synchronisés automatiquement.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Sécurité OAuth2',
      title: 'Authentification vérifiée et chiffrée',
      subtitle: 'Aucun mot de passe Google n’est stocké sur notre plateforme.'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Expérience Fluide',
      title: 'Préparez vos prochaines réceptions',
      subtitle: 'Redirection automatique vers votre profil personnel dès la vérification terminée.'
    }
  ];

  // Particules déterministes (compatibles Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 7, bottom: 11, size: 4, duration: 11.4, delay: 0.4, drift: 17 },
    { left: 17, bottom: 26, size: 3, duration: 9.3, delay: 1.6, drift: -14 },
    { left: 26, bottom: 9, size: 5, duration: 13.0, delay: 2.7, drift: 19 },
    { left: 35, bottom: 22, size: 2.5, duration: 8.8, delay: 0.8, drift: -13 },
    { left: 44, bottom: 13, size: 4.5, duration: 12.1, delay: 3.8, drift: 16 },
    { left: 53, bottom: 8, size: 3.5, duration: 10.2, delay: 2.1, drift: -17 },
    { left: 62, bottom: 20, size: 5, duration: 13.5, delay: 1.2, drift: 14 },
    { left: 71, bottom: 11, size: 3, duration: 9.7, delay: 3.4, drift: -16 },
    { left: 80, bottom: 25, size: 4, duration: 11.3, delay: 0.5, drift: 21 },
    { left: 88, bottom: 15, size: 2.5, duration: 8.9, delay: 2.6, drift: -15 },
    { left: 93, bottom: 22, size: 4.5, duration: 12.4, delay: 1.5, drift: 12 },
    { left: 31, bottom: 36, size: 3, duration: 11.6, delay: 4.7, drift: 15 }
  ];

  ngOnInit(): void {
    // N'exécuter le flux OAuth2 et les animations que côté navigateur
    if (!this.isBrowser) {
      return;
    }

    this.startSlideTimer();

    const paramsSource$ = merge(
      this.route.queryParamMap,
      this.retryTrigger$.pipe(map(() => this.route.snapshot.queryParamMap))
    );

    paramsSource$
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        switchMap(params => {
          this.stopRedirectTimer();
          this.isRedirecting = false;
          this.errorMessage = '';
          this.isNetworkError = false;
          this.redirectCountdown = this.redirectDurationSec;

          const rawError = String(params.get('error') ?? '').trim();
          const rawToken = String(params.get('token') ?? '').trim();

          if (rawError) {
            console.error('Erreur OAuth2:', rawError);
            return of<OAuthResult>({
              status: 'error',
              state: 'oauth',
              message: this.formatOAuthError(rawError),
              isNetworkError: false
            });
          }

          if (!rawToken) {
            return of<OAuthResult>({
              status: 'error',
              state: 'missing',
              message: 'Token manquant. Veuillez réessayer la connexion avec Google.',
              isNetworkError: false
            });
          }

          this.authState = 'loading';
          this.storage.saveToken(rawToken);

          // Charger les informations utilisateur immédiatement
          return this.authService.loadCurrentUser().pipe(
            map((): OAuthResult => ({ status: 'success' })),
            catchError((error: HttpErrorResponse) => {
              console.error("Erreur lors du chargement de l'utilisateur OAuth2:", error);

              if (error.status === 401) {
               this.storage.clear();
                return of<OAuthResult>({
                  status: 'error',
                  state: 'invalid',
                  message: 'Token invalide ou expiré. Veuillez vous reconnecter.',
                  isNetworkError: false
                });
              }

              return of<OAuthResult>({
                status: 'error',
                state: 'invalid',
                message: this.extractErrorMessage(
                  error,
                  'Impossible de charger les informations utilisateur.'
                ),
                isNetworkError: error.status === 0
              });
            })
          );
        })
      )
      .subscribe(result => {
        if (result.status === 'success') {
          this.authState = 'success';
          this.startRedirectCountdown();
        } else {
          this.authState = result.state;
          this.errorMessage = result.message;
          this.isNetworkError = result.isNetworkError;
        }
      });
  }

  ngOnDestroy(): void {
    this.stopSlideTimer();
    this.stopRedirectTimer();
  }

  // ==================== ACTIONS ====================

  goToProfile(): void {
    if (this.isRedirecting) {
      return;
    }
    this.isRedirecting = true;
    this.stopRedirectTimer();
    this.router.navigate(['/profile'], { replaceUrl: true });
  }

  goToLogin(): void {
    this.stopRedirectTimer();
    this.router.navigate(['/auth/login'], { replaceUrl: true });
  }

  retryLoadProfile(): void {
    if (this.authState === 'loading') {
      return;
    }
    this.retryTrigger$.next();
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

  private formatOAuthError(rawError: string): string {
    switch (rawError.toLowerCase()) {
      case 'access_denied':
        return 'Vous avez annulé la connexion avec Google.';
      case 'invalid_token':
      case 'expired_token':
        return 'Le jeton d’authentification Google est invalide ou a expiré.';
      case 'server_error':
      case 'temporarily_unavailable':
        return 'Le service d’authentification Google est momentanément indisponible.';
      default:
        return rawError;
    }
  }

  private extractErrorMessage(error: HttpErrorResponse, fallback: string): string {
    if (error.status === 0) {
      return 'Impossible de contacter le serveur. Vérifiez votre connexion puis réessayez.';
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
        this.goToProfile();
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
}
