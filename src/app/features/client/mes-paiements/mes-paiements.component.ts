// src/app/features/client/mes-paiements/mes-paiements.component.ts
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
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { PaiementService } from '../../../services/paiement.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { variables } from '../../../core/environement/variables';
import {
  PaiementResponseDto,
  StatutPaiement,
  StatutPaiementLabels,
  StatutPaiementBadgeClasses,
  ModePaiement,
  ModePaiementLabels,
  formatMontantTND,
  formatDatePaiement
} from '../../../core/models/paiement.model';

export type TriPaiementClient =
  | 'reservation-desc'
  | 'reservation-asc'
  | 'date-desc'
  | 'date-asc'
  | 'prix-asc'
  | 'prix-desc'
  | 'code-asc';

export interface SectionPaiementsAffichee {
  idReservation: number;
  referenceReservation: string;
  estGroupe: boolean;
  paiements: PaiementResponseDto[];
  montantTotalReservation: number;
  montantValideReservation: number;
  montantEnAttenteReservation: number;
  montantRestantReservation: number;
  pourcentagePayeReservation: number;
  estComplet: boolean;
}

@Component({
  selector: 'app-mes-paiements',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './mes-paiements.component.html',
  styleUrls: ['./mes-paiements.component.scss']
})
export class MesPaiementsComponent implements OnInit {
  private readonly paiementService = inject(PaiementService);
  private readonly onboardingTour = inject(OnboardingTourService);
  readonly realtimeSync = inject(RealtimeSyncService);
  private readonly toastr = inject(ToastrService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  // Données principales
  paiements = signal<PaiementResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  errorMessage = signal<string>('');

  // Filtres, tri et mode d'affichage
  filtreStatut = signal<StatutPaiement | 'TOUS'>('TOUS');
  filtreMode = signal<ModePaiement | 'TOUS'>('TOUS');
  filtreRecherche = signal<string>('');
  filtreAvecCapture = signal<boolean>(false);
  triSelectionne = signal<TriPaiementClient>('reservation-desc');
  modeAffichage = signal<'cartes' | 'tableau'>('cartes');

  // Modale détails & Lightbox
  showModalDetails = signal<boolean>(false);
  paiementDetails = signal<PaiementResponseDto | null>(null);
  captureLoadError = signal<boolean>(false);
  lightboxUrl = signal<string | null>(null);

  // Retour visuel copie & fallback logos
  champCopie = signal<'code' | 'reference' | null>(null);
  private failedLogos = signal<Set<string>>(new Set());

  // Guide interactif
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;
  private copieTimeoutId: ReturnType<typeof setTimeout> | null = null;

  // Enums et dictionnaires
  readonly StatutPaiement = StatutPaiement;
  readonly statutLabels = StatutPaiementLabels;
  readonly statutBadgeClasses = StatutPaiementBadgeClasses;
  readonly ModePaiement = ModePaiement;
  readonly modePaiementLabels = ModePaiementLabels;

  // ==========================================
  // INDICATEURS KPI & ÉTATS DÉRIVÉS (COMPUTED)
  // ==========================================
  readonly estTriParReservation = computed(() => {
    const tri = this.triSelectionne();
    return tri === 'reservation-desc' || tri === 'reservation-asc';
  });

  readonly montantTotalPaye = computed(() =>
    this.paiements()
      .filter((p) => p.statutPaiement === StatutPaiement.VALIDE)
      .reduce((sum, p) => sum + (p.montantPaiement || 0), 0)
  );

  readonly montantTotalEnAttente = computed(() =>
    this.paiements()
      .filter(
        (p) =>
          p.statutPaiement === StatutPaiement.EN_ATTENTE ||
          p.statutPaiement === StatutPaiement.EN_COURS
      )
      .reduce((sum, p) => sum + (p.montantPaiement || 0), 0)
  );

  readonly nombrePaiementsValides = computed(
    () =>
      this.paiements().filter((p) => p.statutPaiement === StatutPaiement.VALIDE)
        .length
  );

  readonly nombrePaiementsEnAttente = computed(
    () =>
      this.paiements().filter(
        (p) =>
          p.statutPaiement === StatutPaiement.EN_ATTENTE ||
          p.statutPaiement === StatutPaiement.EN_COURS
      ).length
  );

  readonly nombrePaiementsRefuses = computed(
    () =>
      this.paiements().filter((p) => p.statutPaiement === StatutPaiement.REFUSE)
        .length
  );

  readonly nombrePaiementsAvecCapture = computed(
    () => this.paiements().filter((p) => !!p.pieceJointe).length
  );

  readonly filtresActifs = computed(
    () =>
      this.filtreStatut() !== 'TOUS' ||
      this.filtreMode() !== 'TOUS' ||
      this.filtreAvecCapture() ||
      this.filtreRecherche().trim().length > 0
  );

  // Résumé financier exact par réservation (calculé sur l'ensemble non filtré)
  private readonly resumesReservations = computed(() => {
    const map = new Map<
      number,
      {
        totalReservation: number;
        valide: number;
        enAttente: number;
      }
    >();

    for (const p of this.paiements()) {
      let item = map.get(p.idReservation);
      if (!item) {
        item = {
          totalReservation: p.montantTotalReservation ?? 0,
          valide: 0,
          enAttente: 0
        };
        map.set(p.idReservation, item);
      } else if ((p.montantTotalReservation ?? 0) > item.totalReservation) {
        item.totalReservation = p.montantTotalReservation;
      }

      if (p.statutPaiement === StatutPaiement.VALIDE) {
        item.valide += p.montantPaiement || 0;
      } else if (
        p.statutPaiement === StatutPaiement.EN_ATTENTE ||
        p.statutPaiement === StatutPaiement.EN_COURS
      ) {
        item.enAttente += p.montantPaiement || 0;
      }
    }

    return map;
  });

  // Liste filtrée et triée
  readonly paiementsFiltres = computed(() => {
    let filtres = [...this.paiements()];

    const statut = this.filtreStatut();
    if (statut !== 'TOUS') {
      filtres = filtres.filter((p) => p.statutPaiement === statut);
    }

    const mode = this.filtreMode();
    if (mode !== 'TOUS') {
      filtres = filtres.filter((p) => p.modePaiement === mode);
    }

    if (this.filtreAvecCapture()) {
      filtres = filtres.filter((p) => !!p.pieceJointe);
    }

    const query = this.normalizeSearch(this.filtreRecherche());
    if (query) {
      filtres = filtres.filter((p) => {
        const code = this.normalizeSearch(p.codePaiement || '');
        const refRes = this.normalizeSearch(p.referenceReservation || '');
        const refExt = this.normalizeSearch(p.referenceExterne || '');
        const modeLabel = this.normalizeSearch(
          this.getModePaiementLabel(p.modePaiement)
        );
        return (
          code.includes(query) ||
          refRes.includes(query) ||
          refExt.includes(query) ||
          modeLabel.includes(query)
        );
      });
    }

    const tri = this.triSelectionne();
    filtres.sort((a, b) => {
      switch (tri) {
        case 'reservation-desc': {
          const cmpRes = (b.referenceReservation || '').localeCompare(
            a.referenceReservation || '',
            'fr',
            { numeric: true }
          );
          if (cmpRes !== 0) return cmpRes;
          return this.toTimestamp(a.datePaiement) - this.toTimestamp(b.datePaiement);
        }
        case 'reservation-asc': {
          const cmpRes = (a.referenceReservation || '').localeCompare(
            b.referenceReservation || '',
            'fr',
            { numeric: true }
          );
          if (cmpRes !== 0) return cmpRes;
          return this.toTimestamp(a.datePaiement) - this.toTimestamp(b.datePaiement);
        }
        case 'date-desc':
          return this.toTimestamp(b.datePaiement) - this.toTimestamp(a.datePaiement);
        case 'date-asc':
          return this.toTimestamp(a.datePaiement) - this.toTimestamp(b.datePaiement);
        case 'prix-asc':
          return (a.montantPaiement || 0) - (b.montantPaiement || 0);
        case 'prix-desc':
          return (b.montantPaiement || 0) - (a.montantPaiement || 0);
        case 'code-asc':
          return (a.codePaiement || '').localeCompare(b.codePaiement || '', 'fr', {
            numeric: true
          });
        default:
          return 0;
      }
    });

    return filtres;
  });

  // Structure unifiée : groupée par réservation ou liste simple (évite <ng-template>)
  readonly sectionsAffichees = computed<SectionPaiementsAffichee[]>(() => {
    const liste = this.paiementsFiltres();
    if (liste.length === 0) return [];

    if (!this.estTriParReservation()) {
      return [
        {
          idReservation: -1,
          referenceReservation: '',
          estGroupe: false,
          paiements: liste,
          montantTotalReservation: 0,
          montantValideReservation: 0,
          montantEnAttenteReservation: 0,
          montantRestantReservation: 0,
          pourcentagePayeReservation: 0,
          estComplet: false
        }
      ];
    }

    const resumes = this.resumesReservations();
    const groupesMap = new Map<number, SectionPaiementsAffichee>();

    for (const paiement of liste) {
      let groupe = groupesMap.get(paiement.idReservation);
      if (!groupe) {
        const resume = resumes.get(paiement.idReservation) ?? {
          totalReservation: paiement.montantTotalReservation ?? 0,
          valide: 0,
          enAttente: 0
        };
        const restant = this.arrondirMontant(
          Math.max(0, resume.totalReservation - resume.valide)
        );
        const pct =
          resume.totalReservation > 0
            ? Math.min(100, Math.max(0, (resume.valide / resume.totalReservation) * 100))
            : 0;

        groupe = {
          idReservation: paiement.idReservation,
          referenceReservation: paiement.referenceReservation,
          estGroupe: true,
          paiements: [],
          montantTotalReservation: resume.totalReservation,
          montantValideReservation: this.arrondirMontant(resume.valide),
          montantEnAttenteReservation: this.arrondirMontant(resume.enAttente),
          montantRestantReservation: restant,
          pourcentagePayeReservation: pct,
          estComplet: resume.totalReservation > 0 && restant <= 0.01
        };
        groupesMap.set(paiement.idReservation, groupe);
      }

      groupe.paiements.push(paiement);
    }

    return Array.from(groupesMap.values());
  });

  // ==========================================
  // CYCLE DE VIE & TEMPS RÉEL
  // ==========================================
  ngOnInit(): void {
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideMesPaiements());
    this.chargerMesPaiements(false);

    // Synchronisation temps réel WebSocket (validation / refus admin instantané)
    this.realtimeSync
      .onModuleUpdate('PAIEMENT')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerMesPaiements(true);
        if (event.message) {
          this.toastr.info(event.message, 'Paiements en direct');
        }
      });

    this.destroyRef.onDestroy(() => {
      if (this.copieTimeoutId) clearTimeout(this.copieTimeoutId);
    });
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.lightboxUrl()) {
      this.fermerLightbox();
    } else if (this.showModalDetails()) {
      this.fermerModalDetails();
    }
  }

  chargerMesPaiements(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    } else {
      this.isRefreshing.set(true);
    }
    this.errorMessage.set('');

    this.paiementService
      .getMesPaiements()
      .pipe(
        finalize(() => {
          this.isLoading.set(false);
          this.isRefreshing.set(false);
        })
      )
      .subscribe({
        next: (data) => {
          const liste = data || [];
          this.paiements.set(liste);

          // Mettre à jour la modale ouverte si les données ont changé en temps réel
          const ouverte = this.paiementDetails();
          if (ouverte) {
            const actualise = liste.find((p) => p.idPaiement === ouverte.idPaiement);
            if (actualise) {
              this.paiementDetails.set(actualise);
            } else {
              this.fermerModalDetails();
            }
          }

          if (!silent) {
            this.declencherGuideSiPremierUsage(liste.length > 0);
          }
        },
        error: (error) => {
          console.error('Erreur lors du chargement des paiements:', error);
          if (!silent) {
            this.errorMessage.set(
              'Impossible de charger vos paiements. Veuillez réessayer.'
            );
          } else {
            this.toastr.error('Actualisation des paiements impossible.');
          }
        }
      });
  }

  rafraichir(): void {
    if (this.isRefreshing() || this.isLoading()) return;
    this.chargerMesPaiements(true);
  }

  // ==========================================
  // INTERACTIONS : FILTRES, TRI & AFFICHAGE
  // ==========================================
  filtrerParKpi(statut: StatutPaiement | 'TOUS'): void {
    if (statut === 'TOUS') {
      this.filtreStatut.set('TOUS');
      return;
    }
    this.filtreStatut.set(this.filtreStatut() === statut ? 'TOUS' : statut);
  }

  toggleFiltreCapture(): void {
    this.filtreAvecCapture.update((v) => !v);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.filtreMode.set('TOUS');
    this.filtreRecherche.set('');
    this.filtreAvecCapture.set(false);
  }

  changerModeAffichage(mode: 'cartes' | 'tableau'): void {
    this.modeAffichage.set(mode);
  }

  // ==========================================
  // MODALE DÉTAILS, LIGHTBOX & COPIE
  // ==========================================
  ouvrirModalDetails(paiement: PaiementResponseDto): void {
    this.captureLoadError.set(false);
    this.paiementDetails.set(paiement);
    this.showModalDetails.set(true);
  }

  fermerModalDetails(): void {
    this.showModalDetails.set(false);
    this.paiementDetails.set(null);
    this.captureLoadError.set(false);
    this.lightboxUrl.set(null);
  }

  ouvrirLightbox(path?: string): void {
    const url = this.getCaptureUrl(path);
    if (!url || this.captureLoadError()) return;
    this.lightboxUrl.set(url);
  }

  fermerLightbox(): void {
    this.lightboxUrl.set(null);
  }

  onCaptureError(): void {
    this.captureLoadError.set(true);
  }

  copierTexte(texte: string | undefined, champ: 'code' | 'reference'): void {
    if (!texte || !isPlatformBrowser(this.platformId) || !navigator.clipboard) {
      return;
    }

    navigator.clipboard
      .writeText(texte)
      .then(() => {
        this.champCopie.set(champ);
        if (this.copieTimeoutId) clearTimeout(this.copieTimeoutId);
        this.copieTimeoutId = setTimeout(() => this.champCopie.set(null), 2000);
        this.toastr.success(
          champ === 'code'
            ? 'Code paiement copié.'
            : 'Référence de transaction copiée.'
        );
      })
      .catch(() => {
        this.toastr.error('Impossible de copier automatiquement.');
      });
  }

  // ==========================================
  // GUIDE INTERACTIF (ONBOARDING)
  // ==========================================
  private declencherGuideSiPremierUsage(aDesPaiements: boolean): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (!this.guideDejaTente && aDesPaiements) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideMesPaiements(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideMesPaiements(true);
  }

  // ==========================================
  // HELPERS D'AFFICHAGE & FORMATAGE
  // ==========================================
  formatMontant(montant: number | undefined | null): string {
    const safe =
      typeof montant === 'number' && Number.isFinite(montant)
        ? Math.max(0, montant)
        : 0;
    return formatMontantTND(safe);
  }

  formatDate(date?: string): string {
    if (!date) return '—';
    return formatDatePaiement(date);
  }

  getTempsRelatif(dateStr?: string): string {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '';

    const diffMs = Date.now() - date.getTime();
    const diffMinutes = Math.floor(diffMs / 60000);
    if (diffMinutes < 1) return "À l'instant";
    if (diffMinutes < 60) return `Il y a ${diffMinutes} min`;

    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) return `Il y a ${diffHours} h`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'Hier';
    if (diffDays < 30) return `Il y a ${diffDays} j`;

    return '';
  }

  getStatutLabel(statut: StatutPaiement): string {
    return this.statutLabels[statut] || statut;
  }

  getStatutBadgeClass(statut: StatutPaiement): string {
    return this.statutBadgeClasses[statut] || 'badge-secondary';
  }

  getStatutIcon(statut: StatutPaiement): string {
    switch (statut) {
      case StatutPaiement.VALIDE:
        return 'check_circle';
      case StatutPaiement.EN_ATTENTE:
        return 'schedule';
      case StatutPaiement.EN_COURS:
        return 'sync';
      case StatutPaiement.REFUSE:
        return 'cancel';
      case StatutPaiement.REMBOURSE:
        return 'currency_exchange';
      default:
        return 'receipt_long';
    }
  }

  getDateTraitementLabel(statut: StatutPaiement): string {
    if (statut === StatutPaiement.REFUSE) return 'Date de refus';
    if (statut === StatutPaiement.REMBOURSE) return 'Date de remboursement';
    return 'Date de validation';
  }

  getMotifRefus(paiement: PaiementResponseDto): string | null {
    if (paiement.statutPaiement !== StatutPaiement.REFUSE) return null;
    const motif = paiement.motifRefus?.trim();
    return motif || null;
  }

  estPaiementValideComplet(paiement: PaiementResponseDto): boolean {
    return (
      paiement.statutPaiement === StatutPaiement.VALIDE &&
      (paiement.paiementComplet || (paiement.montantRestantApres ?? 0) <= 0.01)
    );
  }

  getModePaiementLabel(mode: ModePaiement | string): string {
    return this.modePaiementLabels[mode as ModePaiement] || String(mode);
  }

  getModePaiementIcon(mode: ModePaiement | string): string {
    switch (mode) {
      case ModePaiement.ESPECES:
        return 'payments';
      case ModePaiement.VIREMENT:
        return 'account_balance';
      case ModePaiement.D17:
        return 'credit_card';
      case ModePaiement.FLOUCI:
        return 'phone_iphone';
      default:
        return 'account_balance_wallet';
    }
  }

  getModePaiementLogo(mode: ModePaiement | string): string | null {
    if (this.failedLogos().has(String(mode))) return null;
    const logos: Partial<Record<ModePaiement, string>> = {
      [ModePaiement.D17]: 'assets/images/logo-d17.png',
      [ModePaiement.FLOUCI]: 'assets/images/logo-flouci.png'
    };
    return logos[mode as ModePaiement] ?? null;
  }

  onLogoError(mode: ModePaiement | string): void {
    const next = new Set(this.failedLogos());
    next.add(String(mode));
    this.failedLogos.set(next);
  }

  calculerPourcentagePaye(paiement: PaiementResponseDto): number {
    const total = paiement.montantTotalReservation;
    if (!total || total <= 0) return 0;
    const restant = Math.max(0, paiement.montantRestantApres ?? total);
    const paye = total - restant;
    return Math.min(100, Math.max(0, (paye / total) * 100));
  }

  getCaptureUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:')) {
      return path;
    }
    const base = variables.apiImg.endsWith('/')
      ? variables.apiImg.slice(0, -1)
      : variables.apiImg;
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    return `${base}${cleanPath}`;
  }

  private arrondirMontant(valeur: number): number {
    return Math.round(valeur * 100) / 100;
  }

  private toTimestamp(dateStr?: string): number {
    if (!dateStr) return 0;
    const t = new Date(dateStr).getTime();
    return Number.isNaN(t) ? 0 : t;
  }

  private normalizeSearch(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
}
