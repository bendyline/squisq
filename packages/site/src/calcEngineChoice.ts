export type CalcEngineChoice = 'in-house' | 'ironcalc';

export const CALC_ENGINE_STORAGE_KEY = 'squisq-site:calcEngine';

export function loadCalcEngineChoice(): CalcEngineChoice {
  try {
    return localStorage.getItem(CALC_ENGINE_STORAGE_KEY) === 'ironcalc' ? 'ironcalc' : 'in-house';
  } catch {
    // Unavailable storage: the choice just doesn't persist.
    return 'in-house';
  }
}
