import { Component, OnInit, inject, signal, computed } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { LivraisonService } from '../../../../services/livraison.service';
import { ReservationService } from '../../../../services/reservation.service';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import { LivraisonRequestDto } from '../../../../core/models/livraison.model';
import {
  ReservationResponseDto,
  LigneReservationResponseDto
} from '../../../../core/models/reservation.model';

interface LigneAvecReference extends LigneReservationResponseDto {
  referenceReservation: string;
}

@Component({
  selector: 'app-livraison-create',
  standalone: true,
  imports: [FormsModule, ReactiveFormsModule],
  templateUrl: './livraison-create.component.html',
  styleUrls: ['./livraison-create.component.scss']
})
export class LivraisonCreateComponent implements OnInit {
  private fb = inject(FormBuilder);
  private livraisonService = inject(LivraisonService);
  private reservationService = inject(ReservationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private notificationPersist = inject(NotificationPersistantService);
  private toastr = inject(ToastrService);

  livraisonForm!: FormGroup;
  submitted = signal<boolean>(false);

  reservations = signal<ReservationResponseDto[]>([]);
  selectedReservationId = signal<number | null>(null);

  // Réservations confirmées ayant au moins une ligne non encore rattachée à une livraison
  reservationsEligibles = computed<ReservationResponseDto[]>(() => {
    return this.reservations().filter(
      r =>
        r.statutReservation === 'CONFIRME' &&
        (r.lignesReservation || []).some(ligne => !ligne.idLivraison)
    );
  });

  // Réservation actuellement choisie
  reservationSelectionnee = computed<ReservationResponseDto | null>(() => {
    const id = this.selectedReservationId();
    if (!id) return null;
    return this.reservationsEligibles().find(r => r.idReservation === id) || null;
  });

  // Lignes restantes à livrer pour la réservation choisie
  lignesDisponibles = computed<LigneAvecReference[]>(() => {
    const reservation = this.reservationSelectionnee();
    if (!reservation) return [];

    return (reservation.lignesReservation || [])
      .filter(ligne => !ligne.idLivraison)
      .map(ligne => ({
        ...ligne,
        referenceReservation: reservation.referenceReservation
      }));
  });

  // Lignes filtrées par la barre de recherche produit
  lignesFiltrees = computed<LigneAvecReference[]>(() => {
    const lignes = this.lignesDisponibles();
    const recherche = this.filtreProduit().trim().toLowerCase();
    if (!recherche) return lignes;

    return lignes.filter(
      l =>
        l.nomProduit.toLowerCase().includes(recherche) ||
        (l.codeProduit && l.codeProduit.toLowerCase().includes(recherche))
    );
  });

  lignesSelectionnees = signal<Set<number>>(new Set());

  // Détails des lignes sélectionnées pour le récapitulatif latéral
  lignesSelectionneesDetails = computed<LigneAvecReference[]>(() => {
    const selection = this.lignesSelectionnees();
    return this.lignesDisponibles().filter(l => selection.has(l.idLigneReservation));
  });

  // Nombre total d'unités sélectionnées
  totalArticlesSelectionnes = computed<number>(() => {
    return this.lignesSelectionneesDetails().reduce((acc, l) => acc + (l.quantite || 0), 0);
  });

  isLoading = signal<boolean>(true);
  isSaving = signal<boolean>(false);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');
  filtreProduit = signal<string>('');

  private titreAutoGenere = '';

  minDate: string = this.getTodayLocalIso();
  dateAutoAjustee = signal<boolean>(false);

  ngOnInit(): void {
    this.initForm();
    this.chargerReservations();
  }

  initForm(): void {
    const todayStr = new Date().toISOString().split('T')[0];
    this.livraisonForm = this.fb.group({
      titreLivraison: ['', [Validators.required, Validators.minLength(3)]],
      adresseLivraison: ['', [Validators.required, Validators.minLength(5)]],
      dateLivraison: [
        this.minDate,
        [Validators.required, this.dateNonPasseeValidator()]
      ],
      heureLivraison: ['10:00', Validators.required],
      observations: ['']
    });
  }

  chargerReservations(): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.reservationService.getAllReservations().subscribe({
      next: (data) => {
        this.reservations.set(data || []);
        this.isLoading.set(false);

        // Pré-sélection si ?idReservation=... est présent dans l'URL
        const idParam = this.route.snapshot.queryParamMap.get('idReservation');
        if (idParam) {
          const idRes = Number(idParam);
          const existe = this.reservationsEligibles().some(r => r.idReservation === idRes);
          if (existe) {
            this.onReservationChange(idRes);
          }
        }
      },
      error: (error) => {
        console.error('Erreur chargement réservations:', error);
        this.errorMessage.set('Impossible de charger les réservations confirmées.');
        this.isLoading.set(false);
      }
    });
  }

  onReservationChange(idReservation: number | null): void {
    const id = idReservation ? Number(idReservation) : null;
    this.selectedReservationId.set(id);
    this.lignesSelectionnees.set(new Set());
    this.filtreProduit.set('');
    this.errorMessage.set('');
    this.dateAutoAjustee.set(false);

    const reservation = this.reservationSelectionnee();
    if (!reservation) return;

    // Préremplir le titre s'il est vide ou issu d'une précédente sélection automatique
    const titreActuel = (this.livraisonForm.get('titreLivraison')?.value || '').trim();
    if (!titreActuel || titreActuel === this.titreAutoGenere) {
      const clientNom = `${reservation.prenomClient || ''} ${reservation.nomClient || ''}`.trim();
      this.titreAutoGenere = clientNom
        ? `Livraison ${reservation.referenceReservation} - ${clientNom}`
        : `Livraison ${reservation.referenceReservation}`;
      this.livraisonForm.patchValue({ titreLivraison: this.titreAutoGenere });
    }

    // Proposer la date de début la plus proche parmi les lignes restantes à livrer
    const datesDebut = this.lignesDisponibles()
      .map(l => (l.dateDebut ? String(l.dateDebut).substring(0, 10) : ''))
      .filter(Boolean)
      .sort();

    if (datesDebut.length > 0) {
      const today = this.getTodayLocalIso();
      this.minDate = today;

      if (datesDebut[0] < today) {
        this.livraisonForm.patchValue({ dateLivraison: today });
        this.dateAutoAjustee.set(true);
      } else {
        this.livraisonForm.patchValue({ dateLivraison: datesDebut[0] });
      }
    }
  }

  onFiltreProduitChange(valeur: string): void {
    this.filtreProduit.set(valeur);
  }

  getNombreLignesRestantes(reservation: ReservationResponseDto): number {
    return (reservation.lignesReservation || []).filter(l => !l.idLivraison).length;
  }

  toggleLigneSelection(idLigne: number): void {
    const selection = new Set(this.lignesSelectionnees());
    if (selection.has(idLigne)) {
      selection.delete(idLigne);
    } else {
      selection.add(idLigne);
    }
    this.lignesSelectionnees.set(selection);
  }

  isLigneSelectionnee(idLigne: number): boolean {
    return this.lignesSelectionnees().has(idLigne);
  }

  selectionnerToutesLignes(): void {
    const selection = new Set(this.lignesSelectionnees());
    this.lignesFiltrees().forEach(ligne => selection.add(ligne.idLigneReservation));
    this.lignesSelectionnees.set(selection);
  }

  deselectionnerToutesLignes(): void {
    this.lignesSelectionnees.set(new Set());
  }

  onSubmit(): void {
    this.submitted.set(true);
    this.livraisonForm.markAllAsTouched();

    if (!this.selectedReservationId()) {
      const msg = 'Veuillez sélectionner une réservation confirmée à livrer.';
      this.errorMessage.set(msg);
      this.toastr.warning(msg);
      return;
    }

    if (this.f['dateLivraison'].hasError('datePassee')) {
      this.errorMessage.set(
        `La date de livraison ne peut pas être antérieure à aujourd'hui (${this.minDate}).`
      );
      return;
    }

    if (this.livraisonForm.invalid) {
      const msg = 'Veuillez remplir correctement tous les champs obligatoires.';
      this.errorMessage.set(msg);
      this.toastr.warning(msg);
      return;
    }

    if (this.lignesSelectionnees().size === 0) {
      const msg = 'Veuillez sélectionner au moins un article à inclure dans la livraison.';
      this.errorMessage.set(msg);
      this.toastr.warning(msg);
      return;
    }

    this.creerLivraison();
  }

  creerLivraison(): void {
    this.isSaving.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');

    const formValue = this.livraisonForm.value;
    const request: LivraisonRequestDto = {
      titreLivraison: formValue.titreLivraison.trim(),
      adresseLivraison: formValue.adresseLivraison.trim(),
      dateLivraison: formValue.dateLivraison,
      heureLivraison: this.livraisonService.formatTimeForApi(formValue.heureLivraison),
      idLignesReservation: Array.from(this.lignesSelectionnees()),
      observations: formValue.observations?.trim() || undefined
    };

    this.livraisonService.creerLivraison(request).subscribe({
      next: (livraison) => {
        this.successMessage.set('Livraison créée avec succès !');
        this.toastr.success('Livraison planifiée avec succès');
        this.notificationPersist.refreshCount();
        this.router.navigate(['/admin/livraisons', livraison.idLivraison]);
      },
      error: (error) => {
        console.error('Erreur création livraison:', error);
        const msg = error.error?.message || 'Erreur lors de la création de la livraison.';
        this.errorMessage.set(msg);
        this.toastr.error(msg);
        this.isSaving.set(false);
      }
    });
  }

  annuler(): void {
    this.router.navigate(['/admin/livraisons']);
  }

  formatDateFr(dateStr: string): string {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  get f() {
    return this.livraisonForm.controls;
  }

  private dateNonPasseeValidator(): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      const value = control.value;
      if (!value) return null; // géré par Validators.required
      const dateStr = String(value).substring(0, 10);
      return dateStr < this.getTodayLocalIso() ? { datePassee: true } : null;
    };
  }

  private getTodayLocalIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  getNombreLignesSelectionnees(): number {
    return this.lignesSelectionnees().size;
  }

  getNombreLignesDisponibles(): number {
    return this.lignesDisponibles().length;
  }
}
