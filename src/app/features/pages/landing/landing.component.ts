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
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of, timeout } from 'rxjs';
import { StorageService } from '../../../core/services/storage.service';
import { JwtHelperService } from '../../../core/services/jwt-helper.service';
import { AuthService } from '../../../core/services/auth.service';
import { StatutCompte, UserResponse } from '../../../core/models/user.model';

type StatusTone = 'gold' | 'employe' | 'warning';
type StepState = 'pending' | 'active' | 'done' | 'warn';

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

interface RedirectTarget {
  commands: string[];
  queryParams?: Record<string, string>;
}

interface QuickAction {
  label: string;
  icon: string;
  commands: string[];
  queryParams?: Record<string, string>;
}

@Component({
  selector: 'app-landing',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './landing.component.html',
  styleUrl: './landing.component.scss'
})
export class LandingComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly storage = inject(StorageService);
  private readonly jwtHelper = inject(JwtHelperService);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly tickMs = 50;
  private readonly slideDurationMs = 10000;
  private initTimer: ReturnType<typeof setTimeout> | null = null;
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private slideTimer: ReturnType<typeof setInterval> | null = null;
  private initialPath = '/';

  readonly currentYear = new Date().getFullYear();
  readonly ringRadius = 56;
  readonly ringCircumference = 2 * Math.PI * this.ringRadius;

  // États UI & diagnostic
  readonly logoFailed = signal<boolean>(false);
  readonly isPaused = signal<boolean>(false);
  readonly isRedirecting = signal<boolean>(false);
  readonly isChecking = signal<boolean>(true);
  readonly isUnknownRoute = signal<boolean>(false);
  readonly attemptedPath = signal<string>('');
  readonly statusTone = signal<StatusTone>('gold');

  readonly badgeIcon = signal<string>('auto_awesome');
  readonly badgeLabel = signal<string>('Portail Officiel');
  readonly headline = signal<string>('Elegant Hive');
  readonly subtitle = signal<string>('Vérification de votre session en cours…');
  readonly destinationLabel = signal<string>('Préparation de votre espace');
  readonly stepStates = signal<[StepState, StepState, StepState]>([
    'active',
    'pending',
    'pending'
  ]);

  readonly primaryTarget = signal<RedirectTarget>({ commands: ['/home'] });
  readonly primaryActionLabel = signal<string>('Continuer');
  readonly primaryActionIcon = signal<string>('arrow_forward');
  readonly secondaryAction = signal<QuickAction | null>(null);

  // Progression du compte à rebours
  readonly elapsedMs = signal<number>(0);
  readonly totalDurationMs = signal<number>(2200);

  readonly redirectProgress = computed<number>(() => {
    const total = this.totalDurationMs();
    if (total <= 0) return 100;
    return Math.min(100, Math.max(0, (this.elapsedMs() / total) * 100));
  });

  readonly ringDashOffset = computed<number>(() => {
    return this.ringCircumference * (1 - this.redirectProgress() / 100);
  });

  readonly remainingSeconds = computed<number>(() => {
    const remaining = Math.max(0, this.totalDurationMs() - this.elapsedMs());
    return Math.ceil(remaining / 1000);
  });

  // Scène artistique (carrousel + parallaxe + poussière dorée)
  readonly currentSlideIndex = signal<number>(0);
  readonly parallaxX = signal<number>(0);
  readonly parallaxY = signal<number>(0);

  readonly slides: AmbientSlide[] = [
    { image: 'assets/images/hero-wedding.jpg', alt: 'Scénographie de mariage Elegant Hive' },
    { image: 'assets/images/mariage-2.jpg', alt: 'Réception de prestige aménagée' },
    { image: 'assets/images/products/decoration.jpg', alt: 'Décoration florale et arches dorées' },
    { image: 'assets/images/products/lighting.jpg', alt: 'Mise en lumière d’atmosphère' }
  ];

  // Particules déterministes (compatibles Angular SSR)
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

  ngOnInit(): void {
    this.initialPath = this.extractCleanPath(this.router.url);
    const unknown = this.initialPath !== '/' && this.initialPath !== '/landing';
    this.isUnknownRoute.set(unknown);
    this.attemptedPath.set(unknown ? this.formatAttemptedPath(this.initialPath) : '');

    if (unknown) {
      this.badgeIcon.set('explore_off');
      this.badgeLabel.set('Adresse introuvable');
    }

    // Ne jamais accéder au localStorage ni rediriger pendant le rendu SSR
    if (!this.isBrowser) {
      return;
    }

    this.startSlideTimer();

    // Court délai pour laisser Angular finaliser l'hydratation sans écart SSR
    this.initTimer = setTimeout(() => {
      this.evaluateSessionAndPrepareRedirect();
    }, 120);
  }

  ngOnDestroy(): void {
    this.clearInitTimer();
    this.clearRedirectTimer();
    this.clearSlideTimer();
  }

  // ==================== ACTIONS UTILISATEUR ====================

  triggerPrimaryAction(): void {
    this.navigateTo(this.primaryTarget());
  }

  triggerSecondaryAction(): void {
    const action = this.secondaryAction();
    if (!action) return;
    this.navigateTo({
      commands: action.commands,
      queryParams: action.queryParams
    });
  }

  togglePause(): void {
    if (this.isChecking() || this.isRedirecting()) return;

    const nextPaused = !this.isPaused();
    this.isPaused.set(nextPaused);

    if (nextPaused) {
      this.clearRedirectTimer();
    } else {
      this.startRedirectTimer();
    }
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

  // ==================== LOGIQUE DE ROUTAGE ====================

  private evaluateSessionAndPrepareRedirect(): void {
    // Vérification du token brut AVANT getToken() pour détecter explicitement l'expiration
    const rawToken = this.storage.getRawToken();

    // Cas 1 : Visiteur non connecté
    if (!rawToken) {
      this.applyGuestState();
      return;
    }

    // Cas 2 : Session présente mais token JWT expiré ou invalide
    if (this.jwtHelper.isTokenExpired(rawToken)) {
      this.storage.clear();
      this.applyExpiredState();
      return;
    }

    // Cas 3 : Token valide + profil utilisateur déjà présent en cache local
    const cachedUser = this.storage.getUser();
    if (cachedUser) {
      this.applyAuthenticatedState(cachedUser);
      return;
    }

    // Cas 4 : Token valide mais profil manquant -> rechargement silencieux via /utilisateurs/me
    this.stepStates.set(['done', 'active', 'pending']);
    this.subtitle.set('Récupération sécurisée de votre profil…');
    this.destinationLabel.set('Synchronisation du compte');

    this.authService
      .loadCurrentUser()
      .pipe(
        timeout(6000),
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null))
      )
      .subscribe(user => {
        if (user) {
          this.applyAuthenticatedState(user);
        } else {
          this.storage.clear();
          this.applyExpiredState();
        }
      });
  }

  private applyGuestState(): void {
    const unknown = this.isUnknownRoute();
    this.isChecking.set(false);
    this.statusTone.set(unknown ? 'warning' : 'gold');
    this.stepStates.set(unknown ? ['warn', 'done', 'active'] : ['done', 'done', 'active']);

    if (unknown) {
      this.badgeIcon.set('explore_off');
      this.badgeLabel.set('Page introuvable');
      this.headline.set('Chemin égaré');
      this.subtitle.set(
        'Cette adresse n’existe pas ou a été déplacée. Retour vers la vitrine Elegant Hive.'
      );
      this.totalDurationMs.set(3400);
    } else {
      this.badgeIcon.set('auto_awesome');
      this.badgeLabel.set('Événementiel & Prestige');
      this.headline.set('Elegant Hive');
      this.subtitle.set(
        'L’art de sublimer vos mariages, réceptions et événements sur-mesure.'
      );
      this.totalDurationMs.set(2200);
    }

    this.destinationLabel.set('Accueil public (/home)');
    this.primaryTarget.set({ commands: ['/home'] });
    this.primaryActionLabel.set('Découvrir la vitrine');
    this.primaryActionIcon.set('home');
    this.secondaryAction.set({
      label: 'Se connecter',
      icon: 'login',
      commands: ['/auth/login']
    });

    this.startRedirectTimer();
  }

  private applyExpiredState(): void {
    this.isChecking.set(false);
    this.statusTone.set('warning');
    this.stepStates.set(['warn', 'pending', 'active']);
    this.badgeIcon.set('history_toggle_off');
    this.badgeLabel.set('Session expirée');
    this.headline.set('Reconnectez-vous');
    this.subtitle.set(
      'Par mesure de sécurité, votre session a pris fin. Redirection vers la connexion.'
    );
    this.destinationLabel.set('Page de connexion');
    this.primaryTarget.set({
      commands: ['/auth/login'],
      queryParams: { expired: 'true' }
    });
    this.primaryActionLabel.set('Se reconnecter');
    this.primaryActionIcon.set('login');
    this.secondaryAction.set({
      label: 'Voir la vitrine',
      icon: 'home',
      commands: ['/home']
    });
    this.totalDurationMs.set(3200);

    this.startRedirectTimer();
  }

  private applyAuthenticatedState(user: UserResponse): void {
    this.isChecking.set(false);

    // Cas 5 : Compte désactivé, suspendu ou archivé
    if (user.etatCompte && user.etatCompte !== StatutCompte.ACTIVE) {
      this.storage.clear();
      this.statusTone.set('warning');
      this.stepStates.set(['done', 'warn', 'active']);
      this.badgeIcon.set('gpp_maybe');
      this.badgeLabel.set('Compte inactif');
      this.headline.set('Accès restreint');
      this.subtitle.set(
        'Votre compte n’est actuellement pas actif. Veuillez contacter l’agence ou vous reconnecter.'
      );
      this.destinationLabel.set('Page de connexion');
      this.primaryTarget.set({ commands: ['/auth/login'] });
      this.primaryActionLabel.set('Retour à la connexion');
      this.primaryActionIcon.set('login');
      this.secondaryAction.set({
        label: 'Accueil public',
        icon: 'home',
        commands: ['/home']
      });
      this.totalDurationMs.set(3600);
      this.startRedirectTimer();
      return;
    }

    // Cas 6 : Changement de mot de passe obligatoire (aligné avec login.component.ts)
    if (user.doitChangerMotDePasse) {
      this.statusTone.set('warning');
      this.stepStates.set(['done', 'warn', 'active']);
      this.badgeIcon.set('lock_reset');
      this.badgeLabel.set('Action requise');
      this.headline.set('Sécurisez votre compte');
      this.subtitle.set(
        'Vous devez définir votre mot de passe avant d’accéder à votre espace personnel.'
      );
      this.destinationLabel.set('Première connexion');
      this.primaryTarget.set({ commands: ['/auth/first-login'] });
      this.primaryActionLabel.set('Continuer l’activation');
      this.primaryActionIcon.set('arrow_forward');
      this.secondaryAction.set(null);
      this.totalDurationMs.set(2600);
      this.startRedirectTimer();
      return;
    }

    // Cas 7 : Utilisateur actif -> profilage par rôle (priorité identique au menu principal)
    const roles = this.normalizeRoles(user.roles);
    const roleMeta = this.resolveRoleMeta(roles);
    const unknown = this.isUnknownRoute();
    const firstName = user.prenom?.trim() || user.pseudo?.trim() || '';

    this.statusTone.set(roleMeta.tone);
    this.stepStates.set(unknown ? ['done', 'done', 'warn'] : ['done', 'done', 'active']);

    if (unknown) {
      this.badgeIcon.set('explore_off');
      this.badgeLabel.set(`Page introuvable · ${roleMeta.label}`);
      this.headline.set('Page introuvable');
      this.subtitle.set(
        `Cette adresse n’existe pas. Nous vous redirigeons vers votre ${roleMeta.destinationText}.`
      );
      this.totalDurationMs.set(3200);
    } else {
      this.badgeIcon.set(roleMeta.icon);
      this.badgeLabel.set(roleMeta.label);
      this.headline.set(firstName ? `Bon retour, ${firstName}` : 'Bienvenue');
      this.subtitle.set(
        `Session vérifiée. Ouverture de votre ${roleMeta.destinationText}…`
      );
      this.totalDurationMs.set(2200);
    }

    this.destinationLabel.set(roleMeta.destinationLabel);
    this.primaryTarget.set({ commands: [roleMeta.primaryRoute] });
    this.primaryActionLabel.set(roleMeta.primaryLabel);
    this.primaryActionIcon.set('arrow_forward');
    this.secondaryAction.set(roleMeta.shortcut);

    this.startRedirectTimer();
  }

  private resolveRoleMeta(roles: string[]): {
    label: string;
    icon: string;
    tone: StatusTone;
    primaryRoute: string;
    primaryLabel: string;
    destinationText: string;
    destinationLabel: string;
    shortcut: QuickAction;
  } {
    if (roles.includes('ADMIN')) {
      return {
        label: 'Administrateur',
        icon: 'shield_person',
        tone: 'gold',
        primaryRoute: '/menu-principal',
        primaryLabel: 'Ouvrir mon espace',
        destinationText: 'menu principal',
        destinationLabel: 'Menu principal',
        shortcut: {
          label: 'Tableau de bord',
          icon: 'dashboard',
          commands: ['/admin/dashboard']
        }
      };
    }

    if (roles.includes('MANAGER')) {
      return {
        label: 'Manager',
        icon: 'supervisor_account',
        tone: 'gold',
        primaryRoute: '/menu-principal',
        primaryLabel: 'Ouvrir mon espace',
        destinationText: 'menu principal',
        destinationLabel: 'Menu principal',
        shortcut: {
          label: 'Statistiques',
          icon: 'monitoring',
          commands: ['/admin/statistiques']
        }
      };
    }

    if (roles.includes('EMPLOYE')) {
      return {
        label: 'Employé',
        icon: 'badge',
        tone: 'employe',
        primaryRoute: '/menu-principal',
        primaryLabel: 'Ouvrir mon espace',
        destinationText: 'menu principal',
        destinationLabel: 'Menu principal',
        shortcut: {
          label: 'Espace terrain',
          icon: 'event_note',
          commands: ['/employe/dashboard']
        }
      };
    }

    if (roles.includes('CLIENT')) {
      return {
        label: 'Client',
        icon: 'diamond',
        tone: 'gold',
        primaryRoute: '/menu-principal',
        primaryLabel: 'Ouvrir mon espace',
        destinationText: 'menu principal',
        destinationLabel: 'Menu principal',
        shortcut: {
          label: 'Catalogue',
          icon: 'storefront',
          commands: ['/client/catalogue']
        }
      };
    }

    // Repli sûr si aucun rôle n'est assigné au compte
    return {
      label: 'Membre',
      icon: 'person',
      tone: 'gold',
      primaryRoute: '/profile',
      primaryLabel: 'Voir mon profil',
      destinationText: 'profil personnel',
      destinationLabel: 'Mon profil',
      shortcut: {
        label: 'Accueil public',
        icon: 'home',
        commands: ['/home']
      }
    };
  }

  private navigateTo(target: RedirectTarget): void {
    if (this.isRedirecting()) return;
    this.isRedirecting.set(true);
    this.clearRedirectTimer();

    this.router
      .navigate(target.commands, {
        queryParams: target.queryParams,
        replaceUrl: true
      })
      .then(success => {
        const currentPath = this.extractCleanPath(this.router.url);
        // Si un guard a déjà pris la main vers une autre route, ne pas l'écraser
        if (!success && currentPath === this.initialPath) {
          this.handleFallbackNavigation(target.commands[0]);
        }
      })
      .catch(() => {
        this.handleFallbackNavigation(target.commands[0]);
      });
  }

  private handleFallbackNavigation(failedRoute: string): void {
    const fallback = failedRoute === '/home' ? '/auth/login' : '/home';
    this.router.navigate([fallback], { replaceUrl: true }).finally(() => {
      this.isRedirecting.set(false);
    });
  }

  // ==================== TIMERS & HELPERS ====================

  private startRedirectTimer(): void {
    if (!this.isBrowser || this.isPaused()) return;
    this.clearRedirectTimer();

    this.redirectTimer = setInterval(() => {
      const next = this.elapsedMs() + this.tickMs;
      if (next >= this.totalDurationMs()) {
        this.elapsedMs.set(this.totalDurationMs());
        this.navigateTo(this.primaryTarget());
        return;
      }
      this.elapsedMs.set(next);
    }, this.tickMs);
  }

  private clearRedirectTimer(): void {
    if (this.redirectTimer) {
      clearInterval(this.redirectTimer);
      this.redirectTimer = null;
    }
  }

  private clearInitTimer(): void {
    if (this.initTimer) {
      clearTimeout(this.initTimer);
      this.initTimer = null;
    }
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

  private extractCleanPath(url: string): string {
    return (url || '/').split('?')[0].split('#')[0] || '/';
  }

  private formatAttemptedPath(path: string): string {
    return path.length > 42 ? `${path.slice(0, 42)}…` : path;
  }
}
