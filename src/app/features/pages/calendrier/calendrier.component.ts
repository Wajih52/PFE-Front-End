import {
  Component,
  OnInit,
  HostListener,
  signal,
  computed,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { FullCalendarModule } from '@fullcalendar/angular';
import {
  CalendarOptions,
  DatesSetArg,
  EventClickArg,
  EventContentArg
} from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import listPlugin from '@fullcalendar/list';
import frLocale from '@fullcalendar/core/locales/fr';

import { CalendrierService } from '../../../services/calendrier.service';
import { UtilisateurService } from '../../../services/utilisateur.service';
import { ProduitService } from '../../../services/produit.service';
import {
  CalendrierEvent,
  CalendrierFiltre,
  CalendrierStatistiques
} from '../../../core/models/calendrier.model';
import { UserResponse, ProduitResponse } from '../../../core/models';

@Component({
  selector: 'app-calendrier',
  standalone: true,
  imports: [CommonModule, FormsModule, FullCalendarModule],
  templateUrl: './calendrier.component.html',
  styleUrls: ['./calendrier.component.scss']
})
export class CalendrierComponent implements OnInit {
  private calendrierService = inject(CalendrierService);
  private utilisateurService = inject(UtilisateurService);
  private produitService = inject(ProduitService);
  private router = inject(Router);

  // États réactifs
  evenements = signal<CalendrierEvent[]>([]);
  statistiques = signal<CalendrierStatistiques | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);

  clients = signal<UserResponse[]>([]);
  employes = signal<UserResponse[]>([]);
  produits = signal<ProduitResponse[]>([]);

  afficherFiltres = signal(true);
  rechercheRapide = signal('');
  evenementSelectionne = signal<CalendrierEvent | null>(null);
  afficherModal = signal(false);

  filtres: CalendrierFiltre = {
    inclureReservations: true,
    inclureLivraisons: true,
    statutsReservation: [],
    statutsLivraison: []
  };

  readonly statutsReservationOptions = [
    { value: 'EN_ATTENTE', label: 'En attente (Devis)', icon: 'hourglass_empty' },
    { value: 'CONFIRME', label: 'Confirmée', icon: 'check_circle' },
    { value: 'TERMINE', label: 'Terminée', icon: 'task_alt' },
    { value: 'ANNULE', label: 'Annulée', icon: 'cancel' }
  ];

  readonly statutsLivraisonOptions = [
    { value: 'NOT_TODAY', label: 'Planifiée', icon: 'event_upcoming' },
    { value: 'EN_ATTENTE', label: 'En attente', icon: 'schedule' },
    { value: 'EN_COURS', label: 'En cours', icon: 'local_shipping' },
    { value: 'LIVREE', label: 'Livrée', icon: 'check_circle' },
    { value: 'RETOUR', label: 'En retour', icon: 'assignment_return' },
    { value: 'RETOURNEE', label: 'Retournée', icon: 'inventory_2' }
  ];

  // Compteurs instantanés par type
  nombreReservationsAffichees = computed(
    () => this.evenements().filter(e => e.type === 'RESERVATION').length
  );

  nombreLivraisonsAffichees = computed(
    () => this.evenements().filter(e => e.type === 'LIVRAISON').length
  );

  calendarOptions: CalendarOptions = {
    plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin, listPlugin],
    initialView: 'dayGridMonth',
    locale: frLocale,
    firstDay: 1,
    headerToolbar: {
      left: 'prev,next today',
      center: 'title',
      right: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek'
    },
    buttonText: {
      today: "Aujourd'hui",
      month: 'Mois',
      week: 'Semaine',
      day: 'Jour',
      list: 'Agenda'
    },
    weekends: true,
    editable: false,
    selectable: false,
    dayMaxEvents: 3,
    moreLinkText: (n: number) => `+${n} autres`,
    height: 'auto',
    eventContent: this.renderEventContent.bind(this),
    eventClick: this.handleEventClick.bind(this),
    datesSet: this.handleDatesSet.bind(this),
    events: []
  };

  ngOnInit(): void {
    this.chargerDonneesInitiales();
    this.chargerEvenements();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.afficherModal()) {
      this.fermerModal();
    }
  }

  private chargerDonneesInitiales(): void {
    forkJoin({
      users: this.utilisateurService.getAllUtilisateurs(),
      produits: this.produitService.getAllProduits()
    }).subscribe({
      next: ({ users, produits }) => {
        this.clients.set(users.filter(u => u.roles.includes('CLIENT')));
        this.employes.set(
          users.filter(
            u =>
              u.roles.includes('EMPLOYE') ||
              u.roles.includes('ADMIN') ||
              u.roles.includes('MANAGER')
          )
        );
        this.produits.set(produits);
      },
      error: (err) => console.error('Erreur chargement référentiels calendrier:', err)
    });
  }

  chargerEvenements(): void {
    this.loading.set(true);
    this.error.set(null);

    this.calendrierService.getEvenements(this.filtres).subscribe({
      next: (events) => {
        this.evenements.set(events || []);
        this.synchroniserCalendrier();
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set('Impossible de charger les événements du calendrier.');
        console.error('Erreur chargement calendrier:', err);
        this.loading.set(false);
      }
    });
  }

  onRechercheRapideChange(valeur: string): void {
    this.rechercheRapide.set(valeur);
    this.synchroniserCalendrier();
  }

  private synchroniserCalendrier(): void {
    const terme = this.rechercheRapide().trim().toLowerCase();
    const filtered = !terme
      ? this.evenements()
      : this.evenements().filter(e => {
        const client = `${e.prenomClient || ''} ${e.nomClient || ''}`.toLowerCase();
        return (
          (e.reference || '').toLowerCase().includes(terme) ||
          (e.titre || '').toLowerCase().includes(terme) ||
          client.includes(terme) ||
          (e.produitsResume || '').toLowerCase().includes(terme) ||
          (e.adresse || '').toLowerCase().includes(terme)
        );
      });

    const fullCalendarEvents = filtered.map(e =>
      this.calendrierService.convertToFullCalendarEvent(e)
    );

    this.calendarOptions = {
      ...this.calendarOptions,
      events: fullCalendarEvents
    };
  }

  /**
   * Rendu visuel personnalisé des événements avec Material Symbols Outlined (sans emojis)
   */
  private renderEventContent(arg: EventContentArg): { html: string } {
    const props = arg.event.extendedProps as {
      type: 'RESERVATION' | 'LIVRAISON';
      reference: string;
      client?: string;
      heure?: string;
    };

    const isReservation = props.type === 'RESERVATION';
    const iconName = isReservation ? 'event_available' : 'local_shipping';
    const title = this.escapeHtml(arg.event.title || props.reference || '');
    const client = props.client ? this.escapeHtml(props.client) : '';
    const heure = props.heure ? this.escapeHtml(props.heure.slice(0, 5)) : '';

    const metaParts = [heure, client].filter(Boolean).join(' • ');

    return {
      html: `
        <div class="fc-custom-pill ${isReservation ? 'pill-reservation' : 'pill-livraison'}">
          <span class="material-symbols-outlined fc-pill-icon">${iconName}</span>
          <span class="fc-pill-title">${title}</span>
          ${metaParts ? `<span class="fc-pill-meta">${metaParts}</span>` : ''}
        </div>
      `
    };
  }

  handleEventClick(clickInfo: EventClickArg): void {
    const eventData = clickInfo.event.extendedProps['eventData'] as CalendrierEvent;
    if (!eventData) return;
    this.evenementSelectionne.set(eventData);
    this.afficherModal.set(true);
    document.body.style.overflow = 'hidden';
  }

  handleDatesSet(dateInfo: DatesSetArg): void {
    const debut = this.calendrierService.formatDate(dateInfo.start);
    const fin = this.calendrierService.formatDate(dateInfo.end);
    this.calendrierService.getStatistiques(debut, fin).subscribe({
      next: (stats) => this.statistiques.set(stats),
      error: (err) => console.error('Erreur chargement statistiques:', err)
    });
  }

  togglePanneauFiltres(): void {
    this.afficherFiltres.update(v => !v);
  }

  toggleFiltreType(type: 'reservations' | 'livraisons'): void {
    if (type === 'reservations') {
      this.filtres.inclureReservations = !this.filtres.inclureReservations;
    } else {
      this.filtres.inclureLivraisons = !this.filtres.inclureLivraisons;
    }
    this.chargerEvenements();
  }

  onStatutReservationChange(statut: string, checked: boolean): void {
    const liste = this.filtres.statutsReservation ?? [];
    this.filtres.statutsReservation = checked
      ? [...liste, statut]
      : liste.filter(s => s !== statut);
  }

  onStatutLivraisonChange(statut: string, checked: boolean): void {
    const liste = this.filtres.statutsLivraison ?? [];
    this.filtres.statutsLivraison = checked
      ? [...liste, statut]
      : liste.filter(s => s !== statut);
  }

  appliquerFiltres(): void {
    this.chargerEvenements();
  }

  reinitialiserFiltres(): void {
    this.rechercheRapide.set('');
    this.filtres = {
      inclureReservations: true,
      inclureLivraisons: true,
      statutsReservation: [],
      statutsLivraison: [],
      idClient: undefined,
      idEmploye: undefined,
      idProduit: undefined,
      paiementCompletUniquement: false,
      avecRetardPaiement: false
    };
    this.chargerEvenements();
  }

  getNombreFiltresActifs(): number {
    let count = 0;
    if (!this.filtres.inclureReservations) count++;
    if (!this.filtres.inclureLivraisons) count++;
    if (this.filtres.statutsReservation?.length) count += this.filtres.statutsReservation.length;
    if (this.filtres.statutsLivraison?.length) count += this.filtres.statutsLivraison.length;
    if (this.filtres.idClient) count++;
    if (this.filtres.idEmploye) count++;
    if (this.filtres.idProduit) count++;
    if (this.filtres.paiementCompletUniquement) count++;
    if (this.filtres.avecRetardPaiement) count++;
    return count;
  }

  fermerModal(): void {
    this.afficherModal.set(false);
    this.evenementSelectionne.set(null);
    document.body.style.overflow = 'auto';
  }

  ouvrirDetails(): void {
    const event = this.evenementSelectionne();
    if (!event) return;
    this.fermerModal();
    if (event.type === 'RESERVATION') {
      this.router.navigate(['/admin/reservation-details', event.id]);
    } else {
      this.router.navigate(['/admin/livraisons', event.id]);
    }
  }

  getStatutLabel(statut: string): string {
    const labels: Record<string, string> = {
      EN_ATTENTE: 'En attente',
      CONFIRME: 'Confirmée',
      ANNULE: 'Annulée',
      TERMINE: 'Terminée',
      NOT_TODAY: 'Planifiée',
      EN_COURS: 'En cours',
      LIVREE: 'Livrée',
      RETOUR: 'En retour',
      EN_RETOUR: 'En retour',
      RETOUR_PARTIEL: 'Retour partiel',
      RETOURNEE: 'Retournée',
      ANNULEE: 'Annulée'
    };
    return labels[statut] || statut;
  }

  getStatutIcon(statut: string): string {
    const icons: Record<string, string> = {
      EN_ATTENTE: 'hourglass_empty',
      CONFIRME: 'check_circle',
      ANNULE: 'cancel',
      TERMINE: 'task_alt',
      NOT_TODAY: 'event_upcoming',
      EN_COURS: 'local_shipping',
      LIVREE: 'check_circle',
      RETOUR: 'assignment_return',
      EN_RETOUR: 'assignment_return',
      RETOUR_PARTIEL: 'pie_chart',
      RETOURNEE: 'inventory_2',
      ANNULEE: 'cancel'
    };
    return icons[statut] || 'info';
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
