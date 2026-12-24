// src/app/features/admin/pages/instance-detail/instance-detail.component.ts

// 1. Imports Angular & bibliothèques tierces
import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import * as QRCode from 'qrcode';

// 2. Services
import { InstanceProduitService } from '../../../../services/instance-produit.service';
import { NotificationService } from '../../../../services/notification.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';

// 3. Modèles & Énumérations
import {
  EtatPhysique,
  EtatPhysiqueLabels,
  InstanceProduitResponse,
  StatutInstance,
  StatutInstanceLabels
} from '../../../../core/models';


@Component({
  selector: 'app-instance-detail',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './instance-detail.component.html',
  styleUrls: ['./instance-detail.component.scss']
})
export class InstanceDetailComponent implements OnInit {
  // =========================================================================
  // INJECTION DES DÉPENDANCES
  // =========================================================================
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly instanceService = inject(InstanceProduitService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly notificationService = inject(NotificationService);

  // =========================================================================
  // ÉTATS & DONNÉES DU COMPOSANT
  // =========================================================================
  instance: InstanceProduitResponse | null = null;
  instanceId: number | null = null;

  isLoading = false;
  errorMessage = '';

  qrCodeDataUrl: string | null = null;
  qrCodeUrl: string | null = null;

  // =========================================================================
  // ÉNUMÉRATIONS & LABELS EXPOSÉS AU TEMPLATE
  // =========================================================================
  readonly StatutInstance = StatutInstance;
  readonly StatutInstanceLabels = StatutInstanceLabels;
  readonly EtatPhysique = EtatPhysique;
  readonly EtatPhysiqueLabels = EtatPhysiqueLabels;

  // =========================================================================
  // CYCLE DE VIE
  // =========================================================================
  ngOnInit(): void {
    const idParam = this.route.snapshot.paramMap.get('id');

    if (!idParam || isNaN(+idParam)) {
      this.notificationService.error("ID d'instance invalide");
      return;
    }

    this.instanceId = +idParam;
    this.loadInstance();
  }

  // =========================================================================
  // CHARGEMENT DES DONNÉES & GÉNÉRATION DU QR CODE
  // =========================================================================

  /**
   * Récupère les détails de l'instance depuis l'API
   */
  loadInstance(): void {
    if (!this.instanceId) return;

    this.isLoading = true;
    this.instanceService.getInstanceById(this.instanceId).subscribe({
      next: (instance) => {
        this.instance = instance;
        this.generateQrCode();
        this.isLoading = false;
      },
      error: (error) => {
        console.error("Erreur lors du chargement de l'instance :", error);
        this.notificationService.error('Instance introuvable');
        this.isLoading = false;
      }
    });
  }

  /**
   * Génère l'URL de scan et l'image QR Code en Base64
   */
  async generateQrCode(): Promise<void> {
    if (!this.instance?.qrCodeToken) return;

    try {
      this.qrCodeUrl = `${window.location.origin}/scan/instance/${this.instance.qrCodeToken}`;
      this.qrCodeDataUrl = await QRCode.toDataURL(this.qrCodeUrl, {
        width: 220,
        margin: 2,
        errorCorrectionLevel: 'M'
      });
    } catch (error) {
      console.error('Erreur lors de la génération du QR Code :', error);
    }
  }

  // =========================================================================
  // ACTIONS MÉTIER (STATUT, SUPPRESSION, IMPRESSION)
  // =========================================================================

  /**
   * Met à jour le statut de l'instance après confirmation utilisateur
   */
  async changerStatut(nouveauStatut: StatutInstance): Promise<void> {
    if (!this.instance) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Changement de statut',
      message: `Changer le statut vers "${StatutInstanceLabels[nouveauStatut]}" ?`,
      confirmText: 'Changer',
      type: 'warning'
    });

    if (!confirmed) return;

    this.instanceService.changerStatut(this.instance.idInstance, nouveauStatut).subscribe({
      next: (updatedInstance) => {
        this.instance = updatedInstance;
        this.notificationService.success('Statut modifié avec succès');
      },
      error: (error) => {
        console.error('Erreur lors du changement de statut :', error);
        this.notificationService.error(
          error.error?.message || 'Erreur lors de la modification du statut'
        );
      }
    });
  }

  /**
   * Supprime définitivement l'instance après confirmation utilisateur
   */
  async deleteInstance(): Promise<void> {
    if (!this.instance) return;

    const confirmed = await this.confirmationService.confirm({
      title: '⚠️ Suppression Instance',
      message: `⚠️ Êtes-vous sûr de vouloir supprimer l'instance ${this.instance.numeroSerie} ?\n\nCette action est irréversible.`,
      confirmText: 'Supprimer',
      type: 'danger'
    });

    if (!confirmed) return;

    this.instanceService.supprimerInstance(this.instance.idInstance).subscribe({
      next: () => {
        this.notificationService.info('Instance supprimée avec succès');
        this.goBack();
      },
      error: (error) => {
        console.error('Erreur lors de la suppression :', error);
        this.notificationService.error('Erreur lors de la suppression');
      }
    });
  }

  /**
   * Ouvre une fenêtre d'impression dédiée pour l'étiquette QR Code
   */
  printQrCode(): void {
    if (!this.qrCodeDataUrl || !this.instance) return;

    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    printWindow.document.write(this.buildPrintTemplate(this.instance, this.qrCodeDataUrl));
    printWindow.document.close();
  }

  // =========================================================================
  // NAVIGATION
  // =========================================================================

  /**
   * Redirige vers le formulaire d'édition de l'instance
   */
  goToEdit(): void {
    if (!this.instance) return;
    this.router.navigate(['/admin/instances/edit', this.instance.idInstance]);
  }

  /**
   * Retourne vers la liste des instances (filtrée par produit si disponible)
   */
  goBack(): void {
    const queryParams = this.instance ? { idProduit: this.instance.idProduit } : undefined;
    this.router.navigate(['/admin/instances'], { queryParams });
  }

  /**
   * Redirige vers la liste des produits
   */
  goToProduct(): void {
    if (!this.instance) return;
    this.router.navigate(['/admin/produits']);
  }

  // =========================================================================
  // UTILITAIRES D'AFFICHAGE (CLASSES CSS & FORMATAGE)
  // =========================================================================

  /**
   * Retourne la classe CSS associée au statut de l'instance
   */
  getStatutClass(statut: StatutInstance): string {
    const statutClasses: Record<StatutInstance, string> = {
      [StatutInstance.DISPONIBLE]: 'status-disponible',
      [StatutInstance.EN_ATTENTE]: 'status-attente',
      [StatutInstance.EN_LIVRAISON]: 'status-livraison',
      [StatutInstance.EN_RETOUR]: 'status-retour',
      [StatutInstance.EN_MAINTENANCE]: 'status-maintenance',
      [StatutInstance.HORS_SERVICE]: 'status-hors-service',
      [StatutInstance.PERDU]: 'status-perdu',
      [StatutInstance.EN_UTILISATION]: 'status-utilisation'
    };
    return statutClasses[statut] || '';
  }

  /**
   * Retourne la classe CSS associée à l'état physique de l'instance
   */
  getEtatPhysiqueClass(etat: EtatPhysique): string {
    const etatClasses: Record<EtatPhysique, string> = {
      [EtatPhysique.NEUF]: 'status-neuf',
      [EtatPhysique.BON_ETAT]: 'status-bon-etat',
      [EtatPhysique.ETAT_MOYEN]: 'status-etat-moyen',
      [EtatPhysique.USAGE]: 'status-usage',
      [EtatPhysique.ENDOMMAGE]: 'status-endommage'
    };
    return etatClasses[etat] || '';
  }

  /**
   * Formate une date ISO en format lisible (ex: 15 décembre 2026)
   */
  formatDate(dateString?: string): string {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleDateString('fr-FR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  /**
   * Formate une date et heure ISO en format lisible (ex: 15 décembre 2026 à 12:12)
   */
  formatDateTime(dateString?: string): string {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleDateString('fr-FR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  // =========================================================================
  // MÉTHODES PRIVÉES
  // =========================================================================

  /**
   * Construit le document HTML imprimable de la carte QR Code
   */
  private buildPrintTemplate(instance: InstanceProduitResponse, qrDataUrl: string): string {
    return `
      <html>
        <head>
          <title>QR Code - ${instance.numeroSerie}</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              text-align: center;
              padding: 40px;
            }
            .qr-card {
              display: inline-block;
              border: 2px solid #000;
              padding: 20px;
              border-radius: 12px;
            }
            img {
              width: 220px;
              height: 220px;
            }
            h2 {
              margin-bottom: 5px;
            }
            p {
              margin: 5px 0;
              font-size: 14px;
            }
          </style>
        </head>
        <body>
          <div class="qr-card">
            <h2>${instance.nomProduit}</h2>
            <p><strong>N° série :</strong> ${instance.numeroSerie}</p>
            <p><strong>Code produit :</strong> ${instance.codeProduit}</p>
            <img src="${qrDataUrl}" />
          </div>
          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `;
  }
}
