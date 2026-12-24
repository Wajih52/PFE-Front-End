import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { SidebarMenuService } from '../../services/sidebar-menu.service';
import { NotificationPersistantService } from '../../services/notification-persistant.service';
import { AuthService } from '../../core/services/auth.service';
import { StorageService } from '../../core/services/storage.service';
import { ConfirmationService } from '../../core/services/confirmation.service';
import { MenuItem, MenuSection } from '../../core/models/menu-item.model';
import { UserResponse } from '../../core/models';
import { variables } from '../../core/environement/variables';

type MenuTheme = 'admin' | 'employe' | 'client';
type ViewMode = 'grid' | 'compact';

interface QuickAction {
  label: string;
  icon: string;
  route: string;
  primary?: boolean;
}

@Component({
  selector: 'app-menu-principal',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './menu-principal.component.html',
  styleUrl: './menu-principal.component.scss'
})
export class MenuPrincipalComponent implements OnInit {
  private readonly sidebarMenuService = inject(SidebarMenuService);
  private readonly authService = inject(AuthService);
  private readonly storage = inject(StorageService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly user = signal<UserResponse | null>(null);
  readonly menuSections = signal<MenuSection[]>([]);
  readonly searchQuery = signal<string>('');
  readonly activeSection = signal<string>('ALL');
  readonly viewMode = signal<ViewMode>('grid');
  readonly isLoading = signal<boolean>(true);
  readonly imageLoadError = signal<boolean>(false);
  readonly isLoggingOut = signal<boolean>(false);


  readonly todayLabel = this.formatTodayLabel();

  readonly normalizedRoles = computed<string[]>(() => {
    const rawRoles: any[] = this.user()?.roles ?? [];
    return rawRoles
      .map((r: any) =>
        String(r?.nom ?? r ?? '')
          .trim()
          .toUpperCase()
          .replace(/^ROLE_/, '')
      )
      .filter(Boolean);
  });

  readonly isAdmin = computed<boolean>(() => this.normalizedRoles().includes('ADMIN'));
  readonly isManager = computed<boolean>(() => this.normalizedRoles().includes('MANAGER'));
  readonly isEmploye = computed<boolean>(() => this.normalizedRoles().includes('EMPLOYE'));
  readonly isClient = computed<boolean>(() => this.normalizedRoles().includes('CLIENT'));

  /** Priorité de thème : Admin / Manager -> Employé -> Client */
  readonly menuTheme = computed<MenuTheme>(() => {
    if (this.isAdmin() || this.isManager()) return 'admin';
    if (this.isEmploye()) return 'employe';
    return 'client';
  });

  readonly themeClass = computed<string>(() => `theme-${this.menuTheme()}`);

  readonly spaceLabel = computed<string>(() => {
    if (this.isAdmin()) return 'Administration';
    if (this.isManager()) return 'Espace Manager';
    if (this.isEmploye()) return 'Espace Employé';
    return 'Espace Client';
  });

  readonly spaceIcon = computed<string>(() => {
    if (this.isAdmin()) return 'shield_person';
    if (this.isManager()) return 'supervisor_account';
    if (this.isEmploye()) return 'badge';
    return 'diamond';
  });

  readonly userFullName = computed<string>(() => {
    const current = this.user();
    if (!current) return 'Utilisateur';
    const fullName = `${current.prenom ?? ''} ${current.nom ?? ''}`.trim();
    return fullName || current.pseudo || current.email || 'Utilisateur';
  });

  readonly userFirstName = computed<string>(() => {
    const current = this.user();
    if (current?.prenom?.trim()) return current.prenom.trim();
    const parts = this.userFullName().split(/\s+/);
    return parts[0] || 'Utilisateur';
  });

  readonly userInitials = computed<string>(() => {
    const current = this.user();
    const p = current?.prenom?.trim()?.charAt(0) ?? '';
    const n = current?.nom?.trim()?.charAt(0) ?? '';
    if (p || n) return `${p}${n}`.toUpperCase();
    return this.userFullName().charAt(0).toUpperCase() || 'U';
  });

  readonly avatarUrl = computed<string>(() => {
    if (this.imageLoadError()) return '';
    const imagePath = this.user()?.image;
    if (!imagePath) return '';
    if (imagePath.startsWith('http') || imagePath.startsWith('data:')) {
      return imagePath;
    }
    return `${variables.apiImg}${imagePath.startsWith('/') ? '' : '/'}${imagePath}`;
  });

  readonly heroSubtitle = computed<string>(() => {
    if (this.isAdmin()) {
      return 'Accédez à l’ensemble des modules de pilotage, d’exploitation et d’administration Elegant Hive.';
    }
    if (this.isManager()) {
      return 'Pilotez vos réservations, vos équipes, vos livraisons et le suivi opérationnel au quotidien.';
    }
    if (this.isEmploye()) {
      return 'Retrouvez vos outils terrain, vos tournées de livraison, votre pointage et vos demandes de congés.';
    }
    return 'Organisez vos événements de prestige, suivez vos réservations, devis et factures en toute sérénité.';
  });

  readonly quickActions = computed<QuickAction[]>(() => {
    if (this.isAdmin()) {
      return [
        { label: 'Tableau de bord', icon: 'dashboard', route: '/admin/dashboard', primary: true },
        { label: 'Pointage', icon: 'ads_click', route: '/pointage' }
      ];
    }
    if (this.isManager()) {
      return [
        { label: 'Tableau de bord', icon: 'monitoring', route: '/admin/statistiques', primary: true },
        { label: 'Pointage', icon: 'ads_click', route: '/pointage' }
      ];
    }
    if (this.isEmploye()) {
      return [
        { label: 'Tableau de bord', icon: 'event_note', route: '/employe/dashboard', primary: true },
        { label: 'Pointage', icon: 'ads_click', route: '/pointage' }
      ];
    }
    return [
      { label: 'Catalogue', icon: 'storefront', route: '/client/catalogue', primary: true },
      { label: 'Mon Panier', icon: 'shopping_cart', route: '/client/panier' }
    ];
  });

  /** Nettoie les séparateurs ('---') et les sections vides */
  readonly cleanedSections = computed<MenuSection[]>(() =>
    this.menuSections()
      .map(section => ({
        ...section,
        items: (section.items ?? []).filter(item => item.label !== '---')
      }))
      .filter(section => section.items.length > 0)
  );

  readonly totalSections = computed<number>(() => this.cleanedSections().length);

  readonly totalModules = computed<number>(() =>
    this.cleanedSections().reduce((sum, section) => sum + section.items.length, 0)
  );

  readonly filteredSections = computed<MenuSection[]>(() => {
    const query = this.normalizeText(this.searchQuery());
    const selectedSection = this.activeSection();

    return this.cleanedSections()
      .filter(section => {
        if (selectedSection === 'ALL') return true;
        return this.getSectionKey(section) === selectedSection;
      })
      .map(section => {
        if (!query) return section;
        const sectionTitleMatches = this.normalizeText(section.title ?? '').includes(query);
        if (sectionTitleMatches) return section;

        const matchingItems = section.items.filter(item => {
          const label = this.normalizeText(item.label);
          const desc = this.normalizeText(this.getItemDescription(item));
          return label.includes(query) || desc.includes(query);
        });

        return { ...section, items: matchingItems };
      })
      .filter(section => section.items.length > 0);
  });

  readonly filteredModulesCount = computed<number>(() =>
    this.filteredSections().reduce((sum, section) => sum + section.items.length, 0)
  );


  ngOnInit(): void {
    // Pré-chargement immédiat depuis le storage pour éviter tout flash de thème
    const cachedUser = this.storage.getUser();
    if (cachedUser) {
      this.user.set(cachedUser);
    }

    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(currentUser => {
        if (currentUser) {
          this.user.set(currentUser);
          this.imageLoadError.set(false);
        }
      });

    this.sidebarMenuService
      .getSidebarMenus()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: sections => {
          this.menuSections.set(sections ?? []);
          this.isLoading.set(false);
        },
        error: () => {
          this.menuSections.set([]);
          this.isLoading.set(false);
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.searchQuery()) {
      this.searchQuery.set('');
    }
  }

  selectSection(key: string): void {
    this.activeSection.set(key);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.searchQuery.set('');
    this.activeSection.set('ALL');
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  onImageError(): void {
    this.imageLoadError.set(true);
  }

  getSectionKey(section: MenuSection): string {
    return (section.title || 'general').trim().toLowerCase();
  }

  getIconName(icon: MenuItem['icon']): string {
    return typeof icon === 'string' && icon.trim() ? icon.trim() : 'apps';
  }

  getSectionIcon(section: MenuSection): string {
    if (section.icon && section.icon.trim()) return section.icon.trim();
    const title = this.normalizeText(section.title ?? '');

    if (title.includes('espace')) return 'space_dashboard';
    if (title.includes('factur') || title.includes('financ') || title.includes('paiement')) {
      return 'account_balance_wallet';
    }
    if (title.includes('operat') || title.includes('logist')) return 'local_shipping';
    if (title.includes('support') || title.includes('reclam') || title.includes('aide')) {
      return 'support_agent';
    }
    if (title.includes('gest') || title.includes('catalog') || title.includes('stock')) {
      return 'inventory_2';
    }
    if (title.includes('admin') || title.includes('system') || title.includes('secur')) {
      return 'admin_panel_settings';
    }
    if (title.includes('equip') || title.includes('rh') || title.includes('personnel')) {
      return 'groups';
    }
    if (title.includes('stat') || title.includes('analyt') || title.includes('rapport')) {
      return 'monitoring';
    }
    return 'grid_view';
  }

  normalizeRoute(route: string | undefined): string | null {
    if (!route || !route.trim()) return null;
    const trimmed = route.trim();
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  }

  onItemClick(event: Event, item: MenuItem): void {
    if (item.disabled) {
      event.preventDefault();
      return;
    }

    if (item.action) {
      event.preventDefault();
      item.action();
      return;
    }

    const normalized = this.normalizeRoute(item.route);
    if (!normalized) {
      event.preventDefault();
    }
  }

  getItemDescription(item: MenuItem): string {
    const route = (this.normalizeRoute(item.route) ?? '').toLowerCase();

    const byRoute: Record<string, string> = {
      '/profile': 'Informations personnelles, photo et sécurité du compte',
      '/notifications': 'Toutes vos alertes, validations et mises à jour en temps réel',
      '/admin/dashboard': 'Vue d’ensemble, alertes prioritaires et accès rapides',
      '/admin/statistiques': 'Indicateurs de performance, graphiques et assistant IA',
      '/admin/users': 'Créer, activer, suspendre et gérer les comptes utilisateurs',
      '/admin/roles': 'Configurer les rôles et droits d’accès de la plateforme',
      '/admin/produits': 'Gérer le catalogue interne, tarifs et stocks disponibles',
      '/admin/instances': 'Suivi individuel, QR codes, états et maintenances',
      '/admin/reservations': 'Superviser les réservations clients et leur cycle de vie',
      '/admin/devis-validation': 'Étudier, ajuster les remises et valider les devis',
      '/admin/livraisons': 'Planifier les départs, affectations et retours matériel',
      '/admin/paiements': 'Valider les acomptes, encaissements et soldes dus',
      '/admin/factures': 'Consulter, éditer et télécharger les factures',
      '/admin/calendrier': 'Planning global des événements et livraisons',
      '/admin/pointages': 'Suivre les présences, retards et statistiques d’assiduité',
      '/admin/conges': 'Approuver, refuser et suivre les demandes de congés',
      '/admin/reclamations': 'Qualifier, traiter et répondre aux réclamations clients',
      '/admin/avis/moderation': 'Modérer et publier les évaluations des clients',
      '/admin/avis/statistiques': 'Notes moyennes et tendances de satisfaction',
      '/manager/equipe': 'Consulter et coordonner les membres de votre équipe',
      '/employe/dashboard': 'Synthèse de vos missions, livraisons et activité du jour',
      '/pointage': 'Pointer votre arrivée, votre départ et consulter vos horaires',
      '/reclamations/mes-reclamations': 'Suivre vos demandes et échanger avec notre équipe',
      '/client/catalogue': 'Parcourir le matériel de mariage, fête et réception',
      '/client/panier': 'Vérifier vos dates, quantités et soumettre votre devis',
      '/client/mes-commandes': 'Suivre vos réservations confirmées et livraisons',
      '/client/mes-devis': 'Consulter vos devis reçus et confirmer en un clic',
      '/client/mes-factures': 'Accéder à vos factures pro-forma et définitives',
      '/client/mes-paiements': 'Historique de vos acomptes, règlements et reçus',
      '/client/mes-avis': 'Partager et gérer vos retours sur le matériel loué'
    };

    if (byRoute[route]) return byRoute[route];

    const label = this.normalizeText(item.label);
    if (label.includes('conge')) return 'Déposer et suivre l’état de vos demandes de congés';
    if (label.includes('livraison')) return 'Consulter et suivre vos missions de livraison et retour';
    if (label.includes('reservation') || label.includes('commande')) {
      return 'Accéder au détail et à l’avancement des réservations';
    }
    if (label.includes('pointage')) return 'Gérer les pointages et le suivi de présence';
    if (label.includes('scan') || label.includes('instance')) {
      return 'Consulter l’état technique et la traçabilité du matériel';
    }
    if (label.includes('paiement')) return 'Suivre les transactions et règlements enregistrés';
    if (label.includes('facture')) return 'Consulter et télécharger vos documents de facturation';
    if (label.includes('reclamation') || label.includes('incident')) {
      return 'Signaler ou suivre le traitement d’une demande';
    }
    if (label.includes('avis') || label.includes('evaluation')) {
      return 'Consulter et gérer les évaluations publiées';
    }
    if (label.includes('equipe')) return 'Gérer les collaborateurs et suivre leur activité';
    if (label.includes('calendrier') || label.includes('planning')) {
      return 'Visualiser le planning et les échéances à venir';
    }
    if (label.includes('statistique')) return 'Consulter les indicateurs clés et rapports';

    return 'Accéder rapidement à ce module';
  }

  async logout(): Promise<void> {
    if (this.isLoggingOut()) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Déconnexion',
      message: 'Voulez-vous vraiment vous déconnecter de votre compte Elegant Hive ?',
      confirmText: 'Se déconnecter',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.isLoggingOut.set(true);
    this.authService
      .logout()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.isLoggingOut.set(false);
          this.router.navigate(['/auth/login'], { queryParams: { logout: 'true' } });
        },
        error: () => {
          this.isLoggingOut.set(false);
        }
      });
  }

  private normalizeText(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  private formatTodayLabel(): string {
    try {
      const formatted = new Intl.DateTimeFormat('fr-FR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      }).format(new Date());
      return formatted.charAt(0).toUpperCase() + formatted.slice(1);
    } catch {
      return '';
    }
  }
}
