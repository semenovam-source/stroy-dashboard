export const statusColors = {
  Завершено: "#17b26a",
  "В работе": "#f79009",
  "Не начато": "#98a2b3",
};

const rubFormatter = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 0,
});
const numberFormatter = new Intl.NumberFormat("ru-RU");

export function formatCurrency(value) {
  return rubFormatter.format(Number(value || 0));
}

export function formatNumber(value) {
  return numberFormatter.format(Number(value || 0));
}

export function formatPercent(value) {
  return `${Math.round(Number(value || 0) * 100)}%`;
}

// короткий денежный формат: «93.4 млн ₽», «538 тыс ₽»
export function money(value) {
  const n = Number(value || 0);
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1)} млн ₽`;
  if (abs >= 1e3) return `${Math.round(n / 1e3)} тыс ₽`;
  return `${Math.round(n)} ₽`;
}

export function formatQty(value) {
  if (value === null || value === undefined || value === "") return "—";
  return numberFormatter.format(Number(value));
}
