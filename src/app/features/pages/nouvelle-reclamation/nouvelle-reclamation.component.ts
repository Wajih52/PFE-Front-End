import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  PLATFORM_ID,
  ViewChild,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { ReclamationService } from '../../../services/reclamation.service';
import { ReservationService } from '../../../services/reservation.service';
import { AuthService } from '../../../core/services/auth.service';
import { StorageService } from '../../../core/services/storage.service';
import { ImageService } from '../../../core/services/image.service';
import {
  PrioriteReclamation,
  PrioriteReclamationLabels,
  TypeReclamation
} from '../../../core/models/reclamation.enums';
import { ReclamationRequest } from '../../../core/models/reclamation.model';
import {
  ReservationResponseDto,
  StatutLivraisonLabels,
  StatutReservationLabels
} from '../../../core/models/reservation.model';
import { UserResponse } from '../../../core/models';

export type ReclamationTheme = 'admin' | 'employe' | 'client';

interface TypeReclamationOption {
  value: TypeReclamation;
  label: string;
  icon: string;
  prioriteAuto: PrioriteReclamation;
  hints: Record<ReclamationTheme, string>;
}

@Component({
  selector: 'app-nouvelle-reclamation',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './nouvelle-reclamation.component.html',
  styleUrl: './nouvelle-reclamation.component.scss'
})
export class NouvelleReclamationComponent implements OnInit {
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);
  private toastr = inject(ToastrService);
  private reclamationService = inject(ReclamationService);
  private reservationService = inject(ReservationService);
  private authService = inject(AuthService);
  private storageService = inject(StorageService);
  private imageService = inject(ImageService);

  @ViewChild('fileInput') fileInputRef?: ElementRef<HTMLInputElement>;

  private readonly isBrowser = isPlatformBrowser(this.platformId);
  private redirectTimer: ReturnType<typeof setInterval> | null = null;
  private lastLoadedRoleKey: string | null = null;
  private queryReservationId: number | null = null;

  reclamationForm!: FormGroup;

  readonly TypeReclamation = TypeReclamation;
  readonly PrioriteReclamation = PrioriteReclamation;
  readonly prioriteLabels = PrioriteReclamationLabels;
  readonly statutReservationLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;

  currentUser = signal<UserResponse | null>(null);
  selectedTypeValue = signal<TypeReclamation | null>(null);
  selectedReservationId = signal<number | null>(null);

  previewImage = signal<string | null>(null);
  selectedFileName = signal<string | null>(null);
  imageError = signal<string | null>(null);
  isCompressingImage = signal<boolean>(false);
  isDraggingOver = signal<boolean>(false);
  showLightbox = signal<boolean>(false);

  isSubmitting = signal<boolean>(false);
  submitSuccess = signal<boolean>(false);
  submitError = signal<string | null>(null);
  codeReclamation = signal<string | null>(null);
  codeCopied = signal<boolean>(false);
  redirectCountdown = signal<number | null>(null);

  mesReservations = signal<ReservationResponseDto[]>([]);
  isLoadingReservations = signal<boolean>(false);
  reservationLoadError = signal<string | null>(null);
  reservationSearchTerm = signal<string>('');

  readonly typesReclamation: TypeReclamationOption[] = [
    {
      value: TypeReclamation.PRODUIT_ENDOMMAGE,
      label: 'Produit endommagé',
      icon: 'build',
      prioriteAuto: PrioriteReclamation.HAUTE,
      hints: {
        client: 'Article cassé, fissuré ou détérioré reçu ou constaté.',
        employe: 'Casse ou dégradation relevée lors du chargement, livraison ou retour.',
        admin: 'Incident matériel nécessitant une expertise stock / maintenance.'
      }
    },
    {
      value: TypeReclamation.QUANTITE_MANQUANTE,
      label: 'Quantité manquante',
      icon: 'package_2',
      prioriteAuto: PrioriteReclamation.HAUTE,
      hints: {
        client: 'Un ou plusieurs articles commandés sont absents.',
        employe: 'Écart constaté entre le bon de livraison et le matériel présent.',
        admin: 'Anomalie de préparation ou de comptage sur une réservation.'
      }
    },
    {
      value: TypeReclamation.RETARD_LIVRAISON,
      label: 'Retard de livraison',
      icon: 'timer',
      prioriteAuto: PrioriteReclamation.URGENTE,
      hints: {
        client: 'Délai dépassé par rapport au créneau convenu.',
        employe: 'Contrainte route, accès ou chargement retardant la tournée.',
        admin: 'Retard critique impactant le planning événementiel.'
      }
    },
    {
      value: TypeReclamation.QUALITE_SERVICE,
      label: 'Qualité du service',
      icon: 'star',
      prioriteAuto: PrioriteReclamation.MOYENNE,
      hints: {
        client: 'Remarque sur l’installation, la ponctualité ou l’accueil.',
        employe: 'Difficulté d’organisation ou de coordination sur site.',
        admin: 'Retour qualité interne ou client à consolider.'
      }
    },
    {
      value: TypeReclamation.PRODUIT_NON_CONFORME,
      label: 'Produit non conforme',
      icon: 'rule',
      prioriteAuto: PrioriteReclamation.MOYENNE,
      hints: {
        client: 'Référence, coloris ou modèle différent de votre réservation.',
        employe: 'Instance affectée ne correspondant pas à la fiche article.',
        admin: 'Erreur d’affectation d’instance ou de description catalogue.'
      }
    },
    {
      value: TypeReclamation.PROBLEME_RETOUR,
      label: 'Problème de retour',
      icon: 'undo',
      prioriteAuto: PrioriteReclamation.MOYENNE,
      hints: {
        client: 'Question ou souci lié à la reprise du matériel.',
        employe: 'Client absent, article manquant ou non prêt lors de la collecte.',
        admin: 'Blocage logistique ou litige lors de la clôture retour.'
      }
    },
    {
      value: TypeReclamation.FACTURATION,
      label: 'Facturation',
      icon: 'payments',
      prioriteAuto: PrioriteReclamation.HAUTE,
      hints: {
        client: 'Montant, remise, devis ou justificatif de paiement à vérifier.',
        employe: 'Question relative au paiement sur place transmis par le client.',
        admin: 'Anomalie facture, pro-forma ou rapprochement de paiement.'
      }
    },
    {
      value: TypeReclamation.AUTRE,
      label: 'Autre',
      icon: 'assignment',
      prioriteAuto: PrioriteReclamation.BASSE,
      hints: {
        client: 'Toute autre demande nécessitant une précision de votre part.',
        employe: 'Remontée diverse liée à votre activité ou au matériel.',
        admin: 'Dossier hors catégorie standard — précisez l’objet.'
      }
    }
  ];

  // ==================== RÉSOLUTION DES RÔLES & THÈME ====================

  private get normalizedRoles(): string[] {
    const rawRoles: any[] = this.currentUser()?.roles ?? [];
    return rawRoles
      .map((r: any) => String(r?.nom ?? r ?? '').trim().toUpperCase().replace(/^ROLE_/, ''))
      .filter(Boolean);
  }

  get isAdmin(): boolean {
    return this.normalizedRoles.includes('ADMIN');
  }

  get isManager(): boolean {
    return this.normalizedRoles.includes('MANAGER');
  }

  get isEmploye(): boolean {
    return this.normalizedRoles.includes('EMPLOYE');
  }

  get isClient(): boolean {
    return this.normalizedRoles.includes('CLIENT');
  }

  /**
   * Même règle que ProfileComponent et MesNotificationsComponent :
   * ADMIN / MANAGER > EMPLOYE > CLIENT (défaut pour tout autre rôle personnalisé)
   */
  get declarationTheme(): ReclamationTheme {
    if (this.isAdmin || this.isManager) {
      return 'admin';
    }
    if (this.isEmploye) {
      return 'employe';
    }
    return 'client';
  }

  get themeClass(): string {
    return `theme-${this.declarationTheme}`;
  }

  get isStaffView(): boolean {
    return this.declarationTheme === 'admin' || this.declarationTheme === 'employe';
  }

  get spaceLabel(): string {
    if (this.declarationTheme === 'admin') {
      return this.isAdmin ? 'Administration' : 'Espace Manager';
    }
    if (this.declarationTheme === 'employe') {
      return 'Espace Employé';
    }
    return this.isClient ? 'Espace Client' : 'Espace Personnel';
  }

  get spaceIcon(): string {
    if (this.declarationTheme === 'admin') {
      return this.isAdmin ? 'shield_person' : 'supervisor_account';
    }
    if (this.declarationTheme === 'employe') {
      return 'badge';
    }
    return this.isClient ? 'diamond' : 'account_circle';
  }

  get heroTitle(): string {
    if (this.declarationTheme === 'admin') {
      return 'Nouvelle Réclamation / Incident';
    }
    if (this.declarationTheme === 'employe') {
      return 'Signaler un Incident';
    }
    return 'Nouvelle Réclamation';
  }

  get spaceSubtitle(): string {
    if (this.declarationTheme === 'admin') {
      return 'Enregistrez une anomalie opérationnelle, logistique ou client pour suivi et traçabilité.';
    }
    if (this.declarationTheme === 'employe') {
      return 'Remontez rapidement un souci matériel, de livraison ou de retour constaté sur le terrain.';
    }
    return 'Décrivez votre problème en quelques instants, notre équipe est à votre écoute.';
  }

  get currentRoleBadge(): string {
    if (this.isAdmin) return 'Administrateur';
    if (this.isManager) return 'Manager';
    if (this.isEmploye) return 'Employé';
    if (this.isClient) return 'Client';
    return this.normalizedRoles[0] || 'Utilisateur';
  }

  get currentUserFullName(): string {
    const user = this.currentUser();
    if (!user) return 'Utilisateur connecté';
    return `${user.prenom || ''} ${user.nom || ''}`.trim() || user.pseudo || 'Utilisateur';
  }

  get currentUserInitials(): string {
    const user = this.currentUser();
    const p = user?.prenom?.charAt(0) || '';
    const n = user?.nom?.charAt(0) || '';
    return (p + n).toUpperCase() || user?.pseudo?.charAt(0).toUpperCase() || '?';
  }

  get reservationSectionTitle(): string {
    if (this.declarationTheme === 'admin') {
      return 'Réservation client concernée';
    }
    if (this.declarationTheme === 'employe') {
      return 'Mission / livraison affectée';
    }
    return 'Lier à une de vos réservations';
  }

  get reservationSectionDescription(): string {
    if (this.declarationTheme === 'admin') {
      return 'Recherchez et rattachez cette réclamation à n’importe quelle réservation de l’agence (optionnel).';
    }
    if (this.declarationTheme === 'employe') {
      return 'Sélectionnez la réservation liée à l’une de vos livraisons affectées (optionnel).';
    }
    return 'Si votre demande concerne une commande précise, sélectionnez-la pour un traitement plus rapide (optionnel).';
  }

  get legalNoteText(): string {
    if (this.declarationTheme === 'admin') {
      return 'Ce dossier est horodaté, tracé sous votre compte et notifié en temps réel à l’équipe de gestion.';
    }
    if (this.declarationTheme === 'employe') {
      return 'Votre signalement est transmis immédiatement aux responsables (Manager / Admin) et rattaché à votre suivi.';
    }
    return 'Vos informations sont traitées en toute confidentialité. Notre équipe s’engage à vous répondre sous 48 heures ouvrées.';
  }

  get showObjetField(): boolean {
    return this.selectedTypeValue() === TypeReclamation.AUTRE;
  }

  get selectedTypeConfig(): TypeReclamationOption | undefined {
    const val = this.selectedTypeValue();
    return this.typesReclamation.find(t => t.value === val);
  }

  get selectedTypeIcon(): string {
    if (this.selectedTypeConfig) {
      return this.selectedTypeConfig.icon;
    }
    if (this.declarationTheme === 'admin') return 'report_problem';
    if (this.declarationTheme === 'employe') return 'build_circle';
    return 'support_agent';
  }

  // ==================== RÉSERVATIONS FILTRÉES ====================

  reservationsFiltrees = computed(() => {
    const list = this.mesReservations();
    const term = this.reservationSearchTerm().trim().toLowerCase();
    if (!term) return list;

    return list.filter(res => {
      const ref = (res.referenceReservation || '').toLowerCase();
      const client = `${res.prenomClient || ''} ${res.nomClient || ''}`.toLowerCase();
      const email = (res.emailClient || '').toLowerCase();
      return ref.includes(term) || client.includes(term) || email.includes(term);
    });
  });

  selectedReservation = computed(() => {
    const id = this.selectedReservationId();
    if (!id) return null;
    return this.mesReservations().find(r => r.idReservation === id) ?? null;
  });

  // ==================== CYCLE DE VIE ====================

  ngOnInit(): void {
    this.initForm();

    // Pré-chargement immédiat pour éviter tout flash de thème
    const storedUser = this.storageService.getUser();
    if (storedUser) {
      this.applyUser(storedUser);
    }

    // Lecture d'un éventuel query param ?idReservation=...
    const paramId = this.route.snapshot.queryParamMap.get('idReservation');
    if (paramId) {
      const parsed = Number(paramId);
      if (Number.isInteger(parsed) && parsed > 0) {
        this.queryReservationId = parsed;
      }
    }

    // Synchronisation continue avec AuthService
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(user => {
        if (user) {
          this.applyUser(user);
        }
      });

    // Nettoyage du minuteur de redirection à la destruction
    this.destroyRef.onDestroy(() => this.annulerRedirectionAuto());
  }

  private initForm(): void {
    this.reclamationForm = this.fb.group({
      typeReclamation: ['', Validators.required],
      objet: ['', [Validators.maxLength(200)]],
      descriptionReclamation: [
        '',
        [Validators.required, Validators.minLength(10), Validators.maxLength(1000)]
      ],
      contactEmail: ['', [Validators.required, Validators.email]],
      contactTelephone: ['', [Validators.pattern(/^[0-9]{8}$/)]],
      idReservation: [null]
    });

    this.reclamationForm
      .get('typeReclamation')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value: TypeReclamation | '') => {
        this.selectedTypeValue.set(value || null);
        const objetControl = this.reclamationForm.get('objet');
        if (value === TypeReclamation.AUTRE) {
          objetControl?.setValidators([
            Validators.required,
            Validators.minLength(3),
            Validators.maxLength(200)
          ]);
        } else {
          objetControl?.setValidators([Validators.maxLength(200)]);
          objetControl?.setValue('', { emitEvent: false });
          objetControl?.markAsUntouched();
        }
        objetControl?.updateValueAndValidity({ emitEvent: false });
      });

    this.reclamationForm
      .get('idReservation')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(val => {
        const num = val !== null && val !== undefined && val !== '' ? Number(val) : null;
        this.selectedReservationId.set(num && !Number.isNaN(num) ? num : null);
      });
  }

  private applyUser(user: UserResponse): void {
    this.currentUser.set(user);
    this.prefillContactFromUser(user);

    const roleKey = this.declarationTheme;
    if (this.lastLoadedRoleKey !== roleKey) {
      this.lastLoadedRoleKey = roleKey;
      this.loadReservationsSelonRole();
    }
  }

  private prefillContactFromUser(user: UserResponse): void {
    const emailCtrl = this.reclamationForm.get('contactEmail');
    if (emailCtrl && !emailCtrl.value && user.email) {
      emailCtrl.setValue(user.email, { emitEvent: false });
    }

    const telCtrl = this.reclamationForm.get('contactTelephone');
    if (telCtrl && !telCtrl.value && user.telephone) {
      const normalized = this.extractEightDigitPhone(user.telephone);
      if (normalized) {
        telCtrl.setValue(normalized, { emitEvent: false });
      }
    }
  }

  private extractEightDigitPhone(phone: number | string): string | null {
    const digits = String(phone).replace(/\D/g, '');
    if (digits.length === 8) return digits;
    if (digits.length === 11 && digits.startsWith('216')) {
      return digits.slice(3);
    }
    return null;
  }

  private loadReservationsSelonRole(): void {
    this.isLoadingReservations.set(true);
    this.reservationLoadError.set(null);

    const source$ =
      this.declarationTheme === 'admin'
        ? this.reservationService.getAllReservations()
        : this.declarationTheme === 'employe'
          ? this.reservationService.getMesReservationsAffectees()
          : this.reservationService.getMesReservations();

    source$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: reservations => {
        const triees = [...(reservations || [])].sort(
          (a, b) => new Date(b.dateDebut || 0).getTime() - new Date(a.dateDebut || 0).getTime()
        );
        this.mesReservations.set(triees);
        this.isLoadingReservations.set(false);

        if (this.queryReservationId) {
          const exists = triees.some(r => r.idReservation === this.queryReservationId);
          if (exists) {
            this.reclamationForm.patchValue({ idReservation: this.queryReservationId });
          }
          this.queryReservationId = null;
        }
      },
      error: err => {
        console.error('Erreur chargement réservations:', err);
        this.reservationLoadError.set(
          'Impossible de charger la liste des réservations pour le moment. Vous pouvez tout de même soumettre votre réclamation.'
        );
        this.isLoadingReservations.set(false);
      }
    });
  }

  // ==================== SOUMISSION ====================

  onSubmit(): void {
    if (this.isCompressingImage()) {
      this.toastr.info('Veuillez patienter pendant la compression de la photo.');
      return;
    }

    if (this.reclamationForm.invalid) {
      this.markFormGroupTouched(this.reclamationForm);
      this.submitError.set('Veuillez vérifier les champs obligatoires signalés ci-dessous.');
      this.scrollToTop();
      return;
    }

    this.isSubmitting.set(true);
    this.submitError.set(null);

    const formValue = this.reclamationForm.value;
    const typeLabel =
      this.typesReclamation.find(t => t.value === formValue.typeReclamation)?.label ||
      'Réclamation';
    const objetFinal =
      formValue.typeReclamation === TypeReclamation.AUTRE
        ? String(formValue.objet || '').trim()
        : typeLabel;

    const telTrim = String(formValue.contactTelephone || '').trim();
    const resId =
      formValue.idReservation !== null &&
      formValue.idReservation !== undefined &&
      formValue.idReservation !== ''
        ? Number(formValue.idReservation)
        : undefined;

    const request: ReclamationRequest = {
      objet: objetFinal,
      descriptionReclamation: String(formValue.descriptionReclamation || '').trim(),
      contactEmail: String(formValue.contactEmail || '').trim(),
      contactTelephone: telTrim || undefined,
      typeReclamation: formValue.typeReclamation,
      idReservation: resId,
      pieceJointe: this.previewImage() || undefined
    };

    this.reclamationService.creerReclamation(request).subscribe({
      next: response => {
        this.isSubmitting.set(false);
        this.submitSuccess.set(true);
        this.codeReclamation.set(response.codeReclamation);
        this.codeCopied.set(false);
        this.toastr.success(
          `Réclamation ${response.codeReclamation} enregistrée avec succès.`,
          'Confirmation'
        );
        this.scrollToTop();
        this.demarrerCompteARebours();
      },
      error: error => {
        this.isSubmitting.set(false);
        const msg =
          error?.error?.message ||
          'Une erreur est survenue lors de l’envoi de votre réclamation. Veuillez réessayer.';
        this.submitError.set(msg);
        this.toastr.error(msg, 'Erreur');
        this.scrollToTop();
      }
    });
  }

  private demarrerCompteARebours(): void {
    this.annulerRedirectionAuto();
    let restant = 8;
    this.redirectCountdown.set(restant);

    this.redirectTimer = setInterval(() => {
      restant -= 1;
      if (restant <= 0) {
        this.annulerRedirectionAuto();
        this.allerVersMesReclamations();
      } else {
        this.redirectCountdown.set(restant);
      }
    }, 1000);
  }

  annulerRedirectionAuto(): void {
    if (this.redirectTimer !== null) {
      clearInterval(this.redirectTimer);
      this.redirectTimer = null;
    }
    this.redirectCountdown.set(null);
  }

  declarerNouvelle(): void {
    this.annulerRedirectionAuto();
    this.submitSuccess.set(false);
    this.submitError.set(null);
    this.codeReclamation.set(null);
    this.codeCopied.set(false);
    this.removeImage();
    this.reservationSearchTerm.set('');
    this.reclamationForm.reset({
      typeReclamation: '',
      objet: '',
      descriptionReclamation: '',
      contactEmail: '',
      contactTelephone: '',
      idReservation: null
    });
    this.selectedTypeValue.set(null);
    this.selectedReservationId.set(null);

    const user = this.currentUser();
    if (user) {
      this.prefillContactFromUser(user);
    }
    this.scrollToTop();
  }

  // ==================== PIÈCE JOINTE (CLIC & DRAG-DROP) ====================

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    void this.traiterFichierImage(file);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void this.traiterFichierImage(file);
    }
  }

  private async traiterFichierImage(file: File): Promise<void> {
    this.imageError.set(null);

    if (!file.type.startsWith('image/')) {
      this.imageError.set('Veuillez sélectionner une image valide (JPG, PNG, WEBP).');
      this.resetFileInput();
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.imageError.set('La taille de l’image ne doit pas dépasser 5 Mo.');
      this.resetFileInput();
      return;
    }

    try {
      this.isCompressingImage.set(true);
      const compressedBase64 = await this.imageService.compressImage(file);
      this.previewImage.set(compressedBase64);
      this.selectedFileName.set(file.name);
    } catch {
      this.imageError.set('Impossible de traiter cette image. Essayez avec un autre fichier.');
      this.resetFileInput();
    } finally {
      this.isCompressingImage.set(false);
    }
  }

  removeImage(): void {
    this.previewImage.set(null);
    this.selectedFileName.set(null);
    this.imageError.set(null);
    this.showLightbox.set(false);
    this.resetFileInput();
  }

  private resetFileInput(): void {
    if (this.fileInputRef?.nativeElement) {
      this.fileInputRef.nativeElement.value = '';
    }
  }

  ouvrirLightbox(): void {
    if (this.previewImage()) {
      this.showLightbox.set(true);
    }
  }

  fermerLightbox(): void {
    this.showLightbox.set(false);
  }

  // ==================== NAVIGATION & UTILITAIRES ====================

  onSearchReservationInput(event: Event): void {
    const value = (event.target as HTMLInputElement)?.value ?? '';
    this.reservationSearchTerm.set(value);
  }

  copierCode(): void {
    const code = this.codeReclamation();
    if (!code || !this.isBrowser || !navigator?.clipboard) return;
    navigator.clipboard
      .writeText(code)
      .then(() => {
        this.codeCopied.set(true);
        this.toastr.info(`Code ${code} copié dans le presse-papiers.`);
      })
      .catch(() => {
        this.toastr.warning('Impossible de copier automatiquement le code.');
      });
  }

  allerVersMesReclamations(): void {
    this.annulerRedirectionAuto();
    if (this.isAdmin && !this.isManager && !this.isEmploye && !this.isClient) {
      void this.router.navigate(['/admin/reclamations']);
      return;
    }
    void this.router.navigate(['/reclamations/mes-reclamations']);
  }

  onCancel(): void {
    this.allerVersMesReclamations();
  }

  closeError(): void {
    this.submitError.set(null);
  }

  isFieldInvalid(fieldName: string): boolean {
    const control = this.reclamationForm.get(fieldName);
    return !!(control && control.invalid && (control.dirty || control.touched));
  }

  getFieldError(fieldName: string): string {
    const control = this.reclamationForm.get(fieldName);
    if (!control?.errors) return '';

    if (control.errors['required']) {
      const labels: Record<string, string> = {
        typeReclamation: 'Veuillez sélectionner une catégorie.',
        objet: 'L’objet est obligatoire pour la catégorie « Autre ».',
        descriptionReclamation: 'La description détaillée est obligatoire.',
        contactEmail: 'L’adresse e-mail de contact est obligatoire.'
      };
      return labels[fieldName] || 'Ce champ est obligatoire.';
    }
    if (control.errors['minlength']) {
      const min = control.errors['minlength'].requiredLength;
      return `Minimum ${min} caractères requis.`;
    }
    if (control.errors['maxlength']) {
      const max = control.errors['maxlength'].requiredLength;
      return `Maximum ${max} caractères autorisés.`;
    }
    if (control.errors['email']) {
      return 'Veuillez saisir une adresse e-mail valide.';
    }
    if (control.errors['pattern']) {
      return 'Numéro invalide : saisissez exactement 8 chiffres.';
    }
    return 'Valeur invalide.';
  }

  getPrioriteBadgeClass(priorite: PrioriteReclamation): string {
    switch (priorite) {
      case PrioriteReclamation.URGENTE:
        return 'prio-urgente';
      case PrioriteReclamation.HAUTE:
        return 'prio-haute';
      case PrioriteReclamation.MOYENNE:
        return 'prio-moyenne';
      default:
        return 'prio-basse';
    }
  }

  formatReservationOption(res: ReservationResponseDto): string {
    const periode =
      res.dateDebut && res.dateFin
        ? `${this.formatDateCourte(res.dateDebut)} → ${this.formatDateCourte(res.dateFin)}`
        : this.formatDateCourte(res.dateDebut);

    if (this.declarationTheme === 'admin' || this.declarationTheme === 'employe') {
      const client = `${res.prenomClient || ''} ${res.nomClient || ''}`.trim() || 'Client';
      const statut = res.statutLivraisonRes
        ? this.statutLivraisonLabels[res.statutLivraisonRes] || res.statutLivraisonRes
        : this.statutReservationLabels[res.statutReservation] || res.statutReservation;
      return `${res.referenceReservation} — ${client} (${periode}) · ${statut}`;
    }

    const statut = this.statutReservationLabels[res.statutReservation] || res.statutReservation;
    return `${res.referenceReservation} — ${periode} · ${statut}`;
  }

  formatDateCourte(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  private markFormGroupTouched(formGroup: FormGroup): void {
    Object.values(formGroup.controls).forEach(control => {
      control.markAsTouched();
      if (control instanceof FormGroup) {
        this.markFormGroupTouched(control);
      }
    });
  }

  private scrollToTop(): void {
    if (this.isBrowser) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

}
