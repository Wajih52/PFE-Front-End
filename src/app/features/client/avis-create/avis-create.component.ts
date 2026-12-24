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
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin, of } from 'rxjs';
import { catchError, finalize } from 'rxjs/operators';

import { AvisService } from '../../../services/avis.service';
import { ReservationService } from '../../../services/reservation.service';
import { ProduitService } from '../../../services/produit.service';
import { NotificationService } from '../../../services/notification.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';

import { AvisCreateDto, AvisResponseDto } from '../../../core/models/avis.model';
import {
  LigneReservationResponseDto,
  ReservationResponseDto
} from '../../../core/models/reservation.model';
import { Categorie, ProduitResponse } from '../../../core/models';
import { variables } from '../../../core/environement/variables';

type EtatPage = 'chargement' | 'invalide' | 'erreur' | 'refuse' | 'formulaire' | 'succes';

interface NoteMeta {
  valeur: number;
  label: string;
  description: string;
}

const NOTES_META: Record<number, NoteMeta> = {
  1: {
    valeur: 1,
    label: 'Insatisfaisant',
    description: 'Le matériel n’a pas répondu à mes attentes.'
  },
  2: {
    valeur: 2,
    label: 'Décevant',
    description: 'Plusieurs points mériteraient d’être améliorés.'
  },
  3: {
    valeur: 3,
    label: 'Correct',
    description: 'Prestation satisfaisante dans l’ensemble.'
  },
  4: {
    valeur: 4,
    label: 'Très bien',
    description: 'Matériel de qualité, je recommande.'
  },
  5: {
    valeur: 5,
    label: 'Excellent',
    description: 'Prestation impeccable, un rendu sublime !'
  }
};

const CATEGORIE_LABELS_FR: Record<Categorie, string> = {
  [Categorie.LUMIERE]: 'Lumière',
  [Categorie.MOBILIER]: 'Mobilier',
  [Categorie.DECORATION]: 'Décoration',
  [Categorie.ACCESSOIRES]: 'Accessoires',
  [Categorie.STRUCTURE]: 'Structure',
  [Categorie.SONORISATION]: 'Sonorisation',
  [Categorie.MATERIEL_RESTAURATION]: 'Matériel restauration'
};

const REDIRECT_DELAY_SECONDS = 6;

@Component({
  selector: 'app-avis-create',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './avis-create.component.html',
  styleUrl: './avis-create.component.scss'
})
export class AvisCreateComponent implements OnInit {
  private fb = inject(FormBuilder);
  private avisService = inject(AvisService);
  private reservationService = inject(ReservationService);
  private produitService = inject(ProduitService);
  private notificationService = inject(NotificationService);
  private confirmationService = inject(ConfirmationService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  private readonly isBrowser = isPlatformBrowser(this.platformId);
  private shakeTimer: ReturnType<typeof setTimeout> | null = null;
  private redirectInterval: ReturnType<typeof setInterval> | null = null;

  readonly etoiles = [1, 2, 3, 4, 5];
  readonly maxCommentaire = 1000;
  readonly suggestionsRapides = [
    'Conforme aux photos',
    'Très bon état',
    'Propre et soigné',
    'Rendu superbe',
    'Livraison ponctuelle',
    'Facile à installer',
    'Bon rapport qualité/prix'
  ];

  avisForm!: FormGroup;

  // Paramètres de route
  idReservation = 0;
  idProduit = 0;

  // États de la page
  etatPage = signal<EtatPage>('chargement');
  submitting = signal(false);
  accessError = signal('');
  submitError = signal('');
  isNoteShaking = signal(false);
  imageLoadError = signal(false);

  // Données métier contextuelles
  reservation = signal<ReservationResponseDto | null>(null);
  produit = signal<ProduitResponse | null>(null);
  avisCree = signal<AvisResponseDto | null>(null);

  // États réactifs du formulaire
  selectedNote = signal(0);
  hoverNote = signal(0);
  commentaireTexte = signal('');

  // Compte à rebours post-envoi
  redirectSeconds = signal(REDIRECT_DELAY_SECONDS);
  redirectEnCours = signal(false);

  // ========== COMPUTED ==========

  ligneReservation = computed<LigneReservationResponseDto | null>(() => {
    const res = this.reservation();
    if (!res?.lignesReservation?.length) return null;
    return res.lignesReservation.find(l => l.idProduit === this.idProduit) ?? null;
  });

  nomProduitAffiche = computed(() => {
    return (
      this.ligneReservation()?.nomProduit ||
      this.produit()?.nomProduit ||
      `Produit #${this.idProduit || '—'}`
    );
  });

  codeProduitAffiche = computed(() => {
    return this.ligneReservation()?.codeProduit || this.produit()?.codeProduit || '';
  });

  categorieLabel = computed(() => {
    const cat = this.produit()?.categorieProduit;
    return cat ? CATEGORIE_LABELS_FR[cat] || cat : '';
  });

  imageProduitUrl = computed<string | null>(() => {
    const raw =
      this.ligneReservation()?.imageProduit || this.produit()?.imageProduit || '';
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://') ||
      trimmed.startsWith('data:image')
    ) {
      return trimmed;
    }
    const base = variables.apiImg.endsWith('/')
      ? variables.apiImg.slice(0, -1)
      : variables.apiImg;
    const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    return `${base}${path}`;
  });

  produitInitiales = computed(() => {
    const nom = this.nomProduitAffiche().trim();
    if (!nom || nom.startsWith('Produit #')) return 'EH';
    const mots = nom.split(/\s+/).filter(Boolean);
    if (mots.length >= 2) {
      return `${mots[0][0]}${mots[1][0]}`.toUpperCase();
    }
    return nom.slice(0, 2).toUpperCase();
  });

  periodeLocation = computed(() => {
    const ligne = this.ligneReservation();
    const res = this.reservation();
    const debut = ligne?.dateDebut || res?.dateDebut;
    const fin = ligne?.dateFin || res?.dateFin;
    if (!debut && !fin) return '';
    const debutFmt = this.formatDateFr(debut);
    const finFmt = this.formatDateFr(fin);
    if (debutFmt && finFmt && debutFmt !== finFmt) {
      return `Du ${debutFmt} au ${finFmt}`;
    }
    return debutFmt || finFmt;
  });

  dureeLocationJours = computed<number>(() => {
    const ligne = this.ligneReservation();
    const res = this.reservation();
    const debut = this.parseDateLocale(ligne?.dateDebut || res?.dateDebut);
    const fin = this.parseDateLocale(ligne?.dateFin || res?.dateFin);
    if (debut && fin) {
      const diffMs = Math.abs(fin.getTime() - debut.getTime());
      return Math.floor(diffMs / 86400000) + 1;
    }
    return res?.joursLocation || 0;
  });

  noteActive = computed(() => this.hoverNote() || this.selectedNote());

  noteMetaActive = computed<NoteMeta | null>(() => {
    const n = this.noteActive();
    return n >= 1 && n <= 5 ? NOTES_META[n] : null;
  });

  commentaireLongueur = computed(() => this.commentaireTexte().length);

  commentaireNiveau = computed<'normal' | 'warning' | 'limit'>(() => {
    const len = this.commentaireLongueur();
    if (len >= this.maxCommentaire) return 'limit';
    if (len >= 900) return 'warning';
    return 'normal';
  });

  redirectProgress = computed(() => {
    return Math.max(0, Math.min(100, (this.redirectSeconds() * 100) / REDIRECT_DELAY_SECONDS));
  });

  noteInvalideVisible = computed(() => {
    const control = this.avisForm?.get('note');
    return !!(control && control.invalid && control.touched && this.selectedNote() === 0);
  });

  aDesModifications = computed(() => {
    return this.selectedNote() > 0 || this.commentaireTexte().trim().length > 0;
  });

  // ========== CYCLE DE VIE ==========

  ngOnInit(): void {
    this.initForm();

    this.destroyRef.onDestroy(() => {
      this.nettoyerTimers();
    });

    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.nettoyerTimers();
        const idRes = this.parsePositiveInt(params.get('idReservation'));
        const idProd = this.parsePositiveInt(params.get('idProduit'));

        if (!idRes || !idProd) {
          this.idReservation = idRes ?? 0;
          this.idProduit = idProd ?? 0;
          this.etatPage.set('invalide');
          this.accessError.set(
            'Le lien d’évaluation est incomplet ou invalide. Veuillez repartir de votre commande.'
          );
          return;
        }

        this.idReservation = idRes;
        this.idProduit = idProd;
        this.resetFormulaire();
        this.chargerContexteEtVerifier();
      });
  }

  private initForm(): void {
    this.avisForm = this.fb.group({
      note: [0, [Validators.required, Validators.min(1), Validators.max(5)]],
      commentaire: ['', [Validators.maxLength(this.maxCommentaire)]]
    });

    this.avisForm
      .get('commentaire')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(val => {
        this.commentaireTexte.set(typeof val === 'string' ? val : '');
      });
  }

  private resetFormulaire(): void {
    this.avisForm.reset({ note: 0, commentaire: '' });
    this.selectedNote.set(0);
    this.hoverNote.set(0);
    this.commentaireTexte.set('');
    this.submitError.set('');
    this.accessError.set('');
    this.imageLoadError.set(false);
    this.avisCree.set(null);
    this.reservation.set(null);
    this.produit.set(null);
    this.redirectEnCours.set(false);
    this.redirectSeconds.set(REDIRECT_DELAY_SECONDS);
  }

  chargerContexteEtVerifier(): void {
    this.etatPage.set('chargement');
    this.accessError.set('');

    forkJoin({
      peutEvaluer: this.avisService
        .peutEvaluerProduit(this.idReservation, this.idProduit)
        .pipe(catchError(() => of('ERROR' as const))),
      reservation: this.reservationService
        .getReservationById(this.idReservation)
        .pipe(catchError(() => of(null))),
      produit: this.produitService
        .getProduitById(this.idProduit)
        .pipe(catchError(() => of(null)))
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ peutEvaluer, reservation, produit }) => {
        this.reservation.set(reservation);
        this.produit.set(produit);

        if (peutEvaluer === 'ERROR') {
          this.accessError.set(
            'Impossible de vérifier votre éligibilité pour évaluer ce produit. Veuillez réessayer dans un instant.'
          );
          this.etatPage.set('erreur');
          return;
        }

        if (!peutEvaluer) {
          this.accessError.set(this.construireMessageRefus(reservation));
          this.etatPage.set('refuse');
          return;
        }

        this.etatPage.set('formulaire');
      });
  }

  private construireMessageRefus(reservation: ReservationResponseDto | null): string {
    if (reservation) {
      if (reservation.statutReservation !== 'TERMINE') {
        return 'Cette réservation n’est pas encore terminée. Vous pourrez évaluer ce produit dès la clôture de votre événement.';
      }
      const present = reservation.lignesReservation?.some(l => l.idProduit === this.idProduit);
      if (!present) {
        return 'Ce produit ne fait pas partie de la réservation sélectionnée.';
      }
      return 'Vous avez déjà publié un avis pour ce produit dans le cadre de cette réservation.';
    }
    return 'Vous ne pouvez pas évaluer ce produit (réservation non terminée, déjà évalué ou accès non autorisé).';
  }

  // ========== INTERACTIONS ÉTOILES & SUGGESTIONS ==========

  setNote(note: number): void {
    const safeNote = Math.min(5, Math.max(1, note));
    this.selectedNote.set(safeNote);
    const control = this.avisForm.get('note');
    control?.setValue(safeNote);
    control?.markAsTouched();
    control?.markAsDirty();
    if (this.submitError().includes('note')) {
      this.submitError.set('');
    }
  }

  onStarKeydown(event: KeyboardEvent, currentStar: number): void {
    let targetNote: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      targetNote = Math.min(5, (this.selectedNote() || currentStar) + 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      targetNote = Math.max(1, (this.selectedNote() || currentStar) - 1);
    } else if (event.key >= '1' && event.key <= '5') {
      targetNote = Number(event.key);
    }

    if (targetNote !== null) {
      event.preventDefault();
      this.setNote(targetNote);
      const group = (event.currentTarget as HTMLElement | null)?.parentElement;
      group?.querySelector<HTMLButtonElement>(`[data-star="${targetNote}"]`)?.focus();
    }
  }

  isSuggestionActive(tag: string): boolean {
    const texte = this.commentaireTexte().toLowerCase();
    return texte.includes(tag.toLowerCase());
  }

  toggleSuggestion(tag: string): void {
    const control = this.avisForm.get('commentaire');
    if (!control) return;

    const current = (control.value || '').toString();
    const lowerTag = tag.toLowerCase();

    if (current.toLowerCase().includes(lowerTag)) {
      const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cleaned = current
        .replace(new RegExp(`(^|[.,;\\n]\\s*)${escaped}(?=\\s*[.,;\\n]|$)`, 'i'), '')
        .replace(/\s*,\s*,/g, ', ')
        .replace(/^\s*[,;.]\s*|\s*[,;]\s*$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      control.setValue(cleaned);
      control.markAsDirty();
      return;
    }

    const trimmed = current.trim();
    const separator =
      !trimmed ? '' : /[.!?…]$/.test(trimmed) ? ' ' : ', ';
    const candidate = `${trimmed}${separator}${tag}`;

    if (candidate.length > this.maxCommentaire) {
      this.notificationService.warning(
        `Limite de ${this.maxCommentaire} caractères atteinte.`
      );
      return;
    }

    control.setValue(candidate);
    control.markAsDirty();
  }

  getNoteLabel(note: number): string {
    return NOTES_META[note]?.label || '';
  }

  onImageError(): void {
    this.imageLoadError.set(true);
  }

  fermerSubmitError(): void {
    this.submitError.set('');
  }

  // ========== SOUMISSION & NAVIGATION ==========

  onSubmit(): void {
    if (this.submitting() || this.etatPage() !== 'formulaire') return;

    if (this.selectedNote() < 1 || this.selectedNote() > 5) {
      this.avisForm.get('note')?.markAsTouched();
      this.submitError.set(
        'Veuillez sélectionner une note entre 1 et 5 étoiles avant d’envoyer votre avis.'
      );
      this.declencherSecousseNote();
      return;
    }

    if (this.avisForm.invalid) {
      this.avisForm.markAllAsTouched();
      this.submitError.set(
        `Votre commentaire ne peut pas dépasser ${this.maxCommentaire} caractères.`
      );
      return;
    }

    const commentaireBrut = (this.avisForm.value.commentaire || '').toString().trim();
    const dto: AvisCreateDto = {
      idReservation: this.idReservation,
      idProduit: this.idProduit,
      note: this.selectedNote(),
      commentaire: commentaireBrut || undefined
    };

    this.submitting.set(true);
    this.submitError.set('');

    this.avisService
      .creerAvis(dto)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.submitting.set(false))
      )
      .subscribe({
        next: response => {
          this.avisCree.set(response);
          this.avisForm.markAsPristine();
          this.etatPage.set('succes');
          this.notificationService.success(
            'Merci ! Votre avis a été transmis pour modération.'
          );
          this.demarrerCompteARebours();
        },
        error: err => {
          const message =
            err?.error?.message ||
            'Impossible d’enregistrer votre avis pour le moment. Veuillez réessayer.';
          this.submitError.set(message);
          this.notificationService.error(message);
        }
      });
  }

  async onCancel(): Promise<void> {
    if (this.submitting()) return;

    if (this.etatPage() === 'formulaire' && this.aDesModifications()) {
      const confirmed = await this.confirmationService.confirm({
        title: 'Quitter sans envoyer ?',
        message:
          'Votre note et votre commentaire n’ont pas encore été envoyés. Voulez-vous vraiment annuler ?',
        confirmText: 'Quitter',
        cancelText: 'Continuer mon avis',
        type: 'warning'
      });
      if (!confirmed) return;
    }

    this.goBackToReservation();
  }

  goBackToReservation(): void {
    this.nettoyerTimers();
    if (this.idReservation > 0) {
      void this.router.navigate(['/client/reservation-details', this.idReservation]);
    } else {
      void this.router.navigate(['/client/mes-commandes']);
    }
  }

  allerVersMesAvis(): void {
    this.nettoyerTimers();
    void this.router.navigate(['/client/mes-avis']);
  }

  allerModifierAvisCree(): void {
    const idAvis = this.avisCree()?.idAvis;
    if (!idAvis) return;
    this.nettoyerTimers();
    void this.router.navigate(['/client/avis/modifier', idAvis]);
  }

  annulerRedirection(): void {
    this.nettoyerTimers();
    this.redirectEnCours.set(false);
  }

  // ========== UTILITAIRES ==========

  private demarrerCompteARebours(): void {
    if (!this.isBrowser) return;
    this.nettoyerTimers();
    this.redirectSeconds.set(REDIRECT_DELAY_SECONDS);
    this.redirectEnCours.set(true);

    this.redirectInterval = setInterval(() => {
      const restant = this.redirectSeconds() - 1;
      if (restant <= 0) {
        this.allerVersMesAvis();
      } else {
        this.redirectSeconds.set(restant);
      }
    }, 1000);
  }

  private declencherSecousseNote(): void {
    if (!this.isBrowser) return;
    this.isNoteShaking.set(false);
    if (this.shakeTimer) clearTimeout(this.shakeTimer);
    this.shakeTimer = setTimeout(() => {
      this.isNoteShaking.set(true);
      this.shakeTimer = setTimeout(() => {
        this.isNoteShaking.set(false);
      }, 460);
    }, 10);
  }

  private nettoyerTimers(): void {
    if (this.shakeTimer) {
      clearTimeout(this.shakeTimer);
      this.shakeTimer = null;
    }
    if (this.redirectInterval) {
      clearInterval(this.redirectInterval);
      this.redirectInterval = null;
    }
  }

  private parsePositiveInt(value: string | null): number | null {
    if (!value) return null;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  private parseDateLocale(dateStr?: string | null): Date | null {
    if (!dateStr) return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
    if (match) {
      return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }
    const fallback = new Date(dateStr);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  private formatDateFr(dateStr?: string | null): string {
    const d = this.parseDateLocale(dateStr);
    if (!d) return '';
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }
}
