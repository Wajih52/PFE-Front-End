// src/app/features/admin/reservations-admin/reservations-admin.component.ts

import {Component, OnInit, inject, signal, DestroyRef} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ReservationService } from '../../../../services/reservation.service';
import {
  ReservationResponseDto,
  ReservationSearchDto, StatutLivraisonLabels,
  StatutReservation,
  StatutReservationLabels
} from '../../../../core/models/reservation.model';
import { FactureService } from '../../../../services/facture.service';
import { TypeFacture } from '../../../../core/models/facture.model';
import {StatutLivraisonColors} from '../../../../core/models/livraison.model';
import {RealtimeSyncService} from '../../../../core/services/realtime-sync.service';
import {ToastrService} from 'ngx-toastr';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ConfirmationConfig, ConfirmationService} from '../../../../core/services/confirmation.service';
import {NotificationService} from '../../../../services/notification.service';



@Component({
  selector: 'app-reservations-admin',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './reservations-admin.component.html',
  styleUrls: ['./reservations-admin.component.scss']
})
export class ReservationsAdminComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private factureService = inject(FactureService);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);

  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);



  // Signals
  reservations = signal<ReservationResponseDto[]>([]);
  reservationsFiltrees = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');
  successMessage=signal<string>('');

  // Filtres
  filtreStatut = signal<StatutReservation | 'TOUS'>('TOUS');
  rechercheReference = signal<string>('');
  rechercheNom = signal<string>('');
  rechercheEmail = signal<string>('');
  filtreDateDebut = signal<string>('');
  filtreDateFin = signal<string>('');
  filtreMontantMin = signal<number | null>(null);
  filtreMontantMax = signal<number | null>(null);

  // Labels
  readonly statutLabels = StatutReservationLabels;
  readonly statuts: (StatutReservation | 'TOUS')[] = [
    'TOUS',
    'EN_ATTENTE',
    'CONFIRME',
    'TERMINE',
    'ANNULE'
  ];

  // Tri
  triColonne = signal<string>('dateCreation');
  triOrdre = signal<'asc' | 'desc'>('desc');

  generatingFacture = signal<{ id: number, type: TypeFacture } | null>(null);

  protected readonly TypeFacture = TypeFacture;
  protected readonly StatutLivraisonLabels = StatutLivraisonLabels;
  protected readonly StatutLivraisonColors = StatutLivraisonColors;

  ngOnInit(): void {
    this.chargerReservations();

    this.realtimeSync
      .onModuleUpdate(['RESERVATION', 'DEVIS', 'PAIEMENT', 'LIVRAISON'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerReservations(true);
        if (event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });
  }

  /**
   * Charger toutes les réservations
   */
  chargerReservations(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.errorMessage.set('');

    this.reservationService.getAllReservations().subscribe({
      next: (data) => {
        this.reservations.set(data);
        this.appliquerFiltres();
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur lors du chargement:', error);
        this.errorMessage.set('Impossible de charger les réservations.');
        this.isLoading.set(false);
      }
    });
  }

  /**
   * Appliquer les filtres
   */
  appliquerFiltres(): void {
    let result = [...this.reservations()];

    // Filtre par statut
    if (this.filtreStatut() !== 'TOUS') {
      result = result.filter(r => r.statutReservation === this.filtreStatut());
    }

    // Recherche par référence
    if (this.rechercheReference()) {
      const search = this.rechercheReference().toLowerCase();
      result = result.filter(r =>
        r.referenceReservation.toLowerCase().includes(search)
      );
    }

    // Recherche par nom
    if (this.rechercheNom()) {
      const search = this.rechercheNom().toLowerCase();
      result = result.filter(r =>
        r.nomClient.toLowerCase().includes(search) ||
        r.prenomClient.toLowerCase().includes(search)
      );
    }

    // Recherche par email
    if (this.rechercheEmail()) {
      const search = this.rechercheEmail().toLowerCase();
      result = result.filter(r =>
        r.emailClient.toLowerCase().includes(search)
      );
    }

    // Filtre par dates
    if (this.filtreDateDebut()) {
      result = result.filter(r =>
        new Date(r.dateDebut) >= new Date(this.filtreDateDebut())
      );
    }

    if (this.filtreDateFin()) {
      result = result.filter(r =>
        new Date(r.dateFin) <= new Date(this.filtreDateFin())
      );
    }

    // Filtre par montant
    if (this.filtreMontantMin() !== null) {
      result = result.filter(r => r.montantTotal >= this.filtreMontantMin()!);
    }

    if (this.filtreMontantMax() !== null) {
      result = result.filter(r => r.montantTotal <= this.filtreMontantMax()!);
    }

    // Tri
    result = this.trierReservations(result);

    this.reservationsFiltrees.set(result);
  }

  /**
   * Trier les réservations
   */
  trierReservations(reservations: ReservationResponseDto[]): ReservationResponseDto[] {
    const colonne = this.triColonne();
    const ordre = this.triOrdre();

    return reservations.sort((a, b) => {
      let valA: any, valB: any;

      switch (colonne) {
        case 'dateCreation':
          valA = new Date(a.dateCreation);
          valB = new Date(b.dateCreation);
          break;
        case 'dateDebut':
          valA = new Date(a.dateDebut);
          valB = new Date(b.dateDebut);
          break;
        case 'client':
          valA = `${a.prenomClient} ${a.nomClient}`;
          valB = `${b.prenomClient} ${b.nomClient}`;
          break;
        case 'montant':
          valA = a.montantTotal;
          valB = b.montantTotal;
          break;
        case 'reference':
          valA = a.referenceReservation;
          valB = b.referenceReservation;
          break;
        default:
          return 0;
      }

      if (valA < valB) return ordre === 'asc' ? -1 : 1;
      if (valA > valB) return ordre === 'asc' ? 1 : -1;
      return 0;
    });
  }

  /**
   * Changer le tri
   */
  changerTri(colonne: string): void {
    if (this.triColonne() === colonne) {
      // Inverser l'ordre
      this.triOrdre.set(this.triOrdre() === 'asc' ? 'desc' : 'asc');
    } else {
      // Nouvelle colonne, ordre descendant par défaut
      this.triColonne.set(colonne);
      this.triOrdre.set('desc');
    }
    this.appliquerFiltres();
  }

  /**
   * Réinitialiser les filtres
   */
  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.rechercheReference.set('');
    this.rechercheNom.set('');
    this.rechercheEmail.set('');
    this.filtreDateDebut.set('');
    this.filtreDateFin.set('');
    this.filtreMontantMin.set(null);
    this.filtreMontantMax.set(null);
    this.appliquerFiltres();
  }

  /**
   * Statistiques
   */
  get stats() {
    const all = this.reservations();
    return {
      total: all.length,
      enAttente: all.filter(r => r.statutReservation === 'EN_ATTENTE').length,
      confirmees: all.filter(r => r.statutReservation === 'CONFIRME').length,
      terminees: all.filter(r => r.statutReservation === 'TERMINE').length,
      annulees: all.filter(r => r.statutReservation === 'ANNULE').length,
      chiffreAffaires: all
        .filter(r => r.statutReservation !== 'ANNULE')
        .reduce((sum, r) => sum + r.montantTotal, 0)
    };
  }

  /**
   * Voir les détails
   */
  voirDetails(idReservation: number): void {
    this.router.navigate(['/admin/reservation-details', idReservation]);
  }
  /**
   * Naviguer vers la page d'ajout de paiement
   */
  ajouterPaiement(idReservation: number): void {
    this.router.navigate(['/reservations', idReservation, 'ajouter-paiement']);
  }
  /**
   * Exporter en CSV
   */
  exporterCSV(): void {
    const data = this.reservationsFiltrees();
    let csv = 'Référence,Client,Email,Date début,Date fin,Statut,Montant\n';

    data.forEach(r => {
      csv += `${r.referenceReservation},${r.prenomClient} ${r.nomClient},${r.emailClient},${r.dateDebut},${r.dateFin},${r.statutReservation},${r.montantTotal}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reservations-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  }

  /**
   * Générer une facture selon le type
   */
  async genererFacture(reservation: ReservationResponseDto, typeFacture: TypeFacture): Promise<void> {
    const client = `${reservation.prenomClient} ${reservation.nomClient}`;
    const montantTotal = reservation.montantTotal.toFixed(2);
    const montantRestant = (reservation.montantRestant ?? 0).toFixed(2);

    // Configuration des messages de confirmation et de toast par type de facture
    const configs: Record<TypeFacture, { label: string; confirm: ConfirmationConfig }> = {
      [TypeFacture.DEVIS]: {
        label: 'Devis',
        confirm: {
          title: 'Générer la facture Devis',
          message: `Voulez-vous générer une facture Devis pour ${reservation.referenceReservation} (${client}) ?\nMontant total : ${montantTotal} DT`,
          confirmText: 'Oui, générer',
          cancelText: 'Annuler',
          type: 'info'
        }
      },
      [TypeFacture.PRO_FORMA]: {
        label: 'Pro-forma',
        confirm: {
          title: 'Générer la facture Pro-forma',
          message: `Confirmez-vous la génération de la facture Pro-forma pour la réservation ${reservation.referenceReservation} (${client}) ?\nMontant total : ${montantTotal} DT`,
          confirmText: 'Oui, générer',
          cancelText: 'Annuler',
          type: 'info'
        }
      },
      [TypeFacture.FINALE]: {
        label: 'Facture Finale',
        confirm: {
          title: 'Générer la facture Finale',
          message: `Voulez-vous générer la facture Finale définitive pour la réservation ${reservation.referenceReservation} (${client}) ?\nMontant total : ${montantTotal} DT — Reste à payer : ${montantRestant} DT`,
          confirmText: 'Oui, générer',
          cancelText: 'Annuler',
          type: 'info'
        }
      }
    };

    const config = configs[typeFacture];

    // 1. Demande de confirmation via notre ConfirmationService
    const confirmed = await this.confirmationService.confirm(config.confirm);
    if (!confirmed) return;

    // 2. Appel API + notifications toast
    this.generatingFacture.set({
      id: reservation.idReservation,
      type: typeFacture
    });

    this.factureService.genererFactureAutomatique(
      reservation.idReservation,
      typeFacture
    ).subscribe({
      next: (facture) => {
        this.generatingFacture.set(null);
        this.notificationService.success(
          `${config.label} n° ${facture.numeroFacture} générée avec succès pour ${reservation.referenceReservation}.`,
          4000
        );

        // téléchargez automatiquement le PDF
        this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
      },
      error: (error) => {
        this.generatingFacture.set(null);
        this.notificationService.error(
          error.error?.message || `Erreur lors de la génération de la ${config.label.toLowerCase()}.`,
          4000
        );
      }
    });
  }

  /**
   * Vérifier quel type de facture peut être généré
   */
  peutGenererFacture(reservation: ReservationResponseDto, type: TypeFacture): boolean {
    switch (type) {
      case TypeFacture.DEVIS:
        return reservation.statutReservation === 'EN_ATTENTE';

      case TypeFacture.PRO_FORMA:
        return reservation.statutReservation === 'CONFIRME';

      case TypeFacture.FINALE:
        return reservation.statutReservation === 'TERMINE' ;

      default:
        return false;
    }
  }

  /**
   * Vérifier si génération en cours pour cette réservation
   */
  isGenerating(idReservation: number, type: TypeFacture): boolean {
    const gen = this.generatingFacture();
    return gen !== null && gen.id === idReservation && gen.type === type;
  }
  // ============ HELPERS ============

  formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  getStatutBadgeClass(statut: string): string {
    return this.reservationService.getStatutBadgeClass(statut as any);
  }

  getStatutLabel(statut: StatutReservation | 'TOUS'): string {
    if (statut === 'TOUS') return 'Tous';
    return this.statutLabels[statut];
  }



  /**
   * Vérifie si la réservation est confirmée et a encore au moins une ligne non livrée
   */
  peutPlanifierLivraison(reservation: ReservationResponseDto): boolean {
    if (reservation.statutReservation !== 'CONFIRME') {
      return false;
    }
    return (reservation.lignesReservation || []).some(ligne => !ligne.idLivraison);
  }

  /**
   * Redirige vers la création de livraison avec la réservation pré-sélectionnée
   */
  planifierLivraison(idReservation: number): void {
    this.router.navigate(['/admin/livraisons/create'], {
      queryParams: { idReservation }
    });
  }
}
