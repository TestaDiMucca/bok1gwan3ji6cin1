export interface CityEvent {
  id: string;
  name: string;
  day: string;
  cancelled: boolean;
}

export interface CityAttendance {
  gameId: string;
  club: string;
  day: string;
  dated: boolean;
  admissions: number;
  capacity: number;
}

export interface CityCivicEconomy {
  audience: Record<string, number>;
  events: CityEvent[];
  attendance: CityAttendance[];
}

export interface CityEventManagement {
  events: CityEvent[];
  hasNext: boolean;
  receipts: { teamId: string; club: string; units: number }[];
}
