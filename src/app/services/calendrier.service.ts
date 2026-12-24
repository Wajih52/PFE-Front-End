import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  CalendrierEvent,
  CalendrierFiltre,
  CalendrierStatistiques
} from '../core/models/calendrier.model';
import { variables } from '../core/environement/variables';

@Injectable({
  providedIn: 'root'
})
export class CalendrierService {
  private http = inject(HttpClient);
  private readonly API_URL = `${variables.apiUrl}/calendrier`;

  getEvenements(filtres: CalendrierFiltre): Observable<CalendrierEvent[]> {
    return this.http.post<CalendrierEvent[]>(
      `${this.API_URL}/evenements`,
      filtres
    );
  }

  getEvenementsMois(annee: number, mois: number): Observable<CalendrierEvent[]> {
    const params = new HttpParams()
      .set('annee', annee.toString())
      .set('mois', mois.toString());
    return this.http.get<CalendrierEvent[]>(
      `${this.API_URL}/mois`,
      { params }
    );
  }

  getStatistiques(dateDebut: string, dateFin: string): Observable<CalendrierStatistiques> {
    const params = new HttpParams()
      .set('dateDebut', dateDebut)
      .set('dateFin', dateFin);
    return this.http.get<CalendrierStatistiques>(
      `${this.API_URL}/statistiques`,
      { params }
    );
  }

  formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  getMoisRange(date: Date): { debut: string; fin: string } {
    const firstDay = new Date(date.getFullYear(), date.getMonth(), 1);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0);
    return {
      debut: this.formatDate(firstDay),
      fin: this.formatDate(lastDay)
    };
  }

  /**
   * Convertit un CalendrierEvent en objet événement FullCalendar.
   * Ajoute +1 jour à `end` car FullCalendar traite la date de fin allDay comme exclusive.
   */
  convertToFullCalendarEvent(event: CalendrierEvent): Record<string, unknown> {
    const startDate = event.dateDebut;
    const rawEnd = event.dateFin || event.dateDebut;
    const endDate = this.addOneDayIso(rawEnd);

    const clientComplet =
      event.nomClient && event.prenomClient
        ? `${event.prenomClient} ${event.nomClient}`
        : undefined;

    const employeComplet =
      event.nomEmploye && event.prenomEmploye
        ? `${event.prenomEmploye} ${event.nomEmploye}`
        : undefined;

    return {
      id: `${event.type}-${event.id}`,
      title: event.type === 'RESERVATION' ? event.reference : event.titre,
      start: startDate,
      end: endDate,
      allDay: true,
      backgroundColor: event.couleur || (event.type === 'RESERVATION' ? '#C8A882' : '#2563eb'),
      borderColor: event.couleur || (event.type === 'RESERVATION' ? '#B8986F' : '#1d4ed8'),
      textColor: '#ffffff',
      extendedProps: {
        type: event.type,
        reference: event.reference,
        statut: event.statut,
        client: clientComplet,
        employe: employeComplet,
        produits: event.produitsResume,
        montant: event.montantTotal,
        description: event.description,
        adresse: event.adresse,
        heure: event.heure,
        eventData: event
      }
    };
  }

  private addOneDayIso(dateIso: string): string {
    const parts = dateIso.slice(0, 10).split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) {
      return dateIso;
    }
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + 1);
    return this.formatDate(dt);
  }
}
