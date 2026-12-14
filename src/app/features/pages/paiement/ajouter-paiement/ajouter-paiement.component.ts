import {Component, inject, OnInit} from '@angular/core';
import { CommonModule } from '@angular/common';
import {FormBuilder, FormGroup, Validators, ReactiveFormsModule, AbstractControl} from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { PaiementService } from '../../../../services/paiement.service';
import { ReservationService } from '../../../../services/reservation.service';
import { StorageService } from '../../../../core/services/storage.service';
import {
  ModePaiement,
  ModePaiementLabels,
  formatMontantTND
} from '../../../../core/models/paiement.model';
import { ReservationResponseDto } from '../../../../core/models/reservation.model';
import {ToastrService} from 'ngx-toastr';
import {NotificationPersistantService} from '../../../../services/notification-persistant.service';
import {OnboardingTourService} from '../../../../services/onboarding-tour.service';
import {ImageService} from '../../../../core/services/image.service';

@Component({
  selector: 'app-ajouter-paiement',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './ajouter-paiement.component.html',
  styleUrls: ['./ajouter-paiement.component.scss']
})
export class AjouterPaiementComponent implements OnInit {

  paiementForm!: FormGroup;
  idReservation!: number;
  reservation: ReservationResponseDto | null = null;

  loading: boolean = false;
  erreur: string | null = null;
  succes: boolean = false;

  showQRCode: boolean = false;
  qrCodeImagePath: string = 'assets/images/d17-qr-code.jpg';

  readonly modesPaiement = Object.values(ModePaiement);
  readonly modePaiementLabels = ModePaiementLabels;

  afficherPulseGuide: boolean = false;
  private guideDejaTente: boolean = false;

  previewCapture: string | null = null;
  captureErreur: string | null = null;
  isCompressingCapture: boolean = false;

  constructor(
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private router: Router,
    private paiementService: PaiementService,
    private reservationService: ReservationService,
    private toastr : ToastrService,
    private storage: StorageService,
    private notificationPersist : NotificationPersistantService,
    private onboardingTour: OnboardingTourService,
  private imageService: ImageService
  ) {}

  ngOnInit(): void {
    this.idReservation = +this.route.snapshot.params['idReservation'];
    this.initForm();

    // Écouter les changements du mode de paiement
    this.paiementForm.get('modePaiement')?.valueChanges.subscribe(mode => {
      this.onModePaiementChange(mode);
    });

    if (this.isClient) {
      this.afficherPulseGuide = !this.onboardingTour.aDejaVuGuidePaiement();
    }

    this.chargerReservation();
  }

  initForm(): void {
    this.paiementForm = this.fb.group({
      montantPaiement: ['', [Validators.required, Validators.min(1)]],
      modePaiement: [ModePaiement.ESPECES, Validators.required],
      descriptionPaiement: [''],
      referenceExterne: [''],
      pieceJointe: ['']
    });
  }

  // Gérer les changements de mode de paiement
  onModePaiementChange(mode: ModePaiement): void {
    const referenceControl = this.paiementForm.get('referenceExterne');
    const pieceJointeControl = this.paiementForm.get('pieceJointe');

    if (
      mode === ModePaiement.D17 ||
      mode === ModePaiement.FLOUCI ||
      mode === ModePaiement.VIREMENT
    ) {
      referenceControl?.setValidators([Validators.required]);
      pieceJointeControl?.setValidators([Validators.required]);
    } else {
      referenceControl?.clearValidators();
      pieceJointeControl?.clearValidators();
      this.supprimerCapture();
    }

    this.showQRCode = (mode === ModePaiement.D17 || mode === ModePaiement.FLOUCI);
    referenceControl?.updateValueAndValidity();
    pieceJointeControl?.updateValueAndValidity();
  }

  chargerReservation(): void {
    this.loading = true;
    this.erreur = null;

    this.reservationService.getReservationById(this.idReservation).subscribe({
      next: (data) => {
        this.reservation = data;
        this.loading = false;

        if (data.paiementComplet) {
          this.erreur = 'Cette réservation est déjà payée intégralement';
        }else {
          this.declencherGuideSiPremierUsage();
        }
      },
      error: (error) => {
        console.error('Erreur lors du chargement de la réservation:', error);
        this.erreur = 'Impossible de charger la réservation';
        this.loading = false;
      }
    });
  }

  onSubmit(): void {
    if (this.paiementForm.invalid || !this.reservation) {
      this.paiementForm.markAllAsTouched();
      return;
    }

    const montantSaisi = this.paiementForm.value.montantPaiement;
    if (montantSaisi > this.reservation.montantRestant) {
      this.erreur = `Le montant ne peut pas dépasser le montant restant (${formatMontantTND(this.reservation.montantRestant)})`;
      return;
    }

    this.loading = true;
    this.erreur = null;

    const paiementDto = {
      idReservation: this.idReservation,
      ...this.paiementForm.value
    };

    this.paiementService.creerPaiement(paiementDto).subscribe({
      next: (response) => {
        this.succes = true;
        this.loading = false;

        this.toastr.success(`Paiement enregistré avec succès !\n\nCode: ${response.codePaiement}\nMontant: ${formatMontantTND(response.montantPaiement)}\n\nVotre paiement est en attente de validation par un administrateur.`);
        this.notificationPersist.refreshCount();
        if (this.storage.isClient()) {
          this.router.navigate(['client/mes-paiements']);
        }else if (this.storage.isAdmin() || this.storage.hasRole('MANAGER') || this.storage.hasRole('EMPLOYE')) {
          this.router.navigate(['/admin/paiements']);
        }else {
          this.router.navigate(['/home']);
        }

      },
      error: (error) => {
        console.error('Erreur lors de la création du paiement:', error);
        this.erreur = error.error?.message || 'Erreur lors de l\'enregistrement du paiement';
        this.loading = false;
      }
    });
  }

  payerMontantRestant(): void {
    if (this.reservation) {
      this.paiementForm.patchValue({
        montantPaiement: this.reservation.montantRestant
      });
    }
  }

  payerAcompte30(): void {
    if (this.reservation) {
      const acompte = this.reservation.montantRestant * 0.3;
      this.paiementForm.patchValue({
        montantPaiement: Math.round(acompte * 100) / 100
      });
    }
  }

  payerAcompte50(): void {
    if (this.reservation) {
      const acompte = this.reservation.montantRestant * 0.5;
      this.paiementForm.patchValue({
        montantPaiement: Math.round(acompte * 100) / 100
      });
    }
  }

  formatMontant(montant: number): string {
    return formatMontantTND(montant);
  }

  calculerMontantRestantApres(): number {
    if (!this.reservation) return 0;

    const montantSaisi = this.paiementForm.value.montantPaiement || 0;
    return Math.max(0, this.reservation.montantRestant - montantSaisi);
  }

  getModePaiementLabel(mode: ModePaiement|string): string {
    return this.modePaiementLabels[mode as ModePaiement];
  }

  get montantPaiementControl():AbstractControl |null {
    return this.paiementForm.get('montantPaiement');
  }

  /**
   * Retourne la route de retour selon le rôle de l'utilisateur
   */
  getRouteAnnuler(): string {
    if (this.storage.isClient()) {
      return '/client/mes-commandes';
    } else if (this.storage.isAdmin() || this.storage.hasRole('MANAGER') || this.storage.hasRole('EMPLOYE')) {
      return '/admin/reservations';
    }
    return '/home'; // Fallback vers l'accueil
  }
  /**
   * Retourne la route de retour selon le rôle de l'utilisateur
   */
  getRouteRetour(id : number|undefined): string {
    if (this.storage.isClient()) {
      return '/client/reservation-details/'+id;
    } else if (this.storage.isAdmin() || this.storage.hasRole('MANAGER') || this.storage.hasRole('EMPLOYE')) {
      return '/admin/reservation-details/'+id;
    }
    return '/home'; // Fallback vers l'accueil
  }

  // Configuration des paiements mobiles (D17 & Flouci)
  readonly qrCodeConfigs: Partial<Record<ModePaiement, {
    titre: string;
    application: string;
    imagePath: string;
    numero: string;
    exempleRef: string;
  }>> = {
    [ModePaiement.D17]: {
      titre: 'Scanner pour payer via D17',
      application: 'D17',
      imagePath: 'assets/images/d17-qr-code.jpg',
      numero: '54 496 597',
      exempleRef: 'D17-123456'
    },
    [ModePaiement.FLOUCI]: {
      titre: 'Scanner pour payer via Flouci',
      application: 'Flouci',
      imagePath: 'assets/images/flouci-qr-code.jpg',
      numero: '52 240 470',
      exempleRef: 'FLOUCI-123456'
    }
  };

  get activeQrConfig() {
    const mode = this.paiementForm?.get('modePaiement')?.value as ModePaiement;
    return this.qrCodeConfigs[mode] ?? null;
  }

  /**
   * Retourne l'icône Font Awesome pour chaque mode de paiement
   */
  getModePaiementIcon(mode: string): string {
    const icons: { [key in ModePaiement]: string } = {
      [ModePaiement.ESPECES]: 'fas fa-money-bill-wave',
      [ModePaiement.VIREMENT]: 'fas fa-exchange-alt',
      [ModePaiement.D17]: 'fas fa-credit-card',
      [ModePaiement.FLOUCI]: 'fas fa-mobile-alt'
    };
    return icons[mode as ModePaiement] || 'fas fa-wallet';
  }

  getModePaiementLogo(mode: string): string | null {
    const logos: Partial<Record<ModePaiement, string>> = {
      [ModePaiement.D17]: 'assets/images/logo-d17.png',
      [ModePaiement.FLOUCI]: 'assets/images/logo-flouci.png'
    };
    return logos[mode as ModePaiement] ?? null;
  }

  get isClient(): boolean {
    return this.storage.isClient();
  }

  get necessitePreuvePaiement(): boolean {
    const mode = this.paiementForm?.get('modePaiement')?.value;
    return mode === ModePaiement.D17 || mode === ModePaiement.FLOUCI || mode === ModePaiement.VIREMENT;
  }
  async onCaptureSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.captureErreur = null;

    if (!file.type.startsWith('image/')) {
      this.captureErreur = 'Veuillez sélectionner une image valide (JPG, PNG, WEBP).';
      input.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.captureErreur = 'La capture d’écran ne doit pas dépasser 5 Mo.';
      input.value = '';
      return;
    }

    try {
      this.isCompressingCapture = true;
      const base64 = await this.imageService.compressImage(file);
      this.previewCapture = base64;
      this.paiementForm.patchValue({ pieceJointe: base64 });
      this.paiementForm.get('pieceJointe')?.markAsTouched();
    } catch {
      this.captureErreur = 'Erreur lors du traitement de la capture d’écran.';
    } finally {
      this.isCompressingCapture = false;
      input.value = '';
    }
  }

  supprimerCapture(): void {
    this.previewCapture = null;
    this.captureErreur = null;
    this.paiementForm?.patchValue({ pieceJointe: '' });
  }

  protected readonly ModePaiement = ModePaiement;
  protected readonly Validators = Validators;

  private declencherGuideSiPremierUsage(): void {
    if (!this.guideDejaTente && this.isClient) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuidePaiement(false);
        this.afficherPulseGuide = false;
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide = false;
    this.onboardingTour.lancerGuidePaiement(true);
  }
}
