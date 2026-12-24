import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  inject
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, map, merge, of, switchMap } from 'rxjs';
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

type VerificationState = 'checking' | 'valid' | 'missing' | 'invalid';

type TokenCheckResult =
  | { status: 'missing' }
  | { status: 'valid' }
  | { status: 'invalid'; message: string; isNetworkError: boolean };

@Component({
  selector: 'app-first-login',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './first-login.component.html',
  styleUrl: './first-login.component.scss'
})
export class FirstLoginComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly retryTrigger$ = new Subject<void>();
  private readonly slideDurationMs = 6000;
  private readonly redirectDurationSec = 3;

  private slideTimer: ReturnType<typeof setInterval> | null = null;
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private isRedirecting = false;

  protected readonly currentYear = new Date().getFullYear();

  // États de vérification du lien
  token = '';
  verificationState: VerificationState = 'checking';
  errorMessage = '';
  isNetworkError = false;
  redirectCountdown = this.redirectDurationSec;
  logoFailed = false;

  // Scène artistique & dynamique (carrousel + parallaxe)
  currentSlideIndex = 2;
  isShowcasePaused = false;
  parallaxX = 0;
  parallaxY = 0;

  readonly slides: AmbientSlide[] = [
    {
      image: 'assets/images/products/decoration.jpg',
      badge: 'Bienvenue',
      title: 'L’excellence événementielle à portée de main',
      subtitle: 'Votre invitation sécurisée est en cours d’authentification.'
    },
    {
      image: 'assets/images/products/chair-napoleon.jpg',
      badge: 'Première Connexion',
      title: 'Un espace préparé sur mesure',
      subtitle: 'Dès vérification, vous pourrez définir votre mot de passe personnel.'
    },
    {
      image: 'assets/images/products/lighting.jpg',
      badge: 'Vérification Sécurisée',
      title: 'Nous préparons votre arrivée',
      subtitle: 'Validation instantanée de votre lien d’activation à usage unique.'
    },
    {
      image: 'assets/images/service-4.jpeg',
      badge: 'Prêt à Commencer',
      title: 'Donnez vie à vos plus beaux événements',
      subtitle: 'Découvrez nos collections et gérez vos réservations en toute sérénité.'
    }
  ];

  // Particules déterministes (compatibles Angular SSR)
  readonly particles: GoldParticle[] = [
    { left: 6, bottom: 12, size: 4, duration: 11.6, delay: 0.3, drift: 16 },
    { left: 16, bottom: 25, size: 3, duration: 9.2, delay: 1.5, drift: -15 },
    { left: 25, bottom: 9, size: 5, duration: 13.1, delay: 2.8, drift: 19 },
    { left: 34, bottom: 21, size: 2.5, duration: 8.7, delay: 0.9, drift: -12 },
    { left: 43, bottom: 14, size: 4.5, duration: 12.2, delay: 3.7, drift: 17 },
    { left: 52, bottom: 8, size: 3.5, duration: 10.1, delay: 2.0, drift: -18 },
    { left: 61, bottom: 19, size: 5, duration: 13.6, delay: 1.1, drift: 14 },
    { left: 70, bottom: 11, size: 3, duration: 9.6, delay: 3.5, drift: -16 },
    { left: 79, bottom: 24, size: 4, duration: 11.4, delay: 0.6, drift: 20 },
    { left: 87, bottom: 15, size: 2.5, duration: 8.9, delay: 2.6, drift: -14 },
    { left: 93, bottom: 22, size: 4.5, duration: 12.3, delay: 1.4, drift: 13 },
    { left: 29, bottom: 35, size: 3, duration: 11.7, delay: 4.5, drift: 15 }
  ];

  ngOnInit(): void {
    if (this.isBrowser) {
      this.startSlideTimer();
    }

    const tokenSource$ = merge(
      this.route.queryParamMap,
      this.retryTrigger$.pipe(map(() => this.route.snapshot.queryParamMap))
    );

    tokenSource$
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        switchMap(params => {
          this.stopRedirectTimer();
          this.isRedirecting = false;
          this.errorMessage = '';
          this.isNetworkError = false;
          this.redirectCountdown = this.redirectDurationSec;

          const rawToken = String(params.get('token') ?? '').trim();
          this.token = rawToken;

          if (!rawToken) {
            return of<TokenCheckResult>({ status: 'missing' });
          }

          this.verificationState = 'checking';
          const httpParams = new HttpParams().set('token', rawToken);

          return this.http
            .get(`${variables.apiUrl}/utilisateurs/verifier-token`, { params: httpParams })
            .pipe(
              map((): TokenCheckResult => ({ status: 'valid' })),
              catchError((err: HttpErrorResponse) => {
                const message = this.extractErrorMessage(
                  err,
                  "Ce lien d'activation est invalide ou a expiré."
                );
                return of<TokenCheckResult>({
                  status: 'invalid',
                  message,
                  isNetworkError: err.status === 0
                });
              })
            );
        })
      )
      .subscribe(result => {
        if (result.status === 'valid') {
          this.verificationState = 'valid';
          this.startRedirectCountdown();
        } else if (result.status === 'missing') {
          this.verificationState = 'missing';
          this.errorMessage = "Aucun lien d'activation n'a été fourni.";
        } else {
          this.verificationState = 'invalid';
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

  goToCreatePassword(): void {
    if (this.isRedirecting || !this.token) {
      return;
    }
    this.isRedirecting = true;
    this.stopRedirectTimer();

    this.router
      .navigate(['/auth/creer-motDePasse'], {
        queryParams: { token: this.token }
      })
      .then(navigated => {
        if (!navigated) {
          this.fallbackToLogin();
        }
      })
      .catch(error => {
        console.error('Navigation error:', error);
        this.fallbackToLogin();
      });
  }

  retryVerification(): void {
    if (this.verificationState === 'checking') {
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

  private fallbackToLogin(): void {
    this.router.navigate(['/auth/login'], { replaceUrl: true });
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
        this.goToCreatePassword();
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
