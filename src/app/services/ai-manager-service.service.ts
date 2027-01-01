import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { variables } from '../core/environement/variables';

export type AiAnalysisFocus =
  | 'GLOBAL'
  | 'COMMERCIAL_FINANCE'
  | 'STOCK_MAINTENANCE'
  | 'LOGISTIQUE_RH';

export type AiNiveauVigilance = 'CRITIQUE' | 'A_SURVEILLER' | 'SAINE';

export interface AiSummaryResponse {
  summary: string;
  success?: boolean;
  errorType?: string | null;
  focus?: AiAnalysisFocus;
  niveauVigilance?: AiNiveauVigilance | null;
  modelUsed?: string | null;
  createdAt?: string | null;
  historyId?: number | null;
}

export interface AnalyseAiHistoriqueResponse {
  id: number;
  summary: string;
  createdAt: string;
  generatedBy: string;
  focus?: AiAnalysisFocus;
  niveauVigilance?: AiNiveauVigilance | null;
}

@Injectable({
  providedIn: 'root'
})
export class AiManagerService {
  private http = inject(HttpClient);
  private readonly apiUrl = `${variables.apiUrl}/manager/ai`;

  getSummary(focus: AiAnalysisFocus = 'GLOBAL'): Observable<AiSummaryResponse> {
    const params = new HttpParams().set('focus', focus);
    return this.http.get<AiSummaryResponse>(`${this.apiUrl}/summary`, { params });
  }

  getHistory(): Observable<AnalyseAiHistoriqueResponse[]> {
    return this.http.get<AnalyseAiHistoriqueResponse[]>(`${this.apiUrl}/historique`);
  }
}
