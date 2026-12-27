import { z } from 'zod'

export const signupPasswordMinLength = 8
export const passwordMaxLength = 128

export const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
export const diets = ['veg', 'jain', 'eggetarian', 'nonveg'] as const
const addressCitySuffix = new RegExp(`\\b(${cities.join('|')}|Bangalore)(?:[ ,]+\\d{6})?(?:[ ,]+India)?[ ,]*$`, 'i')

export function addressCityMismatch(address: string | null, city: string) {
  const label = address?.match(addressCitySuffix)?.[1].toLowerCase()
  if (!label) return null
  const addressCity = cities.find(name => name.toLowerCase() === label) ?? 'Bengaluru'
  return addressCity === city ? null : `Your address ends in ${addressCity}, but your delivery city is ${city}. Update the address or city in Profile.`
}
export const allergens = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const
const allergenAliases = {
  peanuts: 'peanut', 'tree nuts': 'tree_nut', 'tree nut': 'tree_nut', tree_nuts: 'tree_nut',
  eggs: 'egg', milk: 'dairy', soya: 'soy',
} as const
export const allergenSchema = z.string().trim().toLowerCase().pipe(
  z.enum([...allergens, ...Object.keys(allergenAliases)]),
).transform(value => allergenAliases[value as keyof typeof allergenAliases] ?? value)
export const profileSchema = z.object({
  city: z.enum(cities),
  diet: z.enum(diets),
  allergens: z.array(allergenSchema).max(20).transform(values => [...new Set(values)]),
  budget: z.number().positive().max(100000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7),
})
export const addressProfileSchema = profileSchema.extend({
  address: z.string().trim().min(1).max(500),
  deliveryPoint: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().nullable().optional(),
})
