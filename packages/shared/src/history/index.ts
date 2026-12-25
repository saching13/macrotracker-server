export interface HistoryDay {
  date: string;
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
}

export interface HistoryPlan {
  days: HistoryDay[];
  weights: { date: string; kg: number }[];
  skippedDays: number;
  skippedWeights: number;
  partial: string[];
  leftOut: number;
}
