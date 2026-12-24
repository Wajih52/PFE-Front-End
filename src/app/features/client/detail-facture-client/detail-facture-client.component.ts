import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { FactureService } from '../../../services/facture.service';
import { ReservationService } from '../../../services/reservation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { variables } from '../../../core/environement/variables';
import {
  FactureResponse,
  TypeFacture,
  StatutFacture,
  TypeFactureLabels,
  StatutFactureLabels,
  StatutFactureBadgeClasses,
  formatMontantTND,
  formatDateFacture,
  isFactureInactive,
  trierFacturesActivesEnPremier
} from '../../../core/models/facture.model';
import {
  LigneReservationResponseDto,
  ReservationResponseDto
} from '../../../core/models/reservation.model';

@Component({
  selector: 'app-detail-facture-client',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './detail-facture-client.component.html',
  styleUrls: ['./detail-facture-client.component.scss']
})
export class DetailFactureClientComponent implements OnInit {
  private readonly factureService = inject(FactureService);
  private readonly reservationService = inject(ReservationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly toastr = inject(ToastrService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  // État réactif
  facture = signal<FactureResponse | null>(null);
  reservation = signal<ReservationResponseDto | null>(null);
  facturesLiees = signal<FactureResponse[]>([]);
  loading = signal<boolean>(false);
  erreur = signal<string | null>(null);
  copiedField = signal<'numero' | 'reference' | null>(null);

  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private currentFactureId: number | null = null;

  // Enums, labels et helpers exposés au template
  readonly TypeFacture = TypeFacture;
  readonly StatutFacture = StatutFacture;
  readonly typeLabels = TypeFactureLabels;
  readonly statutLabels = StatutFactureLabels;
  readonly badgeClasses = StatutFactureBadgeClasses;
  readonly isInactive = isFactureInactive;

  private readonly ordreCycle: Record<TypeFacture, number> = {
    [TypeFacture.DEVIS]: 1,
    [TypeFacture.PRO_FORMA]: 2,
    [TypeFacture.FINALE]: 3
  };

  // Signaux dérivés
  readonly estArchivee = computed<boolean>(() => {
    const f = this.facture();
    return f ? isFactureInactive(f.statutFacture) : false;
  });

  readonly factureActiveRemplacante = computed<FactureResponse | null>(() => {
    const current = this.facture();
    if (!current || !isFactureInactive(current.statutFacture)) return null;
    return (
      this.facturesLiees().find(
        f => f.idFacture !== current.idFacture && !isFactureInactive(f.statutFacture)
      ) ?? null
    );
  });

  readonly estEnAttentePaiement = computed<boolean>(() => {
    return this.facture()?.statutFacture === StatutFacture.A_REGLER;
  });

  readonly afficherSituationPaiement = computed<boolean>(() => {
    const f = this.facture();
    const res = this.reservation();
    if (!f || !res) return false;
    return f.typeFacture === TypeFacture.FINALE || f.typeFacture === TypeFacture.PRO_FORMA;
  });

  readonly montantPaye = computed<number>(() => {
    const res = this.reservation();
    if (!res) return 0;
    if (res.paiementComplet) return res.montantTotal || 0;
    return Math.max(0, res.montantPaye || 0);
  });

  readonly montantRestant = computed<number>(() => {
    const res = this.reservation();
    if (!res || res.paiementComplet) return 0;
    if (typeof res.montantRestant === 'number') {
      return Math.max(0, res.montantRestant);
    }
    return Math.max(0, (res.montantTotal || 0) - this.montantPaye());
  });

  readonly paiementComplet = computed<boolean>(() => {
    const res = this.reservation();
    if (!res) return false;
    return Boolean(res.paiementComplet || this.montantRestant() <= 0.01);
  });

  readonly pourcentagePaye = computed<number>(() => {
    const res = this.reservation();
    if (!res || !res.montantTotal || res.montantTotal <= 0) return 0;
    if (this.paiementComplet()) return 100;
    return Math.min(100, Math.max(0, Math.round((this.montantPaye() / res.montantTotal) * 100)));
  });

  readonly peutPayer = computed<boolean>(() => {
    const f = this.facture();
    const res = this.reservation();
    if (!f || !res) return false;
    if (isFactureInactive(f.statutFacture)) return false;
    if (f.typeFacture !== TypeFacture.PRO_FORMA && f.typeFacture !== TypeFacture.FINALE) {
      return false;
    }
    const statutOk =
      res.statutReservation === 'CONFIRME' || res.statutReservation === 'TERMINE';
    return statutOk && !this.paiementComplet() && this.montantRestant() > 0.01;
  });

  readonly totalSansRemise = computed<number>(() => {
    const f = this.facture();
    if (!f) return 0;
    return (f.montantTTC || 0) + (f.montantRemise || 0);
  });

  readonly lignesCount = computed<number>(() => {
    const res = this.reservation();
    if (!res) return 0;
    return res.nombreProduits || res.lignesReservation?.length || 0;
  });

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const idParam = Number(params.get('id'));
        if (!idParam || Number.isNaN(idParam) || idParam <= 0) {
          this.facture.set(null);
          this.reservation.set(null);
          this.facturesLiees.set([]);
          this.erreur.set('Identifiant de facture invalide.');
          return;
        }
        this.currentFactureId = idParam;
        this.chargerFacture(idParam);
      });

    this.realtimeSync
      .onModuleUpdate(['FACTURE', 'RESERVATION', 'PAIEMENT', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        if (!this.currentFactureId || this.loading()) return;
        const current = this.facture();
        if (event.entityId && current && event.entityId !== current.idReservation && event.entityId !== current.idFacture) {
          return;
        }
        this.chargerFacture(this.currentFactureId, true);
      });

    this.destroyRef.onDestroy(() => {
      if (this.copyTimer) {
        clearTimeout(this.copyTimer);
      }
    });
  }

  chargerFacture(idFacture: number, silent = false): void {
    if (!silent) {
      this.loading.set(true);
      this.erreur.set(null);
    }

    this.factureService.getFactureById(idFacture).subscribe({
      next: data => {
        this.facture.set(data);
        this.chargerReservation(data.idReservation);
        this.chargerFacturesLiees(data.idReservation);
        if (!silent) {
          this.loading.set(false);
        }
      },
      error: error => {
        console.error('Erreur chargement facture:', error);
        if (!silent) {
          this.erreur.set(
            error.error?.message || 'Impossible de charger les détails de cette facture.'
          );
          this.loading.set(false);
        }
      }
    });
  }

  private chargerReservation(idReservation: number): void {
    this.reservationService.getReservationById(idReservation).subscribe({
      next: data => this.reservation.set(data),
      error: error => console.error('Erreur chargement réservation:', error)
    });
  }

  private chargerFacturesLiees(idReservation: number): void {
    this.factureService.getFacturesByReservation(idReservation).subscribe({
      next: list => {
        const triees = trierFacturesActivesEnPremier(list || []).sort((a, b) => {
          const inactA = isFactureInactive(a.statutFacture) ? 1 : 0;
          const inactB = isFactureInactive(b.statutFacture) ? 1 : 0;
          if (inactA !== inactB) return inactA - inactB;
          return (this.ordreCycle[a.typeFacture] || 9) - (this.ordreCycle[b.typeFacture] || 9);
        });
        this.facturesLiees.set(triees);
      },
      error: () => this.facturesLiees.set([])
    });
  }

  reessayer(): void {
    if (this.currentFactureId) {
      this.chargerFacture(this.currentFactureId);
    }
  }

  // ==================== ACTIONS ====================
  telechargerPdf(): void {
    const f = this.facture();
    if (!f) return;
    this.factureService.downloadFacturePdf(f.idFacture, f.numeroFacture);
    this.toastr.info(`Téléchargement de ${f.numeroFacture}.pdf en cours.`, 'PDF');
  }

  imprimer(): void {
    window.print();
  }

  voirReservation(): void {
    const f = this.facture();
    if (!f) return;
    this.router.navigate(['/client/reservation-details', f.idReservation]);
  }

  effectuerPaiement(): void {
    const f = this.facture();
    if (!f) return;
    this.router.navigate(['/reservations', f.idReservation, 'ajouter-paiement']);
  }

  ouvrirFacture(idFacture: number): void {
    if (idFacture === this.facture()?.idFacture) return;
    this.router.navigate(['/client/mes-factures', idFacture]);
  }

  retourListe(): void {
    this.router.navigate(['/client/mes-factures']);
  }

  copier(valeur: string | undefined, champ: 'numero' | 'reference'): void {
    if (!valeur) return;
    if (!navigator.clipboard) {
      this.toastr.info(valeur);
      return;
    }

    navigator.clipboard
      .writeText(valeur)
      .then(() => {
        this.copiedField.set(champ);
        if (this.copyTimer) clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => this.copiedField.set(null), 1800);
        this.toastr.success(
          champ === 'numero'
            ? 'Numéro de facture copié.'
            : 'Référence de réservation copiée.'
        );
      })
      .catch(() => this.toastr.error('Impossible de copier automatiquement.'));
  }

  // ==================== FORMATAGE & ICÔNES ====================
  formatMontant(montant?: number | null): string {
    return formatMontantTND(montant ?? 0);
  }

  formatDate(dateStr?: string | null): string {
    if (!dateStr) return '—';
    return formatDateFacture(dateStr);
  }

  formatDateCourte(dateStr?: string | null): string {
    if (!dateStr) return '—';
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
    if (!match) return formatDateFacture(dateStr);
    const [, year, month, day] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  getTypeIcon(type: TypeFacture): string {
    switch (type) {
      case TypeFacture.DEVIS:
        return 'request_quote';
      case TypeFacture.PRO_FORMA:
        return 'receipt_long';
      case TypeFacture.FINALE:
        return 'description';
      default:
        return 'article';
    }
  }

  getTypeSubtitle(type: TypeFacture): string {
    switch (type) {
      case TypeFacture.DEVIS:
        return 'Proposition tarifaire';
      case TypeFacture.PRO_FORMA:
        return 'Document provisoire avant livraison';
      case TypeFacture.FINALE:
        return 'Facture définitive';
      default:
        return 'Document de facturation';
    }
  }

  getStatutIcon(statut: StatutFacture): string {
    switch (statut) {
      case StatutFacture.EN_ATTENTE_VALIDATION_CLIENT:
        return 'schedule';
      case StatutFacture.EN_ATTENTE_LIVRAISON:
        return 'local_shipping';
      case StatutFacture.LIVREE:
        return 'inventory_2';
      case StatutFacture.A_REGLER:
        return 'error';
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

  getImageUrl(ligne: LigneReservationResponseDto): string {
    if (ligne.imageProduit) {
      if (
        ligne.imageProduit.startsWith('http://') ||
        ligne.imageProduit.startsWith('https://') ||
        ligne.imageProduit.startsWith('data:')
      ) {
        return ligne.imageProduit;
      }
      const base = variables.apiImg.endsWith('/')
        ? variables.apiImg.slice(0, -1)
        : variables.apiImg;
      const path = ligne.imageProduit.startsWith('/')
        ? ligne.imageProduit
        : `/${ligne.imageProduit}`;
      return `${base}${path}`;
    }
    return `https://placehold.co/160x160/f6efe4/9e7e56?text=${encodeURIComponent(
      ligne.nomProduit.slice(0, 12)
    )}`;
  }

  onImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img.dataset['fallbackApplied']) return;
    img.dataset['fallbackApplied'] = 'true';
    img.src = 'https://placehold.co/160x160/f6efe4/9e7e56?text=EH';
  }
}
