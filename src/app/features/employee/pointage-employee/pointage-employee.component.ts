// src/app/features/employee/pointage-employee/pointage-employee.component.ts

import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { PointageService } from '../../../services/pointage.service';
import { NotificationService } from '../../../services/notification.service';
import { AuthService } from '../../../core/services/auth.service'; // Ajuster vers ../../../core/services/auth.service si besoin
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import {
  PointageResponse,
  StatistiquesPointage
} from '../../../core/models/pointage.model';
import {
  StatutPointage,
  StatutPointageColors,
  StatutPointageIcons,
  StatutPointageLabels
} from '../../../core/models/pointage.enums';

type PeriodeHistorique = '7j' | '30j' | 'mois';
type ModeAffichage = 'tableau' | 'cartes';
type ColonneTri = 'date' | 'arrivee' | 'heures';

@Component({
  selector: 'app-pointage-employee',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './pointage-employee.component.html',
  styleUrl: './pointage-employee.component.scss'
})
export class PointageEmployeeComponent implements OnInit {
  private readonly pointageService = inject(PointageService);
  private readonly notificationService = inject(NotificationService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly authService = inject(AuthService);
  private readonly toastr = inject(ToastrService);
  private readonly destroyRef = inject(DestroyRef);

  // Utilisateur & thème dynamique (priorité ADMIN / MANAGER > EMPLOYE)
  userRoles = signal<string[]>([]);
  userDisplayName = signal<string>('');

  readonly isAdmin = computed(() => this.userRoles().includes('ADMIN'));
  readonly isManager = computed(() => this.userRoles().includes('MANAGER'));
  readonly isAdminOuManager = computed(() => this.isAdmin() || this.isManager());
  readonly themeClass = computed(() =>
    this.isAdminOuManager() ? 'theme-admin' : 'theme-employe'
  );

  readonly roleBadgeLabel = computed(() => {
    if (this.isAdmin()) return 'Administration';
    if (this.isManager()) return 'Espace Manager';
    return 'Espace Employé';
  });

  readonly roleBadgeIcon = computed(() => {
    if (this.isAdmin()) return 'shield_person';
    if (this.isManager()) return 'manage_accounts';
    return 'badge';
  });

  readonly congesRoute = computed(() =>
    this.isAdminOuManager() ? '/admin/conges' : '/employe/conges'
  );

  readonly congesLabel = computed(() =>
    this.isAdminOuManager() ? 'Gestion des Congés' : 'Mes Congés'
  );

  // Données principales
  pointageDuJour = signal<PointageResponse | null>(null);
  statistiques = signal<StatistiquesPointage | null>(null);
  historique = signal<PointageResponse[]>([]);

  // États de chargement
  isLoadingJour = signal<boolean>(true);
  isLoadingStats = signal<boolean>(false);
  isLoadingHistorique = signal<boolean>(false);
  isRefreshing = signal<boolean>(false);
  isSubmitting = signal<boolean>(false);
  erreurChargement = signal<string>('');

  // Horloge en temps réel
  currentTime = signal<Date>(new Date());

  // Navigation mois statistiques
  moisStats = signal<Date>(this.getFirstDayOfMonth(new Date()));

  // Filtres, tri, vue et pagination de l'historique
  periodeHistorique = signal<PeriodeHistorique>('30j');
  statutFiltre = signal<StatutPointage | 'TOUS'>('TOUS');
  rechercheTexte = signal<string>('');
  modeAffichage = signal<ModeAffichage>('tableau');
  triColonne = signal<ColonneTri>('date');
  triOrdre = signal<'asc' | 'desc'>('desc');
  currentPage = signal<number>(1);
  readonly itemsPerPage = 10;

  // Helpers enums
  readonly StatutPointage = StatutPointage;
  readonly statutLabels = StatutPointageLabels;
  readonly statutColors = StatutPointageColors;
  readonly statutIcons = StatutPointageIcons;

  readonly periodesOptions: { key: PeriodeHistorique; label: string }[] = [
    { key: '7j', label: '7 jours' },
    { key: '30j', label: '30 jours' },
    { key: 'mois', label: 'Mois stats' }
  ];

  // Horloge formatée
  readonly heureActuelle = computed(() =>
    this.currentTime().toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  );

  readonly dateActuelle = computed(() =>
    this.currentTime().toLocaleDateString('fr-FR', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  );

  readonly moisStatsLabel = computed(() => {
    const label = this.moisStats().toLocaleDateString('fr-FR', {
      month: 'long',
      year: 'numeric'
    });
    return label.charAt(0).toUpperCase() + label.slice(1);
  });

  readonly estMoisActuel = computed(() => {
    const now = new Date();
    const sel = this.moisStats();
    return (
      sel.getFullYear() === now.getFullYear() &&
      sel.getMonth() === now.getMonth()
    );
  });

  readonly realtimeConnecte = computed(() => this.realtimeSync.isConnected());

  // États du pointage du jour
  readonly peutPointerArrivee = computed(() => this.pointageDuJour() === null);

  readonly peutPointerDepart = computed(() => {
    const p = this.pointageDuJour();
    return Boolean(
      p &&
      p.heureDebut &&
      !p.heureFin &&
      p.statutPointage !== StatutPointage.EN_CONGE &&
      p.statutPointage !== StatutPointage.ABSENT
    );
  });

  readonly estJourneeCompletee = computed(() => {
    const p = this.pointageDuJour();
    return Boolean(p && (p.estComplet || (p.heureDebut && p.heureFin)));
  });

  readonly estEnCongeAujourdhui = computed(
    () => this.pointageDuJour()?.statutPointage === StatutPointage.EN_CONGE
  );

  readonly estAbsentAujourdhui = computed(() => {
    const p = this.pointageDuJour();
    return Boolean(p && p.statutPointage === StatutPointage.ABSENT && !p.heureDebut);
  });

  // Durée écoulée en direct pendant la journée de travail
  readonly dureeEnCours = computed(() => {
    const p = this.pointageDuJour();
    if (!p || !p.heureDebut || p.heureFin) return null;
    if (
      p.statutPointage === StatutPointage.EN_CONGE ||
      p.statutPointage === StatutPointage.ABSENT
    ) {
      return null;
    }

    const parts = p.heureDebut.split(':').map((val) => Number(val));
    if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;

    const now = this.currentTime();
    const start = new Date(now);
    start.setHours(parts[0], parts[1], parts[2] || 0, 0);

    const diffMs = now.getTime() - start.getTime();
    if (diffMs < 0) return null;

    const totalSeconds = Math.floor(diffMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  });

  // Compteurs rapides sur l'historique chargé
  readonly compteursStatuts = computed(() => {
    const list = this.historique();
    return {
      TOUS: list.length,
      [StatutPointage.PRESENT]: list.filter(
        (p) => p.statutPointage === StatutPointage.PRESENT
      ).length,
      [StatutPointage.EN_RETARD]: list.filter(
        (p) => p.statutPointage === StatutPointage.EN_RETARD
      ).length,
      [StatutPointage.ABSENT]: list.filter(
        (p) => p.statutPointage === StatutPointage.ABSENT
      ).length,
      [StatutPointage.EN_CONGE]: list.filter(
        (p) => p.statutPointage === StatutPointage.EN_CONGE
      ).length
    };
  });

  readonly filtresActifs = computed(
    () =>
      this.statutFiltre() !== 'TOUS' ||
      this.rechercheTexte().trim().length > 0
  );

  // Historique filtré, trié et paginé
  readonly historiqueFiltre = computed(() => {
    let list = [...this.historique()];

    const statut = this.statutFiltre();
    if (statut !== 'TOUS') {
      list = list.filter((p) => p.statutPointage === statut);
    }

    const query = this.normalizeSearch(this.rechercheTexte());
    if (query) {
      list = list.filter((p) => {
        const dateFr = this.formatDateFr(p.dateTravail);
        const label = this.normalizeSearch(this.getStatutLabel(p.statutPointage));
        const desc = this.normalizeSearch(p.description || '');
        const retard = p.estEnRetard && p.minutesRetard ? `retard ${p.minutesRetard} min` : '';
        return (
          dateFr.includes(query) ||
          p.dateTravail.includes(query) ||
          label.includes(query) ||
          desc.includes(query) ||
          retard.includes(query)
        );
      });
    }

    const col = this.triColonne();
    const dir = this.triOrdre() === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      if (col === 'date') {
        return a.dateTravail.localeCompare(b.dateTravail) * dir;
      }
      if (col === 'arrivee') {
        return (a.heureDebut || '').localeCompare(b.heureDebut || '') * dir;
      }
      return ((a.totalHeures ?? -1) - (b.totalHeures ?? -1)) * dir;
    });

    return list;
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.historiqueFiltre().length / this.itemsPerPage))
  );

  readonly historiquePagine = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    const start = (page - 1) * this.itemsPerPage;
    return this.historiqueFiltre().slice(start, start + this.itemsPerPage);
  });

  readonly debutAffichage = computed(() => {
    if (this.historiqueFiltre().length === 0) return 0;
    const page = Math.min(this.currentPage(), this.totalPages());
    return (page - 1) * this.itemsPerPage + 1;
  });

  readonly finAffichage = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    return Math.min(page * this.itemsPerPage, this.historiqueFiltre().length);
  });

  constructor() {
    // Pré-chargement synchrone pour éviter tout flash de thème
    this.syncCurrentUser(this.authService.getCurrentUser());
  }

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => this.syncCurrentUser(user));

    this.loadPointageDuJour(false);
    this.loadStatistiques(false);
    this.loadHistorique(false);

    // Horloge temps réel nettoyée automatiquement à la destruction
    const intervalId = setInterval(() => {
      this.currentTime.set(new Date());
    }, 1000);
    this.destroyRef.onDestroy(() => clearInterval(intervalId));

    // Synchronisation temps réel via WebSocket
    this.realtimeSync
      .onModuleUpdate('POINTAGE')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.loadPointageDuJour(true);
        this.loadStatistiques(true);
        this.loadHistorique(true);
        if (event.message && !this.isSubmitting()) {
          this.toastr.info(event.message, 'Pointage en direct');
        }
      });
  }

  private syncCurrentUser(user: any): void {
    if (!user) {
      this.userRoles.set([]);
      this.userDisplayName.set('');
      return;
    }

    const rawRoles = Array.isArray(user.roles) ? user.roles : [];
    const normalized = rawRoles
      .filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0)
      .map((r: string) => r.trim().toUpperCase().replace(/^ROLE_/, ''));

    this.userRoles.set(normalized);

    const fullName = [user.prenom, user.nom].filter(Boolean).join(' ').trim();
    this.userDisplayName.set(fullName || user.pseudo || '');
  }

  // ==========================================
  // CHARGEMENT DES DONNÉES
  // ==========================================
  loadPointageDuJour(silent: boolean = false): void {
    if (!silent) {
      this.isLoadingJour.set(true);
    }

    this.pointageService
      .getMonPointageDuJour()
      .pipe(
        finalize(() => {
          if (!silent) this.isLoadingJour.set(false);
        })
      )
      .subscribe({
        next: (pointage) => {
          this.pointageDuJour.set(pointage || null);
        },
        error: () => {
          this.pointageDuJour.set(null);
        }
      });
  }

  loadStatistiques(silent: boolean = false): void {
    if (!silent) {
      this.isLoadingStats.set(true);
    }

    const ref = this.moisStats();
    const firstDay = this.getFirstDayOfMonth(ref);
    const lastDay = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);

    this.pointageService
      .getMesStatistiques(this.formatDate(firstDay), this.formatDate(lastDay))
      .pipe(
        finalize(() => {
          if (!silent) this.isLoadingStats.set(false);
        })
      )
      .subscribe({
        next: (stats) => {
          this.statistiques.set(stats);
          this.erreurChargement.set('');
        },
        error: (error) => {
          console.error('Erreur chargement statistiques:', error);
          if (!silent) {
            this.erreurChargement.set(
              'Impossible de charger vos statistiques pour le moment.'
            );
          }
        }
      });
  }

  loadHistorique(silent: boolean = false): void {
    if (!silent) {
      this.isLoadingHistorique.set(true);
    }

    const { dateDebut, dateFin } = this.getHistoriqueRange();

    this.pointageService
      .getMesPointages(dateDebut, dateFin)
      .pipe(
        finalize(() => {
          if (!silent) this.isLoadingHistorique.set(false);
        })
      )
      .subscribe({
        next: (data) => {
          this.historique.set(data || []);
          this.currentPage.set(1);
        },
        error: (error) => {
          console.error('Erreur chargement historique:', error);
          if (!silent) {
            this.notificationService.error(
              'Erreur lors du chargement de votre historique de pointage',
              3000
            );
          }
        }
      });
  }

  rafraichirTout(): void {
    if (this.isRefreshing()) return;
    this.isRefreshing.set(true);
    this.erreurChargement.set('');

    this.loadPointageDuJour(true);
    this.loadStatistiques(true);
    this.loadHistorique(true);

    setTimeout(() => this.isRefreshing.set(false), 600);
  }

  // ==========================================
  // ACTIONS DE POINTAGE
  // ==========================================
  async pointerArrivee(): Promise<void> {
    if (this.isSubmitting()) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmation de pointage',
      message:
        "Confirmez-vous le pointage de votre arrivée pour aujourd'hui ?",
      confirmText: 'Oui, pointer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    this.isSubmitting.set(true);
    this.pointageService
      .pointerArrivee()
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: (pointage) => {
          this.pointageDuJour.set(pointage);
          this.notificationService.success('Arrivée pointée avec succès !', 3000);
          this.loadStatistiques(true);
          this.loadHistorique(true);
        },
        error: (error) => {
          this.notificationService.error(
            error.error?.message || "Erreur lors du pointage de l'arrivée",
            3500
          );
        }
      });
  }

  async pointerDepart(): Promise<void> {
    if (this.isSubmitting()) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Clôture de la journée',
      message:
        'Voulez-vous vraiment pointer votre départ ? Cette action clôturera votre journée de travail.',
      confirmText: 'Oui, clôturer',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.isSubmitting.set(true);
    this.pointageService
      .pointerDepart()
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: (pointage) => {
          this.pointageDuJour.set(pointage);
          this.notificationService.success('Départ pointé avec succès !', 3000);
          this.loadStatistiques(true);
          this.loadHistorique(true);
        },
        error: (error) => {
          this.notificationService.error(
            error.error?.message || 'Erreur lors du pointage du départ',
            3500
          );
        }
      });
  }

  // ==========================================
  // INTERACTIONS (MOIS, PÉRIODE, FILTRES, TRI)
  // ==========================================
  changerMoisStats(delta: number): void {
    const current = this.moisStats();
    const next = new Date(current.getFullYear(), current.getMonth() + delta, 1);
    const now = new Date();
    const currentMonthStart = this.getFirstDayOfMonth(now);

    if (next > currentMonthStart) return;

    this.moisStats.set(next);
    this.loadStatistiques(false);

    if (this.periodeHistorique() === 'mois') {
      this.loadHistorique(false);
    }
  }

  selectionnerPeriode(periode: PeriodeHistorique): void {
    if (this.periodeHistorique() === periode) return;
    this.periodeHistorique.set(periode);
    this.currentPage.set(1);
    this.loadHistorique(false);
  }

  filtrerParKpi(statut: StatutPointage): void {
    const nextStatut = this.statutFiltre() === statut ? 'TOUS' : statut;
    this.statutFiltre.set(nextStatut);
    this.currentPage.set(1);

    if (this.periodeHistorique() !== 'mois') {
      this.periodeHistorique.set('mois');
      this.loadHistorique(false);
    }

    const section = document.getElementById('historique-section');
    if (section && nextStatut !== 'TOUS') {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  filtrerParStatut(statut: StatutPointage | 'TOUS'): void {
    this.statutFiltre.set(statut);
    this.currentPage.set(1);
  }

  onSearchChange(value: string): void {
    this.rechercheTexte.set(value);
    this.currentPage.set(1);
  }

  reinitialiserFiltres(): void {
    this.statutFiltre.set('TOUS');
    this.rechercheTexte.set('');
    this.currentPage.set(1);
  }

  trierTableau(colonne: ColonneTri): void {
    if (this.triColonne() === colonne) {
      this.triOrdre.set(this.triOrdre() === 'asc' ? 'desc' : 'asc');
    } else {
      this.triColonne.set(colonne);
      this.triOrdre.set(colonne === 'date' ? 'desc' : 'asc');
    }
    this.currentPage.set(1);
  }

  getSortIcon(colonne: ColonneTri): string {
    if (this.triColonne() !== colonne) return 'unfold_more';
    return this.triOrdre() === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  changerPage(page: number): void {
    if (page < 1 || page > this.totalPages()) return;
    this.currentPage.set(page);
  }

  // ==========================================
  // UTILITAIRES DE FORMATAGE & STYLE
  // ==========================================
  private getHistoriqueRange(): { dateDebut: string; dateFin: string } {
    const now = new Date();
    const periode = this.periodeHistorique();

    if (periode === '7j') {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      return {
        dateDebut: this.formatDate(start),
        dateFin: this.formatDate(now)
      };
    }

    if (periode === 'mois') {
      const ref = this.moisStats();
      const firstDay = this.getFirstDayOfMonth(ref);
      const lastDay = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
      return {
        dateDebut: this.formatDate(firstDay),
        dateFin: this.formatDate(lastDay)
      };
    }

    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    return {
      dateDebut: this.formatDate(thirtyDaysAgo),
      dateFin: this.formatDate(now)
    };
  }

  private getFirstDayOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private normalizeSearch(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  formatDateFr(dateStr: string): string {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  }

  formatHeure(heure?: string | null): string {
    if (!heure) return '—';
    return heure.length >= 5 ? heure.substring(0, 5) : heure;
  }

  formatHeuresLisibles(heures?: number | null): string {
    if (heures === null || heures === undefined || !Number.isFinite(heures)) {
      return '';
    }
    const totalMinutes = Math.round(heures * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }

  getStatutBadgeClass(statut: string): string {
    switch (statut) {
      case StatutPointage.PRESENT:
        return 'badge-present';
      case StatutPointage.EN_RETARD:
        return 'badge-retard';
      case StatutPointage.ABSENT:
        return 'badge-absent';
      case StatutPointage.EN_CONGE:
        return 'badge-conge';
      default:
        return 'badge-default';
    }
  }

  getTauxPresenceClass(taux: number): string {
    if (taux >= 90) return 'progress-good';
    if (taux >= 75) return 'progress-warn';
    return 'progress-low';
  }

  getTauxRetardClass(taux: number): string {
    if (taux <= 5) return 'progress-good';
    if (taux <= 15) return 'progress-warn';
    return 'progress-low';
  }

  getStatutColor(statut: string): string {
    return (
      this.statutColors[statut as keyof typeof StatutPointageColors] || '#64748b'
    );
  }

  getStatutLabel(statut: string): string {
    return (
      this.statutLabels[statut as keyof typeof StatutPointageLabels] || statut
    );
  }

  getStatutIcon(statut: string): string {
    return (
      this.statutIcons[statut as keyof typeof StatutPointageIcons] || 'schedule'
    );
  }
}
