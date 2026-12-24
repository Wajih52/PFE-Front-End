import { Component, DestroyRef, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators
} from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { PaiementService } from '../../../../services/paiement.service';
import { ReservationService } from '../../../../services/reservation.service';
import { StorageService } from '../../../../core/services/storage.service';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import { OnboardingTourService } from '../../../../services/onboarding-tour.service';
import { ImageService } from '../../../../core/services/image.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import {
  ModePaiement,
  ModePaiementLabels,
  PaiementRequestDto,
  PaiementResponseDto,
  formatMontantTND
} from '../../../../core/models/paiement.model';
import {
  ReservationResponseDto,
  StatutReservation,
  StatutReservationLabels
} from '../../../../core/models/reservation.model';

interface QrCodeConfig {
  titre: string;
  application: string;
  imagePath: string;
  numero: string;
  exempleRef: string;
}

@Component({
  selector: 'app-ajouter-paiement',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './ajouter-paiement.component.html',
  styleUrls: ['./ajouter-paiement.component.scss']
})
export class AjouterPaiementComponent implements OnInit {
  private fb = inject(FormBuilder);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private paiementService = inject(PaiementService);
  private reservationService = inject(ReservationService);
  private toastr = inject(ToastrService);
  private storage = inject(StorageService);
  private notificationPersist = inject(NotificationPersistantService);
  private onboardingTour = inject(OnboardingTourService);
  private imageService = inject(ImageService);
  private confirmationService = inject(ConfirmationService);
  private realtimeSync = inject(RealtimeSyncService);
  private destroyRef = inject(DestroyRef);

  paiementForm!: FormGroup;
  idReservation!: number;
  reservation: ReservationResponseDto | null = null;
  paiementCree: PaiementResponseDto | null = null;

  loading = false;
  submitting = false;
  erreur: string | null = null;
  erreurBloquante: string | null = null;
  erreurType: 'complete' | 'statut' | 'introuvable' | null = null;
  succes = false;

  readonly modesPaiement = Object.values(ModePaiement);
  readonly modePaiementLabels = ModePaiementLabels;
  readonly ModePaiement = ModePaiement;

  // Guide interactif (Client uniquement)
  afficherPulseGuide = false;
  private guideDejaTente = false;

  // Capture d'écran / justificatif
  previewCapture: string | null = null;
  captureErreur: string | null = null;
  isCompressingCapture = false;
  isDragOver = false;
  showCaptureLightbox = false;

  // Indicateur visuel pour le bouton Copier
  champCopie: 'd17' | 'flouci' | 'montant' | null = null;
  private copieTimeout: ReturnType<typeof setTimeout> | null = null;

  // Configuration des paiements mobiles (D17 & Flouci)
  readonly qrCodeConfigs: Partial<Record<ModePaiement, QrCodeConfig>> = {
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

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showCaptureLightbox) {
      this.showCaptureLightbox = false;
    }
  }

  ngOnInit(): void {
    const rawId = Number(this.route.snapshot.params['idReservation']);
    if (!rawId || Number.isNaN(rawId) || rawId <= 0) {
      this.erreurType = 'introuvable';
      this.erreurBloquante = 'Identifiant de réservation invalide.';
      return;
    }

    this.idReservation = rawId;
    this.initForm();

    this.paiementForm
      .get('modePaiement')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((mode: ModePaiement) => this.onModePaiementChange(mode));

    if (this.isClientOnly) {
      this.afficherPulseGuide = !this.onboardingTour.aDejaVuGuidePaiement();
    }

    this.chargerReservation();

    // Actualisation silencieuse du solde si un paiement ou la réservation change en direct
    this.realtimeSync
      .onModuleUpdate(['PAIEMENT', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.succes && !this.submitting) {
          this.chargerReservation(true);
        }
      });
  }

  // ==================== RÔLES & NAVIGATION ====================
  get isStaff(): boolean {
    return (
      this.storage.isAdmin() ||
      this.storage.hasRole('MANAGER') ||
      this.storage.hasRole('EMPLOYE')
    );
  }

  get isClient(): boolean {
    return this.storage.isClient();
  }

  get isClientOnly(): boolean {
    return this.isClient && !this.isStaff;
  }

  get roleBadgeLabel(): string {
    if (this.storage.isAdmin()) return 'Administrateur';
    if (this.storage.hasRole('MANAGER')) return 'Manager';
    if (this.storage.hasRole('EMPLOYE')) return 'Employé';
    return 'Client';
  }

  getRouteAnnuler(): string {
    if (this.isStaff) return '/admin/reservations';
    if (this.isClient) return '/client/mes-commandes';
    return '/home';
  }

  getRouteRetour(id?: number): string {
    if (!id) return this.getRouteAnnuler();
    if (this.isStaff) return `/admin/reservation-details/${id}`;
    if (this.isClient) return `/client/reservation-details/${id}`;
    return '/home';
  }

  getRoutePaiements(): string {
    if (this.isStaff) return '/admin/paiements';
    if (this.isClient) return '/client/mes-paiements';
    return '/home';
  }

  // ==================== FORMULAIRE & VALIDATION ====================
  private nonWhitespaceValidator(control: AbstractControl): ValidationErrors | null {
    const value = control.value;
    if (typeof value === 'string' && value.trim().length === 0) {
      return { required: true };
    }
    return null;
  }

  private initForm(): void {
    this.paiementForm = this.fb.group({
      montantPaiement: [null, [Validators.required, Validators.min(1)]],
      modePaiement: [ModePaiement.ESPECES, Validators.required],
      descriptionPaiement: ['', [Validators.maxLength(500)]],
      referenceExterne: [''],
      pieceJointe: ['']
    });
  }

  private mettreAJourValidateursMontant(montantRestant: number): void {
    const control = this.paiementForm.get('montantPaiement');
    if (!control) return;

    const restantArrondi = this.arrondirMontant(Math.max(0, montantRestant));
    const minMontant = restantArrondi > 0 && restantArrondi < 1 ? 0.01 : 1;

    control.setValidators([
      Validators.required,
      Validators.min(minMontant),
      Validators.max(restantArrondi > 0 ? restantArrondi : minMontant)
    ]);
    control.updateValueAndValidity({ emitEvent: false });
  }

  onModePaiementChange(mode: ModePaiement): void {
    const referenceControl = this.paiementForm.get('referenceExterne');
    const pieceJointeControl = this.paiementForm.get('pieceJointe');

    if (
      mode === ModePaiement.D17 ||
      mode === ModePaiement.FLOUCI ||
      mode === ModePaiement.VIREMENT
    ) {
      referenceControl?.setValidators([Validators.required, this.nonWhitespaceValidator]);
      pieceJointeControl?.setValidators([Validators.required]);
    } else {
      referenceControl?.clearValidators();
      pieceJointeControl?.clearValidators();
      this.supprimerCapture();
    }

    referenceControl?.updateValueAndValidity();
    pieceJointeControl?.updateValueAndValidity();
  }

  get montantPaiementControl(): AbstractControl | null {
    return this.paiementForm.get('montantPaiement');
  }

  get modePaiementActuel(): ModePaiement {
    return this.paiementForm?.get('modePaiement')?.value as ModePaiement;
  }

  get necessitePreuvePaiement(): boolean {
    const mode = this.modePaiementActuel;
    return (
      mode === ModePaiement.D17 ||
      mode === ModePaiement.FLOUCI ||
      mode === ModePaiement.VIREMENT
    );
  }

  get activeQrConfig(): QrCodeConfig | null {
    return this.qrCodeConfigs[this.modePaiementActuel] ?? null;
  }

  get referencePlaceholder(): string {
    const mode = this.modePaiementActuel;
    if (this.activeQrConfig) {
      return `Ex : ${this.activeQrConfig.exempleRef}`;
    }
    if (mode === ModePaiement.VIREMENT) {
      return 'Ex : VIREMENT-456789';
    }
    return 'Ex : RECU-CAISSE-01 (optionnel)';
  }

  // ==================== CHARGEMENT DONNÉES ====================
  chargerReservation(silent = false): void {
    if (!silent) {
      this.loading = true;
      this.erreur = null;
      this.erreurBloquante = null;
      this.erreurType = null;
    }

    this.reservationService.getReservationById(this.idReservation).subscribe({
      next: (data) => {
        this.reservation = data;
        this.loading = false;

        if (data.paiementComplet || data.montantRestant <= 0.01) {
          this.erreurType = 'complete';
          this.erreurBloquante = 'Cette réservation est déjà payée intégralement.';
          return;
        }

        if (data.statutReservation !== 'CONFIRME' && data.statutReservation !== 'TERMINE') {
          this.erreurType = 'statut';
          this.erreurBloquante =
            data.statutReservation === 'EN_ATTENTE'
              ? 'Cette réservation est encore au stade de devis en attente. Elle doit être confirmée avant de pouvoir enregistrer un paiement.'
              : 'Impossible d’ajouter un paiement à une réservation annulée.';
          return;
        }

        this.erreurType = null;
        this.erreurBloquante = null;
        this.mettreAJourValidateursMontant(data.montantRestant);

        if (!silent) {
          this.declencherGuideSiPremierUsage();
        }
      },
      error: (error) => {
        console.error('Erreur lors du chargement de la réservation:', error);
        if (!silent) {
          this.erreurType = 'introuvable';
          this.erreurBloquante =
            error.error?.message || 'Impossible de charger les informations de la réservation.';
          this.loading = false;
        }
      }
    });
  }

  // ==================== SOUMISSION ====================
  async onSubmit(): Promise<void> {
    if (this.isCompressingCapture || this.submitting || this.erreurBloquante || !this.reservation) {
      return;
    }

    if (this.paiementForm.invalid) {
      this.paiementForm.markAllAsTouched();
      this.erreur = 'Veuillez vérifier les champs obligatoires avant de valider.';
      return;
    }

    const rawValues = this.paiementForm.getRawValue();
    const montantSaisi = this.arrondirMontant(Number(rawValues.montantPaiement));

    if (montantSaisi <= 0 || Number.isNaN(montantSaisi)) {
      this.erreur = 'Veuillez saisir un montant valide supérieur à 0.';
      return;
    }

    if (montantSaisi > this.reservation.montantRestant + 0.01) {
      this.erreur = `Le montant ne peut pas dépasser le reste à payer (${formatMontantTND(this.reservation.montantRestant)}).`;
      return;
    }

    const modeLabel = this.getModePaiementLabel(rawValues.modePaiement);
    const reference = rawValues.referenceExterne?.trim();
    const clientInfo = this.isStaff
      ? `<br>Client : <strong>${this.reservation.prenomClient} ${this.reservation.nomClient}</strong>`
      : '';
    const refInfo = reference ? `<br>Référence : <strong>${reference}</strong>` : '';

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer l’enregistrement du paiement',
      message: `Voulez-vous enregistrer un paiement de <strong>${formatMontantTND(montantSaisi)}</strong> par <strong>${modeLabel}</strong> pour la réservation <strong>${this.reservation.referenceReservation}</strong> ?${clientInfo}${refInfo}`,
      confirmText: 'Confirmer et enregistrer',
      cancelText: 'Vérifier',
      type: 'info'
    });

    if (!confirmed) return;

    this.submitting = true;
    this.erreur = null;

    const paiementDto: PaiementRequestDto = {
      idReservation: this.idReservation,
      montantPaiement: montantSaisi,
      modePaiement: rawValues.modePaiement,
      descriptionPaiement: rawValues.descriptionPaiement?.trim() || undefined,
      referenceExterne: reference || undefined,
      pieceJointe: this.necessitePreuvePaiement ? rawValues.pieceJointe : undefined
    };

    this.paiementService.creerPaiement(paiementDto).subscribe({
      next: (response) => {
        this.paiementCree = response;
        this.succes = true;
        this.submitting = false;

        this.toastr.success(
          `Paiement ${response.codePaiement} (${formatMontantTND(response.montantPaiement)}) enregistré en attente de validation.`,
          'Paiement enregistré'
        );
        this.notificationPersist.refreshCount();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      error: (error) => {
        console.error('Erreur lors de la création du paiement:', error);
        this.erreur =
          error.error?.message || 'Erreur lors de l’enregistrement du paiement. Veuillez réessayer.';
        this.submitting = false;
      }
    });
  }

  // ==================== MONTANTS & CALCULS ====================
  payerMontantRestant(): void {
    if (!this.reservation) return;
    this.paiementForm.patchValue({
      montantPaiement: this.arrondirMontant(this.reservation.montantRestant)
    });
    this.montantPaiementControl?.markAsTouched();
    this.erreur = null;
  }

  payerAcompte30(): void {
    if (!this.reservation) return;
    this.paiementForm.patchValue({
      montantPaiement: this.arrondirMontant(this.reservation.montantRestant * 0.3)
    });
    this.montantPaiementControl?.markAsTouched();
    this.erreur = null;
  }

  payerAcompte50(): void {
    if (!this.reservation) return;
    this.paiementForm.patchValue({
      montantPaiement: this.arrondirMontant(this.reservation.montantRestant * 0.5)
    });
    this.montantPaiementControl?.markAsTouched();
    this.erreur = null;
  }

  isMontantQuickActive(type: '30' | '50' | '100'): boolean {
    if (!this.reservation) return false;
    const saisie = Number(this.montantPaiementControl?.value);
    if (!saisie || Number.isNaN(saisie)) return false;
    const cible =
      type === '30'
        ? this.arrondirMontant(this.reservation.montantRestant * 0.3)
        : type === '50'
          ? this.arrondirMontant(this.reservation.montantRestant * 0.5)
          : this.arrondirMontant(this.reservation.montantRestant);
    return Math.abs(saisie - cible) < 0.01;
  }

  arrondirMontant(montant: number): number {
    return Math.round(montant * 100) / 100;
  }

  formatMontant(montant: number): string {
    return formatMontantTND(montant || 0);
  }

  get montantSaisiValide(): number {
    const val = Number(this.montantPaiementControl?.value);
    if (!val || Number.isNaN(val) || val < 0) return 0;
    return val;
  }

  calculerMontantRestantApres(): number {
    if (!this.reservation) return 0;
    return Math.max(0, this.arrondirMontant(this.reservation.montantRestant - this.montantSaisiValide));
  }

  get pourcentagePayeActuel(): number {
    if (!this.reservation || !this.reservation.montantTotal || this.reservation.montantTotal <= 0) {
      return 0;
    }
    const paye = this.reservation.montantPaye || 0;
    return Math.min(100, Math.max(0, (paye / this.reservation.montantTotal) * 100));
  }

  get pourcentagePaiementAjoute(): number {
    if (!this.reservation || !this.reservation.montantTotal || this.reservation.montantTotal <= 0) {
      return 0;
    }
    const restantDispo = Math.max(0, 100 - this.pourcentagePayeActuel);
    const ajoute = (this.montantSaisiValide / this.reservation.montantTotal) * 100;
    return Math.min(restantDispo, Math.max(0, ajoute));
  }

  get pourcentageTotalProjete(): number {
    return Math.min(100, Math.round(this.pourcentagePayeActuel + this.pourcentagePaiementAjoute));
  }

  get aUneRemise(): boolean {
    if (!this.reservation) return false;
    return Boolean(
      (this.reservation.remisePourcentage && this.reservation.remisePourcentage > 0) ||
      (this.reservation.remiseMontant && this.reservation.remiseMontant > 0)
    );
  }

  getInitialesClient(): string {
    if (!this.reservation) return 'CL';
    const p = this.reservation.prenomClient?.trim().charAt(0) || '';
    const n = this.reservation.nomClient?.trim().charAt(0) || '';
    return (p + n).toUpperCase() || 'CL';
  }

  // ==================== CAPTURE D'ÉCRAN (CLICK + DRAG & DROP) ====================
  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver = true;
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver = false;
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver = false;

    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await this.traiterFichierCapture(file);
    }
  }

  async onCaptureSelect(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await this.traiterFichierCapture(file);
    input.value = '';
  }

  private async traiterFichierCapture(file: File): Promise<void> {
    this.captureErreur = null;

    if (!file.type.startsWith('image/')) {
      this.captureErreur = 'Veuillez sélectionner une image valide (JPG, PNG, WEBP).';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.captureErreur = 'La capture d’écran ne doit pas dépasser 5 Mo.';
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
    }
  }

  supprimerCapture(): void {
    this.previewCapture = null;
    this.captureErreur = null;
    this.showCaptureLightbox = false;
    this.paiementForm?.patchValue({ pieceJointe: '' });
  }

  // ==================== COPIER & HELPERS UI ====================
  copierTexte(valeur: string, cle: 'd17' | 'flouci' | 'montant'): void {
    if (!navigator.clipboard) {
      this.toastr.info(`Valeur : ${valeur}`);
      return;
    }

    navigator.clipboard
      .writeText(valeur)
      .then(() => {
        this.champCopie = cle;
        if (this.copieTimeout) clearTimeout(this.copieTimeout);
        this.copieTimeout = setTimeout(() => (this.champCopie = null), 2000);
        this.toastr.success(
          cle === 'montant' ? 'Montant copié dans le presse-papiers.' : 'Numéro copié dans le presse-papiers.'
        );
      })
      .catch(() => this.toastr.error('Impossible de copier automatiquement.'));
  }

  getModePaiementLabel(mode: ModePaiement | string): string {
    return this.modePaiementLabels[mode as ModePaiement] || String(mode);
  }

  getModePaiementIcon(mode: string): string {
    const icons: Record<ModePaiement, string> = {
      [ModePaiement.ESPECES]: 'fas fa-money-bill-wave',
      [ModePaiement.VIREMENT]: 'fas fa-university',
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

  getStatutReservationLabel(statut?: StatutReservation): string {
    if (!statut) return '';
    return StatutReservationLabels[statut] || statut;
  }

  getStatutReservationClass(statut?: StatutReservation): string {
    const classes: Record<StatutReservation, string> = {
      EN_ATTENTE: 'statut-attente',
      CONFIRME: 'statut-confirme',
      TERMINE: 'statut-termine',
      ANNULE: 'statut-annule'
    };
    return statut ? classes[statut] || 'statut-default' : 'statut-default';
  }

  // ==================== GUIDE INTERACTIF (CLIENT) ====================
  private declencherGuideSiPremierUsage(): void {
    if (!this.guideDejaTente && this.isClientOnly) {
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
