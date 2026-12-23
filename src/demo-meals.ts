export const demoMeals = [
  {
    label: 'Spicy meal', prompt: 'Order something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.',
    id: 'D2114', name: 'Mysore Masala Dosa', variant: 'Regular', restaurant: 'Sweet Corner 85',
    price: 272, budget: 300, eta: 20, spice: 4, allergens: [],
  },
  {
    label: 'Dal Makhani', prompt: 'Add Dal Makhani under ₹300',
    id: 'D1213', name: 'Dal Makhani', variant: 'Combo', restaurant: 'Chaat House 49',
    price: 184, budget: 300, eta: 36, spice: 0, allergens: ['dairy'],
  },
  {
    label: 'Gulab Jamun', prompt: 'Add Gulab Jamun under ₹200',
    id: 'D0169', name: 'Gulab Jamun', variant: 'Regular', restaurant: 'Dosa Junction 7',
    price: 148, budget: 200, eta: 25, spice: 1, allergens: ['dairy', 'gluten'],
  },
] as const

export const samplePrompt = demoMeals[0].prompt
export type DemoMeal = typeof demoMeals[number]
