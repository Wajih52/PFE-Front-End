import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { LivraisonService } from '../../../../services/livraison.service';
import { ReservationService } from '../../../../services/reservation.service';
import { LivraisonRequestDto } from '../../../../core/models/livraison.model';
import {
  ReservationResponseDto,
  LigneReservationResponseDto
} from '../../../../core/models/reservation.model';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';

interface LigneAvecReference extends LigneReservationResponseDto {
  referenceReservation: string;
}

@Component({
  selector: 'app-livraison-create',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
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

  livraisonForm!: FormGroup;
  submitted = signal<boolean>(false);

  reservations = signal<ReservationResponseDto[]>([]);
  selectedReservationId = signal<number | null>(null);

  // Uniquement les réservations confirmées ayant au moins une ligne non encore livrée
  reservationsEligibles = computed<ReservationResponseDto[]>(() => {
    return this.reservations().filter(
      r =>
        r.statutReservation === 'CONFIRME' &&
        (r.lignesReservation || []).some(ligne => !ligne.idLivraison)
    );
  });

  // Réservation actuellement sélectionnée
  reservationSelectionnee = computed<ReservationResponseDto | null>(() => {
    const id = this.selectedReservationId();
    if (!id) return null;
    return this.reservationsEligibles().find(r => r.idReservation === id) || null;
  });

  // Lignes disponibles UNIQUEMENT pour la réservation sélectionnée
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

  lignesSelectionnees = signal<Set<number>>(new Set());

  isLoading = signal<boolean>(true);
  isSaving = signal<boolean>(false);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Filtre produit sur les lignes de la réservation choisie
  filtreProduit = signal<string>('');

  private titreAutoGenere: string = '';

  ngOnInit(): void {
    this.initForm();
    this.chargerReservations();
  }

  initForm(): void {
    const todayStr = new Date().toISOString().split('T')[0];

    this.livraisonForm = this.fb.group({
      titreLivraison: ['', [Validators.required, Validators.minLength(3)]],
      adresseLivraison: ['', [Validators.required, Validators.minLength(5)]],
      dateLivraison: [todayStr, Validators.required],
      heureLivraison: ['10:00', Validators.required],
      observations: ['']
    });
  }

  chargerReservations(): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.reservationService.getAllReservations().subscribe({
      next: (data) => {
        this.reservations.set(data);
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
        console.error('Erreur:', error);
        this.errorMessage.set('Impossible de charger les réservations.');
        this.isLoading.set(false);
      }
    });
  }

  /**
   * Appelé lors du changement de réservation dans le sélecteur
   */
  onReservationChange(idReservation: number | null): void {
    const id = idReservation ? Number(idReservation) : null;
    this.selectedReservationId.set(id);
    this.lignesSelectionnees.set(new Set());
    this.filtreProduit.set('');
    this.errorMessage.set('');

    const reservation = this.reservationSelectionnee();
    if (!reservation) return;

    // Pré-remplir le titre s'il est vide ou issu d'une précédente sélection automatique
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
      .map(l => l.dateDebut)
      .filter(Boolean)
      .sort();

    if (datesDebut.length > 0) {
      this.livraisonForm.patchValue({ dateLivraison: datesDebut[0] });
    }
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
    const lignesFiltrees = this.getLignesFiltrees();
    const selection = new Set(this.lignesSelectionnees());
    lignesFiltrees.forEach(ligne => selection.add(ligne.idLigneReservation));
    this.lignesSelectionnees.set(selection);
  }

  deselectionnerToutesLignes(): void {
    this.lignesSelectionnees.set(new Set());
  }

  getLignesFiltrees(): LigneAvecReference[] {
    let lignes = this.lignesDisponibles();

    if (this.filtreProduit()) {
      const recherche = this.filtreProduit().toLowerCase();
      lignes = lignes.filter(l =>
        l.nomProduit.toLowerCase().includes(recherche)
      );
    }

    return lignes;
  }

  onSubmit(): void {
    this.submitted.set(true);

    if (!this.selectedReservationId()) {
      this.errorMessage.set('Veuillez sélectionner une réservation à livrer.');
      return;
    }

    if (this.livraisonForm.invalid) {
      this.errorMessage.set('Veuillez remplir tous les champs obligatoires.');
      return;
    }

    if (this.lignesSelectionnees().size === 0) {
      this.errorMessage.set('Veuillez sélectionner au moins une ligne de réservation.');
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
      titreLivraison: formValue.titreLivraison,
      adresseLivraison: formValue.adresseLivraison,
      dateLivraison: formValue.dateLivraison,
      heureLivraison: this.livraisonService.formatTimeForApi(formValue.heureLivraison),
      idLignesReservation: Array.from(this.lignesSelectionnees()),
      observations: formValue.observations || undefined
    };

    this.livraisonService.creerLivraison(request).subscribe({
      next: (livraison) => {
        this.successMessage.set('Livraison créée avec succès !');
        this.notificationPersist.refreshCount();
        setTimeout(() => {
          this.router.navigate(['/admin/livraisons', livraison.idLivraison]);
        }, 1000);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.errorMessage.set(
          error.error?.message || 'Erreur lors de la création de la livraison.'
        );
        this.isSaving.set(false);
      }
    });
  }

  annuler(): void {
    this.router.navigate(['/admin/livraisons']);
  }

  get f() {
    return this.livraisonForm.controls;
  }

  getNombreLignesSelectionnees(): number {
    return this.lignesSelectionnees().size;
  }

  getNombreLignesDisponibles(): number {
    return this.lignesDisponibles().length;
  }
}
