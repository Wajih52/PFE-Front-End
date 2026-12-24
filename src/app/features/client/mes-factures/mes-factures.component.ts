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
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { FactureService } from '../../../services/facture.service';
import { StorageService } from '../../../core/services/storage.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import {
  FactureResponse,
  TypeFacture,
  StatutFacture,
  TypeFactureLabels,
  StatutFactureLabels,
  StatutFactureBadgeClasses,
  formatMontantTND,
  formatDateFacture,
  isFactureInactive
} from '../../../core/models/facture.model';

export type ModeAffichageFacture = 'cartes' | 'tableau';
export type FiltreStatutFacture =
  | StatutFacture
  | 'TOUS'
  | 'ACTIVES'
  | 'EN_ATTENTE_ACTION';
export type TriFactureClient =
  | 'reservation-desc'
  | 'reservation-asc'
  | 'date-desc'
  | 'date-asc'
  | 'montant-desc'
  | 'montant-asc'
  | 'type-asc'
  | 'numero-asc';

export interface EtapeCycleFacture {
  type: TypeFacture;
  label: string;
  present: boolean;
  active: boolean;
  archivedOnly: boolean;
}

export interface GroupeFacturesReservation {
  idReservation: number;
  referenceReservation: string;
  factures: FactureResponse[];
  montantActif: number;
  nombreArchives: number;
  aFactureARegler: boolean;
  aFactureEnRetard: boolean;
  cycleEtapes: EtapeCycleFacture[];
}

const VIEW_MODE_STORAGE_KEY = 'eh_client_factures_view';

@Component({
  selector: 'app-mes-factures',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './mes-factures.component.html',
  styleUrls: ['./mes-factures.component.scss']
})
export class MesFacturesComponent implements OnInit {
  private factureService = inject(FactureService);
  private storage = inject(StorageService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private onboardingTour = inject(OnboardingTourService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  // Données principales
  factures = signal<FactureResponse[]>([]);
  loading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  erreur = signal<string | null>(null);
  downloadingPdfId = signal<number | null>(null);

  // Filtres, tri et mode d'affichage
  filtreType = signal<TypeFacture | 'TOUS'>('TOUS');
  filtreStatut = signal<FiltreStatutFacture>('TOUS');
  filtreRecherche = signal<string>('');
  triSelectionne = signal<TriFactureClient>('reservation-desc');
  modeAffichage = signal<ModeAffichageFacture>('cartes');
  filtreReservation = signal<number | null>(null);

  // Guide interactif
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;
  private guideTimer: ReturnType<typeof setTimeout> | null = null;
  private downloadTimer: ReturnType<typeof setTimeout> | null = null;

  // Enums et labels exposés au template
  readonly TypeFacture = TypeFacture;
  readonly StatutFacture = StatutFacture;
  readonly typeLabels = TypeFactureLabels;
  readonly statutLabels = StatutFactureLabels;
  readonly badgeClasses = StatutFactureBadgeClasses;
  readonly isInactive = isFactureInactive;

  private readonly ordreCycleType: Record<TypeFacture, number> = {
    [TypeFacture.DEVIS]: 1,
    [TypeFacture.PRO_FORMA]: 2,
    [TypeFacture.FINALE]: 3
  };

  private readonly etapesCycleOrdonnees: Array<{ type: TypeFacture; label: string }> = [
    { type: TypeFacture.DEVIS, label: 'Devis' },
    { type: TypeFacture.PRO_FORMA, label: 'Pro-forma' },
    { type: TypeFacture.FINALE, label: 'Finale' }
  ];

  // Indicateurs KPI calculés sur les factures chargées
  readonly stats = computed(() => {
    const all = this.factures();
    let totalActives = 0;
    let enAttente = 0;
    let payees = 0;
    let montantTotalActif = 0;

    for (const f of all) {
      if (!isFactureInactive(f.statutFacture)) {
        totalActives++;
        montantTotalActif += f.montantTTC || 0;
      }
      if (
        f.statutFacture === StatutFacture.EN_ATTENTE_VALIDATION_CLIENT ||
        f.statutFacture === StatutFacture.A_REGLER
      ) {
        enAttente++;
      }
      if (f.statutFacture === StatutFacture.PAYEE) {
        payees++;
      }
    }

    return {
      totalActives,
      enAttente,
      payees,
      montantTotalActif
    };
  });

  readonly estTriParReservation = computed(() => {
    const tri = this.triSelectionne();
    return tri === 'reservation-desc' || tri === 'reservation-asc';
  });

  readonly filtresActifs = computed(() => {
    return (
      this.filtreType() !== 'TOUS' ||
      this.filtreStatut() !== 'TOUS' ||
      this.filtreRecherche().trim().length > 0 ||
      this.triSelectionne() !== 'reservation-desc'
    );
  });

  readonly referenceReservationFiltree = computed(() => {
    const id = this.filtreReservation();
    if (!id) return null;
    const match = this.factures().find(f => f.idReservation === id);
    return match ? match.referenceReservation : `#${id}`;
  });

  readonly facturesFiltrees = computed<FactureResponse[]>(() => {
    const type = this.filtreType();
    const statut = this.filtreStatut();
    const recherche = this.filtreRecherche().toLowerCase().trim();
    const tri = this.triSelectionne();

    const filtered = this.factures().filter(facture => {
      if (type !== 'TOUS' && facture.typeFacture !== type) {
        return false;
      }

      if (statut === 'ACTIVES') {
        if (isFactureInactive(facture.statutFacture)) return false;
      } else if (statut === 'EN_ATTENTE_ACTION') {
        if (
          facture.statutFacture !== StatutFacture.EN_ATTENTE_VALIDATION_CLIENT &&
          facture.statutFacture !== StatutFacture.A_REGLER
        ) {
          return false;
        }
      } else if (statut !== 'TOUS' && facture.statutFacture !== statut) {
        return false;
      }

      if (recherche) {
        const matchNumero = (facture.numeroFacture || '').toLowerCase().includes(recherche);
        const matchReservation = (facture.referenceReservation || '').toLowerCase().includes(recherche);
        const matchType = this.getTypeLabel(facture.typeFacture).toLowerCase().includes(recherche);
        if (!matchNumero && !matchReservation && !matchType) {
          return false;
        }
      }

      return true;
    });

    return filtered.sort((a, b) => {
      switch (tri) {
        case 'reservation-desc': {
          const cmpRes = (b.referenceReservation || '').localeCompare(
            a.referenceReservation || '',
            undefined,
            { numeric: true }
          );
          if (cmpRes !== 0) return cmpRes;
          return this.comparerCycleDocument(a, b);
        }
        case 'reservation-asc': {
          const cmpRes = (a.referenceReservation || '').localeCompare(
            b.referenceReservation || '',
            undefined,
            { numeric: true }
          );
          if (cmpRes !== 0) return cmpRes;
          return this.comparerCycleDocument(a, b);
        }
        case 'date-desc':
          return this.parseDate(b.dateCreation).getTime() - this.parseDate(a.dateCreation).getTime();
        case 'date-asc':
          return this.parseDate(a.dateCreation).getTime() - this.parseDate(b.dateCreation).getTime();
        case 'montant-asc':
          return (a.montantTTC || 0) - (b.montantTTC || 0);
        case 'montant-desc':
          return (b.montantTTC || 0) - (a.montantTTC || 0);
        case 'type-asc':
          return this.comparerCycleDocument(a, b);
        case 'numero-asc':
          return (a.numeroFacture || '').localeCompare(b.numeroFacture || '', undefined, {
            numeric: true
          });
        default:
          return 0;
      }
    });
  });

  readonly facturesGroupeesParReservation = computed<GroupeFacturesReservation[]>(() => {
    const groupesMap = new Map<number, GroupeFacturesReservation>();

    for (const facture of this.facturesFiltrees()) {
      let groupe = groupesMap.get(facture.idReservation);
      if (!groupe) {
        groupe = {
          idReservation: facture.idReservation,
          referenceReservation: facture.referenceReservation,
          factures: [],
          montantActif: 0,
          nombreArchives: 0,
          aFactureARegler: false,
          aFactureEnRetard: false,
          cycleEtapes: []
        };
        groupesMap.set(facture.idReservation, groupe);
      }

      groupe.factures.push(facture);
      if (isFactureInactive(facture.statutFacture)) {
        groupe.nombreArchives++;
      } else {
        groupe.montantActif += facture.montantTTC || 0;
      }
      if (facture.statutFacture === StatutFacture.A_REGLER) {
        groupe.aFactureARegler = true;
        if (this.estEnRetard(facture)) {
          groupe.aFactureEnRetard = true;
        }
      }
    }

    for (const groupe of groupesMap.values()) {
      groupe.cycleEtapes = this.etapesCycleOrdonnees.map(etape => {
        const docs = groupe.factures.filter(f => f.typeFacture === etape.type);
        const present = docs.length > 0;
        const active = docs.some(f => !isFactureInactive(f.statutFacture));
        return {
          type: etape.type,
          label: etape.label,
          present,
          active,
          archivedOnly: present && !active
        };
      });
    }

    return Array.from(groupesMap.values());
  });

  ngOnInit(): void {
    this.restaurerModeAffichage();
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideFactures());

    this.route.queryParams
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const resId = params['reservation'] ? +params['reservation'] : null;
        this.filtreReservation.set(resId && !isNaN(resId) ? resId : null);
        this.chargerFactures(false);
      });

    this.realtimeSync
      .onModuleUpdate(['FACTURE', 'PAIEMENT', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.chargerFactures(true);
      });

    this.destroyRef.onDestroy(() => {
      if (this.guideTimer) {
        clearTimeout(this.guideTimer);
        this.guideTimer = null;
      }
      if (this.downloadTimer) {
        clearTimeout(this.downloadTimer);
        this.downloadTimer = null;
      }
    });
  }

  chargerFactures(silent: boolean = false): void {
    if (silent) {
      this.isRefreshing.set(true);
    } else {
      this.loading.set(true);
      this.erreur.set(null);
    }

    const user = this.storage.getUser();
    if (!user || !user.idUtilisateur) {
      this.erreur.set('Utilisateur non connecté. Veuillez vous reconnecter.');
      this.loading.set(false);
      this.isRefreshing.set(false);
      return;
    }

    this.factureService.getFacturesByClient(user.idUtilisateur).subscribe({
      next: data => {
        const all = data || [];
        const resFiltre = this.filtreReservation();
        const liste = resFiltre ? all.filter(f => f.idReservation === resFiltre) : all;

        this.factures.set(liste);
        this.loading.set(false);
        this.isRefreshing.set(false);

        if (!silent) {
          this.declencherGuideSiPremierUsage(liste.length > 0);
        }
      },
      error: error => {
        console.error('Erreur chargement factures:', error);
        if (!silent) {
          this.erreur.set('Impossible de charger vos factures. Veuillez réessayer.');
        }
        this.loading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  // ==================== FILTRES, TRI & AFFICHAGE ====================

  filtrerParKpi(filtre: FiltreStatutFacture): void {
    if (this.filtreStatut() === filtre) {
      this.filtreStatut.set('TOUS');
    } else {
      this.filtreStatut.set(filtre);
    }
  }

  effacerRecherche(): void {
    this.filtreRecherche.set('');
  }

  reinitialiserFiltres(): void {
    this.filtreType.set('TOUS');
    this.filtreStatut.set('TOUS');
    this.filtreRecherche.set('');
    this.triSelectionne.set('reservation-desc');
  }

  afficherToutesLesFactures(): void {
    void this.router.navigate(['/client/mes-factures']);
  }

  changerModeAffichage(mode: ModeAffichageFacture): void {
    this.modeAffichage.set(mode);
    if (isPlatformBrowser(this.platformId)) {
      try {
        window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      } catch {
        // Ignorer si le stockage local est bloqué
      }
    }
  }

  private restaurerModeAffichage(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === 'cartes' || saved === 'tableau') {
        this.modeAffichage.set(saved);
      }
    } catch {
      // Par défaut : cartes
    }
  }

  // ==================== ACTIONS ====================

  telechargerPdf(facture: FactureResponse): void {
    if (this.downloadingPdfId() === facture.idFacture) return;
    this.downloadingPdfId.set(facture.idFacture);

    this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
    this.toastr.info(`Téléchargement de ${facture.numeroFacture} lancé.`, 'PDF en cours');

    if (this.downloadTimer) {
      clearTimeout(this.downloadTimer);
    }
    this.downloadTimer = setTimeout(() => {
      this.downloadingPdfId.set(null);
      this.downloadTimer = null;
    }, 800);
  }

  effacerErreur(): void {
    this.erreur.set(null);
  }

  // ==================== HELPERS MÉTIER & AFFICHAGE ====================

  private comparerCycleDocument(a: FactureResponse, b: FactureResponse): number {
    const ordreA = this.ordreCycleType[a.typeFacture] ?? 99;
    const ordreB = this.ordreCycleType[b.typeFacture] ?? 99;
    if (ordreA !== ordreB) {
      return ordreA - ordreB;
    }
    return this.parseDate(a.dateCreation).getTime() - this.parseDate(b.dateCreation).getTime();
  }

  private parseDate(dateString: string): Date {
    if (!dateString) return new Date(0);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      return new Date(`${dateString}T00:00:00`);
    }
    return new Date(dateString);
  }

  formatMontant(montant: number | undefined): string {
    return formatMontantTND(montant ?? 0);
  }

  formatDate(dateStr: string | undefined): string {
    if (!dateStr) return '—';
    return formatDateFacture(dateStr);
  }

  aUneRemise(facture: FactureResponse): boolean {
    return (facture.montantRemise ?? 0) > 0;
  }

  isFactureEnAttentePaiement(facture: FactureResponse): boolean {
    return facture.statutFacture === StatutFacture.A_REGLER;
  }

  isFactureEnValidation(facture: FactureResponse): boolean {
    return facture.statutFacture === StatutFacture.EN_ATTENTE_VALIDATION_CLIENT;
  }

  estEnRetard(facture: FactureResponse): boolean {
    if (facture.statutFacture !== StatutFacture.A_REGLER || !facture.dateEcheance) {
      return false;
    }
    const echeance = this.parseDate(facture.dateEcheance);
    if (isNaN(echeance.getTime())) return false;
    const echeanceJour = new Date(echeance.getFullYear(), echeance.getMonth(), echeance.getDate());
    const maintenant = new Date();
    const aujourdhui = new Date(
      maintenant.getFullYear(),
      maintenant.getMonth(),
      maintenant.getDate()
    );
    return echeanceJour.getTime() < aujourdhui.getTime();
  }

  getTypeCssClass(type: TypeFacture): string {
    return `type-${type.toLowerCase()}`;
  }

  getTypeIcon(type: TypeFacture): string {
    switch (type) {
      case TypeFacture.DEVIS:
        return 'request_quote';
      case TypeFacture.PRO_FORMA:
        return 'receipt_long';
      case TypeFacture.FINALE:
        return 'verified';
      default:
        return 'description';
    }
  }

  getStatutIcon(statut: StatutFacture): string {
    switch (statut) {
      case StatutFacture.EN_ATTENTE_VALIDATION_CLIENT:
        return 'hourglass_top';
      case StatutFacture.EN_ATTENTE_LIVRAISON:
        return 'local_shipping';
      case StatutFacture.LIVREE:
        return 'inventory_2';
      case StatutFacture.A_REGLER:
        return 'pending_actions';
      case StatutFacture.PAYEE:
        return 'check_circle';
      case StatutFacture.REMPLACEE:
        return 'swap_horiz';
      case StatutFacture.ANNULEE:
        return 'cancel';
      default:
        return 'help';
    }
  }

  getTypeLabel(type: TypeFacture): string {
    return this.typeLabels[type] || type;
  }

  getStatutLabel(statut: StatutFacture): string {
    return this.statutLabels[statut] || statut;
  }

  getBadgeClass(statut: StatutFacture): string {
    return this.badgeClasses[statut] || 'badge-secondary';
  }

  // ==================== GUIDE INTERACTIF ====================

  private declencherGuideSiPremierUsage(aDesFactures: boolean): void {
    if (!this.guideDejaTente && aDesFactures) {
      this.guideDejaTente = true;
      this.guideTimer = setTimeout(() => {
        this.onboardingTour.lancerGuideFactures(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideFactures(true);
  }
}
