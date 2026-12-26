const quantities: Record<string, string> = { ek: '1', do: '2', teen: '3', chaar: '4', paanch: '5' }

export function dishFromAnotherRestaurant(message: string) {
  const value = message.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
  return /^(?:(?:nahi[n]? )+)?(?:mujhe to )?(?:kisi?|koi) aur restaurant se (?:lekin )?(?:mujhe )?([a-z][a-z -]+?) order kar do$/.exec(value)?.[1]
    ?? /^(?:please )?(?:order|add) (.+?) from (?:another|a different) restaurant$/.exec(value)?.[1]
}

export function countedDishPair(message: string) {
  const value = message.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
  const withDish = /^(small|medium|large|regular|combo|special) (?:wali|vali) ([a-z][a-z -]+?) order kar do (?:ek|single|one) ([a-z][a-z -]+?) ke sa(?:th|ath)$/.exec(value)
  if (withDish) return [`add 1 ${withDish[2]} ${withDish[1]}`, `add 1 ${withDish[3]}`]
  const roman = /^(?:ha(?:a)?n[ ,]+)?(?:(?:to )?mere liye |mujhe )?(?:(ek|do|teen|chaar|paanch|\d{1,2}) )?(\S.*?) aur (?:(ek|do|teen|chaar|paanch|\d{1,2}) )?(\S.*?) (?:(?:order )?kar (?:do|lo)|order karo|de do|chahiye)$/.exec(value)
  const english = /^(?:please )?(?:order|add|get me) (one|two|three|four|five|\d{1,2}) (\S.*?) and (one|two|three|four|five|\d{1,2}) (\S.*)$/.exec(value)
  const match = roman ?? english
  if (!match || /\b(?:aur|ya|and|or)\b/.test(match[2]) || /\b(?:aur|ya|and|or)\b/.test(match[4])) return null
  const englishCounts = ['one', 'two', 'three', 'four', 'five']
  const count = (word = '1') => quantities[word] ?? (englishCounts.indexOf(word) + 1 || word)
  return [`add ${count(match[1])} ${match[2]}`, `add ${count(match[3])} ${match[4]}`]
}

// Recognize complete phrases. Extra clauses go to the planner with their original wording.
export function hinglishRequest(message: string): string | null {
  const value = message.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
  if (/^(?:menu dikhao|menu mein kya hai|kya order kar sakta hoon|kya order kar sakti hoon)$/.test(value)) return 'show me the menu'
  if (/^(?:cart dikhao|cart mein kya hai)$/.test(value)) return 'review my cart'
  if (/^(?:nahin? )?(?:(?:filhal|filhaal|abhi) )?(?:yahi|yehi|yeh wala|jo cart mein hai) order (?:place kar (?:do|lo)|kar do)(?: chalo)?$/.test(value)) return 'review my cart'
  if (/^(?:(?:mere liye )?(?:abhi )?)menu mein jo bhi hai u[sn]e double karke order kar do$/.test(value)) return 'double what is on the menu'
  if (/^(?:cart mein jo(?: bhi)? hai use double (?:kar do|karke order kar do)|cart double kar do)$/.test(value)) return 'double my cart'
  if (/^ha(?:a)?n(?: confirm karo)?$/.test(value)) return 'yes'
  if (/^(?:nahi|nahin|nahi chahiye)$/.test(value)) return 'no'

  const quantity = /^(?:isko )?(ek|do|teen|chaar|paanch|\d{1,2}) kar do$/.exec(value)
  if (quantity) return `make it ${quantities[quantity[1]] ?? quantity[1]}`

  const dessert = /^(?:mujhe )?kuchh? (?:sweet|meetha|mithai|dessert)(?: khana hai)?(?:,? to)? (?:kuchh? )?order kar do ₹?\s*(\d+(?:\.\d{1,2})?) (?:mein|me)$/.exec(value)
  if (dessert) return `order a dessert up to ₹${dessert[1]}`

  const counted = /^(?:mere liye )?([a-z][a-z -]+?) order kar do aur (ek|do|teen|chaar|paanch|\d{1,2}) karna$/.exec(value)
  if (counted && !/\baur\b/.test(counted[1])) {
    const dish = counted[1].replace(/^sprouts (?:chat|chart)$/, 'sprouts chaat')
    return `order ${quantities[counted[2]] ?? counted[2]} ${dish}`
  }

  const named = /^(?:(?:achch?a|achha)(?: to koi baat nahi[n]?)? )?(?:(?:mujhe|(?:to )?mere liye) )?(?:(ek|do|teen|chaar|paanch|\d{1,2}) )?(?:(badi|small|medium|large|regular|special|combo) )?((?:peanut |moongfali )?chikki|chill?i paneer|men?du vada)(?: (small|medium|large|regular|special|combo))? (?:order kar (?:do|lo)|order karo|de do|chahiye)(?: abhi ke liye)?$/.exec(value)
  if (named) {
    const [, count, prefixSize, dish, suffixSize] = named
    if (prefixSize && suffixSize) return null
    const size = prefixSize ?? suffixSize
    return ['order', count ? quantities[count] ?? count : '', size === 'badi' ? 'large' : size, dish.replace('moongfali', 'peanut').replace('chili paneer', 'chilli paneer').replace('mendu vada', 'medu vada')]
      .filter(Boolean).join(' ')
  }

  const spicy = /^kuch (?:spicy|teekha) (veg|vegetarian|jain)(?: khana)?(?:,? )₹?\s*(\d+(?:\.\d{1,2})?)(?: rupees)? ke andar,? (\d+) min(?:ute)?s? (?:mein|me),? bina (?:moongfali|mungfali|peanuts?)(?: order karo)?$/.exec(value)
  if (spicy) return `something spicy under ₹${spicy[2]} in ${spicy[3]} minutes. ${spicy[1]}, no peanuts.`

  const doubled = /^(?:(?:nahi[n]? )+)?(?:(?:mere liye|mujhe|abhi ke liye|koi bhi) )*([a-z][a-z -]+?) (?:saste me(?:in)? sasta )?double (?:kar do order|order kar do|kar do)(?: jo budget me(?:in)? aa(?:ye|e))?$/.exec(value)
  if (doubled && !/\b(?:aur|ya)\b/.test(doubled[1])) return `order 2 ${doubled[1].replace(/^sprouts (?:chat|chart)$/, 'sprouts chaat')}`

  const repeated = /^nahi[n]? mujhe abhi ([a-z][a-z -]+?) hi khana hai to tum \1 order karo$/.exec(value)
  if (repeated) return `order ${repeated[1]}`

  const reorder = /^(?:ek aur ba[ar]r?|fir se|phir se) ([a-z][a-z -]+?) (?:is ba[ar]r? )?(?:(small|medium|large|regular|combo|special) )?(?:add|order) kar (?:lo|do)(?: is ba[ar]r?)?$/.exec(value)
  if (reorder) return ['add', reorder[1], reorder[2]].filter(Boolean).join(' ')

  const askedTwice = /^(?:(ek|do|teen|chaar|paanch|\d{1,2}) )?([a-z][a-z -]+?) order kar sakte ho mere liye to ([a-z][a-z -]+?) order kar lo$/.exec(value)
  if (askedTwice && askedTwice[2].replace(/^mendu vada$/, 'medu vada') === askedTwice[3].replace(/^mendu vada$/, 'medu vada')) {
    return ['order', quantities[askedTwice[1]] ?? askedTwice[1], askedTwice[3]].filter(Boolean).join(' ')
  }

  const reaffirmed = /^maine (?:abhi )?tumse kaha ki mujhe ([a-z][a-z -]+?) chahi?e to (?:wapas|vaapas) kyo[n]? poochh? rahe ho(?: [a-z]+)?$/.exec(value)
  if (reaffirmed) return `order ${reaffirmed[1]}`

  const single = /^(?:(?:aur|chalo|meherbani karke|meharbani karke) )?(?:(?:mere liye|mujhe|abhi|abhi ke liye) )*(?:(ek|do|teen|chaar|paanch|\d{1,2}) )?([a-z][a-z -]+?)(?: bhi)? (order|add) (?:kar (?:do|lo)|karo)(?: chalo| aur order bhi)?$/.exec(value)
  if (single && !/\b(?:aur|ya)\b/.test(single[2])) {
    return [value.endsWith('aur order bhi') ? 'order' : single[3], quantities[single[1]] ?? single[1], single[2].replace(/^sprouts (?:chat|chart)$/, 'sprouts chaat')].filter(Boolean).join(' ')
  }


  return null
}
