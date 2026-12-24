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
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { PointageService } from '../../../../services/pointage.service';
import { UtilisateurService } from '../../../../services/utilisateur.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { NotificationService } from '../../../../services/notification.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import {
  PointageRequest,
  PointageResponse,
  StatistiquesPointage
} from '../../../../core/models/pointage.model';
import {
  StatutPointage,
  StatutPointageColors,
  StatutPointageIcons,
  StatutPointageLabels
} from '../../../../core/models/pointage.enums';
import { UserResponse } from '../../../../core/models';

export interface CalendrierJourCell {
  jour: number | null;
  dateStr: string;
  pointage?: PointageResponse;
  isToday: boolean;
  isWeekend: boolean;
}

@Component({
  selector: 'app-pointage-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './pointage-admin.component.html',
  styleUrl: './pointage-admin.component.scss'
})
export class PointageAdminComponent implements OnInit {
  private pointageService = inject(PointageService);
  private utilisateurService = inject(UtilisateurService);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  // Données principales
  pointagesAujourdhui = signal<PointageResponse[]>([]);
  pointagesPeriode = signal<PointageResponse[]>([]);
  employes = signal<UserResponse[]>([]);
  employesAbsents = signal<number[]>([]);
  statistiquesEmploye = signal<StatistiquesPointage | null>(null);

  // Navigation et états UI
  activeView = signal<'global' | 'employe' | 'stats'>('global');
  isLoading = signal<boolean>(false);
  isRefreshing = signal<boolean>(false);

  // Filtres et recherche
  dateDebut = signal<string>(this.getFirstDayOfMonth());
  dateFin = signal<string>(this.getTodayString());
  statutFiltre = signal<StatutPointage | 'TOUS'>('TOUS');
  employeFiltreId = signal<number | null>(null);
  rechercheTexte = signal<string>('');
  rechercheEmploye = signal<string>('');

  // Tri du tableau
  triColonne = signal<'date' | 'employe' | 'heures'>('date');
  triOrdre = signal<'asc' | 'desc'>('desc');

  // Pagination
  currentPage = signal<number>(1);
  readonly itemsPerPage = 12;

  // Statistiques & Calendrier par employé
  employeStatsId = signal<number | null>(null);
  pointagesCalendrierEmploye = signal<PointageResponse[]>([]);
  moisCalendrier = signal<Date>(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  jourSelectionne = signal<{ date: string; pointage?: PointageResponse } | null>(null);
  readonly joursSemaine = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

  // Modales
  showCreateModal = signal<boolean>(false);
  showEditModal = signal<boolean>(false);
  selectedPointage = signal<PointageResponse | null>(null);

  createForm = signal<PointageRequest>({
    idUtilisateur: undefined,
    dateTravail: this.getTodayString(),
    heureDebut: '08:00',
    heureFin: '17:00',
    statutPointage: StatutPointage.PRESENT,
    description: ''
  });

  editForm = signal<PointageRequest>({
    dateTravail: this.getTodayString(),
    heureDebut: undefined,
    heureFin: undefined,
    statutPointage: StatutPointage.PRESENT,
    description: ''
  });

  readonly statutLabels = StatutPointageLabels;
  readonly statutColors = StatutPointageColors;
  readonly statutIcons = StatutPointageIcons;
  readonly StatutPointage = StatutPointage;

  // ==========================================
  // KPI DU JOUR (COMPUTED)
  // ==========================================
  nombrePresents = computed(() =>
    this.pointagesAujourdhui().filter(
      (p) => p.statutPointage === StatutPointage.PRESENT
    ).length
  );

  nombreRetards = computed(() =>
    this.pointagesAujourdhui().filter(
      (p) => p.statutPointage === StatutPointage.EN_RETARD
    ).length
  );

  nombreAbsents = computed(() =>
    this.pointagesAujourdhui().filter(
      (p) => p.statutPointage === StatutPointage.ABSENT
    ).length
  );

  nombreConges = computed(() =>
    this.pointagesAujourdhui().filter(
      (p) => p.statutPointage === StatutPointage.EN_CONGE
    ).length
  );

  // ==========================================
  // LISTES FILTRÉES, TRIÉES & PAGINÉES
  // ==========================================
  pointagesFiltres = computed(() => {
    let list = [...this.pointagesPeriode()];

    const statut = this.statutFiltre();
    if (statut !== 'TOUS') {
      list = list.filter((p) => p.statutPointage === statut);
    }

    const empId = this.employeFiltreId();
    if (empId !== null) {
      list = list.filter((p) => p.idUtilisateur === empId);
    }

    const query = this.rechercheTexte().trim().toLowerCase();
    if (query) {
      list = list.filter(
        (p) =>
          `${p.nomUtilisateur} ${p.prenomUtilisateur}`.toLowerCase().includes(query) ||
          `${p.prenomUtilisateur} ${p.nomUtilisateur}`.toLowerCase().includes(query) ||
          (p.pseudoUtilisateur || '').toLowerCase().includes(query) ||
          (p.poste || '').toLowerCase().includes(query) ||
          (p.description || '').toLowerCase().includes(query)
      );
    }

    const col = this.triColonne();
    const dir = this.triOrdre() === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      if (col === 'date') {
        return a.dateTravail.localeCompare(b.dateTravail) * dir;
      }
      if (col === 'employe') {
        const nameA = `${a.nomUtilisateur} ${a.prenomUtilisateur}`;
        const nameB = `${b.nomUtilisateur} ${b.prenomUtilisateur}`;
        return nameA.localeCompare(nameB, 'fr', { sensitivity: 'base' }) * dir;
      }
      const hA = a.totalHeures ?? -1;
      const hB = b.totalHeures ?? -1;
      return (hA - hB) * dir;
    });

    return list;
  });

  totalPages = computed(() =>
    Math.max(1, Math.ceil(this.pointagesFiltres().length / this.itemsPerPage))
  );

  pointagesPagines = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    const start = (page - 1) * this.itemsPerPage;
    return this.pointagesFiltres().slice(start, start + this.itemsPerPage);
  });

  employesFiltres = computed(() => {
    const query = this.rechercheEmploye().trim().toLowerCase();
    if (!query) return this.employes();
    return this.employes().filter(
      (e) =>
        `${e.prenom} ${e.nom}`.toLowerCase().includes(query) ||
        (e.pseudo || '').toLowerCase().includes(query) ||
        (e.poste || '').toLowerCase().includes(query) ||
        (e.email || '').toLowerCase().includes(query)
    );
  });

  // ==========================================
  // CALENDRIER MENSUEL EMPLOYÉ (COMPUTED)
  // ==========================================
  titreMoisCalendrier = computed(() => {
    const label = this.moisCalendrier().toLocaleDateString('fr-FR', {
      month: 'long',
      year: 'numeric'
    });
    return label.charAt(0).toUpperCase() + label.slice(1);
  });

  joursGrilleCalendrier = computed<CalendrierJourCell[]>(() => {
    const ref = this.moisCalendrier();
    const year = ref.getFullYear();
    const month = ref.getMonth();

    const premierJour = new Date(year, month, 1);
    const decalageDebut = (premierJour.getDay() + 6) % 7; // Semaine débutant le Lundi
    const nbJoursMois = new Date(year, month + 1, 0).getDate();
    const aujourdhuiStr = this.getTodayString();

    const mapPointages = new Map<string, PointageResponse>();
    for (const p of this.pointagesCalendrierEmploye()) {
      mapPointages.set(p.dateTravail, p);
    }

    const cases: CalendrierJourCell[] = [];

    for (let i = 0; i < decalageDebut; i++) {
      cases.push({ jour: null, dateStr: '', isToday: false, isWeekend: false });
    }

    for (let d = 1; d <= nbJoursMois; d++) {
      const dateStr = this.formatLocalDate(year, month, d);
      const dayOfWeek = new Date(year, month, d).getDay();
      cases.push({
        jour: d,
        dateStr,
        pointage: mapPointages.get(dateStr),
        isToday: dateStr === aujourdhuiStr,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6
      });
    }

    return cases;
  });

  ngOnInit(): void {
    this.loadPointagesAujourdhui(false);
    this.loadPointagesPeriode(false);
    this.loadEmployes();
    this.loadEmployesAbsents();

    this.realtimeSync
      .onModuleUpdate('POINTAGE')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.showCreateModal() && !this.showEditModal()) {
          this.loadPointagesAujourdhui(true);
          this.loadPointagesPeriode(true);
          this.loadEmployesAbsents();
          if (this.activeView() === 'stats' && this.employeStatsId()) {
            this.loadStatistiquesEmploye(this.employeStatsId()!);
            this.loadCalendrierEmploye(this.employeStatsId()!);
          }
        }
        if (event.message) {
          this.toastr.info(event.message, 'Pointage en direct');
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.showCreateModal()) {
      this.closeCreateModal();
    } else if (this.showEditModal()) {
      this.closeEditModal();
    }
  }

  // ==========================================
  // CHARGEMENT DES DONNÉES
  // ==========================================
  loadPointagesAujourdhui(silent: boolean = false): void {
    if (!silent) {
      this.isRefreshing.set(true);
    }
    this.pointageService.getPointagesAujourdhui().subscribe({
      next: (pointages) => {
        this.pointagesAujourdhui.set(pointages || []);
        if (!silent) this.isRefreshing.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement pointages du jour:', error);
        if (!silent) this.isRefreshing.set(false);
      }
    });
  }

  loadPointagesPeriode(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.pointageService
      .getTousLesPointages(this.dateDebut(), this.dateFin())
      .subscribe({
        next: (pointages) => {
          this.pointagesPeriode.set(pointages || []);
          this.currentPage.set(1);
          if (!silent) this.isLoading.set(false);
        },
        error: (error) => {
          console.error('Erreur chargement période:', error);
          if (!silent) {
            this.notificationService.error('Erreur lors du chargement des pointages');
            this.isLoading.set(false);
          }
        }
      });
  }

  loadEmployes(): void {
    this.utilisateurService.getAllUtilisateurs().subscribe({
      next: (users) => {
        this.employes.set(
          (users || []).filter(
            (u) =>
              u.etatCompte === 'ACTIVE' &&
              u.roles.some(
                (r) => r === 'EMPLOYE' || r === 'MANAGER' || r === 'ADMIN'
              )
          )
        );
      },
      error: (error) => {
        console.error('Erreur chargement employés:', error);
      }
    });
  }

  loadEmployesAbsents(): void {
    const today = this.getTodayString();
    this.pointageService.getEmployesAbsents(today).subscribe({
      next: (ids) => {
        this.employesAbsents.set(ids || []);
      },
      error: (error) => {
        console.error('Erreur chargement absents:', error);
      }
    });
  }

  loadStatistiquesEmploye(idEmploye: number): void {
    this.isLoading.set(true);
    this.pointageService
      .getStatistiquesEmploye(idEmploye, this.dateDebut(), this.dateFin())
      .subscribe({
        next: (stats) => {
          this.statistiquesEmploye.set(stats);
          this.isLoading.set(false);
        },
        error: (error) => {
          console.error('Erreur chargement statistiques employé:', error);
          this.notificationService.error(
            error.error?.message || 'Impossible de charger les statistiques'
          );
          this.isLoading.set(false);
        }
      });
  }

  loadCalendrierEmploye(idEmploye: number): void {
    const ref = this.moisCalendrier();
    const year = ref.getFullYear();
    const month = ref.getMonth();

    const debutMois = this.formatLocalDate(year, month, 1);
    const finMois = this.formatLocalDate(
      year,
      month,
      new Date(year, month + 1, 0).getDate()
    );

    this.pointageService.getTousLesPointages(debutMois, finMois).subscribe({
      next: (pointages) => {
        const listEmploye = (pointages || []).filter(
          (p) => p.idUtilisateur === idEmploye
        );
        this.pointagesCalendrierEmploye.set(listEmploye);

        const todayStr = this.getTodayString();
        const todayPointage = listEmploye.find((p) => p.dateTravail === todayStr);
        if (todayPointage) {
          this.jourSelectionne.set({ date: todayStr, pointage: todayPointage });
        } else {
          this.jourSelectionne.set(null);
        }
      },
      error: (error) => {
        console.error('Erreur chargement calendrier employé:', error);
      }
    });
  }

  rafraichirTout(): void {
    this.loadPointagesAujourdhui(false);
    this.loadPointagesPeriode(false);
    this.loadEmployesAbsents();
    if (this.activeView() === 'stats' && this.employeStatsId()) {
      this.loadStatistiquesEmploye(this.employeStatsId()!);
      this.loadCalendrierEmploye(this.employeStatsId()!);
    }
  }

  // ==========================================
  // NAVIGATION CALENDRIER MENSUEL
  // ==========================================
  changerMoisCalendrier(delta: number): void {
    const current = this.moisCalendrier();
    this.moisCalendrier.set(
      new Date(current.getFullYear(), current.getMonth() + delta, 1)
    );
    const empId = this.employeStatsId();
    if (empId) {
      this.loadCalendrierEmploye(empId);
    }
  }

  selectionnerJourCalendrier(cell: CalendrierJourCell): void {
    if (!cell.jour) return;
    this.jourSelectionne.set({
      date: cell.dateStr,
      pointage: cell.pointage
    });
  }

  getCercleStatutClass(statut?: StatutPointage): string {
    switch (statut) {
      case StatutPointage.PRESENT:
        return 'circle-present';
      case StatutPointage.EN_RETARD:
        return 'circle-retard';
      case StatutPointage.ABSENT:
        return 'circle-absent';
      case StatutPointage.EN_CONGE:
        return 'circle-conge';
      default:
        return '';
    }
  }

  // ==========================================
  // FILTRES, TRI & NAVIGATION
  // ==========================================
  filtrerParKpi(statut: StatutPointage): void {
    const today = this.getTodayString();
    this.dateDebut.set(today);
    this.dateFin.set(today);
    this.statutFiltre.set(this.statutFiltre() === statut ? 'TOUS' : statut);
    this.activeView.set('global');
    this.loadPointagesPeriode(false);
  }

  reinitialiserFiltres(): void {
    this.dateDebut.set(this.getFirstDayOfMonth());
    this.dateFin.set(this.getTodayString());
    this.statutFiltre.set('TOUS');
    this.employeFiltreId.set(null);
    this.rechercheTexte.set('');
    this.currentPage.set(1);
    this.loadPointagesPeriode(false);
  }

  trierTableau(colonne: 'date' | 'employe' | 'heures'): void {
    if (this.triColonne() === colonne) {
      this.triOrdre.set(this.triOrdre() === 'asc' ? 'desc' : 'asc');
    } else {
      this.triColonne.set(colonne);
      this.triOrdre.set('asc');
    }
    this.currentPage.set(1);
  }

  changerVue(vue: 'global' | 'employe' | 'stats'): void {
    this.activeView.set(vue);
    if (vue === 'global') {
      this.loadPointagesAujourdhui(true);
    } else if (vue === 'stats' && !this.employeStatsId() && this.employes().length > 0) {
      const firstEmp = this.employes()[0];
      this.employeStatsId.set(firstEmp.idUtilisateur);
      this.loadStatistiquesEmploye(firstEmp.idUtilisateur);
      this.loadCalendrierEmploye(firstEmp.idUtilisateur);
    }
  }

  voirPointagesEmploye(idEmploye: number): void {
    this.employeFiltreId.set(idEmploye);
    this.statutFiltre.set('TOUS');
    this.activeView.set('global');
    this.currentPage.set(1);
  }

  voirDetailsEmploye(idEmploye: number): void {
    this.employeStatsId.set(idEmploye);
    this.loadStatistiquesEmploye(idEmploye);
    this.loadCalendrierEmploye(idEmploye);
    this.activeView.set('stats');
  }

  onSelectStatsEmploye(idEmploye: number | null): void {
    if (!idEmploye) return;
    const id = Number(idEmploye);
    this.employeStatsId.set(id);
    this.loadStatistiquesEmploye(id);
    this.loadCalendrierEmploye(id);
  }

  onStatsPeriodeChange(): void {
    const empId = this.employeStatsId();
    if (!empId) return;

    const parts = this.dateDebut().split('-');
    if (parts.length === 3) {
      this.moisCalendrier.set(new Date(Number(parts[0]), Number(parts[1]) - 1, 1));
    }

    this.loadStatistiquesEmploye(empId);
    this.loadCalendrierEmploye(empId);
  }

  // ==========================================
  // CRUD POINTAGES & MARQUAGE ABSENTS
  // ==========================================
  openCreateModal(preselectedEmployeId?: number): void {
    this.createForm.set({
      idUtilisateur: preselectedEmployeId,
      dateTravail: this.getTodayString(),
      heureDebut: '08:00',
      heureFin: '17:00',
      statutPointage: StatutPointage.PRESENT,
      description: ''
    });
    this.showCreateModal.set(true);
  }

  closeCreateModal(): void {
    this.showCreateModal.set(false);
  }

  creerPointage(): void {
    const form = this.createForm();
    if (!form.idUtilisateur || !form.dateTravail) {
      this.notificationService.warning('Veuillez sélectionner un employé et une date.');
      return;
    }

    this.isLoading.set(true);
    this.pointageService.creerPointageManuel(form).subscribe({
      next: () => {
        this.closeCreateModal();
        this.loadPointagesAujourdhui(true);
        this.loadPointagesPeriode(false);
        this.loadEmployesAbsents();
        if (this.activeView() === 'stats' && this.employeStatsId()) {
          this.loadStatistiquesEmploye(this.employeStatsId()!);
          this.loadCalendrierEmploye(this.employeStatsId()!);
        }
        this.notificationService.success('Pointage créé avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(
          error.error?.message || 'Erreur lors de la création du pointage'
        );
      }
    });
  }

  openEditModal(pointage: PointageResponse): void {
    this.selectedPointage.set(pointage);
    this.editForm.set({
      dateTravail: pointage.dateTravail,
      heureDebut: pointage.heureDebut ? pointage.heureDebut.substring(0, 5) : undefined,
      heureFin: pointage.heureFin ? pointage.heureFin.substring(0, 5) : undefined,
      statutPointage: pointage.statutPointage,
      description: pointage.description || ''
    });
    this.showEditModal.set(true);
  }

  closeEditModal(): void {
    this.showEditModal.set(false);
    this.selectedPointage.set(null);
  }

  modifierPointage(): void {
    const pointage = this.selectedPointage();
    if (!pointage) return;

    this.isLoading.set(true);
    this.pointageService
      .modifierPointage(pointage.idPointage, this.editForm())
      .subscribe({
        next: () => {
          this.closeEditModal();
          this.loadPointagesAujourdhui(true);
          this.loadPointagesPeriode(false);
          if (this.activeView() === 'stats' && this.employeStatsId()) {
            this.loadStatistiquesEmploye(this.employeStatsId()!);
            this.loadCalendrierEmploye(this.employeStatsId()!);
          }
          this.notificationService.success('Pointage modifié avec succès !');
        },
        error: (error) => {
          this.isLoading.set(false);
          this.notificationService.error(
            error.error?.message || 'Erreur lors de la modification du pointage'
          );
        }
      });
  }

  async supprimerPointage(pointage: PointageResponse): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer le pointage',
      message: `Êtes-vous sûr de vouloir supprimer le pointage de <strong>${pointage.prenomUtilisateur} ${pointage.nomUtilisateur}</strong> du <strong>${this.formatDateFr(pointage.dateTravail)}</strong> ? Cette action est irréversible.`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.isLoading.set(true);
    this.pointageService.supprimerPointage(pointage.idPointage).subscribe({
      next: () => {
        this.loadPointagesAujourdhui(true);
        this.loadPointagesPeriode(false);
        this.loadEmployesAbsents();
        if (this.activeView() === 'stats' && this.employeStatsId()) {
          this.loadStatistiquesEmploye(this.employeStatsId()!);
          this.loadCalendrierEmploye(this.employeStatsId()!);
        }
        this.notificationService.success('Pointage supprimé avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(
          error.error?.message || 'Erreur lors de la suppression'
        );
      }
    });
  }

  async marquerAbsents(): Promise<void> {
    const nonPointes = this.employesAbsents().length;
    const message =
      nonPointes > 0
        ? `Marquer les <strong>${nonPointes} employé(s)</strong> sans pointage aujourd'hui comme absents ?`
        : "Marquer tous les employés sans pointage aujourd'hui comme absents ?";

    const confirmed = await this.confirmationService.confirm({
      title: 'Marquer les absents',
      message,
      confirmText: 'Oui, marquer',
      cancelText: 'Annuler',
      type: 'warning'
    });

    if (!confirmed) return;

    this.isLoading.set(true);
    this.pointageService.marquerAbsents().subscribe({
      next: () => {
        this.loadPointagesAujourdhui(true);
        this.loadPointagesPeriode(false);
        this.loadEmployesAbsents();
        if (this.activeView() === 'stats' && this.employeStatsId()) {
          this.loadStatistiquesEmploye(this.employeStatsId()!);
          this.loadCalendrierEmploye(this.employeStatsId()!);
        }
        this.notificationService.success('Absents marqués avec succès !');
      },
      error: (error) => {
        this.isLoading.set(false);
        this.notificationService.error(
          error.error?.message || 'Erreur lors du marquage des absents'
        );
      }
    });
  }

  // ==========================================
  // UTILITAIRES
  // ==========================================
  getStatutBadgeClass(statut: StatutPointage): string {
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

  formatHeure(heure?: string): string {
    if (!heure) return '—';
    return heure.length >= 5 ? heure.substring(0, 5) : heure;
  }

  formatDateFr(dateStr: string): string {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  }

  getInitials(prenom?: string, nom?: string): string {
    return `${(prenom || '').charAt(0)}${(nom || '').charAt(0)}`.toUpperCase() || '?';
  }

  updateCreateFormField(field: keyof PointageRequest, value: any): void {
    this.createForm.update((form) => ({ ...form, [field]: value }));
  }

  updateEditFormField(field: keyof PointageRequest, value: any): void {
    this.editForm.update((form) => ({ ...form, [field]: value }));
  }

  private formatLocalDate(year: number, month: number, day: number): string {
    const m = String(month + 1).padStart(2, '0');
    const d = String(day).padStart(2, '0');
    return `${year}-${m}-${d}`;
  }

  private getTodayString(): string {
    const today = new Date();
    return this.formatLocalDate(
      today.getFullYear(),
      today.getMonth(),
      today.getDate()
    );
  }

  private getFirstDayOfMonth(): string {
    const today = new Date();
    return this.formatLocalDate(today.getFullYear(), today.getMonth(), 1);
  }
}
