import {
  Component,
  DestroyRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, finalize, of } from 'rxjs';
import { StorageService } from '../../core/services/storage.service';
import { AuthService } from '../../core/services/auth.service';

interface AmbientSlide {
  image: string;
  alt: string;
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

interface ActionConfig {
  label: string;
  icon: string;
  commands: string[];
  fragment?: string;
}

@Component({
  selector: 'app-access-denied',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './access-denied.component.html',
  styleUrl: './access-denied.component.scss'
})
export class AccessDeniedComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly storage = inject(StorageService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly slideDurationMs = 5500;
  private slideTimer: ReturnType<typeof setInterval> | null = null;

  readonly currentYear = new Date().getFullYear();

  // États UI & contexte utilisateur
  readonly logoFailed = signal<boolean>(false);
  readonly isAuthenticated = signal<boolean>(false);
  readonly isSwitchingAccount = signal<boolean>(false);
  readonly userRoles = signal<string[]>([]);
  readonly userRoleLabel = signal<string>('');
  readonly attemptedPath = signal<string>('');
  readonly reasonCode = signal<string>('');

  // Scène artistique (alignée sur LandingComponent)
  readonly currentSlideIndex = signal<number>(0);
  readonly parallaxX = signal<number>(0);
  readonly parallaxY = signal<number>(0);

  readonly slides: AmbientSlide[] = [
    { image: 'assets/images/hero-wedding.jpg', alt: 'Scénographie de mariage Elegant Hive' },
    { image: 'assets/images/mariage-2.jpg', alt: 'Réception de prestige aménagée' },
    { image: 'assets/images/products/decoration.jpg', alt: 'Décoration florale et arches dorées' },
    { image: 'assets/images/products/lighting.jpg', alt: 'Mise en lumière d’atmosphère' }
  ];

  // Particules déterministes (compatibles Angular SSR / Prerender)
  readonly particles: GoldParticle[] = [
    { left: 8, bottom: 10, size: 4, duration: 11.2, delay: 0.2, drift: 16 },
    { left: 17, bottom: 24, size: 3, duration: 9.4, delay: 1.5, drift: -14 },
    { left: 26, bottom: 8, size: 5, duration: 13.0, delay: 2.6, drift: 18 },
    { left: 36, bottom: 21, size: 2.5, duration: 8.8, delay: 0.8, drift: -12 },
    { left: 45, bottom: 12, size: 4, duration: 12.1, delay: 3.6, drift: 15 },
    { left: 55, bottom: 9, size: 3.5, duration: 10.4, delay: 2.0, drift: -17 },
    { left: 64, bottom: 22, size: 4.5, duration: 13.4, delay: 1.1, drift: 14 },
    { left: 73, bottom: 11, size: 3, duration: 9.8, delay: 3.2, drift: -15 },
    { left: 82, bottom: 26, size: 4, duration: 11.5, delay: 0.5, drift: 20 },
    { left: 91, bottom: 14, size: 2.5, duration: 9.1, delay: 2.4, drift: -13 },
    { left: 12, bottom: 38, size: 3, duration: 12.6, delay: 4.1, drift: 14 },
    { left: 88, bottom: 36, size: 3.5, duration: 10.9, delay: 3.8, drift: -12 }
  ];

  // Droits dérivés pour éviter toute boucle vers /access-denied
  readonly canCreateReclamation = computed<boolean>(() =>
    this.userRoles().some(r => ['EMPLOYE', 'MANAGER', 'CLIENT'].includes(r))
  );

  readonly isAdminOnly = computed<boolean>(() =>
    this.userRoles().includes('ADMIN') && !this.canCreateReclamation()
  );

  readonly hasNoActiveRole = computed<boolean>(() =>
    this.isAuthenticated() && this.userRoles().length === 0
  );

  readonly statusBadgeLabel = computed<string>(() => {
    const reason = this.reasonCode();
    if (reason === 'role') return 'Permissions insuffisantes';
    if (reason === 'forbidden') return 'Requête non autorisée';
    return 'Erreur 403 · Accès refusé';
  });

  readonly descriptionText = computed<string>(() => {
    if (this.hasNoActiveRole()) {
      return 'Aucun rôle actif n’est actuellement attribué à votre compte. Veuillez contacter l’agence pour vérifier vos droits d’accès.';
    }
    if (this.isAuthenticated()) {
      return 'Votre compte ne dispose pas des autorisations requises pour consulter cette ressource. Votre session reste active.';
    }
    return 'Vous devez disposer des permissions nécessaires pour accéder à cette page. Connectez-vous avec un compte autorisé ou retournez à la vitrine.';
  });

  readonly primaryAction = computed<ActionConfig>(() => {
    if (!this.isAuthenticated() || this.hasNoActiveRole()) {
      return {
        label: 'Retour à l’accueil',
        icon: 'home',
        commands: ['/home']
      };
    }
    return {
      label: 'Retour à mon espace',
      icon: 'space_dashboard',
      commands: ['/menu-principal']
    };
  });

  readonly secondaryAction = computed<ActionConfig>(() => {
    if (this.canCreateReclamation()) {
      return {
        label: 'Contacter l’admin',
        icon: 'support_agent',
        commands: ['/reclamations/nouvelle-reclamation']
      };
    }
    if (this.isAdminOnly()) {
      return {
        label: 'Réclamations',
        icon: 'inbox',
        commands: ['/admin/reclamations']
      };
    }
    if (this.hasNoActiveRole()) {
      return {
        label: 'Contacter l’agence',
        icon: 'mail',
        commands: ['/home'],
        fragment: 'contact'
      };
    }
    return {
      label: 'Se connecter',
      icon: 'login',
      commands: ['/auth/login']
    };
  });

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.attemptedPath.set(this.sanitizePath(params.get('from')));
        this.reasonCode.set((params.get('reason') || '').trim().toLowerCase());
      });

    if (!this.isBrowser) {
      return;
    }

    this.detectUserContext();
    this.startSlideTimer();
  }

  ngOnDestroy(): void {
    this.clearSlideTimer();
  }

  // ==================== ACTIONS ====================

  triggerPrimaryAction(): void {
    this.navigateToAction(this.primaryAction());
  }

  triggerSecondaryAction(): void {
    this.navigateToAction(this.secondaryAction());
  }

  navigateToHome(): void {
    this.router.navigate(['/home']);
  }

  switchAccount(): void {
    if (this.isSwitchingAccount()) return;
    this.isSwitchingAccount.set(true);

    this.authService
      .logout()
      .pipe(
        catchError(() => {
          this.storage.clear();
          return of(null);
        }),
        finalize(() => this.isSwitchingAccount.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.router.navigate(['/auth/login']);
      });
  }

  onLogoError(): void {
    this.logoFailed.set(true);
  }

  onSlideImageError(slide: AmbientSlide): void {
    slide.imageFailed = true;
  }

  onMouseMove(event: MouseEvent): void {
    if (!this.isBrowser) return;
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const offsetX = (event.clientX - rect.left) / rect.width - 0.5;
    const offsetY = (event.clientY - rect.top) / rect.height - 0.5;
    this.parallaxX.set(Number((offsetX * 18).toFixed(2)));
    this.parallaxY.set(Number((offsetY * 14).toFixed(2)));
  }

  onMouseLeave(): void {
    this.parallaxX.set(0);
    this.parallaxY.set(0);
  }

  // ==================== HELPERS ====================

  private detectUserContext(): void {
    if (!this.storage.isLoggedIn()) {
      this.isAuthenticated.set(false);
      this.userRoles.set([]);
      this.userRoleLabel.set('Visiteur non connecté');
      return;
    }

    const user = this.storage.getUser();
    const roles = this.normalizeRoles(user?.roles);

    this.isAuthenticated.set(true);
    this.userRoles.set(roles);
    this.userRoleLabel.set(this.resolveRoleLabel(roles));
  }

  private normalizeRoles(rawRoles: unknown): string[] {
    if (!Array.isArray(rawRoles)) return [];
    const normalized = rawRoles
      .map((role: any) =>
        String(role?.nom ?? role ?? '')
          .trim()
          .toUpperCase()
          .replace(/^ROLE_/, '')
      )
      .filter(Boolean);
    return Array.from(new Set(normalized));
  }

  private resolveRoleLabel(roles: string[]): string {
    if (roles.includes('ADMIN')) return 'Administrateur';
    if (roles.includes('MANAGER')) return 'Manager';
    if (roles.includes('EMPLOYE')) return 'Employé';
    if (roles.includes('CLIENT')) return 'Client';
    return 'Aucun rôle actif';
  }

  private navigateToAction(action: ActionConfig): void {
    this.router.navigate(action.commands, { fragment: action.fragment }).then(() => {
      if (this.isBrowser && action.fragment) {
        setTimeout(() => {
          document
            .getElementById(action.fragment!)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 150);
      }
    });
  }

  private sanitizePath(raw: string | null): string {
    if (!raw) return '';
    const cleaned = raw.split('?')[0].split('#')[0].trim();
    if (!cleaned.startsWith('/') || cleaned.startsWith('//')) return '';
    return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
  }

  private startSlideTimer(): void {
    this.clearSlideTimer();
    this.slideTimer = setInterval(() => {
      this.currentSlideIndex.update(index => (index + 1) % this.slides.length);
    }, this.slideDurationMs);
  }

  private clearSlideTimer(): void {
    if (this.slideTimer) {
      clearInterval(this.slideTimer);
      this.slideTimer = null;
    }
  }
}
