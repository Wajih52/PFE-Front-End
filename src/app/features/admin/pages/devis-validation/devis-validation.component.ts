// src/app/features/admin/devis-validation/devis-validation.component.ts

import {Component, OnInit, inject, signal, DestroyRef} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ReservationService } from '../../../../services/reservation.service';
import {
  ReservationResponseDto,
  DevisModificationDto,
  LigneModificationDto,
  StatutReservationLabels
} from '../../../../core/models/reservation.model';
import { FactureService } from '../../../../services/facture.service';
import { TypeFacture } from '../../../../core/models/facture.model';
import {RealtimeSyncService} from '../../../../core/services/realtime-sync.service';
import {ToastrService} from 'ngx-toastr';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ConfirmationService} from '../../../../core/services/confirmation.service';
import {NotificationService} from '../../../../services/notification.service';


@Component({
  selector: 'app-devis-validation',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './devis-validation.component.html',
  styleUrls: ['./devis-validation.component.scss']
})
export class DevisValidationComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private factureService = inject(FactureService);

  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private confirmationService = inject(ConfirmationService);
  private notificationService = inject(NotificationService);


  // Signals
  devis = signal<ReservationResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Modal de modification
  showModifModal = signal<boolean>(false);
  devisEnCours = signal<ReservationResponseDto | null>(null);

  // Formulaire de modification
  lignesModifiees: Map<number, LigneModificationDto> = new Map();
  remisePourcentage = signal<number | null>(null);
  remiseMontant = signal<number | null>(null);
  commentaireAdmin = signal<string>('');

  // Boutons rapides de remise
  remisesRapides = [5, 10, 15, 20];

  readonly statutLabels = StatutReservationLabels;

  generatingFacture = signal<number | null>(null);

  ngOnInit(): void {
    this.chargerDevisEnAttente();

    this.realtimeSync
      .onModuleUpdate(['DEVIS', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.showModifModal()) {
          this.chargerDevisEnAttente(true);
        }
        if (event.message) {
          this.toastr.info(event.message, 'Mise à jour en direct');
        }
      });
  }

  /**
   * Charger tous les devis en attente
   */
  chargerDevisEnAttente(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.errorMessage.set('');

    this.reservationService.getAllDevisEnAttente().subscribe({
      next: (data) => {
        this.devis.set(data);
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des devis:', error);
        this.errorMessage.set('Impossible de charger les devis en attente.');
        this.isLoading.set(false);
      }
    });
  }

  /**
   * Ouvrir le modal de modification d'un devis
   */
  ouvrirModalModification(devis: ReservationResponseDto): void {
    this.devisEnCours.set(devis);
    this.lignesModifiees.clear();
    this.remisePourcentage.set(devis.remisePourcentage || null);
    this.remiseMontant.set(devis.remiseMontant || null);
    this.commentaireAdmin.set(devis.commentaireAdmin || '');
    this.showModifModal.set(true);
  }

  /**
   * Appliquer une remise rapide
   */
  appliquerRemiseRapide(pourcentage: number): void {
    this.remisePourcentage.set(pourcentage);
    this.remiseMontant.set(null); // Reset le montant fixe
  }

  /**
   * Modifier une ligne (prix ou quantité)
   */
  modifierLigne(idLigne: number, champ: 'prix' | 'quantite', valeur: number): void {
    let ligne = this.lignesModifiees.get(idLigne);

    if (!ligne) {
      ligne = { idLigneReservation: idLigne };
      this.lignesModifiees.set(idLigne, ligne);
    }

    if (champ === 'prix') {
      ligne.nouveauPrixUnitaire = valeur;
    } else {
      ligne.nouvelleQuantite = valeur;
    }
  }

  /**
   * Calculer le montant AVANT remise (pour affichage)
   */
  calculerMontantAvantRemise(): number {
    const devis = this.devisEnCours();
    if (!devis) return 0;

    let total = 0;

    devis.lignesReservation.forEach(ligne => {
      const modif = this.lignesModifiees.get(ligne.idLigneReservation);
      const prix = modif?.nouveauPrixUnitaire ?? ligne.prixUnitaire;
      const quantite = modif?.nouvelleQuantite ?? ligne.quantite;
      const jours = this.calculerJours(ligne.dateDebut, ligne.dateFin);
      total += prix * quantite * jours;
    });

    return total;
  }

  /**
   * Calculer le montant total avec modifications et Remise si appliqué
   */
  calculerMontantTotal(): number {
    const devis = this.devisEnCours();
    if (!devis) return 0;

   //let total = devis.montantOriginal;
    let total ;
   total = this.calculerMontantAvantRemise() ;

    // Appliquer la remise
    if (this.remisePourcentage()) {
      total = total * (1 - this.remisePourcentage()! / 100);
    } else if (this.remiseMontant()) {
      total = total - this.remiseMontant()!;
    }

    return Math.max(0, total);
  }

  /**
   * Calculer le sous-total d'une ligne AVEC les modifications
   */
  calculerSousTotalLigne(ligne: any): number {
    // Vérifier s'il y a des modifications pour cette ligne
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);

    // Utiliser les valeurs modifiées ou les valeurs originales
    const prix = modif?.nouveauPrixUnitaire ?? ligne.prixUnitaire;
    const quantite = modif?.nouvelleQuantite ?? ligne.quantite;
    const jours = this.calculerJours(ligne.dateDebut, ligne.dateFin);

    return prix * quantite * jours;
  }

  /**
   * Obtenir le prix affiché dans l'input (modifié ou original)
   */
  getPrixAffiche(ligne: any): number {
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);
    return modif?.nouveauPrixUnitaire ?? ligne.prixUnitaire;
  }

  /**
   * Obtenir la quantité affichée dans l'input (modifiée ou originale)
   */
  getQuantiteAffichee(ligne: any): number {
    const modif = this.lignesModifiees.get(ligne.idLigneReservation);
    return modif?.nouvelleQuantite ?? ligne.quantite;
  }


  /**
   * Enregistrer les modifications et valider le devis
   */
  validerDevis(): void {
    const devis = this.devisEnCours();
    if (!devis) return;

    const montantBrut = this.calculerMontantAvantRemise();
    if (this.remiseMontant() && this.remiseMontant()! > montantBrut) {
      this.toastr.error(
        `La remise fixe (${this.remiseMontant()} DT) ne peut pas dépasser le montant brut (${montantBrut.toFixed(2)} DT).`,
        'Remise invalide'
      );
      return;
    }

    const modificationDto: DevisModificationDto = {
      idReservation: devis.idReservation,
      lignesModifiees: Array.from(this.lignesModifiees.values()).filter(
        ligne => ligne.nouveauPrixUnitaire !== undefined || ligne.nouvelleQuantite !== undefined
      ),
      remisePourcentage: this.remisePourcentage() || undefined,
      remiseMontant: this.remiseMontant() || undefined,
      commentaireAdmin: this.commentaireAdmin() || undefined
    };

    this.reservationService.modifierDevisParAdmin(devis.idReservation, modificationDto).subscribe({
      next: () => {
        this.successMessage.set(` Devis ${devis.referenceReservation} validé avec succès ! Le client sera notifié.`);
        this.showModifModal.set(false);
        this.chargerDevisEnAttente();     // Recharger la liste
        /*setTimeout(() => {
          this.genererFactureDevis(devis);
        }, 1000);*/

      },
      error: (error) => {
        console.error('Erreur lors de la validation:', error);
        this.errorMessage.set('Impossible de valider le devis. Veuillez réessayer.');
        this.showModifModal.set(false);
      }
    });
  }

  /**
   * Refuser/Annuler un devis
   */
  async annulerDevis(devis: ReservationResponseDto): Promise<void> {
    const motif = await this.confirmationService.prompt({
      title: 'Annuler le devis',
      message: `Êtes-vous sûr de vouloir annuler le devis <strong>${devis.referenceReservation}</strong> ?<br>Vous pouvez indiquer un motif ci-dessous (optionnel) :`,
      placeholder: 'Ex : Client ne répond pas, matériel indisponible...',
      inputType: 'text',
      confirmText: 'Oui, annuler le devis',
      cancelText: 'Non, garder',
      type: 'danger',
      allowEmpty: true
    });

    // null = l'admin a cliqué sur "Non, garder" ou fermé la modale
    if (motif === null) return;

    this.reservationService.annulerDevisParAdmin(
      devis.idReservation,
      motif.trim() || undefined
    ).subscribe({
      next: () => {
        this.notificationService.success(`Devis ${devis.referenceReservation} annulé.`);
        this.chargerDevisEnAttente();
      },
      error: (error) => {
        console.error('Erreur lors de l\'annulation:', error);
        this.notificationService.error(
          error.error?.message || 'Impossible d\'annuler le devis.'
        );
      }
    });
  }

  /**
   * Voir les détails complets d'un devis
   */
  voirDetails(idReservation: number): void {
    this.router.navigate(['/admin/reservation-details', idReservation]);
  }


 /**
  * Générer facture DEVIS après validation
*/
 async genererFactureDevis(reservation: ReservationResponseDto): Promise<void> {
   const confirmed = await this.confirmationService.confirm({
     title: 'Générer le devis PDF',
     message: `Générer une facture DEVIS pour <strong>${reservation.referenceReservation}</strong> ?<br>Montant : <strong>${reservation.montantTotal.toFixed(2)} DT</strong>`,
     confirmText: 'Oui, générer',
     cancelText: 'Annuler',
     type: 'info'
   });

   if (!confirmed) return;

   this.generatingFacture.set(reservation.idReservation);
   this.factureService.genererFactureAutomatique(
     reservation.idReservation,
     TypeFacture.DEVIS
   ).subscribe({
     next: (facture) => {
       this.notificationService.success(`Facture ${facture.numeroFacture} générée !`);
       this.generatingFacture.set(null);
       setTimeout(() => {
         this.factureService.downloadFacturePdf(
           facture.idFacture,
           facture.numeroFacture
         );
       }, 500);
     },
     error: (error) => {
       console.error('Erreur génération facture devis:', error);
       this.notificationService.error(
         error.error?.message || 'Impossible de générer la facture.'
       );
       this.generatingFacture.set(null);
     }
   });
 }

  // ============ HELPERS ============

  fermerModal(): void {
    this.showModifModal.set(false);
    this.devisEnCours.set(null);
    this.lignesModifiees.clear();
  }

  calculerJours(dateDebut: string, dateFin: string): number {
    return this.reservationService.calculateDaysBetween(dateDebut, dateFin);
  }

  formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  joursRestants(dateCreation: string): number {
    const creation = new Date(dateCreation);
    const expiration = new Date(creation);
    expiration.setDate(expiration.getDate() + 7);

    const today = new Date();
    const diff = expiration.getTime() - today.getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }

  estUrgent(dateCreation: string): boolean {
    return this.joursRestants(dateCreation) <= 2;
  }
}
