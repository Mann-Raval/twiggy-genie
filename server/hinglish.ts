const quantities: Record<string, string> = { ek: '1', do: '2', teen: '3', chaar: '4', paanch: '5' }

// Recognize complete phrases. Extra clauses go to the planner with their original wording.
export function hinglishRequest(message: string): string | null {
  const value = message.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
  if (/^(?:menu dikhao|menu mein kya hai|kya order kar sakta hoon|kya order kar sakti hoon)$/.test(value)) return 'show me the menu'
  if (/^(?:cart dikhao|cart mein kya hai)$/.test(value)) return 'review my cart'
  if (/^haan(?: confirm karo)?$/.test(value)) return 'yes'
  if (/^(?:nahi|nahin|nahi chahiye)$/.test(value)) return 'no'

  const quantity = /^(?:isko )?(ek|do|teen|chaar|paanch|\d{1,2}) kar do$/.exec(value)
  if (quantity) return `make it ${quantities[quantity[1]] ?? quantity[1]}`

  const dessert = /^(?:mujhe )?kuchh? (?:sweet|meetha|mithai|dessert)(?: khana hai)?(?:,? to)? (?:kuchh? )?order kar do ₹?\s*(\d+(?:\.\d{1,2})?) (?:mein|me)$/.exec(value)
  if (dessert) return `order a dessert up to ₹${dessert[1]}`

  const chikki = /^(?:(?:mujhe|(?:to )?mere liye) )?(?:(ek|do|teen|chaar|paanch|\d{1,2}) )?(?:(badi|large|regular) )?((?:peanut |moongfali )?chikki) (?:order kar do|order karo|de do|chahiye)$/.exec(value)
  if (chikki) {
    const [, count, size, dish] = chikki
    return ['order', count ? quantities[count] ?? count : '', size === 'badi' ? 'large' : size, dish.replace('moongfali', 'peanut')]
      .filter(Boolean).join(' ')
  }

  const spicy = /^kuch (?:spicy|teekha) (veg|vegetarian|jain)(?: khana)?(?:,? )₹?\s*(\d+(?:\.\d{1,2})?)(?: rupees)? ke andar,? (\d+) min(?:ute)?s? (?:mein|me),? bina (?:moongfali|mungfali|peanuts?)(?: order karo)?$/.exec(value)
  if (spicy) return `something spicy under ₹${spicy[2]} in ${spicy[3]} minutes. ${spicy[1]}, no peanuts.`

  return null
}
