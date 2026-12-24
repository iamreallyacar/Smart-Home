export const AC_MIN_TEMP_C = 16;
export const AC_MAX_TEMP_C = 30;
export const DEFAULT_AMBIENT_TEMP_C = 28;

export type BlindState = 'open' | 'closed';

export interface HomeState {
  lightOn: boolean;
  acOn: boolean;
  acTargetTempC: number;
  blindState: BlindState;
  roomTempC: number;
  revision: number;
  updatedAt: string;
}

export interface PatchHomeStateRequest {
  lightOn?: boolean;
  acOn?: boolean;
  acTargetTempC?: number;
  blindState?: BlindState;
}
