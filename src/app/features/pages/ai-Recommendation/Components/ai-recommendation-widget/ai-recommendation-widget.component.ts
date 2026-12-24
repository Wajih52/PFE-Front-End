import { CommonModule } from '@angular/common';
import { Component, HostListener, Input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AiRecommendationService } from '../../services/ai-recommendation.service';
import { AiRecommendationRequest } from '../../models/ai-recommendation.models';

interface TextSegment {
  text: string;
  bold: boolean;
}

interface RecommendationBlock {
  isBullet: boolean;
  segments: TextSegment[];
}

@Component({
  selector: 'app-ai-recommendation-widget',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './ai-recommendation-widget.component.html',
  styleUrl: './ai-recommendation-widget.component.scss'
})
export class AiRecommendationWidgetComponent {
  isOpen = false;
  loading = false;
  recommendation = '';
  recommendationBlocks: RecommendationBlock[] = [];
  isError = false;

  form: AiRecommendationRequest = {
    eventType: '',
    guestCount: 0,
    budget: 'Moyen',
    locationType: 'Intérieur',
    startDate: '',
    endDate: '',
    notes: ''
  };

  @Input() startDate = '';
  @Input() endDate = '';
  @Input() datesValid = false;

  constructor(private aiRecommendationService: AiRecommendationService) {}

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isOpen) {
      this.close();
    }
  }

  open(): void {
    this.isOpen = true;
  }

  close(): void {
    this.isOpen = false;
  }

  canGenerate(): boolean {
    return (
      !this.loading &&
      this.datesValid &&
      !!this.form.eventType &&
      Number(this.form.guestCount) > 0
    );
  }

  generateRecommendation(): void {
    if (!this.canGenerate()) {
      return;
    }

    const request: AiRecommendationRequest = {
      ...this.form,
      guestCount: Number(this.form.guestCount),
      startDate: this.startDate,
      endDate: this.endDate
    };

    this.loading = true;
    this.isError = false;
    this.recommendation = '';
    this.recommendationBlocks = [];

    this.aiRecommendationService.generateEventPackRecommendation(request).subscribe({
      next: (response) => {
        this.recommendation = response.recommendation;
        this.recommendationBlocks = this.parseRecommendation(response.recommendation);
        this.loading = false;
      },
      error: () => {
        this.isError = true;
        this.recommendation = 'Impossible de générer une recommandation pour le moment.';
        this.loading = false;
      }
    });
  }

  private parseRecommendation(text: string): RecommendationBlock[] {
    if (!text) return [];
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

    return lines.map(line => {
      const bulletMatch = line.match(/^([-•]|\*(?!\*))\s+(.*)$/);
      const isBullet = !!bulletMatch;
      const cleanLine = bulletMatch ? bulletMatch[2] : line;

      const segments: TextSegment[] = cleanLine
        .split(/(\*\*[^*]+\*\*)/g)
        .filter(Boolean)
        .map(part => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return { text: part.slice(2, -2), bold: true };
          }
          return { text: part, bold: false };
        });

      return { isBullet, segments };
    });
  }
}
