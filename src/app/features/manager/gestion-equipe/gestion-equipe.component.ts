// src/app/features/manager/gestion-equipe/gestion-equipe.component.ts

import {
  Component,
  DestroyRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { UtilisateurService } from '../../../services/utilisateur.service';
import { LivraisonService } from '../../../services/livraison.service';
import { PointageService } from '../../../services/pointage.service';
import { NotificationService } from '../../../services/notification.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { variables } from '../../../core/environement/variables';
import { UserResponse, StatutCompte } from '../../../core/models';
import { StatistiquesPointage } from '../../../core/models/pointage.model';
import {
  AffectationLivraisonDto,
  LivraisonResponseDto,
  StatutLivraisonLabels
} from '../../../core/models/livraison.model';
import { StatutLivraison } from '../../../core/models/reservation.model';

type PeriodeStats = '7j' | '30j' | 'mois';
type ModeAffichage = 'cartes' | 'tableau';
type TriOption =
  | 'nom-asc'
  | 'nom-desc'
  | 'presence-desc'
  | 'presence-asc'
  | 'en-cours-desc'
  | 'livraisons-desc'
  | 'heures-desc';
type FiltreDisponibilite = 'TOUS' | 'EnConge' | 'EnMission';
type FiltreMissionsModal = 'TOUTES' | 'ACTIVES' | 'TERMINEES';

export interface MissionLivraisonEmploye {
  idLivraison: number;
  titreLivraison: string;
  referenceReservation?: string;
  statutLivraison: StatutLivraison | null;
  dateLivraison?: string;
  heureLivraison?: string;
  clientNom?: string;
  adresseLivraison?: string;
  dateAffectation?: string;
  notes?: string;
  dateSort: string;
}

export interface EmployeStatistiques {
  idUtilisateur: number;
  codeUtilisateur?: string;
  nom: string;
  prenom: string;
  pseudo?: string;
  email: string;
  telephone: number | null | undefined;
  adresse?: string;
  bio?: string;
  poste?: string;
  etatCompte: StatutCompte;
  statutEmploye?: string;
  soldeConges?: number;
  dateEmbauche?: Date | string;
  dateFinContrat?: Date | string;
  imageProfil?: string;
  nombreLivraisons: number;
  livraisonsEnCours: number;
  livraisonsTerminees: number;
  livraisonsPlanifiees: number;
  missions: MissionLivraisonEmploye[];
  tauxPresence: number;
  tauxRetard: number;
  joursPresents: number;
  joursRetards: number;
  joursAbsents: number;
  joursEnConge: number;
  totalHeuresTravaillees: number;
  moyenneHeuresParJour: number;
  totalMinutesRetard: number;
}

/**
 * Gestion d'équipe pour les managers (thème Admin / Manager)
 */
@Component({
  selector: 'app-gestion-equipe',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './gestion-equipe.component.html',
  styleUrls: ['./gestion-equipe.component.scss']
})
export class GestionEquipeComponent implements OnInit {
  private readonly utilisateurService = inject(UtilisateurService);
  private readonly livraisonService = inject(LivraisonService);
  private readonly pointageService = inject(PointageService);
  private readonly notificationService = inject(NotificationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly VIEW_MODE_STORAGE_KEY = 'eh_manager_equipe_view_mode';
  private copyTimeout: ReturnType<typeof setTimeout> | null = null;
  private cachedUsers: UserResponse[] = [];
  private cachedLivraisonsMap = new Map<number, LivraisonResponseDto>();
  private cachedAffectationsMap = new Map<number, AffectationLivraisonDto[]>();

  // États principaux
  employesStats = signal<EmployeStatistiques[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  isLoadingStats = signal<boolean>(false);
  hasError = signal<boolean>(false);
  errorMessage = signal<string>('');
  lastUpdated = signal<Date | null>(null);

  // Filtres & affichage
  filtreStatut = signal<StatutCompte | 'TOUS'>('TOUS');
  filtreDisponibilite = signal<FiltreDisponibilite>('TOUS');
  filtrePoste = signal<string>('TOUS');
  filtreRecherche = signal<string>('');
  periodeStats = signal<PeriodeStats>('30j');
  triOption = signal<TriOption>('nom-asc');
  modeAffichage = signal<ModeAffichage>('cartes');

  // Gestion des images en erreur & copie presse-papiers
  failedImages = signal<Set<number>>(new Set());
  copiedKey = signal<string | null>(null);

  // Modale détails collaborateur
  selectedEmployeId = signal<number | null>(null);
  filtreMissionsModal = signal<FiltreMissionsModal>('TOUTES');

  readonly StatutCompte = StatutCompte;
  readonly statutLivraisonLabels = StatutLivraisonLabels;

  readonly periodesOptions: { key: PeriodeStats; label: string }[] = [
    { key: '7j', label: '7 jours' },
    { key: '30j', label: '30 jours' },
    { key: 'mois', label: 'Mois en cours' }
  ];

  readonly triOptions: { key: TriOption; label: string }[] = [
    { key: 'nom-asc', label: 'Nom (A → Z)' },
    { key: 'nom-desc', label: 'Nom (Z → A)' },
    { key: 'presence-desc', label: 'Présence (décroissant)' },
    { key: 'presence-asc', label: 'Présence (croissant)' },
    { key: 'en-cours-desc', label: 'Livraisons actives (↓)' },
    { key: 'livraisons-desc', label: 'Total livraisons (↓)' },
    { key: 'heures-desc', label: 'Heures travaillées (↓)' }
  ];

  readonly realtimeConnecte = computed(() => this.realtimeSync.isConnected());

  readonly periodeLabel = computed(() => {
    switch (this.periodeStats()) {
      case '7j':
        return '7 derniers jours';
      case 'mois':
        return 'Mois en cours';
      default:
        return '30 derniers jours';
    }
  });

  readonly postesDisponibles = computed(() => {
    const postes = new Set<string>();
    for (const emp of this.employesStats()) {
      const p = emp.poste?.trim();
      if (p) postes.add(p);
    }
    return Array.from(postes).sort((a, b) => a.localeCompare(b, 'fr'));
  });

  readonly aDesFiltresActifs = computed(
    () =>
      this.filtreStatut() !== 'TOUS' ||
      this.filtreDisponibilite() !== 'TOUS' ||
      this.filtrePoste() !== 'TOUS' ||
      this.filtreRecherche().trim().length > 0
  );

  // Employés filtrés & triés
  readonly employesFiltres = computed(() => {
    let result = [...this.employesStats()];

    const statut = this.filtreStatut();
    if (statut !== 'TOUS') {
      result = result.filter((e) => e.etatCompte === statut);
    }

    const dispo = this.filtreDisponibilite();
    if (dispo === 'EnConge') {
      result = result.filter((e) => this.estEnConge(e));
    } else if (dispo === 'EnMission') {
      result = result.filter((e) => e.livraisonsEnCours > 0);
    }

    const poste = this.filtrePoste();
    if (poste !== 'TOUS') {
      result = result.filter((e) => (e.poste || '').trim() === poste);
    }

    const recherche = this.normaliserTexte(this.filtreRecherche());
    if (recherche) {
      result = result.filter((e) => {
        const haystack = this.normaliserTexte(
          `${e.prenom} ${e.nom} ${e.nom} ${e.prenom} ${e.email} ${e.pseudo || ''} ${e.codeUtilisateur || ''} ${e.poste || ''} ${e.telephone ?? ''}`
        );
        return haystack.includes(recherche);
      });
    }

    const tri = this.triOption();
    result.sort((a, b) => {
      switch (tri) {
        case 'nom-desc':
          return b.nom.localeCompare(a.nom, 'fr') || b.prenom.localeCompare(a.prenom, 'fr');
        case 'presence-desc':
          return b.tauxPresence - a.tauxPresence || a.nom.localeCompare(b.nom, 'fr');
        case 'presence-asc':
          return a.tauxPresence - b.tauxPresence || a.nom.localeCompare(b.nom, 'fr');
        case 'en-cours-desc':
          return b.livraisonsEnCours - a.livraisonsEnCours || b.nombreLivraisons - a.nombreLivraisons;
        case 'livraisons-desc':
          return b.nombreLivraisons - a.nombreLivraisons || a.nom.localeCompare(b.nom, 'fr');
        case 'heures-desc':
          return b.totalHeuresTravaillees - a.totalHeuresTravaillees || a.nom.localeCompare(b.nom, 'fr');
        case 'nom-asc':
        default:
          return a.nom.localeCompare(b.nom, 'fr') || a.prenom.localeCompare(b.prenom, 'fr');
      }
    });

    return result;
  });

  // KPI globaux
  readonly statsGlobales = computed(() => {
    const all = this.employesStats();
    const total = all.length;
    const actifsList = all.filter((e) => e.etatCompte === StatutCompte.ACTIVE);
    const actifs = actifsList.length;
    const desactives = all.filter((e) => e.etatCompte === StatutCompte.DESACTIVE).length;
    const suspendus = all.filter((e) => e.etatCompte === StatutCompte.SUSPENDU).length;
    const enConge = all.filter((e) => this.estEnConge(e)).length;
    const totalLivraisons = all.reduce((sum, e) => sum + e.nombreLivraisons, 0);
    const livraisonsEnCours = all.reduce((sum, e) => sum + e.livraisonsEnCours, 0);
    const totalHeures = all.reduce((sum, e) => sum + e.totalHeuresTravaillees, 0);
    const moyennePresence =
      actifs > 0
        ? actifsList.reduce((sum, e) => sum + e.tauxPresence, 0) / actifs
        : 0;

    return {
      total,
      actifs,
      desactives,
      suspendus,
      enConge,
      totalLivraisons,
      livraisonsEnCours,
      totalHeures,
      moyennePresence
    };
  });

  // Collaborateur sélectionné dans la modale (réactif aux rafraîchissements temps réel)
  readonly selectedEmploye = computed(() => {
    const id = this.selectedEmployeId();
    if (id === null) return null;
    return this.employesStats().find((e) => e.idUtilisateur === id) ?? null;
  });

  readonly missionsModalFiltrees = computed(() => {
    const emp = this.selectedEmploye();
    if (!emp) return [];
    const filtre = this.filtreMissionsModal();
    if (filtre === 'ACTIVES') {
      return emp.missions.filter((m) => this.estStatutLivraisonActif(m.statutLivraison));
    }
    if (filtre === 'TERMINEES') {
      return emp.missions.filter((m) => this.estStatutLivraisonTermine(m.statutLivraison));
    }
    return emp.missions;
  });

  ngOnInit(): void {
    this.restaurerModeAffichage();
    this.chargerEquipe();
    this.ecouterTempsReel();

    this.destroyRef.onDestroy(() => {
      if (this.copyTimeout) {
        clearTimeout(this.copyTimeout);
      }
    });
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.selectedEmployeId() !== null) {
      this.fermerDetails();
    }
  }

  private ecouterTempsReel(): void {
    this.realtimeSync
      .onModuleUpdate(['POINTAGE', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.isLoading() && !this.isRefreshing()) {
          this.chargerEquipe(true);
        }
      });
  }

  // ==========================================
  // CHARGEMENT DES DONNÉES (OPTIMISÉ SANS N+1)
  // ==========================================
  chargerEquipe(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
      this.hasError.set(false);
      this.errorMessage.set('');
    } else {
      this.isRefreshing.set(true);
    }

    forkJoin({
      users: this.utilisateurService.getAllUtilisateurs(),
      livraisons: this.livraisonService.getAllLivraisons().pipe(
        catchError((err) => {
          console.error('Erreur chargement livraisons:', err);
          return of<LivraisonResponseDto[]>([]);
        })
      )
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ users, livraisons }) => {
          const employes = (users || []).filter(
            (u) =>
              Array.isArray(u.roles) &&
              u.roles.includes('EMPLOYE') &&
              u.etatCompte !== StatutCompte.ARCHIVE
          );

          this.cachedUsers = employes;
          this.cachedLivraisonsMap = new Map(
            (livraisons || []).map((liv) => [liv.idLivraison, liv])
          );

          if (employes.length === 0) {
            this.employesStats.set([]);
            this.cachedAffectationsMap.clear();
            this.lastUpdated.set(new Date());
            this.isLoading.set(false);
            this.isRefreshing.set(false);
            return;
          }

          const { dateDebut, dateFin } = this.getPlageDates(this.periodeStats());

          const detailRequests = employes.map((emp) =>
            forkJoin({
              id: of(emp.idUtilisateur),
              affectations: this.livraisonService
                .getAffectationsByEmploye(emp.idUtilisateur)
                .pipe(catchError(() => of<AffectationLivraisonDto[]>([]))),
              pointageStats: this.pointageService
                .getStatistiquesEmploye(emp.idUtilisateur, dateDebut, dateFin)
                .pipe(catchError(() => of<StatistiquesPointage | null>(null)))
            })
          );

          forkJoin(detailRequests)
            .pipe(
              takeUntilDestroyed(this.destroyRef),
              finalize(() => {
                this.isLoading.set(false);
                this.isRefreshing.set(false);
              })
            )
            .subscribe((details) => {
              this.cachedAffectationsMap.clear();
              const statsMap = new Map<number, StatistiquesPointage | null>();

              for (const item of details) {
                this.cachedAffectationsMap.set(item.id, item.affectations || []);
                statsMap.set(item.id, item.pointageStats);
              }

              this.construireListeStats(statsMap);
              this.lastUpdated.set(new Date());
            });
        },
        error: (err) => {
          console.error('Erreur chargement équipe:', err);
          if (!silent) {
            this.hasError.set(true);
            this.errorMessage.set(
              err.error?.message || "Impossible de charger les données de l'équipe."
            );
          }
          this.notificationService.error("Erreur lors du chargement de l'équipe.");
          this.isLoading.set(false);
          this.isRefreshing.set(false);
        }
      });
  }

  private rechargerStatsPointageSeulement(): void {
    if (this.cachedUsers.length === 0) return;

    this.isLoadingStats.set(true);
    const { dateDebut, dateFin } = this.getPlageDates(this.periodeStats());

    const statsRequests = this.cachedUsers.map((emp) =>
      forkJoin({
        id: of(emp.idUtilisateur),
        pointageStats: this.pointageService
          .getStatistiquesEmploye(emp.idUtilisateur, dateDebut, dateFin)
          .pipe(catchError(() => of<StatistiquesPointage | null>(null)))
      })
    );

    forkJoin(statsRequests)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isLoadingStats.set(false))
      )
      .subscribe((results) => {
        const statsMap = new Map<number, StatistiquesPointage | null>();
        for (const r of results) {
          statsMap.set(r.id, r.pointageStats);
        }
        this.construireListeStats(statsMap);
        this.lastUpdated.set(new Date());
      });
  }

  private construireListeStats(
    statsMap: Map<number, StatistiquesPointage | null>
  ): void {
    const result: EmployeStatistiques[] = this.cachedUsers.map((emp) => {
      const affectations = this.cachedAffectationsMap.get(emp.idUtilisateur) || [];
      const missions = this.construireMissions(affectations);
      const pt = statsMap.get(emp.idUtilisateur) ?? null;

      const livraisonsEnCours = missions.filter((m) =>
        this.estStatutLivraisonActif(m.statutLivraison)
      ).length;
      const livraisonsTerminees = missions.filter((m) =>
        this.estStatutLivraisonTermine(m.statutLivraison)
      ).length;
      const livraisonsPlanifiees = missions.filter(
        (m) => m.statutLivraison === 'NOT_TODAY'
      ).length;

      return {
        idUtilisateur: emp.idUtilisateur,
        codeUtilisateur: emp.codeUtilisateur,
        nom: emp.nom,
        prenom: emp.prenom,
        pseudo: emp.pseudo,
        email: emp.email,
        telephone: emp.telephone ?? null,
        adresse: emp.adresse,
        bio: emp.bio,
        poste: emp.poste,
        etatCompte: emp.etatCompte,
        statutEmploye: emp.statutEmploye ? String(emp.statutEmploye) : undefined,
        soldeConges: emp.soldeConges,
        dateEmbauche: emp.dateEmbauche,
        dateFinContrat: emp.dateFinContrat,
        imageProfil: emp.image,
        nombreLivraisons: missions.length,
        livraisonsEnCours,
        livraisonsTerminees,
        livraisonsPlanifiees,
        missions,
        tauxPresence: pt?.tauxPresence ?? 0,
        tauxRetard: pt?.tauxRetard ?? 0,
        joursPresents: pt?.joursPresents ?? 0,
        joursRetards: pt?.joursEnRetard ?? 0,
        joursAbsents: pt?.joursAbsents ?? 0,
        joursEnConge: pt?.joursEnConge ?? 0,
        totalHeuresTravaillees: pt?.totalHeuresTravaillees ?? 0,
        moyenneHeuresParJour: pt?.moyenneHeuresParJour ?? 0,
        totalMinutesRetard: pt?.totalMinutesRetard ?? 0
      };
    });

    this.employesStats.set(result);
  }

  private construireMissions(
    affectations: AffectationLivraisonDto[]
  ): MissionLivraisonEmploye[] {
    const seen = new Set<number>();
    const missions: MissionLivraisonEmploye[] = [];

    for (const aff of affectations) {
      if (seen.has(aff.idLivraison)) continue;
      seen.add(aff.idLivraison);

      const liv = this.cachedLivraisonsMap.get(aff.idLivraison);
      const clientNom = liv
        ? `${liv.prenomClient || ''} ${liv.nomClient || ''}`.trim() || undefined
        : undefined;
      const dateSort = liv?.dateLivraison || aff.dateAffectation || '';

      missions.push({
        idLivraison: aff.idLivraison,
        titreLivraison:
          liv?.titreLivraison || aff.titreLivraison || `Livraison #${aff.idLivraison}`,
        referenceReservation: liv?.referenceReservation,
        statutLivraison: liv?.statutLivraison ?? null,
        dateLivraison: liv?.dateLivraison,
        heureLivraison: liv?.heureLivraison,
        clientNom,
        adresseLivraison: liv?.adresseLivraison,
        dateAffectation: aff.dateAffectation,
        notes: aff.notes,
        dateSort
      });
    }

    return missions.sort((a, b) => b.dateSort.localeCompare(a.dateSort));
  }

  rafraichirTout(): void {
    if (this.isLoading() || this.isRefreshing()) return;
    this.chargerEquipe(true);
  }

  // ==========================================
  // ACTIONS FILTRES, TRI & VUE
  // ==========================================
  changerStatut(statut: StatutCompte | 'TOUS'): void {
    this.filtreStatut.set(statut);
  }

  filtrerParKpi(statut: StatutCompte | 'TOUS'): void {
    this.filtreDisponibilite.set('TOUS');
    this.filtreStatut.set(this.filtreStatut() === statut ? 'TOUS' : statut);
  }

  toggleFiltreEnConge(): void {
    this.filtreDisponibilite.set(
      this.filtreDisponibilite() === 'EnConge' ? 'TOUS' : 'EnConge'
    );
  }

  toggleFiltreEnMission(): void {
    this.filtreDisponibilite.set(
      this.filtreDisponibilite() === 'EnMission' ? 'TOUS' : 'EnMission'
    );
  }

  changerPoste(poste: string): void {
    this.filtrePoste.set(poste);
  }

  changerRecherche(value: string): void {
    this.filtreRecherche.set(value);
  }

  changerPeriode(periode: PeriodeStats): void {
    if (this.periodeStats() === periode) return;
    this.periodeStats.set(periode);
    this.rechargerStatsPointageSeulement();
  }

  changerTri(tri: TriOption): void {
    this.triOption.set(tri);
  }

  trierParColonne(col: 'nom' | 'presence' | 'enCours' | 'heures'): void {
    const current = this.triOption();
    switch (col) {
      case 'nom':
        this.triOption.set(current === 'nom-asc' ? 'nom-desc' : 'nom-asc');
        break;
      case 'presence':
        this.triOption.set(current === 'presence-desc' ? 'presence-asc' : 'presence-desc');
        break;
      case 'enCours':
        this.triOption.set(
          current === 'en-cours-desc' ? 'livraisons-desc' : 'en-cours-desc'
        );
        break;
      case 'heures':
        this.triOption.set('heures-desc');
        break;
    }
  }

  changerModeAffichage(mode: ModeAffichage): void {
    this.modeAffichage.set(mode);
    if (isPlatformBrowser(this.platformId)) {
      try {
        localStorage.setItem(this.VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignorer si le stockage est indisponible
      }
    }
  }

  private restaurerModeAffichage(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = localStorage.getItem(this.VIEW_MODE_STORAGE_KEY);
      if (saved === 'cartes' || saved === 'tableau') {
        this.modeAffichage.set(saved);
      }
    } catch {
      // Ignorer
    }
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreDisponibilite.set('TOUS');
    this.filtrePoste.set('TOUS');
    this.filtreRecherche.set('');
  }

  // ==========================================
  // MODALE FICHE COLLABORATEUR
  // ==========================================
  ouvrirDetails(employe: EmployeStatistiques): void {
    this.selectedEmployeId.set(employe.idUtilisateur);
    this.filtreMissionsModal.set('TOUTES');
  }

  fermerDetails(): void {
    this.selectedEmployeId.set(null);
  }

  changerFiltreMissionsModal(filtre: FiltreMissionsModal): void {
    this.filtreMissionsModal.set(filtre);
  }

  // ==========================================
  // EXPORT CSV (UTF-8 EXCEL FR)
  // ==========================================
  exporterCsv(): void {
    if (!isPlatformBrowser(this.platformId)) return;

    const rows = this.employesFiltres();
    if (rows.length === 0) {
      this.notificationService.warning('Aucun collaborateur à exporter.');
      return;
    }

    const headers = [
      'Code',
      'Nom',
      'Prénom',
      'Poste',
      'Email',
      'Téléphone',
      'Statut compte',
      'Disponibilité',
      'Livraisons totales',
      'Livraisons actives',
      'Livraisons terminées',
      `Taux présence (${this.periodeLabel()})`,
      'Jours présents',
      'Retards',
      'Absences',
      'Congés',
      'Heures travaillées'
    ];

    const lines = rows.map((e) =>
      [
        e.codeUtilisateur || '',
        e.nom,
        e.prenom,
        e.poste || '',
        e.email,
        e.telephone !== null && e.telephone !== undefined ? String(e.telephone) : '',
        this.getStatutLabel(e.etatCompte),
        this.estEnConge(e) ? 'En congé' : 'En travail',
        String(e.nombreLivraisons),
        String(e.livraisonsEnCours),
        String(e.livraisonsTerminees),
        this.formatPercentage(e.tauxPresence),
        String(e.joursPresents),
        String(e.joursRetards),
        String(e.joursAbsents),
        String(e.joursEnConge),
        this.formatHeures(e.totalHeuresTravaillees)
      ]
        .map((cell) => this.escapeCsv(cell))
        .join(';')
    );

    const csvContent = `\uFEFF${headers.map((h) => this.escapeCsv(h)).join(';')}\r\n${lines.join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `equipe-elegant-hive-${this.formatDateIsoLocal(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    this.notificationService.success(`${rows.length} collaborateur(s) exporté(s) en CSV.`);
  }

  private escapeCsv(value: string): string {
    const str = String(value ?? '');
    if (/[;"\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  // ==========================================
  // PRESSE-PAPIERS
  // ==========================================
  async copierTexte(valeur: string | number | null | undefined, key: string): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || valeur === null || valeur === undefined) return;
    const text = String(valeur).trim();
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      this.copiedKey.set(key);
      if (this.copyTimeout) clearTimeout(this.copyTimeout);
      this.copyTimeout = setTimeout(() => {
        if (this.copiedKey() === key) this.copiedKey.set(null);
      }, 1800);
    } catch {
      this.notificationService.warning('Impossible de copier automatiquement.');
    }
  }

  // ==========================================
  // HELPERS D'AFFICHAGE
  // ==========================================
  hasValidImage(emp: EmployeStatistiques): boolean {
    return !!emp.imageProfil && !this.failedImages().has(emp.idUtilisateur);
  }

  onImageError(idUtilisateur: number): void {
    const next = new Set(this.failedImages());
    next.add(idUtilisateur);
    this.failedImages.set(next);
  }

  getImageUrl(imagePath?: string | null): string {
    if (!imagePath) return '';
    if (
      imagePath.startsWith('http://') ||
      imagePath.startsWith('https://') ||
      imagePath.startsWith('data:')
    ) {
      return imagePath;
    }
    const base = variables.apiImg.endsWith('/')
      ? variables.apiImg.slice(0, -1)
      : variables.apiImg;
    const path = imagePath.startsWith('/') ? imagePath : `/${imagePath}`;
    return `${base}${path}`;
  }

  getInitials(prenom?: string, nom?: string): string {
    const p = (prenom || '').trim().charAt(0);
    const n = (nom || '').trim().charAt(0);
    return `${p}${n}`.toUpperCase() || 'EH';
  }

  estEnConge(emp: EmployeStatistiques): boolean {
    return emp.statutEmploye === 'EnConge';
  }

  estStatutLivraisonActif(statut: StatutLivraison | null): boolean {
    return (
      statut === 'EN_ATTENTE' ||
      statut === 'EN_COURS' ||
      statut === 'RETOUR' ||
      statut === 'RETOUR_PARTIEL'
    );
  }

  estStatutLivraisonTermine(statut: StatutLivraison | null): boolean {
    return statut === 'LIVREE' || statut === 'RETOURNEE';
  }

  formatPercentage(value: number): string {
    if (!Number.isFinite(value)) return '0%';
    return `${Math.round(Math.max(0, Math.min(100, value)))}%`;
  }

  clampPercentage(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, value));
  }

  getPresenceLevel(value: number): 'good' | 'medium' | 'low' {
    if (value >= 80) return 'good';
    if (value >= 60) return 'medium';
    return 'low';
  }

  formatHeures(value?: number | null): string {
    if (!value || !Number.isFinite(value) || value <= 0) return '0h';
    const totalMinutes = Math.round(value * 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes > 0
      ? `${hours}h${String(minutes).padStart(2, '0')}`
      : `${hours}h`;
  }

  formatDateFr(value?: Date | string | null): string {
    if (!value) return '—';
    if (typeof value === 'string') {
      const datePart = value.split('T')[0];
      const parts = datePart.split('-');
      if (parts.length === 3) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
    }
    const parsed = new Date(value);
    if (isNaN(parsed.getTime())) return '—';
    return parsed.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  formatHeure(heure?: string | null): string {
    if (!heure) return '';
    return heure.slice(0, 5);
  }

  getStatutBadgeClass(statut: StatutCompte): string {
    switch (statut) {
      case StatutCompte.ACTIVE:
        return 'status-active';
      case StatutCompte.SUSPENDU:
        return 'status-suspendu';
      case StatutCompte.DESACTIVE:
        return 'status-desactive';
      default:
        return 'status-neutral';
    }
  }

  getStatutLabel(statut: StatutCompte): string {
    switch (statut) {
      case StatutCompte.ACTIVE:
        return 'Actif';
      case StatutCompte.DESACTIVE:
        return 'Désactivé';
      case StatutCompte.SUSPENDU:
        return 'Suspendu';
      case StatutCompte.ARCHIVE:
        return 'Archivé';
      default:
        return statut;
    }
  }

  getStatutIcon(statut: StatutCompte): string {
    switch (statut) {
      case StatutCompte.ACTIVE:
        return 'check_circle';
      case StatutCompte.DESACTIVE:
        return 'remove_circle';
      case StatutCompte.SUSPENDU:
        return 'block';
      default:
        return 'info';
    }
  }

  getStatutLivraisonLabel(statut: StatutLivraison | null): string {
    if (!statut) return 'Affectée';
    return this.statutLivraisonLabels[statut] || statut;
  }

  getStatutLivraisonClass(statut: StatutLivraison | null): string {
    switch (statut) {
      case 'EN_ATTENTE':
        return 'liv-warning';
      case 'EN_COURS':
        return 'liv-info';
      case 'LIVREE':
      case 'RETOURNEE':
        return 'liv-success';
      case 'RETOUR':
      case 'RETOUR_PARTIEL':
        return 'liv-indigo';
      case 'ANNULEE':
        return 'liv-danger';
      case 'NOT_TODAY':
      default:
        return 'liv-neutral';
    }
  }

  private getPlageDates(periode: PeriodeStats): { dateDebut: string; dateFin: string } {
    const today = new Date();
    const fin = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    let debut: Date;

    if (periode === '7j') {
      debut = new Date(fin);
      debut.setDate(debut.getDate() - 6);
    } else if (periode === 'mois') {
      debut = new Date(fin.getFullYear(), fin.getMonth(), 1);
    } else {
      debut = new Date(fin);
      debut.setDate(debut.getDate() - 29);
    }

    return {
      dateDebut: this.formatDateIsoLocal(debut),
      dateFin: this.formatDateIsoLocal(fin)
    };
  }

  private formatDateIsoLocal(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private normaliserTexte(valeur?: string | null): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }
}
