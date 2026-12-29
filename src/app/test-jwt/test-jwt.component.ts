// src/app/test-jwt.component.ts

import { Component, OnDestroy, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { JwtHelperService, TokenInfo } from '../core/services/jwt-helper.service';
import { StorageService } from '../core/services/storage.service';

interface TokenParts {
  headerRaw: string;
  payloadRaw: string;
  signatureRaw: string;
}

interface IdCheckResult {
  status: 'present' | 'empty' | 'missing';
  claimKey: string | null;
  value: unknown;
  valueType: string | null;
  foundKeys: string[];
  emptyKeys: string[];
  matchesLocalUser: boolean | null;
}

interface ClaimRow {
  key: string;
  rawValue: unknown;
  displayValue: string;
  humanDate: Date | null;
  type: string;
  description: string;
  highlight: 'id' | 'standard' | 'custom';
}

interface DiagnosticResult {
  checkedAt: Date;
  formatValid: boolean;
  isExpired: boolean;
  isExpiredWithBuffer: boolean;
  isValid: boolean;
  hasId: boolean;
  idSummary: string;
  pseudoMatches: boolean | null;
}

@Component({
  selector: 'app-test-jwt',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="test-container">
      <div class="page-header">
        <div>
          <h2>Inspecteur &amp; Diagnostic JWT</h2>
          <p class="subtitle">
            Consultation complète du token (Header, Payload, Signature) et vérification de la présence de l'ID utilisateur
          </p>
        </div>
        <span class="source-badge" [class.manual]="sourceMode === 'manual'">
          {{ sourceMode === 'storage' ? 'Source : localStorage (auth_token)' : 'Source : Token saisi manuellement' }}
        </span>
      </div>

      <!-- Barre d'actions principale -->
      <div class="toolbar">
        <button class="btn btn-primary" (click)="refreshInfo()">Actualiser</button>
        <button class="btn btn-secondary" (click)="runDiagnostics()" [disabled]="!token">
          Lancer le diagnostic
        </button>
        <button class="btn btn-outline" (click)="toggleManualInput()">
          {{ showManualInput ? 'Fermer le mode manuel' : 'Tester un autre token' }}
        </button>
        <button
          *ngIf="sourceMode === 'manual'"
          class="btn btn-outline"
          (click)="useStoredToken()"
        >
          Revenir au token de session
        </button>
      </div>

      <!-- Zone d'analyse manuelle d'un JWT -->
      <div class="section manual-box" *ngIf="showManualInput">
        <h3>Analyser un token manuellement</h3>
        <textarea
          [(ngModel)]="customTokenInput"
          rows="3"
          placeholder="Collez un token JWT complet (header.payload.signature)..."
        ></textarea>
        <div class="inline-actions">
          <button class="btn btn-primary" (click)="analyzeCustomToken()">Analyser ce token</button>
          <button class="btn btn-outline" (click)="customTokenInput = ''">Vider</button>
        </div>
      </div>

      <!-- Aucun token -->
      <div class="section empty-state" *ngIf="!token">
        <h3>Aucun token trouvé</h3>
        <p>Connectez-vous d'abord pour inspecter le token JWT stocké dans <code>localStorage</code>, ou utilisez « Tester un autre token ».</p>
      </div>

      <!-- Erreur de format JWT -->
      <div class="section error-banner" *ngIf="token && decodeError">
        <h3>Format JWT invalide</h3>
        <p>{{ decodeError }}</p>
      </div>

      <!-- VERDICT PRIORITAIRE : PRÉSENCE DE L'ID DANS LE JWT -->
      <div
        class="section verdict-card"
        *ngIf="token && tokenInfo && idCheck"
        [ngClass]="{
          'verdict-ok': idCheck.status === 'present' && idCheck.matchesLocalUser !== false,
          'verdict-warn': idCheck.status === 'empty' || idCheck.matchesLocalUser === false,
          'verdict-missing': idCheck.status === 'missing'
        }"
      >
        <div class="verdict-header">
          <span class="badge" [ngClass]="'badge-' + idCheck.status">
            {{
              idCheck.status === 'present'
                ? 'ID PRÉSENT DANS LE JWT'
                : idCheck.status === 'empty'
                  ? 'CLÉ ID PRÉSENTE MAIS NULL / VIDE'
                  : 'ID ABSENT DU JWT'
            }}
          </span>
          <span class="verdict-meta" *ngIf="idCheck.claimKey">
            Claim détecté : <code>{{ idCheck.claimKey }}</code>
          </span>
        </div>

        <ng-container *ngIf="idCheck.status === 'present'">
          <div class="id-grid">
            <div class="id-box">
              <span class="label">Claim trouvé</span>
              <strong><code>{{ idCheck.claimKey }}</code></strong>
            </div>
            <div class="id-box">
              <span class="label">Valeur extraite</span>
              <strong class="big-value">{{ idCheck.value }}</strong>
            </div>
            <div class="id-box">
              <span class="label">Type JSON</span>
              <strong><code>{{ idCheck.valueType }}</code></strong>
            </div>
            <div class="id-box" *ngIf="sourceMode === 'storage' && user">
              <span class="label">Comparaison avec localStorage</span>
              <strong [class.text-ok]="idCheck.matchesLocalUser === true" [class.text-err]="idCheck.matchesLocalUser === false">
                {{
                  idCheck.matchesLocalUser === true
                    ? 'Correspond (idUtilisateur = ' + user.idUtilisateur + ')'
                    : idCheck.matchesLocalUser === false
                      ? 'Différent (local = ' + (user.idUtilisateur ?? 'absent') + ')'
                      : 'ID local non disponible'
                }}
              </strong>
            </div>
          </div>
          <p class="small-note" *ngIf="idCheck.foundKeys.length > 1">
            Plusieurs clés d'identifiant ont été détectées : <code>{{ idCheck.foundKeys.join(', ') }}</code>.
          </p>
        </ng-container>

        <ng-container *ngIf="idCheck.status === 'empty'">
          <p class="verdict-text">
            La clé <code>{{ idCheck.emptyKeys.join(', ') }}</code> est présente dans le payload, mais sa valeur est <code>null</code> ou vide.
            Vérifiez la valeur passée lors de la génération du token côté Spring Boot (<code>generateToken(username, userId)</code>).
          </p>
        </ng-container>

        <ng-container *ngIf="idCheck.status === 'missing'">
          <p class="verdict-text">
            Aucune des clés attendues (<code>{{ idClaimCandidates.join(', ') }}</code>) n'existe dans ce JWT.
            Ce token ne contient pas d'identifiant utilisateur.
          </p>
          <p class="small-note">
            Vérifiez que votre backend génère le claim <code>userId</code> dans <code>JwtUtil.generateToken(...)</code>,
            redémarrez Spring Boot si nécessaire, puis <strong>déconnectez-vous et reconnectez-vous</strong> pour obtenir un nouveau token.
          </p>
        </ng-container>
      </div>

      <!-- Résultat du diagnostic inline -->
      <div class="section diagnostic-card" *ngIf="diagnosticResult">
        <div class="section-header">
          <h3>Rapport de diagnostic ({{ diagnosticResult.checkedAt | date:'HH:mm:ss' }})</h3>
          <button class="btn-link" (click)="diagnosticResult = null">Masquer</button>
        </div>
        <div class="diag-grid">
          <div class="diag-item" [class.ok]="diagnosticResult.formatValid" [class.err]="!diagnosticResult.formatValid">
            <span>Format JWT</span>
            <strong>{{ diagnosticResult.formatValid ? 'VALIDE (3 parties)' : 'INVALIDE' }}</strong>
          </div>
          <div class="diag-item" [class.ok]="!diagnosticResult.isExpiredWithBuffer" [class.err]="diagnosticResult.isExpiredWithBuffer">
            <span>Expiration (marge 30s)</span>
            <strong>
              {{ diagnosticResult.isExpiredWithBuffer ? 'EXPIRÉ' : 'ACTIF' }}
              <small *ngIf="!diagnosticResult.isExpired && diagnosticResult.isExpiredWithBuffer">
                (brut non expiré)
              </small>
            </strong>
          </div>
          <div class="diag-item" [class.ok]="diagnosticResult.isValid" [class.err]="!diagnosticResult.isValid">
            <span>JwtHelper.isTokenValid()</span>
            <strong>{{ diagnosticResult.isValid ? 'OUI' : 'NON' }}</strong>
          </div>
          <div class="diag-item" [class.ok]="diagnosticResult.hasId" [class.err]="!diagnosticResult.hasId">
            <span>ID dans le token</span>
            <strong>{{ diagnosticResult.idSummary }}</strong>
          </div>
        </div>
        <p class="small-note">Les détails complets ont également été affichés dans la console du navigateur.</p>
      </div>

      <!-- Vue structurée du token brut -->
      <div class="section" *ngIf="token">
        <div class="section-header">
          <h3>Token JWT ({{ token.length }} caractères)</h3>
          <div class="inline-actions">
            <button class="btn btn-sm btn-outline" (click)="copyText(token, 'token')">
              {{ copiedTarget === 'token' ? 'Copié !' : 'Copier le token' }}
            </button>
            <button class="btn btn-sm btn-outline" (click)="toggleFullToken()">
              {{ showFullToken ? 'Masquer complet' : 'Afficher complet' }}
            </button>
          </div>
        </div>

        <p class="token-preview" *ngIf="!showFullToken">{{ tokenPreview }}</p>

        <div *ngIf="showFullToken && tokenParts" class="token-full-segmented">
          <span class="seg-header" title="Header">{{ tokenParts.headerRaw }}</span>.<span
            class="seg-payload"
            title="Payload"
          >{{ tokenParts.payloadRaw }}</span>.<span
            class="seg-signature"
            title="Signature"
          >{{ tokenParts.signatureRaw }}</span>
        </div>

        <p *ngIf="showFullToken && !tokenParts" class="token-full">{{ token }}</p>

        <div class="legend" *ngIf="showFullToken && tokenParts">
          <span><i class="dot dot-header"></i> Header ({{ tokenParts.headerRaw.length }} car.)</span>
          <span><i class="dot dot-payload"></i> Payload ({{ tokenParts.payloadRaw.length }} car.)</span>
          <span><i class="dot dot-signature"></i> Signature ({{ tokenParts.signatureRaw.length }} car.)</span>
        </div>
      </div>

      <!-- Informations générales et expiration -->
      <div class="section" *ngIf="tokenInfo">
        <h3>Résumé &amp; Validité temporelle</h3>
        <table class="info-table">
          <tr>
            <td><strong>Algorithme / Type :</strong></td>
            <td>
              <code>{{ tokenHeader?.['alg'] || 'N/A' }}</code>
              <span *ngIf="tokenHeader && tokenHeader['typ']"> / <code>{{ tokenHeader['typ'] }}</code></span>
            </td>
          </tr>
          <tr>
            <td><strong>Identifiant sujet (sub) :</strong></td>
            <td>
              <code>{{ tokenInfo.raw?.sub ?? 'Absent' }}</code>
              <span
                *ngIf="sourceMode === 'storage' && user?.pseudo && tokenInfo.raw?.sub"
                class="pill-inline"
                [class.pill-ok]="pseudoMatches"
                [class.pill-warn]="!pseudoMatches"
              >
                {{ pseudoMatches ? '= pseudo local' : '≠ pseudo local (' + user.pseudo + ')' }}
              </span>
            </td>
          </tr>
          <tr>
            <td><strong>ID utilisateur (token) :</strong></td>
            <td>
              <ng-container *ngIf="idCheck?.status === 'present'; else noIdText">
                <strong><code>{{ idCheck?.value }}</code></strong>
                <span class="muted"> (claim <code>{{ idCheck?.claimKey }}</code>, {{ idCheck?.valueType }})</span>
              </ng-container>
              <ng-template #noIdText>
                <span class="text-err">
                  {{ idCheck?.status === 'empty' ? 'Présent mais null / vide' : 'Absent du payload' }}
                </span>
              </ng-template>
            </td>
          </tr>
          <tr>
            <td><strong>Nombre de claims :</strong></td>
            <td>{{ claimsList.length }}</td>
          </tr>
          <tr>
            <td><strong>Créé le (iat) :</strong></td>
            <td>
              {{ tokenInfo.issuedAt ? (tokenInfo.issuedAt | date:'dd/MM/yyyy HH:mm:ss') : 'Absent' }}
              <span class="muted" *ngIf="tokenInfo.raw?.iat"> (timestamp: {{ tokenInfo.raw.iat }})</span>
            </td>
          </tr>
          <tr>
            <td><strong>Expire le (exp) :</strong></td>
            <td>
              {{ tokenInfo.expiresAt ? (tokenInfo.expiresAt | date:'dd/MM/yyyy HH:mm:ss') : 'Absent' }}
              <span class="muted" *ngIf="tokenInfo.raw?.exp"> (timestamp: {{ tokenInfo.raw.exp }})</span>
            </td>
          </tr>
          <tr>
            <td><strong>Statut :</strong></td>
            <td>
              <span class="pill-inline" [class.pill-ok]="!isExpiredWithBuffer" [class.pill-err]="isExpiredWithBuffer">
                {{ isExpiredWithBuffer ? 'EXPIRÉ' : 'VALIDE (non expiré)' }}
              </span>
              <span class="small-inline-note" *ngIf="!isExpiredRaw && isExpiredWithBuffer">
                Dans la marge de sécurité de 30 s avant expiration réelle
              </span>
            </td>
          </tr>
          <tr *ngIf="tokenInfo.expiresAt && !isExpiredRaw">
            <td><strong>Temps restant :</strong></td>
            <td><strong>{{ formatTimeRemaining(liveTimeRemaining) }}</strong></td>
          </tr>
        </table>
      </div>

      <!-- Tableau détaillé de tous les claims du payload -->
      <div class="section" *ngIf="claimsList.length > 0">
        <h3>Détail de tous les claims du Payload</h3>
        <div class="table-wrapper">
          <table class="claims-table">
            <thead>
              <tr>
                <th>Clé</th>
                <th>Valeur</th>
                <th>Type</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let claim of claimsList" [ngClass]="'row-' + claim.highlight">
                <td><code>{{ claim.key }}</code></td>
                <td class="break-word">
                  <strong>{{ claim.displayValue }}</strong>
                  <div class="muted" *ngIf="claim.humanDate">
                    {{ claim.humanDate | date:'dd/MM/yyyy HH:mm:ss' }}
                  </div>
                </td>
                <td><span class="type-chip">{{ claim.type }}</span></td>
                <td class="muted">{{ claim.description }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- JSON complet : Header & Payload -->
      <div class="json-grid" *ngIf="tokenInfo">
        <div class="section">
          <div class="section-header">
            <h3>Header JWT (JSON)</h3>
            <button
              class="btn btn-sm btn-outline"
              *ngIf="tokenHeader"
              (click)="copyText(formatJson(tokenHeader), 'header')"
            >
              {{ copiedTarget === 'header' ? 'Copié !' : 'Copier' }}
            </button>
          </div>
          <pre *ngIf="tokenHeader">{{ tokenHeader | json }}</pre>
          <p *ngIf="!tokenHeader" class="muted">Header non décodable.</p>
        </div>

        <div class="section">
          <div class="section-header">
            <h3>Payload JWT complet (JSON)</h3>
            <button class="btn btn-sm btn-outline" (click)="copyText(formatJson(tokenInfo.raw), 'payload')">
              {{ copiedTarget === 'payload' ? 'Copié !' : 'Copier' }}
            </button>
          </div>
          <pre>{{ tokenInfo.raw | json }}</pre>
        </div>
      </div>

      <!-- Informations Utilisateur (localStorage) -->
      <div class="section">
        <h3>Informations Utilisateur (localStorage : <code>current_user</code>)</h3>
        <div *ngIf="user">
          <table class="info-table">
            <tr>
              <td><strong>ID Utilisateur :</strong></td>
              <td><code>{{ user.idUtilisateur ?? 'Absent' }}</code></td>
            </tr>
            <tr>
              <td><strong>Code :</strong></td>
              <td>{{ user.codeUtilisateur || 'N/A' }}</td>
            </tr>
            <tr>
              <td><strong>Pseudo :</strong></td>
              <td><code>{{ user.pseudo || 'N/A' }}</code></td>
            </tr>
            <tr>
              <td><strong>Nom complet :</strong></td>
              <td>{{ user.nom }} {{ user.prenom }}</td>
            </tr>
            <tr>
              <td><strong>Email :</strong></td>
              <td>{{ user.email }}</td>
            </tr>
            <tr>
              <td><strong>État du compte :</strong></td>
              <td>{{ user.etatCompte || 'N/A' }}</td>
            </tr>
            <tr>
              <td><strong>Rôles :</strong></td>
              <td>{{ user.roles?.length ? user.roles.join(', ') : 'Aucun' }}</td>
            </tr>
          </table>
          <p class="info-box">
            Les informations ci-dessus proviennent de <code>/utilisateurs/me</code> (stockées dans <code>localStorage</code>), et non du JWT.
          </p>
        </div>
        <p *ngIf="!user" class="muted">Aucun utilisateur enregistré dans <code>localStorage</code>.</p>
      </div>
    </div>
  `,
  styles: [`
    .test-container {
      max-width: 980px;
      margin: 32px auto;
      padding: 20px;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
      color: #1f2937;
    }

    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      flex-wrap: wrap;
      border-bottom: 2px solid #2e7d32;
      padding-bottom: 14px;
      margin-bottom: 20px;
    }

    h2 {
      margin: 0;
      color: #1b5e20;
      font-size: 24px;
    }

    .subtitle {
      margin: 6px 0 0;
      font-size: 13px;
      color: #4b5563;
    }

    .source-badge {
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 999px;
      background: #e8f5e9;
      color: #1b5e20;
      border: 1px solid #a5d6a7;
    }

    .source-badge.manual {
      background: #fff3e0;
      color: #e65100;
      border-color: #ffcc80;
    }

    .toolbar, .inline-actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      align-items: center;
    }

    .toolbar {
      margin-bottom: 16px;
    }

    .section {
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 10px;
      padding: 18px 20px;
      margin: 16px 0;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
    }

    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }

    h3 {
      margin: 0 0 12px;
      font-size: 16px;
      color: #374151;
    }

    .section-header h3 {
      margin-bottom: 0;
    }

    code {
      background: #f3f4f6;
      padding: 2px 6px;
      border-radius: 4px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.9em;
    }

    /* Carte verdict ID */
    .verdict-card {
      border-width: 2px;
    }

    .verdict-ok {
      border-color: #2e7d32;
      background: #f1f8e9;
    }

    .verdict-warn {
      border-color: #ed6c02;
      background: #fff8e1;
    }

    .verdict-missing {
      border-color: #c62828;
      background: #ffebee;
    }

    .verdict-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }

    .badge {
      display: inline-block;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: #fff;
    }

    .badge-present { background: #2e7d32; }
    .badge-empty { background: #ed6c02; }
    .badge-missing { background: #c62828; }

    .verdict-meta {
      font-size: 13px;
      color: #374151;
    }

    .verdict-text {
      margin: 0 0 8px;
      font-size: 14px;
      line-height: 1.5;
    }

    .id-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
    }

    .id-box {
      background: #ffffff;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .id-box .label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #6b7280;
    }

    .big-value {
      font-size: 20px;
      color: #1b5e20;
    }

    /* Diagnostic inline */
    .diag-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 10px;
    }

    .diag-item {
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid #d1d5db;
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 13px;
    }

    .diag-item.ok {
      background: #e8f5e9;
      border-color: #a5d6a7;
      color: #1b5e20;
    }

    .diag-item.err {
      background: #ffebee;
      border-color: #ef9a9a;
      color: #b71c1c;
    }

    /* Mode manuel */
    .manual-box textarea {
      width: 100%;
      box-sizing: border-box;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      padding: 10px;
      border: 1px solid #d1d5db;
      border-radius: 6px;
      margin-bottom: 10px;
      resize: vertical;
    }

    /* Token */
    .token-preview, .token-full, .token-full-segmented {
      background: #f9fafb;
      padding: 12px;
      border: 1px solid #d1d5db;
      border-radius: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      word-break: break-all;
      line-height: 1.5;
      margin: 0;
    }

    .token-full, .token-full-segmented {
      max-height: 220px;
      overflow-y: auto;
    }

    .seg-header { color: #c62828; font-weight: 600; }
    .seg-payload { color: #6a1b9a; font-weight: 600; }
    .seg-signature { color: #0277bd; font-weight: 600; }

    .legend {
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
      margin-top: 8px;
      font-size: 12px;
      color: #4b5563;
    }

    .dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      margin-right: 4px;
    }

    .dot-header { background: #c62828; }
    .dot-payload { background: #6a1b9a; }
    .dot-signature { background: #0277bd; }

    /* Tableaux */
    .table-wrapper {
      overflow-x: auto;
    }

    .info-table, .claims-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }

    .info-table tr, .claims-table tr {
      border-bottom: 1px solid #e5e7eb;
    }

    .info-table td, .claims-table td, .claims-table th {
      padding: 10px 8px;
      text-align: left;
      vertical-align: top;
    }

    .info-table td:first-child {
      width: 230px;
      color: #374151;
    }

    .claims-table th {
      background: #f9fafb;
      font-size: 12px;
      text-transform: uppercase;
      color: #6b7280;
    }

    .row-id {
      background: #f1f8e9;
    }

    .row-standard {
      background: #fafcff;
    }

    .type-chip {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      background: #e5e7eb;
      color: #374151;
    }

    .break-word {
      word-break: break-word;
    }

    /* Pills & messages */
    .pill-inline {
      display: inline-block;
      margin-left: 8px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
    }

    .pill-ok { background: #e8f5e9; color: #1b5e20; }
    .pill-warn { background: #fff3e0; color: #e65100; }
    .pill-err { background: #ffebee; color: #c62828; }

    .text-ok { color: #1b5e20; }
    .text-err { color: #c62828; font-weight: 600; }
    .muted { color: #6b7280; font-size: 12px; }

    .small-note {
      margin: 10px 0 0;
      font-size: 12px;
      color: #4b5563;
      line-height: 1.4;
    }

    .small-inline-note {
      margin-left: 8px;
      font-size: 12px;
      color: #b45309;
    }

    .info-box {
      background: #e3f2fd;
      padding: 10px 12px;
      border-left: 4px solid #1976d2;
      border-radius: 4px;
      margin: 12px 0 0;
      font-size: 13px;
    }

    .error-banner {
      border-color: #c62828;
      background: #ffebee;
      color: #b71c1c;
    }

    .empty-state {
      text-align: center;
      color: #4b5563;
      padding: 32px 20px;
    }

    /* Grille JSON */
    .json-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 16px;
    }

    .json-grid .section {
      margin: 0;
    }

    pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 14px;
      border-radius: 6px;
      overflow-x: auto;
      font-size: 12px;
      line-height: 1.5;
      margin: 0;
    }

    /* Boutons */
    .btn {
      padding: 9px 16px;
      border-radius: 6px;
      border: 1px solid transparent;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease, opacity 0.15s ease;
    }

    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .btn-sm {
      padding: 5px 10px;
      font-size: 12px;
    }

    .btn-primary {
      background: #2e7d32;
      color: #fff;
    }

    .btn-primary:hover:not(:disabled) {
      background: #1b5e20;
    }

    .btn-secondary {
      background: #1976d2;
      color: #fff;
    }

    .btn-secondary:hover:not(:disabled) {
      background: #1565c0;
    }

    .btn-outline {
      background: #fff;
      border-color: #d1d5db;
      color: #374151;
    }

    .btn-outline:hover:not(:disabled) {
      background: #f3f4f6;
    }

    .btn-link {
      background: none;
      border: none;
      color: #1976d2;
      cursor: pointer;
      font-size: 12px;
      text-decoration: underline;
      padding: 0;
    }
  `]
})
export class TestJwtComponent implements OnInit, OnDestroy {
  private jwtHelper = inject(JwtHelperService);
  private storage = inject(StorageService);
  private platformId = inject(PLATFORM_ID);
  private isBrowser = isPlatformBrowser(this.platformId);

  readonly idClaimCandidates = ['userId', 'idUtilisateur', 'id', 'user_id', 'uid'];

  token: string | null = null;
  tokenParts: TokenParts | null = null;
  tokenHeader: Record<string, any> | null = null;
  tokenInfo: TokenInfo | null = null;
  claimsList: ClaimRow[] = [];
  idCheck: IdCheckResult | null = null;
  user: any = null;

  tokenPreview = '';
  decodeError: string | null = null;
  showFullToken = false;
  showManualInput = false;
  customTokenInput = '';
  sourceMode: 'storage' | 'manual' = 'storage';

  pseudoMatches: boolean | null = null;
  isExpiredRaw = true;
  isExpiredWithBuffer = true;
  liveTimeRemaining = 0;

  diagnosticResult: DiagnosticResult | null = null;
  copiedTarget: 'token' | 'payload' | 'header' | null = null;

  private timerId: ReturnType<typeof setInterval> | null = null;
  private copyTimeoutId: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.refreshInfo();
    if (this.isBrowser) {
      this.timerId = setInterval(() => this.updateExpirationClock(), 1000);
    }
  }

  ngOnDestroy(): void {
    if (this.timerId) {
      clearInterval(this.timerId);
    }
    if (this.copyTimeoutId) {
      clearTimeout(this.copyTimeoutId);
    }
  }

  refreshInfo(): void {
    this.user = this.storage.getUser();
    const rawToken =
      this.sourceMode === 'manual'
        ? this.customTokenInput.trim() || null
        : this.storage.getRawToken();

    this.analyzeToken(rawToken);
  }

  toggleManualInput(): void {
    this.showManualInput = !this.showManualInput;
  }

  analyzeCustomToken(): void {
    const trimmed = this.customTokenInput.trim();
    if (!trimmed) {
      this.resetParsedState();
      this.token = null;
      return;
    }
    this.sourceMode = 'manual';
    this.user = this.storage.getUser();
    this.analyzeToken(trimmed);
  }

  useStoredToken(): void {
    this.sourceMode = 'storage';
    this.refreshInfo();
  }

  toggleFullToken(): void {
    this.showFullToken = !this.showFullToken;
  }

  formatJson(obj: unknown): string {
    return JSON.stringify(obj, null, 2);
  }

  copyText(text: string, target: 'token' | 'payload' | 'header'): void {
    if (!this.isBrowser || !text) return;
    navigator.clipboard?.writeText(text).then(() => {
      this.copiedTarget = target;
      if (this.copyTimeoutId) clearTimeout(this.copyTimeoutId);
      this.copyTimeoutId = setTimeout(() => {
        this.copiedTarget = null;
      }, 2000);
    }).catch(err => {
      console.error('Impossible de copier dans le presse-papiers :', err);
    });
  }

  runDiagnostics(): void {
    if (!this.token) return;

    const isExpiredWithBuffer = this.jwtHelper.isTokenExpired(this.token);
    const isValid = this.jwtHelper.isTokenValid(this.token);
    const formatValid = this.tokenParts !== null && this.tokenInfo !== null;
    const isExpiredRaw = this.tokenInfo?.expiresAt
      ? this.tokenInfo.expiresAt.getTime() <= Date.now()
      : true;

    let idSummary = 'ABSENT';
    if (this.idCheck?.status === 'present') {
      idSummary = `PRÉSENT (${this.idCheck.claimKey} = ${this.idCheck.value})`;
    } else if (this.idCheck?.status === 'empty') {
      idSummary = `NULL / VIDE (${this.idCheck.emptyKeys.join(', ')})`;
    }

    this.diagnosticResult = {
      checkedAt: new Date(),
      formatValid,
      isExpired: isExpiredRaw,
      isExpiredWithBuffer,
      isValid,
      hasId: this.idCheck?.status === 'present',
      idSummary,
      pseudoMatches: this.pseudoMatches
    };

    console.log('=== DIAGNOSTIC JWT ===');
    console.log('Source:', this.sourceMode);
    console.log('Token:', this.token);
    console.log('Header:', this.tokenHeader);
    console.log('Token Info:', this.tokenInfo);
    console.log('Vérification ID:', this.idCheck);
    console.log('Expiré (brut):', isExpiredRaw);
    console.log('Expiré (marge 30s JwtHelper):', isExpiredWithBuffer);
    console.log('Valide (JwtHelper):', isValid);
  }

  formatTimeRemaining(ms: number): string {
    if (ms <= 0) return '0 seconde';

    const totalSeconds = Math.floor(ms / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts: string[] = [];
    if (days > 0) parts.push(`${days} j`);
    if (hours > 0) parts.push(`${hours} h`);
    if (minutes > 0) parts.push(`${minutes} min`);
    parts.push(`${seconds} s`);
    return parts.join(' ');
  }

  private resetParsedState(): void {
    this.tokenParts = null;
    this.tokenHeader = null;
    this.tokenInfo = null;
    this.claimsList = [];
    this.idCheck = null;
    this.tokenPreview = '';
    this.decodeError = null;
    this.pseudoMatches = null;
    this.diagnosticResult = null;
    this.isExpiredRaw = true;
    this.isExpiredWithBuffer = true;
    this.liveTimeRemaining = 0;
  }

  private analyzeToken(rawToken: string | null): void {
    this.resetParsedState();
    this.token = rawToken;

    if (!rawToken) return;

    this.tokenPreview =
      rawToken.length > 68
        ? `${rawToken.substring(0, 32)}...${rawToken.substring(rawToken.length - 32)}`
        : rawToken;

    const segments = rawToken.split('.');
    if (segments.length !== 3) {
      this.decodeError = `Un token JWT doit comporter 3 parties séparées par des points (header.payload.signature). Parties trouvées : ${segments.length}.`;
      return;
    }

    this.tokenParts = {
      headerRaw: segments[0],
      payloadRaw: segments[1],
      signatureRaw: segments[2]
    };

    try {
      this.tokenHeader = JSON.parse(this.decodeBase64Url(segments[0]));
    } catch {
      this.tokenHeader = null;
    }

    this.tokenInfo = this.jwtHelper.getTokenInfo(rawToken);
    if (!this.tokenInfo || !this.tokenInfo.raw) {
      this.decodeError = 'Impossible de décoder le payload JSON du token.';
      return;
    }

    this.idCheck = this.evaluateIdClaim(this.tokenInfo.raw, this.user);
    this.claimsList = this.buildClaimsList(this.tokenInfo.raw);

    if (this.sourceMode === 'storage' && this.user?.pseudo && this.tokenInfo.raw?.sub) {
      this.pseudoMatches = String(this.tokenInfo.raw.sub) === String(this.user.pseudo);
    }

    this.updateExpirationClock();
  }

  private updateExpirationClock(): void {
    if (!this.token || !this.tokenInfo) return;

    if (!this.tokenInfo.expiresAt) {
      this.isExpiredRaw = true;
      this.isExpiredWithBuffer = true;
      this.liveTimeRemaining = 0;
      return;
    }

    const diff = this.tokenInfo.expiresAt.getTime() - Date.now();
    this.liveTimeRemaining = Math.max(0, diff);
    this.isExpiredRaw = diff <= 0;
    this.isExpiredWithBuffer = diff < 30000;
  }

  private evaluateIdClaim(payload: Record<string, any>, user: any): IdCheckResult {
    const foundKeys: string[] = [];
    const emptyKeys: string[] = [];

    for (const key of this.idClaimCandidates) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) {
        const val = payload[key];
        if (val !== undefined && val !== null && val !== '') {
          foundKeys.push(key);
        } else {
          emptyKeys.push(key);
        }
      }
    }

    const localId = user?.idUtilisateur ?? user?.id ?? null;

    if (foundKeys.length > 0) {
      const claimKey = foundKeys[0];
      const value = payload[claimKey];
      return {
        status: 'present',
        claimKey,
        value,
        valueType: typeof value,
        foundKeys,
        emptyKeys,
        matchesLocalUser: localId !== null ? String(value) === String(localId) : null
      };
    }

    if (emptyKeys.length > 0) {
      return {
        status: 'empty',
        claimKey: emptyKeys[0],
        value: payload[emptyKeys[0]],
        valueType: payload[emptyKeys[0]] === null ? 'null' : typeof payload[emptyKeys[0]],
        foundKeys,
        emptyKeys,
        matchesLocalUser: null
      };
    }

    return {
      status: 'missing',
      claimKey: null,
      value: null,
      valueType: null,
      foundKeys,
      emptyKeys,
      matchesLocalUser: null
    };
  }

  private buildClaimsList(payload: Record<string, any>): ClaimRow[] {
    const descriptions: Record<string, string> = {
      sub: 'Subject — identifiant / pseudo de connexion',
      userId: 'ID utilisateur (claim attendu)',
      idUtilisateur: 'ID utilisateur',
      id: 'Identifiant utilisateur',
      user_id: 'Identifiant utilisateur',
      uid: 'Identifiant utilisateur',
      iat: 'Issued At — date de création du token',
      exp: 'Expiration — date de fin de validité',
      nbf: 'Not Before — début de validité',
      iss: 'Issuer — émetteur du token',
      aud: 'Audience — destinataire du token',
      jti: 'JWT ID — identifiant unique du token',
      roles: 'Rôles inclus dans le token',
      authorities: 'Autorités Spring Security'
    };

    const dateKeys = new Set(['iat', 'exp', 'nbf']);
    const standardKeys = new Set(['sub', 'iat', 'exp', 'nbf', 'iss', 'aud', 'jti']);

    return Object.entries(payload).map(([key, rawValue]) => {
      const type = rawValue === null ? 'null' : Array.isArray(rawValue) ? 'array' : typeof rawValue;
      const isDate = dateKeys.has(key) && typeof rawValue === 'number';
      const displayValue =
        rawValue === null
          ? 'null'
          : typeof rawValue === 'object'
            ? JSON.stringify(rawValue)
            : String(rawValue);

      let highlight: 'id' | 'standard' | 'custom' = 'custom';
      if (this.idClaimCandidates.includes(key)) highlight = 'id';
      else if (standardKeys.has(key)) highlight = 'standard';

      return {
        key,
        rawValue,
        displayValue,
        humanDate: isDate ? new Date(rawValue * 1000) : null,
        type,
        description: descriptions[key] ?? 'Claim personnalisé',
        highlight
      };
    });
  }

  private decodeBase64Url(segment: string): string {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
}
