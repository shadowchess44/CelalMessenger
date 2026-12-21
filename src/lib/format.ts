import { format, isToday, isYesterday, differenceInCalendarDays } from "date-fns";
import { tr } from "date-fns/locale";

export function timeLabel(iso: string): string {
  return format(new Date(iso), "HH:mm");
}

export function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (isToday(date)) return "Bugün";
  if (isYesterday(date)) return "Dün";
  if (differenceInCalendarDays(new Date(), date) < 7) {
    return format(date, "EEEE", { locale: tr });
  }
  return format(date, "d MMMM yyyy", { locale: tr });
}

export function listTimeLabel(iso: string): string {
  const date = new Date(iso);
  if (isToday(date)) return format(date, "HH:mm");
  if (isYesterday(date)) return "Dün";
  const days = differenceInCalendarDays(new Date(), date);
  if (days < 7) return format(date, "EEE", { locale: tr });
  return format(date, "dd.MM.yy");
}

export function fullDateLabel(iso: string): string {
  return format(new Date(iso), "d MMMM yyyy HH:mm", { locale: tr });
}
