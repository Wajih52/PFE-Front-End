import { Component, OnInit, inject, signal, computed, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { NotificationPersistantService } from '../../../services/notification-persistant.service';
import { getNotificationIcon, NotificationResponse, TypeNotification } from '../../../core/models/notification.model';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { StorageService } from '../../../core/services/storage.service';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';

export type NotificationTheme = 'admin' | 'employe' | 'client';
type FiltreStatut = 'TOUTES' | 'NON_LUES' | 'LUES';
type TriOption = 'date_desc' | 'date_asc';

interface NotificationGroup {
  type: TypeNotification;
  typeLibelle: string;
  typeIcone: string;
  count: number;
  notifications: NotificationResponse[];
}

interface NotificationTypeOption {
  code: string;
  libelle: string;
}

@Component({
  selector: 'app-mes-notifications',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './mes-notifications.component.html',
  styleUrls: ['./mes-notifications.component.scss']
})
export class MesNotificationsComponent implements OnInit {
  private notificationPersistService = inject(NotificationPersistantService);
  private notificationToast = inject(ToastrService);
  private router = inject(Router);
  private storage = inject(StorageService);
  private authService = inject(AuthService);
  private destroyRef = inject(DestroyRef);
  private confirmationService = inject(ConfirmationService);
  readonly realtimeSync = inject(RealtimeSyncService);

  // Utilisateur courant (pré-chargé pour éviter tout flash de thème)
  currentUser = signal<any>(this.storage.getUser());

  // État
  toutesNotifications = signal<NotificationResponse[]>([]);
  isLoading = signal<boolean>(false);
  isRefreshing = signal<boolean>(false);

  // Filtres et tri
  filtreStatut = signal<FiltreStatut>('TOUTES');
  filtreType = signal<string>('TOUS');
  rechercheTexte = signal<string>('');
  triActif = signal<TriOption>('date_desc');
  affichageGroupe = signal<boolean>(false);

  // Statistiques
  nombreTotal = computed(() => this.toutesNotifications().length);
  nombreNonLues = computed(() =>
    this.toutesNotifications().filter(n => !n.lue).length
  );
  nombreLues = computed(() =>
    this.toutesNotifications().filter(n => n.lue).length
  );

  // Types disponibles avec libellé accentué provenant du backend
  typesOptions = computed<NotificationTypeOption[]>(() => {
    const map = new Map<string, string>();
    for (const notif of this.toutesNotifications()) {
      if (!map.has(notif.typeNotification)) {
        map.set(
          notif.typeNotification,
          notif.typeLibelle || this.getTypeLibelle(notif.typeNotification)
        );
      }
    }
    return Array.from(map.entries())
      .map(([code, libelle]) => ({ code, libelle }))
      .sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'));
  });

  hasActiveFilters = computed(() =>
    this.filtreStatut() !== 'TOUTES' ||
    this.filtreType() !== 'TOUS' ||
    this.rechercheTexte().trim() !== ''
  );

  // Notifications filtrées et triées
  notificationsFiltrees = computed(() => {
    let notifications = [...this.toutesNotifications()];

    switch (this.filtreStatut()) {
      case 'NON_LUES':
        notifications = notifications.filter(n => !n.lue);
        break;
      case 'LUES':
        notifications = notifications.filter(n => n.lue);
        break;
    }

    if (this.filtreType() !== 'TOUS') {
      notifications = notifications.filter(n =>
        n.typeNotification === this.filtreType()
      );
    }

    const query = this.rechercheTexte().trim().toLowerCase();
    if (query) {
      notifications = notifications.filter(n =>
        (n.titre || '').toLowerCase().includes(query) ||
        (n.message || '').toLowerCase().includes(query) ||
        (n.typeLibelle || '').toLowerCase().includes(query)
      );
    }

    notifications.sort((a, b) => {
      const dateA = new Date(a.dateCreation).getTime();
      const dateB = new Date(b.dateCreation).getTime();
      return this.triActif() === 'date_desc' ? dateB - dateA : dateA - dateB;
    });

    return notifications;
  });

  // Notifications groupées par type
  notificationsGroupees = computed<NotificationGroup[]>(() => {
    if (!this.affichageGroupe()) {
      return [];
    }

    const groupes = new Map<TypeNotification, NotificationGroup>();

    this.notificationsFiltrees().forEach(notif => {
      const type = notif.typeNotification;

      if (!groupes.has(type)) {
        groupes.set(type, {
          type,
          typeLibelle: notif.typeLibelle || this.getTypeLibelle(type),
          typeIcone: notif.typeIcone,
          count: 0,
          notifications: []
        });
      }

      const groupe = groupes.get(type)!;
      groupe.count++;
      groupe.notifications.push(notif);
    });

    return Array.from(groupes.values()).sort((a, b) => b.count - a.count);
  });

  // ========== THÈME DYNAMIQUE (identique à ProfileComponent) ==========

  get normalizedRoles(): string[] {
    const rawRoles: any[] = this.currentUser()?.roles || [];
    return rawRoles
      .map((r: any) => {
        const name = typeof r === 'string' ? r : (r?.nom || r?.name || r?.authority || '');
        return String(name).toUpperCase().replace(/^ROLE_/, '').trim();
      })
      .filter(Boolean);
  }

  get notificationTheme(): NotificationTheme {
    const roles = this.normalizedRoles;
    if (roles.includes('ADMIN') || roles.includes('MANAGER')) return 'admin';
    if (roles.includes('EMPLOYE')) return 'employe';
    return 'client';
  }

  get notificationThemeClass(): string {
    return `theme-${this.notificationTheme}`;
  }

  get isAdmin(): boolean {
    return this.normalizedRoles.includes('ADMIN');
  }

  get isManager(): boolean {
    return this.normalizedRoles.includes('MANAGER');
  }

  get isClient(): boolean {
    return this.normalizedRoles.includes('CLIENT');
  }

  get spaceLabel(): string {
    if (this.notificationTheme === 'admin') {
      return this.isAdmin ? 'Administration' : 'Espace Manager';
    }
    if (this.notificationTheme === 'employe') {
      return 'Espace Employé';
    }
    return this.isClient ? 'Espace Client' : 'Espace Personnel';
  }

  get spaceIcon(): string {
    if (this.notificationTheme === 'admin') {
      return this.isAdmin ? 'shield_person' : 'supervisor_account';
    }
    if (this.notificationTheme === 'employe') {
      return 'badge';
    }
    return this.isClient ? 'diamond' : 'notifications';
  }

  get spaceSubtitle(): string {
    if (this.notificationTheme === 'admin') {
      return this.isAdmin
        ? 'Suivi des alertes système, réservations, paiements et activité de la plateforme'
        : 'Alertes opérationnelles, validations de devis, livraisons et demandes de l\'équipe';
    }
    if (this.notificationTheme === 'employe') {
      return 'Vos livraisons assignées, retours planifiés et suivis de vos demandes de congés';
    }
    return 'Restez informé de vos devis, réservations, livraisons et paiements Elegant Hive';
  }

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => {
        if (user) {
          this.currentUser.set(user);
        }
      });

    this.chargerNotifications();

    this.realtimeSync
      .onModuleUpdate('NOTIFICATION')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        const user = this.storage.getUser();
        if (!event.entityId || (user && event.entityId === user.idUtilisateur)) {
          this.chargerNotifications(true);
        }
      });
  }

  chargerNotifications(silent: boolean = false): void {
    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
    }

    this.notificationPersistService.getNotifications().subscribe({
      next: (notifications) => {
        this.toutesNotifications.set(notifications || []);
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des notifications:', error);
        this.notificationToast.error('Erreur lors du chargement des notifications');
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  onNotificationClick(notification: NotificationResponse): void {
    if (!notification.lue) {
      this.notificationPersistService.marquerCommeLue(notification.idNotification).subscribe({
        next: () => {
          const notifications = this.toutesNotifications().map(n =>
            n.idNotification === notification.idNotification
              ? { ...n, lue: true, dateLecture: new Date().toISOString() }
              : n
          );
          this.toutesNotifications.set(notifications);
        },
        error: () => {
          this.notificationToast.error('Impossible de marquer la notification comme lue');
        }
      });
    }

    if (notification.urlAction) {
      this.router.navigateByUrl(notification.urlAction);
    }
  }

  marquerCommeLue(event: Event, notification: NotificationResponse): void {
    event.stopPropagation();

    if (notification.lue) return;

    this.notificationPersistService.marquerCommeLue(notification.idNotification).subscribe({
      next: () => {
        const notifications = this.toutesNotifications().map(n =>
          n.idNotification === notification.idNotification
            ? { ...n, lue: true, dateLecture: new Date().toISOString() }
            : n
        );
        this.toutesNotifications.set(notifications);
        this.notificationToast.success('Notification marquée comme lue');
      },
      error: () => {
        this.notificationToast.error('Erreur lors de la mise à jour');
      }
    });
  }

  async supprimerNotification(event: Event, notification: NotificationResponse): Promise<void> {
    event.stopPropagation();

    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer la notification',
      message: 'Voulez-vous vraiment supprimer cette notification ?',
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.notificationPersistService.supprimerNotification(notification.idNotification).subscribe({
      next: () => {
        const notifications = this.toutesNotifications().filter(
          n => n.idNotification !== notification.idNotification
        );
        this.toutesNotifications.set(notifications);
        this.notificationToast.success('Notification supprimée');
      },
      error: () => {
        this.notificationToast.error('Erreur lors de la suppression');
      }
    });
  }

  async marquerToutesCommeLues(): Promise<void> {
    if (this.nombreNonLues() === 0) {
      this.notificationToast.info('Aucune notification non lue');
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Tout marquer comme lu',
      message: `Marquer les <strong>${this.nombreNonLues()}</strong> notifications non lues comme lues ?`,
      confirmText: 'Confirmer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.notificationPersistService.marquerToutesCommeLues().subscribe({
      next: () => {
        const notifications = this.toutesNotifications().map(n => ({
          ...n,
          lue: true,
          dateLecture: n.lue ? n.dateLecture : new Date().toISOString()
        }));
        this.toutesNotifications.set(notifications);
        this.notificationToast.success('Toutes les notifications ont été marquées comme lues');
      },
      error: () => {
        this.notificationToast.error('Erreur lors de l\'opération');
      }
    });
  }

  changerFiltreStatut(statut: FiltreStatut): void {
    this.filtreStatut.set(statut);
  }

  changerTri(tri: TriOption): void {
    this.triActif.set(tri);
  }

  toggleAffichageGroupe(): void {
    this.affichageGroupe.update(v => !v);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUTES');
    this.filtreType.set('TOUS');
    this.rechercheTexte.set('');
  }

  getTempsRelatif(dateString: string): string {
    const date = new Date(dateString);
    const maintenant = new Date();
    const diffMs = maintenant.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'À l\'instant';
    if (diffMins < 60) return `Il y a ${diffMins} min`;
    if (diffHours < 24) return `Il y a ${diffHours}h`;
    if (diffDays < 7) return `Il y a ${diffDays}j`;
    if (diffDays < 30) return `Il y a ${Math.floor(diffDays / 7)} sem.`;

    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: date.getFullYear() !== maintenant.getFullYear() ? 'numeric' : undefined
    });
  }

  getDateComplete(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  getIcon(type: string): string {
    return getNotificationIcon(type);
  }

  getNotificationClass(type: string): string {
    const typeMap: Record<string, string> = {
      PAIEMENT_RECU: 'notif-success',
      PAIEMENT_VALIDE: 'notif-success',
      NOUVEAU_PAIEMENT: 'notif-success',
      DEVIS_VALIDE: 'notif-success',
      RESERVATION_CONFIRMEE: 'notif-success',
      LIVRAISON_EFFECTUEE: 'notif-success',
      CONGE_ACCEPTE: 'notif-success',
      RECLAMATION_REPONDUE: 'notif-success',

      STOCK_CRITIQUE: 'notif-danger',
      RETOUR_EN_RETARD: 'notif-danger',
      CONGE_REFUSE: 'notif-danger',
      PAIEMENT_REFUSE: 'notif-danger',
      RESERVATION_ANNULEE: 'notif-danger',
      DEVIS_REFUSE: 'notif-danger',

      NOUVELLE_RECLAMATION: 'notif-warning',
      SYSTEME_ALERTE: 'notif-warning',
      DEVIS_EXPIRE: 'notif-warning',
      PAIEMENT_EN_ATTENTE: 'notif-warning',
      PAIEMENT_RETARD: 'notif-warning',

      LIVRAISON_PREVUE: 'notif-info',
      LIVRAISON_A_EFFECTUER: 'notif-info',
      LIVRAISON_EN_COURS: 'notif-info',
      RETOUR_PREVU: 'notif-info',
      SYSTEME_INFO: 'notif-info',
      NOUVELLE_DEMANDE_CONGE: 'notif-info',
      FACTURE_GENEREE: 'notif-info',
      NOUVEL_AVIS: 'notif-info',

      NOUVELLE_RESERVATION: 'notif-primary',
      NOUVEAU_DEVIS: 'notif-primary',
      DEVIS_MODIFIE: 'notif-primary'
    };
    return typeMap[type] || 'notif-default';
  }

  getTypeLibelle(type: string): string {
    return type
      .split('_')
      .map(word => word.charAt(0) + word.slice(1).toLowerCase())
      .join(' ');
  }
}
