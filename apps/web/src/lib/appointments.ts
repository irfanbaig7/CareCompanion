export type Appointment = {
  id: string; doctor_id: string; doctor_name: string; patient_name: string;
  starts_at: string; status: string; version: number;
};

export function isUpcomingAppointment(item: Appointment, now: number) {
  return item.status === "confirmed" && Date.parse(item.starts_at) > now;
}
