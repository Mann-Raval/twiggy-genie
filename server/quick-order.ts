import { allergenSchema, diets } from '../shared/profile'

type Diet = typeof diets[number]
export type QuickOrder = {
  diet?: Diet
  exclude_allergens: string[]
  max_total: number
  strict_budget: true
  max_eta_minutes: number
}

// Match only a complete request whose constraints we can carry into both search and cart.
export function parseQuickOrder(message: string): QuickOrder | null {
  const normalized = message.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ')
  const match = /^(?:(?:please )?(?:order|find(?: me)?|get me) )?something spicy under\s*(?:₹\s*|rs\.?\s*)?(\d+(?:\.\d{1,2})?)(?: rupees)? (?:in|within|that arrives in) (\d+) minutes?(.*)$/.exec(normalized)
  if (!match) return null
  const [, amount, minutes, suffix] = match
  const max_total = Number(amount)
  const max_eta_minutes = Number(minutes)
  if (max_total <= 0 || max_total > 100000 || max_eta_minutes < 1 || max_eta_minutes > 300) return null
  const filters: QuickOrder = { max_total, max_eta_minutes, strict_budget: true, exclude_allergens: [] }
  for (const clause of suffix.split(/[,.!] |[,.!]$| and /).map(part => part.trim()).filter(Boolean)) {
    const diet = /^(?:(?:i am|i'm) )?(vegetarian|veg|jain|eggetarian|nonveg)$/.exec(clause)?.[1]
    if (diet) {
      const value = diet === 'vegetarian' ? 'veg' : diet as Diet
      if (filters.diet && filters.diet !== value) return null
      filters.diet = value
      continue
    }
    const exclusion = /^(?:no|without) (.+)$/.exec(clause)?.[1]
    const parsed = allergenSchema.safeParse(exclusion)
    if (!parsed.success) return null
    filters.exclude_allergens.push(parsed.data)
  }
  filters.exclude_allergens = [...new Set(filters.exclude_allergens)]
  return filters
}

const numberWords = ['one', 'two', 'three', 'four', 'five']

function quantityValue(value: string) {
  return numberWords.indexOf(value.toLowerCase()) + 1 || Number(value)
}

export function requestedQuantity(message: string) {
  const match = /^(?:please )?make (?:it )?(one|two|three|four|five|\d{1,2})[.!]?$/i.exec(message.trim())
  if (!match) return null
  return quantityValue(match[1])
}

const portionSizes = ['regular', 'large', 'small', 'medium']
const variantPattern = 'regular|large|small|medium|combo|special'
const suffixVariant = new RegExp(`\\s*\\((${variantPattern})\\)$`, 'i')
const spokenSuffixVariant = new RegExp(` (${variantPattern})$`, 'i')
const prefixVariant = new RegExp(`^(${variantPattern}) `, 'i')
const variantAnswer = new RegExp(`^(?:the )?(${variantPattern}|no size listed)(?: one| size)?(?: please)?[.!]?$`, 'i')
const mixedVariantAnswer = new RegExp(`^(?:add |make it )?(one|two|three|ek|do|teen|[1-9]\\d?) (${variantPattern}) (?:and|aur) (one|two|three|ek|do|teen|[1-9]\\d?) (${variantPattern})(?: please| kar do)?[.!?]?$`, 'i')
const spokenCounts: Record<string, number> = { one: 1, two: 2, three: 3, ek: 1, do: 2, teen: 3 }

export function menuVariant(name: string) {
  return suffixVariant.exec(name)?.[1].toLowerCase()
}

export function menuDishName(name: string) {
  return name.replace(suffixVariant, '').trim().toLowerCase()
}

export function isPortionSize(variant: string) {
  return portionSizes.includes(variant)
}

export function requestedVariant(message: string) {
  return variantAnswer.exec(message.trim())?.[1].toLowerCase()
}

export function requestedMixedVariants(message: string) {
  const match = mixedVariantAnswer.exec(message.trim().toLowerCase().replace(/\s+/g, ' '))
  if (!match) return null
  return [1, 3].map(index => ({ variant: match[index + 1], quantity: spokenCounts[match[index]] ?? Number(match[index]) }))
}

export function asksForMoreSpice(message: string) {
  return /^(?:please )?make (?:it|that|this) (?:more spicy|spicier)[.!]?$/i.test(message.trim())
}

export function parseLightMealOrder(message: string) {
  const match = /^(?:please )?(?:get me|order(?: me)?) a light (jain|veg|vegetarian) (?:meal|lunch|dinner)[.!]?$/i.exec(message.trim().replace(/\s+/g, ' '))
  if (!match) return null
  return { diet: match[1].toLowerCase() === 'jain' ? 'jain' as const : 'veg' as const }
}

export function parseDietMealOrder(message: string) {
  const normalized = message.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!]$/, '')
  const match = /^(?:(?:please )?(?:order(?: me)?|get me) )?(?:an? )?(jain|vegetarian|veg) (?:food|meal|lunch|dinner)(?:,\s*| )(.+?)(?: under\s*(?:₹\s*|rs\.?\s*)?(\d+(?:\.\d{1,2})?)(?: rupees)?)?$/.exec(normalized)
  if (!match) return null
  const [, diet, restrictions, amount] = match
  const maxTotal = amount === undefined ? undefined : Number(amount)
  if (maxTotal !== undefined && (maxTotal <= 0 || maxTotal > 100000)) return null
  const exclusions = []
  for (const restriction of restrictions.split(/,\s*| and /)) {
    const name = /^(?:no|without) (.+)$/.exec(restriction)?.[1] ?? /^(.+?)[ -]free$/.exec(restriction)?.[1]
    const allergen = allergenSchema.safeParse(name)
    if (!allergen.success) return null
    exclusions.push(allergen.data)
  }
  return {
    diet: diet === 'jain' ? 'jain' as const : 'veg' as const,
    exclude_allergens: [...new Set(exclusions)],
    ...(maxTotal === undefined ? {} : { max_total: maxTotal, strict_budget: true as const }),
  }
}

export function parseCuisineAllergy(message: string) {
  const match = /^(?:some )?([\p{L}]+(?: [\p{L}]+){0,2}) food,\s*(?:i am|i['’]m) allergic to ([\p{L}_ ]+)[.!]?$/iu.exec(message.trim().replace(/\s+/g, ' '))
  const allergen = allergenSchema.safeParse(match?.[2])
  if (!match || !allergen.success) return null
  return { cuisine: match[1], allergen: allergen.data }
}

export function asksForCartPreview(message: string) {
  const value = message.trim().replace(/[,.!?]+$/, '').replace(/\s+/g, ' ')
  return /^(?:please )?(?:(?:review|preview|show) (?:my |the )?cart|order what(?:'|’)s in (?:my |the )?cart|(?:place|submit) (?:(?:this|the|my|current) )?order|check out)(?: please)?$/i.test(value) ||
    /^i said (?:place(?: the order)?|please (?:place )?the order)(?: man)?$/i.test(value)
}

export function parseDessertOrder(message: string) {
  const match = /^(?:(?:please )?(?:order(?: me)?|get me|add) )?(?:a )?dessert (under|up to)\s*(?:₹\s*|rs\.?\s*)?(\d+(?:\.\d{1,2})?)(?: rupees)?[.!]?$/i.exec(message.trim().replace(/\s+/g, ' '))
  if (!match) return null
  const max_total = Number(match[2])
  return max_total > 0 && max_total <= 100000 ? { max_total, strict_budget: match[1].toLowerCase() === 'under' } : null
}

export function parseMilderSwap(message: string) {
  const match = /^(?:please )?(?:swap|replace) (?:the )?(it|[\p{L}][\p{L}0-9 &()'-]{0,79}) (?:for|with) something less spicy[.!]?$/iu.exec(message.trim().replace(/\s+/g, ' '))
  return match?.[1].toLowerCase() ?? null
}

export function parseRestaurantRecommendation(message: string) {
  const match = /^(?:please )?order from ([\p{L}][\p{L}0-9 &'()-]{1,79}),? (?:whatever they recommend|anything they recommend)[.!]?$/iu.exec(message.trim().replace(/\s+/g, ' '))
  return match?.[1].trim()
}

export function parseNamedAdd(message: string) {
  let normalized = message.trim().replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ')
    .replace(/,? and update (?:(?:my|the) )?cart[.!]?$/i, '')
    .replace(/^((?:please )?(?:order|add) .+?) for me(?: right now| now)?[.!]?$/i, '$1')
    .replace(/^(?:please )?make (?:it )?(\d{1,2}) (?=\p{L})/iu, 'order $1 ')
    .replace(/^((?:please )?(?:add|order) \d{1,2} [\p{L}][\p{L}0-9 &()'-]{1,79}) for (?:the office|work)[.!]?$/iu, '$1')
  const servings = /^(?:(?:please )?(add|order) )?(?:an? )?([\p{L}][\p{L}0-9 &()'-]{1,79}?) for (one|two|three|four|five|\d{1,2})(?: people)?[.!]?$/iu.exec(normalized)
  if (servings) normalized = `${servings[1] ?? 'order'} ${quantityValue(servings[3])} ${servings[2]}`
  else if (/^i (?:want|would like) /i.test(normalized)) normalized = normalized.replace(/^i (?:want|would like) /i, 'order ').replace(/,? please[.!]?$/i, '')
  else if (!/^(?:please )?(?:add|order) /i.test(normalized) && / please[.!]?$/i.test(normalized)) {
    normalized = 'order ' + normalized.replace(/,? please[.!]?$/i, '')
  }
  const match = /^(?:please )?(add|order) (?:(?:an?|this|that) )?(?:(\d{1,2}) )?([\p{L}][\p{L}0-9 &()'-]{1,79}?)(?: under\s*(?:₹\s*|rs\.?\s*)?(\d+(?:\.\d{1,2})?)(?: rupees)?)?(?:,? (?:which should come |that arrives )?(within|in|under) (\d{1,3}) min(?:ute)?s?)?[.!]?$/iu.exec(normalized)
  if (!match) return null
  const quantity = Number(match[2] ?? 1)
  const name = match[3].trim().toLowerCase()
  const variant = menuVariant(name) ?? prefixVariant.exec(name)?.[1] ?? spokenSuffixVariant.exec(name)?.[1]
  const dish = menuDishName(name.replace(prefixVariant, '').replace(spokenSuffixVariant, ''))
    .replace(/^sprouts? (?:chat|chart)$/, 'sprouts chaat').replace(/\bidli sambhar\b/, 'idli sambar')
    .replace(/^(?:milit khichdi|military chidi)$/, 'millet khichdi')
    .replace(/^mendu vada$/, 'medu vada').replace(/^daal makhani$/, 'dal makhani')
  const amount = match[4] === undefined ? undefined : Number(match[4])
  const eta = match[6] === undefined ? undefined : Number(match[6]) - Number(match[5].toLowerCase() === 'under')
  if (quantity < 1 || (amount !== undefined && (amount <= 0 || amount > 100000)) ||
      (eta !== undefined && (eta < 1 || eta > 300))) return null
  return {
    query: dish.replace(/\b(biryani|dosa|thali|idli)s$/, '$1'),
    variant,
    setQuantity: match[1].toLowerCase() === 'order' && match[2] !== undefined,
    quantity,
    constraints: {
      ...(amount === undefined ? {} : { max_total: amount, strict_budget: true as const }),
      ...(eta === undefined ? {} : { max_eta_minutes: eta }),
    },
  }
}

export function requestedTimeChange(message: string) {
  return /^(?:please )?change (?:the )?(?:delivery )?time for (?:the )?([\p{L}][\p{L}0-9 &()'-]{1,79})[.!?]?$/iu.exec(message.trim())?.[1].toLowerCase()
}

export function deliveryTimeAnswer(message: string) {
  const match = /^(?:(within|under) )?(\d{1,3}) min(?:ute)?s?[.!]?$/i.exec(message.trim())
  if (!match) return null
  const minutes = Number(match[2]) - Number(match[1]?.toLowerCase() === 'under')
  return minutes >= 1 && minutes <= 300 ? minutes : null
}
