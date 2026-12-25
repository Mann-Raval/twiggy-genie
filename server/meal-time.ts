const indiaHour = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Kolkata',
})

const mealPeriods = [
  { until: 6, label: 'late-night', dishes: /\b(?:khichdi|sandwich|rice|soup|roll)\b/i },
  { until: 11, label: 'breakfast', dishes: /\b(?:idli|dosa|upma|poha|paratha|uttapam)\b/i },
  { until: 16, label: 'lunch', dishes: /\b(?:thali|biryani|pulao|rice|khichdi|dal)\b/i },
  { until: 19, label: 'evening snack', dishes: /\b(?:chaat|vada|samosa|sandwich|momos|roll)\b/i },
  { until: 23, label: 'dinner', dishes: /\b(?:thali|biryani|paneer|curry|khichdi|dal|noodles)\b/i },
]

export function mealTime(now: Date) {
  const hour = Number(indiaHour.format(now))
  return mealPeriods.find(period => hour < period.until) ?? mealPeriods[0]
}
