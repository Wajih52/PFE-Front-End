import {
  Component,
  DestroyRef,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { LivraisonService } from '../../../services/livraison.service';
import { PointageService } from '../../../services/pointage.service';
import { NotificationPersistantService } from '../../../services/notification-persistant.service';
import { CongeService } from '../../../services/conge.service';
import { NotificationService } from '../../../services/notification.service';
import { AuthService } from '../../../core/services/auth.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';

import {
  LivraisonResponseDto,
  StatutLivraisonLabels
} from '../../../core/models/livraison.model';
import { StatutLivraison } from '../../../core/models/reservation.model';
import {
  PointageResponse,
  StatistiquesPointage
} from '../../../core/models/pointage.model';
import {
  StatutPointage,
  StatutPointageIcons,
  StatutPointageLabels
} from '../../../core/models/pointage.enums';
import {
  NotificationResponse,
  getNotificationIcon
} from '../../../core/models/notification.model';
import {
  DemandeCongeResponse,
  StatutDemandeConge,
  StatutDemandeCongeLabels
} from '../../../core/models/conge.model';
import { UserResponse } from '../../../core/models';

type OngletLivraison = 'aujourdhui' | 'en-cours' | 'a-venir';

interface QuickLink {
  label: string;
  description: string;
  icon: string;
  route: string;
  accentClass: string;
}

@Component({
  selector: 'app-dashboard-employe',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './dashboard-employe.component.html',
  styleUrls: ['./dashboard-employe.component.scss']
})
export class DashboardEmployeComponent implements OnInit {
  private readonly livraisonService = inject(LivraisonService);
  private readonly pointageService = inject(PointageService);
  private readonly notifPersistService = inject(NotificationPersistantService);
  private readonly congeService = inject(CongeService);
  private readonly notificationToast = inject(NotificationService);
  private readonly authService = inject(AuthService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly toastr = inject(ToastrService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  // ==========================================
  // ÉTAT PRINCIPAL (SIGNALS)
  // ==========================================
  currentUser = signal<UserResponse | null>(null);
  currentTime = signal<Date>(new Date());

  mesLivraisons = signal<LivraisonResponseDto[]>([]);
  pointageDuJour = signal<PointageResponse | null>(null);
  statsPointageMois = signal<StatistiquesPointage | null>(null);
  notifications = signal<NotificationResponse[]>([]);
  demandesConge = signal<DemandeCongeResponse[]>([]);

  ongletActif = signal<OngletLivraison>('aujourdhui');

  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  isPointageSubmitting = signal<boolean>(false);
  isMarkingAllNotifs = signal<boolean>(false);
  errorMessage = signal<string>('');

  // Références templates
  readonly StatutPointage = StatutPointage;
  readonly StatutDemandeConge = StatutDemandeConge;
  readonly realtimeConnecte = this.realtimeSync.isConnected;

  readonly quickLinks: QuickLink[] = [
    {
      label: 'Livraisons',
      description: 'Tournées & bons PDF',
      icon: 'local_shipping',
      route: '/employe/livraisons',
      accentClass: 'accent-blue'
    },
    {
      label: 'Réservations',
      description: 'Commandes affectées',
      icon: 'event_note',
      route: '/employe/reservations',
      accentClass: 'accent-indigo'
    },
    {
      label: 'Pointages',
      description: 'Historique & heures',
      icon: 'ads_click',
      route: '/pointage',
      accentClass: 'accent-emerald'
    },
    {
      label: 'Mes congés',
      description: 'Solde & demandes',
      icon: 'beach_access',
      route: '/employe/conges',
      accentClass: 'accent-amber'
    },
    {
      label: 'Réclamations',
      description: 'Suivi & signalements',
      icon: 'report_problem',
      route: '/reclamations/mes-reclamations',
      accentClass: 'accent-rose'
    },
    {
      label: 'Mon profil',
      description: 'Compte & sécurité',
      icon: 'account_circle',
      route: '/profile',
      accentClass: 'accent-slate'
    }
  ];

  // ==========================================
  // COMPUTED : UTILISATEUR & HORLOGE
  // ==========================================
  userDisplayName = computed(() => {
    const user = this.currentUser();
    if (!user) return '';
    const full = [user.prenom, user.nom].filter(Boolean).join(' ').trim();
    return full || user.pseudo || '';
  });

  salutation = computed(() => {
    const h = this.currentTime().getHours();
    return h >= 18 || h < 5 ? 'Bonsoir' : 'Bonjour';
  });

  dateActuelle = computed(() => {
    const label = this.currentTime().toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
    return label.charAt(0).toUpperCase() + label.slice(1);
  });

  heureActuelle = computed(() =>
    this.currentTime().toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  );

  // ==========================================
  // COMPUTED : LIVRAISONS
  // ==========================================
  private readonly todayStr = computed(() => this.formatLocalDate(this.currentTime()));

  livraisonsAujourdhui = computed(() => {
    const today = this.todayStr();
    return this.mesLivraisons()
      .filter(
        (liv) =>
          this.normaliserDateIso(liv.dateLivraison) === today &&
          liv.statutLivraison !== 'ANNULEE' &&
          liv.statutLivraison !== 'RETOURNEE'
      )
      .sort((a, b) => (a.heureLivraison || '').localeCompare(b.heureLivraison || ''));
  });

  livraisonsEnCours = computed(() =>
    this.mesLivraisons()
      .filter(
        (liv) =>
          liv.statutLivraison === 'EN_COURS' ||
          liv.statutLivraison === 'RETOUR' ||
          liv.statutLivraison === 'RETOUR_PARTIEL'
      )
      .sort((a, b) =>
        `${this.normaliserDateIso(a.dateLivraison)} ${a.heureLivraison || ''}`.localeCompare(
          `${this.normaliserDateIso(b.dateLivraison)} ${b.heureLivraison || ''}`
        )
      )
  );

  prochainesLivraisons = computed(() => {
    const today = this.todayStr();
    return this.mesLivraisons()
      .filter(
        (liv) =>
          this.normaliserDateIso(liv.dateLivraison) > today &&
          liv.statutLivraison !== 'LIVREE' &&
          liv.statutLivraison !== 'RETOURNEE' &&
          liv.statutLivraison !== 'ANNULEE'
      )
      .sort((a, b) =>
        `${this.normaliserDateIso(a.dateLivraison)} ${a.heureLivraison || ''}`.localeCompare(
          `${this.normaliserDateIso(b.dateLivraison)} ${b.heureLivraison || ''}`
        )
      );
  });

  livraisonsAffichees = computed(() => {
    switch (this.ongletActif()) {
      case 'en-cours':
        return this.livraisonsEnCours();
      case 'a-venir':
        return this.prochainesLivraisons().slice(0, 6);
      default:
        return this.livraisonsAujourdhui();
    }
  });

  nbAujourdhuiEnAttenteOuCours = computed(() =>
    this.livraisonsAujourdhui().filter((l) => l.statutLivraison !== 'LIVREE').length
  );

  nbRetoursAGerer = computed(() =>
    this.mesLivraisons().filter(
      (l) =>
        l.statutLivraison === 'RETOUR' || l.statutLivraison === 'RETOUR_PARTIEL'
    ).length
  );

  // ==========================================
  // COMPUTED : POINTAGE DU JOUR
  // ==========================================
  peutPointerArrivee = computed(() => {
    const p = this.pointageDuJour();
    if (!p) return true;
    return (
      !p.heureDebut &&
      p.statutPointage !== StatutPointage.EN_CONGE &&
      p.statutPointage !== StatutPointage.ABSENT
    );
  });

  peutPointerDepart = computed(() => {
    const p = this.pointageDuJour();
    return !!p && !!p.heureDebut && !p.heureFin;
  });

  estJourneeCompletee = computed(() => {
    const p = this.pointageDuJour();
    return !!p && !!p.heureDebut && !!p.heureFin;
  });

  dureeEnCours = computed(() => {
    const p = this.pointageDuJour();
    if (!p?.heureDebut || p.heureFin) return '';
    const parts = p.heureDebut.split(':').map(Number);
    if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return '';
    const debut = new Date(this.currentTime());
    debut.setHours(parts[0], parts[1], parts[2] || 0, 0);
    const diffMs = this.currentTime().getTime() - debut.getTime();
    if (diffMs <= 0) return '0h 00min';
    const totalMins = Math.floor(diffMs / 60000);
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return `${h}h ${m.toString().padStart(2, '0')}min`;
  });

  tauxPresenceMois = computed(() =>
    Math.round(this.statsPointageMois()?.tauxPresence ?? 0)
  );

  // ==========================================
  // COMPUTED : CONGÉS & NOTIFICATIONS
  // ==========================================
  soldeConges = computed(() => {
    const fromUser = this.currentUser()?.soldeConges;
    if (typeof fromUser === 'number') return fromUser;
    const premiere = this.demandesConge()[0];
    return typeof premiere?.soldeCongesRestant === 'number'
      ? premiere.soldeCongesRestant
      : null;
  });

  nbCongesEnAttente = computed(() =>
    this.demandesConge().filter((d) => d.statut === StatutDemandeConge.EN_ATTENTE).length
  );

  dernieresDemandesConge = computed(() => this.demandesConge().slice(0, 3));

  notificationsRecentes = computed(() => this.notifications().slice(0, 5));

  constructor() {
    // Hydratation synchrone pour éviter tout flash du nom utilisateur
    this.currentUser.set(this.authService.getCurrentUser());
  }

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => {
        if (user) {
          this.currentUser.set(user);
        }
      });

    // Horloge temps réel (SSR-safe)
    if (isPlatformBrowser(this.platformId)) {
      const intervalId = setInterval(() => {
        this.currentTime.set(new Date());
      }, 1000);
      this.destroyRef.onDestroy(() => clearInterval(intervalId));
    }

    this.chargerDashboard(false);
    this.ecouterTempsReel();
  }

  // ==========================================
  // CHARGEMENT & TEMPS RÉEL
  // ==========================================
  chargerDashboard(silent: boolean = false): void {
    const user = this.currentUser() || this.authService.getCurrentUser();
    if (!user?.idUtilisateur) {
      this.errorMessage.set("Impossible d'identifier votre compte utilisateur.");
      this.isLoading.set(false);
      this.isRefreshing.set(false);
      return;
    }

    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.isLoading.set(true);
    }
    this.errorMessage.set('');

    const { debutMois, finMois } = this.getBornesMoisCourant();
    let echecs = 0;

    forkJoin({
      livraisons: this.livraisonService.getLivraisonsByEmploye(user.idUtilisateur).pipe(
        catchError((err) => {
          console.error('Erreur chargement livraisons:', err);
          echecs++;
          return of([] as LivraisonResponseDto[]);
        })
      ),
      pointage: this.pointageService.getMonPointageDuJour().pipe(
        catchError(() => of(null))
      ),
      statsPointage: this.pointageService.getMesStatistiques(debutMois, finMois).pipe(
        catchError(() => of(null))
      ),
      notifications: this.notifPersistService.getNotificationsNonLues().pipe(
        catchError((err) => {
          console.error('Erreur chargement notifications:', err);
          echecs++;
          return of([] as NotificationResponse[]);
        })
      ),
      conges: this.congeService.getMesDemandes().pipe(
        catchError(() => of([] as DemandeCongeResponse[]))
      )
    })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.isLoading.set(false);
          this.isRefreshing.set(false);
        })
      )
      .subscribe(({ livraisons, pointage, statsPointage, notifications, conges }) => {
        this.mesLivraisons.set(livraisons || []);
        this.pointageDuJour.set(pointage || null);
        this.statsPointageMois.set(statsPointage || null);
        this.notifications.set(notifications || []);
        this.demandesConge.set(conges || []);

        if (echecs >= 2) {
          this.errorMessage.set(
            'Certaines données du tableau de bord n’ont pas pu être chargées.'
          );
        }
      });
  }

  private ecouterTempsReel(): void {
    this.realtimeSync
      .onModuleUpdate(['LIVRAISON', 'POINTAGE', 'NOTIFICATION', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        const user = this.currentUser();
        if (!user?.idUtilisateur) return;

        if (event.module === 'LIVRAISON' || event.module === 'RESERVATION') {
          this.livraisonService
            .getLivraisonsByEmploye(user.idUtilisateur)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: (livs) => this.mesLivraisons.set(livs || [])
            });
          if (event.message) {
            this.toastr.info(event.message, 'Missions en direct');
          }
        } else if (event.module === 'POINTAGE') {
          this.rechargerPointageEtStats();
          if (event.message && !this.isPointageSubmitting()) {
            this.toastr.info(event.message, 'Pointage en direct');
          }
        } else if (event.module === 'NOTIFICATION') {
          if (!event.entityId || event.entityId === user.idUtilisateur) {
            this.notifPersistService
              .getNotificationsNonLues()
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe({
                next: (notifs) => this.notifications.set(notifs || [])
              });
          }
        }
      });
  }

  private rechargerPointageEtStats(): void {
    const { debutMois, finMois } = this.getBornesMoisCourant();
    forkJoin({
      pointage: this.pointageService.getMonPointageDuJour().pipe(catchError(() => of(null))),
      stats: this.pointageService
        .getMesStatistiques(debutMois, finMois)
        .pipe(catchError(() => of(null)))
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ pointage, stats }) => {
        this.pointageDuJour.set(pointage || null);
        this.statsPointageMois.set(stats || null);
      });
  }

  // ==========================================
  // ACTIONS DE POINTAGE RAPIDE
  // ==========================================
  async pointerArrivee(): Promise<void> {
    if (this.isPointageSubmitting()) return;
    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmation de pointage',
      message: "Confirmez-vous le pointage de votre arrivée pour aujourd'hui ?",
      confirmText: 'Oui, pointer',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.isPointageSubmitting.set(true);
    this.pointageService
      .pointerArrivee()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isPointageSubmitting.set(false))
      )
      .subscribe({
        next: (pointage) => {
          this.pointageDuJour.set(pointage);
          this.notificationToast.success('Arrivée pointée avec succès !', 3000);
          this.rechargerPointageEtStats();
        },
        error: (err) => {
          this.notificationToast.error(
            err.error?.message || "Erreur lors du pointage de l'arrivée",
            3500
          );
        }
      });
  }

  async pointerDepart(): Promise<void> {
    if (this.isPointageSubmitting()) return;
    const confirmed = await this.confirmationService.confirm({
      title: 'Clôture de la journée',
      message:
        'Voulez-vous vraiment pointer votre départ ? Cette action clôturera votre journée de travail.',
      confirmText: 'Oui, clôturer',
      cancelText: 'Annuler',
      type: 'warning'
    });
    if (!confirmed) return;

    this.isPointageSubmitting.set(true);
    this.pointageService
      .pointerDepart()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isPointageSubmitting.set(false))
      )
      .subscribe({
        next: (pointage) => {
          this.pointageDuJour.set(pointage);
          this.notificationToast.success('Départ pointé avec succès !', 3000);
          this.rechargerPointageEtStats();
        },
        error: (err) => {
          this.notificationToast.error(
            err.error?.message || 'Erreur lors du pointage du départ',
            3500
          );
        }
      });
  }

  // ==========================================
  // ACTIONS NOTIFICATIONS
  // ==========================================
  onNotificationClick(notif: NotificationResponse): void {
    this.notifPersistService
      .marquerCommeLue(notif.idNotification)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notifications.update((list) =>
            list.filter((n) => n.idNotification !== notif.idNotification)
          );
          if (notif.urlAction) {
            this.router.navigateByUrl(notif.urlAction);
          }
        },
        error: () => {
          if (notif.urlAction) {
            this.router.navigateByUrl(notif.urlAction);
          }
        }
      });
  }

  marquerToutesLues(): void {
    if (this.isMarkingAllNotifs() || this.notifications().length === 0) return;
    this.isMarkingAllNotifs.set(true);
    this.notifPersistService
      .marquerToutesCommeLues()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isMarkingAllNotifs.set(false))
      )
      .subscribe({
        next: () => {
          this.notifications.set([]);
          this.notificationToast.success('Toutes les notifications sont marquées comme lues.', 2500);
        },
        error: () => {
          this.notificationToast.error('Impossible de mettre à jour les notifications.', 3000);
        }
      });
  }

  // ==========================================
  // UI & HELPERS DE FORMATAGE
  // ==========================================
  changerOnglet(onglet: OngletLivraison): void {
    this.ongletActif.set(onglet);
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = this.parseLocalDate(dateStr);
    if (!d) return dateStr;
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateCourte(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = this.parseLocalDate(dateStr);
    if (!d) return dateStr;
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short'
    });
  }

  formatHeure(heure?: string): string {
    if (!heure) return '--:--';
    return heure.substring(0, 5);
  }

  formatHeuresDuree(heures?: number): string {
    if (heures === undefined || heures === null || Number.isNaN(heures)) return '0h 00min';
    const totalMinutes = Math.max(0, Math.round(heures * 60));
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${h}h ${m.toString().padStart(2, '0')}min`;
  }

  getTempsRelatif(dateString: string): string {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return '';
    const diffMs = this.currentTime().getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    if (diffMins < 1) return "À l'instant";
    if (diffMins < 60) return `Il y a ${diffMins} min`;
    if (diffHours < 24) return `Il y a ${diffHours}h`;
    if (diffDays < 7) return `Il y a ${diffDays}j`;
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
  }

  getStatutLivraisonLabel(statut: StatutLivraison): string {
    return StatutLivraisonLabels[statut] || statut;
  }

  getStatutLivraisonClass(statut: StatutLivraison): string {
    const classes: Record<StatutLivraison, string> = {
      NOT_TODAY: 'status-neutral',
      EN_ATTENTE: 'status-warning',
      EN_COURS: 'status-info',
      LIVREE: 'status-success',
      RETOUR: 'status-indigo',
      RETOUR_PARTIEL: 'status-warning',
      RETOURNEE: 'status-success',
      ANNULEE: 'status-danger'
    };
    return classes[statut] || 'status-neutral';
  }

  getStatutLivraisonIcon(statut: StatutLivraison): string {
    const icons: Record<StatutLivraison, string> = {
      NOT_TODAY: 'calendar_today',
      EN_ATTENTE: 'schedule',
      EN_COURS: 'local_shipping',
      LIVREE: 'check_circle',
      RETOUR: 'assignment_return',
      RETOUR_PARTIEL: 'undo',
      RETOURNEE: 'task_alt',
      ANNULEE: 'cancel'
    };
    return icons[statut] || 'inventory_2';
  }

  getPointageStatutLabel(statut: StatutPointage): string {
    return StatutPointageLabels[statut] || statut;
  }

  getPointageStatutIcon(statut: StatutPointage): string {
    return StatutPointageIcons[statut] || 'schedule';
  }

  getPointageStatutClass(statut: StatutPointage): string {
    switch (statut) {
      case StatutPointage.PRESENT:
        return 'pt-present';
      case StatutPointage.EN_RETARD:
        return 'pt-retard';
      case StatutPointage.ABSENT:
        return 'pt-absent';
      case StatutPointage.EN_CONGE:
        return 'pt-conge';
      default:
        return 'pt-neutral';
    }
  }

  getNotificationIconName(type?: string): string {
    return getNotificationIcon(type);
  }

  getNotificationToneClass(type: string): string {
    const map: Record<string, string> = {
      LIVRAISON_EFFECTUEE: 'tone-success',
      CONGE_ACCEPTE: 'tone-success',
      RESERVATION_CONFIRMEE: 'tone-success',
      STOCK_CRITIQUE: 'tone-danger',
      RETOUR_EN_RETARD: 'tone-danger',
      CONGE_REFUSE: 'tone-danger',
      RESERVATION_ANNULEE: 'tone-danger',
      NOUVELLE_RECLAMATION: 'tone-warning',
      SYSTEME_ALERTE: 'tone-warning',
      LIVRAISON_PREVUE: 'tone-info',
      LIVRAISON_EN_COURS: 'tone-info',
      LIVRAISON_A_EFFECTUER: 'tone-info',
      RETOUR_PREVU: 'tone-info',
      SYSTEME_INFO: 'tone-info'
    };
    return map[type] || 'tone-info';
  }

  getCongeStatutLabel(statut: StatutDemandeConge): string {
    return StatutDemandeCongeLabels[statut] || statut;
  }

  getCongeStatutClass(statut: StatutDemandeConge): string {
    switch (statut) {
      case StatutDemandeConge.ACCEPTEE:
        return 'status-success';
      case StatutDemandeConge.REFUSEE:
        return 'status-danger';
      default:
        return 'status-warning';
    }
  }

  getTauxPresenceClass(taux: number): string {
    if (taux >= 90) return 'fill-good';
    if (taux >= 75) return 'fill-warn';
    return 'fill-low';
  }

  private getBornesMoisCourant(): { debutMois: string; finMois: string } {
    const now = new Date();
    const debut = new Date(now.getFullYear(), now.getMonth(), 1);
    const fin = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      debutMois: this.formatLocalDate(debut),
      finMois: this.formatLocalDate(fin)
    };
  }

  private formatLocalDate(d: Date): string {
    const y = d.getFullYear();
    const m = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  private normaliserDateIso(dateStr?: string): string {
    if (!dateStr) return '';
    return dateStr.slice(0, 10);
  }

  private parseLocalDate(dateStr: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
    if (match) {
      return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }
    const parsed = new Date(dateStr);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
}
