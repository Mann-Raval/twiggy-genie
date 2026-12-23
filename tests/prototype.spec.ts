import { expect, test } from '@playwright/test'

test('budget approval updates the slip and requires a separate order confirmation', async ({ page }, { project }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'What sounds good?' })).toBeVisible()
  await page.getByRole('button', { name: /Something spicy under/ }).click()
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('heading', { name: /Mysore Masala Dosa/ })).toBeVisible()
  await page.getByRole('button', { name: 'Make it two' }).click()
  await expect(page.getByRole('heading', { name: 'Two would cost ₹544.' })).toBeVisible()
  if (project.name === 'phone') {
    await page.getByRole('button', { name: /View order slip/ }).click()
    await expect(page.getByRole('dialog').getByText('1 × Mysore Masala Dosa')).toBeVisible()
    await page.getByRole('button', { name: 'Close order slip' }).click()
  } else {
    await expect(page.getByRole('complementary').getByText('1 × Mysore Masala Dosa')).toBeVisible()
  }
  await page.getByRole('button', { name: 'Raise limit to ₹544 and update cart' }).click()
  await expect(page.getByRole('heading', { name: 'Demo order placed' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Yes, place demo order · ₹544' }).click()
  await expect(page.getByRole('heading', { name: 'Demo order placed' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('account profile persists across reload', async ({ page }, { project }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(project.name + '@example.test')
  await page.getByLabel('Password').fill('Browser test password')
  await page.getByLabel('Delivery address').fill('Test address')
  await page.getByLabel('City', { exact: true }).selectOption('Pune')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('button', { name: 'Pune' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Pune' })).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByLabel('Delivery address')).toHaveValue('Test address')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('live chat renders streamed cart and sends the current approval ID', async ({ page }) => {
  const id = '61dbe123-62d6-441f-8339-abf20eaba535'
  const line = { dishId: 'D2114', quantity: 1, name: 'Masala dosa', unitPricePaise: 27200, etaMinutes: 20 }
  const quote = { restaurantId: 'R085', lines: [line], totalPaise: 27200, etaMinutes: 20 }
  const cart = { version: 1, lines: [line], quote, constraints: {} }
  await page.route('**/api/profile', route => route.fulfill({ json: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 600 } }))
  await page.route('**/api/cart', route => route.fulfill({ json: { version: 0, lines: [], quote: null, constraints: {} } }))
  await page.route('**/api/orders/*/events', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'event: order\ndata: ' + JSON.stringify({ orderId: id, status: 'DELIVERED', totalPaise: 27200 }) + '\n\n',
  }))
  await page.route('**/api/chat', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { configured: true, messages: [], approval: null } })
    const input = route.request().postDataJSON()
    const events = input.type === 'message' ? [
      { type: 'delta', text: 'Found a dosa.' },
      { type: 'trace', tool: 'add_to_cart', outcome: 'done', elapsedMs: 4 },
      { type: 'cart', cart },
      { type: 'approval', approval: { id, kind: 'checkout', totalPaise: 27200, quote, expiresAt: '2099-01-01T00:00:00.000Z' } },
    ] : [{ type: 'order', order: { orderId: id, status: 'PLACED', totalPaise: 27200 } }]
    if (input.type === 'approve') expect(input.approvalId).toBe(id)
    return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' })
  })
  await page.goto('/?live=1')
  await page.getByRole('textbox', { name: 'Message Genie' }).fill('Find a dosa')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText('Found a dosa.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Order status' })).toHaveCount(0)
  await page.getByRole('button', { name: /Yes, place order/ }).click()
  await expect(page.getByRole('heading', { name: 'Order status' })).toBeVisible()
  await expect(page.locator('[aria-current="step"]')).toHaveText('Delivered')
})

test('welcome artwork moves on scroll and respects reduced motion', async ({ page }, testInfo) => {
  await page.goto('/')
  expect(await page.getByRole('button', { name: 'Sign in' }).evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return bounds.left >= 0 && bounds.right <= window.innerWidth
  })).toBe(true)
  await expect(page.locator('.plate-depth img')).toBeVisible()
  await expect.poll(() => page.locator('.plate-depth img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await page.screenshot({ path: testInfo.outputPath('welcome.png') })
  const scene = page.locator('.plate-depth')
  const initial = await scene.evaluate(element => getComputedStyle(element).transform)
  await page.evaluate(() => window.scrollTo(0, 240))
  await expect.poll(() => scene.evaluate(element => getComputedStyle(element).transform)).not.toBe(initial)
  await expect(page.getByRole('heading', { name: 'From craving to checkout' })).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(scene).toHaveCSS('animation-name', 'none')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
})
