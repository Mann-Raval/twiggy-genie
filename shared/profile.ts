import { z } from 'zod'

export const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
export const diets = ['veg', 'jain', 'eggetarian', 'nonveg'] as const
export const allergens = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const
export const profileSchema = z.object({
  city: z.enum(cities),
  diet: z.enum(diets),
  allergens: z.array(z.enum(allergens)).max(allergens.length).transform(values => [...new Set(values)]),
  budget: z.number().positive().max(100000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7),
})
export const addressProfileSchema = profileSchema.extend({
  address: z.string().trim().min(1).max(500),
  deliveryPoint: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().nullable().optional(),
})
