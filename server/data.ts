import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { count, sql } from 'drizzle-orm'
import { z } from 'zod'
import { allergens, cities } from '../shared/profile'
import { openDatabase, type Database } from './db'
import { restaurants, dishes } from './schema'

const restaurant = z.object({
  id: z.string().regex(/^R\d{3}$/), name: z.string().min(1), city: z.enum(cities),
  cuisine: z.string().min(1), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5), open_hours: z.string(), is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
})
const dish = z.object({
  id: z.string().regex(/^D\d{4}$/), restaurant_id: restaurant.shape.id, name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']), jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5), allergens: z.array(z.enum(allergens)),
  price: z.number().int().positive(), prep_minutes: z.number().int().positive(), rating: restaurant.shape.rating,
}).refine(row => !row.jain_friendly || row.veg_type === 'veg')

export async function seed(db: Database, directory = process.env.DATASET_DIR || 'dataset/twiggy_genie_v1') {
  const [r, d] = await Promise.all(['restaurants', 'dishes'].map(async name =>
    JSON.parse(await readFile(join(directory, name + '.json'), 'utf8'))))
  const venues = restaurant.array().length(120).parse(r)
  const meals = dish.array().length(3000).parse(d)
  const counts = new Map(venues.map(row => [row.id, 0]))
  for (const meal of meals) counts.set(meal.restaurant_id, (counts.get(meal.restaurant_id) ?? 0) + 1)
  if (counts.size !== 120 || new Set(venues.map(row => row.id)).size !== 120 ||
      new Set(meals.map(row => row.id)).size !== 3000 || [...counts.values()].some(count => count !== 25)) {
    throw new Error('Invalid catalogue IDs or restaurant–dish relationships')
  }
  await db.transaction(async tx => {
    await tx.insert(restaurants).values(venues.map(({open_hours, is_open, price_band, ...row}) => ({
      ...row, openHours: open_hours, isOpen: is_open, priceBand: price_band,
    }))).onConflictDoUpdate({ target: restaurants.id, set: {
      name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
      lat: sql`excluded.lat`, lng: sql`excluded.lng`, rating: sql`excluded.rating`,
      openHours: sql`excluded.open_hours`, isOpen: sql`excluded.is_open`, priceBand: sql`excluded.price_band`,
    } })
    for (let offset = 0; offset < meals.length; offset += 500) {
      await tx.insert(dishes).values(meals.slice(offset, offset + 500).map(({
        restaurant_id, veg_type, jain_friendly, spice_level, price, prep_minutes, ...row
      }) => ({
        ...row, restaurantId: restaurant_id, vegType: veg_type, jainFriendly: jain_friendly,
        spiceLevel: spice_level, pricePaise: price * 100, prepMinutes: prep_minutes,
      }))).onConflictDoUpdate({ target: dishes.id, set: {
        name: sql`excluded.name`, restaurantId: sql`excluded.restaurant_id`, vegType: sql`excluded.veg_type`,
        jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`,
        allergens: sql`excluded.allergens`, pricePaise: sql`excluded.price_paise`,
        prepMinutes: sql`excluded.prep_minutes`, rating: sql`excluded.rating`,
      } })
    }
  })
  return { restaurants: venues.length, dishes: meals.length }
}

export async function ensureCatalogue(db: Database) {
  const [[venues], [meals]] = await Promise.all([
    db.select({ count: count() }).from(restaurants),
    db.select({ count: count() }).from(dishes),
  ])
  if (venues.count === 120 && meals.count === 3000) return false
  if (venues.count !== 0 || meals.count !== 0) {
    throw new Error('Incomplete catalogue. Verify the dataset and run db:seed before starting the release.')
  }
  await seed(db)
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const database = openDatabase()
  try {
    await database.migrate()
    if (process.argv[2] === 'seed') console.log(await seed(database.db))
  } finally {
    await database.close()
  }
}
