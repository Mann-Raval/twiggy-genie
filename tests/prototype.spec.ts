import { expect, test, type Page } from '@playwright/test'

async function clickBackdrop(page: Page, phone: boolean) {
  if (phone) await page.touchscreen.tap(4, 4)
  else await page.mouse.click(4, 4)
}

test('the guided tour controls stay clear of the order slip on narrow phones', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Narrow touch layout')
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 640 }]) {
    await page.setViewportSize(viewport)
    await page.goto('/tour')
    const guideLink = page.getByRole('link', { name: 'How ordering works' })
    const slipButton = page.getByRole('button', { name: /View order slip/ })
    await guideLink.evaluate(link => link.scrollIntoView({ block: 'end' }))
    await expect(guideLink).toBeInViewport({ ratio: 0.99 })
    const guideBounds = await guideLink.boundingBox()
    const slipBounds = await slipButton.boundingBox()
    expect(slipBounds!.y).toBeGreaterThan(guideBounds!.y + guideBounds!.height)
    await guideLink.tap()
    await expect(page.getByRole('heading', { name: 'From craving to checkout' })).toBeInViewport()
    for (const dish of ['Dal Makhani', 'Gulab Jamun']) {
      await page.getByRole('button', { name: dish, exact: true }).tap()
      await expect(page.getByRole('textbox', { name: 'Message Genie' })).toHaveValue(new RegExp(dish))
    }
    await slipButton.tap()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Your order slip' })).toBeVisible()
    await page.getByRole('button', { name: 'Close order slip' }).tap()
    await expect(slipButton).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
})

test('budget approval updates the slip and requires a separate order confirmation', async ({ page }, { project }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Sign in to order' })).toBeVisible()
  await page.getByRole('link', { name: 'Guided tour' }).click()
  await expect(page).toHaveURL(/\/tour$/)
  await expect(page.getByRole('region', { name: 'Guided ordering tour' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What sounds good?' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Live chat', exact: true })).toHaveAttribute('href', '/')
  await expect(page.getByText('open Live chat', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /something spicy under/i }).click()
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
  await expect(page.getByRole('heading', { name: 'Your sample receipt is ready' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Confirm sample order · ₹544' }).click()
  await expect(page.getByRole('heading', { name: 'Your sample receipt is ready' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('account profile persists across reload', async ({ page }, { project }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const account = page.getByRole('dialog', { name: 'Sign in', exact: true })
  await account.getByRole('heading', { name: 'Sign in', exact: true }).click()
  await expect(account).toBeVisible()
  await clickBackdrop(page, project.name === 'phone')
  await expect(account).toBeHidden()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  const email = project.name + '@example.test'
  const password = '8digits!'
  await page.getByLabel('Email').fill(email)
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('minlength', '8')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Delivery address').fill('Test address')
  await page.getByLabel('City', { exact: true }).selectOption('Pune')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('button', { name: 'Pune' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  for (const [label, path] of [['Guided tour', 'tour'], ['Orders', 'orders'], ['Guided tour', 'tour'], ['Explore', 'explore']]) {
    await nav.getByRole('link', { name: label, exact: true }).click()
    await expect(page).toHaveURL(new RegExp('/' + path + '$'))
    await expect(nav.getByRole('link', { name: label, exact: true })).toHaveAttribute('aria-current', 'page')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await nav.getByRole('link', { name: 'Live chat', exact: true }).click()
  await page.goto('/profile')
  await expect(page.getByLabel('Delivery address')).toHaveValue('Test address')
  await page.goto('/')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Pune' })).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByLabel('Delivery address')).toHaveValue('Test address')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const signIn = page.getByRole('dialog', { name: 'Sign in', exact: true })
  await signIn.getByLabel('Email').fill(email)
  await signIn.getByLabel('Password', { exact: true }).fill(password)
  await signIn.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pune' })).toBeVisible()
})

test('live chat renders streamed cart and sends the current approval ID', async ({ page }) => {
  const id = '61dbe123-62d6-441f-8339-abf20eaba535'
  const line = { dishId: 'D2114', quantity: 1, name: 'Masala dosa', unitPricePaise: 27200, etaMinutes: 20 }
  const quote = { restaurantId: 'R085', lines: [line], totalPaise: 27200, etaMinutes: 20 }
  const cart = { version: 1, lines: [line], quote, constraints: {} }
  const reply = 'Found a dosa.\n\n* **Masala dosa**\n* **Idli sambar**\n\n[Menu label](https://example.test/menu)\n\n<span>HTML label</span>'
  let saved = false
  await page.route('**/api/profile', route => route.fulfill({ json: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 600 } }))
  await page.route('**/api/cart', route => route.fulfill({ json: { version: 0, lines: [], quote: null, constraints: {} } }))
  await page.route('**/api/orders/*/events', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'event: order\ndata: ' + JSON.stringify({ orderId: id, status: 'DELIVERED', totalPaise: 27200 }) + '\n\n',
  }))
  await page.route('**/api/chat', async route => {
    if (route.request().method() === 'GET') return route.fulfill({
      json: { configured: true, messages: saved ? [{ role: 'assistant', text: reply }] : [], approval: null },
    })
    const input = route.request().postDataJSON()
    const events = input.type === 'message' ? [
      { type: 'delta', text: 'Found a dosa.\n\n* **Masala' },
      { type: 'delta', text: reply.slice('Found a dosa.\n\n* **Masala'.length) },
      { type: 'trace', tool: 'add_to_cart', outcome: 'done', elapsedMs: 4 },
      { type: 'cart', cart },
      { type: 'approval', approval: { id, kind: 'checkout', totalPaise: 27200, quote, expiresAt: '2099-01-01T00:00:00.000Z' } },
      { type: 'complete', messages: [{ role: 'user', text: input.text }, { role: 'assistant', text: reply }] },
    ] : [
      { type: 'order', order: { orderId: id, status: 'PLACED', totalPaise: 27200 } },
      { type: 'cart', cart: { version: 2, lines: [], quote: null, constraints: {} } },
      { type: 'complete', messages: [{ role: 'assistant', text: 'Order placed.' }] },
    ]
    if (input.type === 'approve') expect(input.approvalId).toBe(id)
    return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' })
  })
  await page.goto('/?live=1')
  await expect(page.getByRole('button', { name: 'Order my usual' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Dal Makhani', exact: true })).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Message Genie' }).fill('Find a **dosa**')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText('Found a dosa.')).toBeVisible()
  const menu = page.locator('.genie-reply')
  await expect(menu.getByRole('listitem')).toHaveCount(2)
  await expect(menu.locator('strong').first()).toHaveText('Masala dosa')
  await expect(menu.getByText('Menu label')).toBeVisible()
  await expect(menu.getByRole('link')).toHaveCount(0)
  await expect(menu.locator('span')).toHaveCount(0)
  await expect(page.getByText('Find a **dosa**', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible()
  if (await page.getByRole('button', { name: /View cart · 1 item/ }).isVisible()) {
    await page.getByRole('button', { name: /View cart · 1 item/ }).click()
    await expect(page.getByRole('dialog', { name: 'Your cart' })).toContainText('Masala dosa')
    await page.getByRole('button', { name: 'Close cart' }).click()
  } else {
    await expect(page.getByRole('complementary', { name: 'Cart' })).toContainText('Masala dosa')
  }
  await expect(page.getByRole('list', { name: 'Delivery progress' })).toHaveCount(0)
  await page.getByRole('button', { name: /Yes, place order/ }).click()
  await expect(page.getByRole('link', { name: 'View order' })).toHaveAttribute('href', '/orders?order=' + id)
  await expect(page.getByRole('list', { name: 'Delivery progress' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Order my usual' }).click()
  const composer = page.getByRole('textbox', { name: 'Message Genie' })
  await expect(composer).toBeFocused()
  await expect(composer).toHaveValue('Order my usual')
  await expect(page.getByRole('heading', { name: 'Review your order' })).toHaveCount(0)
  saved = true
  await page.reload()
  await expect(menu.getByRole('listitem')).toHaveCount(2)
  await expect(menu.locator('strong').last()).toHaveText('Idli sambar')
  await expect(page.getByRole('button', { name: 'Order my usual' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Dal Makhani', exact: true })).toHaveCount(0)
})

test('voice pauses leave a draft, Send stops the mic, and completed replies can be read aloud', async ({ page }) => {
  await page.addInitScript(() => {
    const phrases = ['order lemon rice', 'yes']
    class Recognition {
      onstart?: () => void
      onspeechstart?: () => void
      onend?: () => void
      onerror?: (event: { error: string }) => void
      onresult?: (event: { results: ({ transcript: string }[] & { isFinal: boolean })[] }) => void
      start() {
        this.onstart?.()
        if (!phrases.length) {
          this.onerror?.({ error: 'not-allowed' })
          return
        }
        this.onspeechstart?.()
        this.onresult?.({ results: [Object.assign([{ transcript: phrases[0] === 'yes' ? 'yes' : 'order lemon' }], { isFinal: false })] })
        document.documentElement.dataset.lastVoiceActivity = String(performance.now())
      }
      stop() {
        document.documentElement.dataset.voiceStopDelay = String(performance.now() - Number(document.documentElement.dataset.lastVoiceActivity))
        this.onresult?.({ results: [Object.assign([{ transcript: phrases.shift()! }], { isFinal: true })] })
        this.onend?.()
      }
      abort() {
        phrases.shift()
        document.documentElement.dataset.micAborted = 'true'
        this.onresult?.({ results: [Object.assign([{ transcript: 'late transcript' }], { isFinal: true })] })
        this.onend?.()
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition })
    Object.defineProperty(window.speechSynthesis, 'getVoices', { value: () => [] })
    Object.defineProperty(window.speechSynthesis, 'speak', { value: (reply: SpeechSynthesisUtterance) => {
      document.documentElement.dataset.spoken = reply.text
    } })
    Object.defineProperty(window.speechSynthesis, 'cancel', { value: () => {
      delete document.documentElement.dataset.spoken
    } })
  })
  const requests: unknown[] = []
  const id = '61dbe123-62d6-441f-8339-abf20eaba535'
  await page.route('**/api/profile', route => route.fulfill({ json: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 600 } }))
  await page.route('**/api/cart', route => route.fulfill({ json: { version: 0, lines: [], quote: null, constraints: {} } }))
  await page.route('**/api/chat', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { configured: true, messages: [], approval: null } })
    const input = route.request().postDataJSON()
    requests.push(input)
    const text = input.text === 'large' ? 'Review your order for **₹228**.' : input.text === 'yes' ? 'Order confirmed.' : 'Which portion size would you like?'
    const events = input.text === 'large'
      ? [{ type: 'approval', approval: { id, kind: 'checkout', totalPaise: 22800, expiresAt: '2099-01-01T00:00:00.000Z' } }]
      : input.text === 'yes' ? [] : [{ type: 'choice', kind: 'portion', options: ['regular', 'large'] }]
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: [...events, { type: 'complete', messages: [{ role: 'user', text: input.text }, { role: 'assistant', text }] }]
        .map(event => JSON.stringify(event)).join('\n') + '\n',
    })
  })
  await page.goto('/?live=1')
  const dictate = page.getByRole('button', { name: 'Dictate message' })
  const composer = page.getByRole('textbox', { name: 'Message Genie' })
  const send = page.getByRole('button', { name: 'Send message' })
  await dictate.click()
  await expect(composer).toHaveValue('order lemon')
  await expect(send).toBeEnabled()
  expect(requests).toHaveLength(0)
  await expect(dictate).toBeVisible()
  const stopDelay = Number(await page.locator('html').getAttribute('data-voice-stop-delay'))
  expect(stopDelay).toBeGreaterThanOrEqual(2400)
  expect(stopDelay).toBeLessThan(3100)
  await expect(composer).toHaveValue('order lemon rice')
  expect(requests).toHaveLength(0)
  await composer.fill('order lemon rice please')
  await send.click()
  await page.getByRole('button', { name: 'Large', exact: true }).click()
  await expect(composer).toHaveValue('large')
  expect(requests).toEqual([{ type: 'message', text: 'order lemon rice please' }])
  await send.click()
  await page.getByRole('button', { name: 'Listen to reply' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-spoken', 'Review your order for 228 rupees.')
  await dictate.click()
  await expect(page.locator('html')).not.toHaveAttribute('data-spoken', /.+/)
  await expect(composer).toHaveValue('yes')
  await expect(send).toBeEnabled()
  await expect(page.getByRole('button', { name: /Yes, place order/ })).toBeVisible()
  expect(requests).toHaveLength(2)
  await send.click()
  await expect(page.getByText('Order confirmed.', { exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-mic-aborted', 'true')
  expect(requests.at(-1)).toEqual({ type: 'message', text: 'yes' })
  await expect(composer).toHaveValue('')
  await dictate.click()
  await expect(page.getByText('Microphone access was denied.', { exact: false })).toBeVisible()
  await composer.fill('change to regular')
  await expect(send).toBeEnabled()
})

test('the original spicy request fills the real cart and waits for checkout', async ({ page }, { project }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in to order' }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(`quick-${project.name}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill('Browser quick order password')
  await page.getByLabel('Delivery address').fill('Test address')
  await page.getByRole('button', { name: 'Create account' }).click()
  const prompt = page.getByRole('textbox', { name: 'Message Genie' })
  await expect(prompt).toBeEnabled()
  await page.getByRole('button', { name: 'Suggest a meal for now' }).click()
  await expect(prompt).toHaveValue('What should I eat now?')
  await prompt.fill('Something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByText(/I added .+spice level [45]\/5/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible()
  if (project.name === 'phone') {
    await page.getByRole('button', { name: /View cart · 1 item/ }).click()
    await expect(page.getByRole('dialog', { name: 'Your cart' })).toContainText('1 item')
    await page.getByRole('button', { name: 'Close cart' }).click()
  } else {
    await expect(page.getByRole('complementary', { name: 'Cart' })).toContainText('1 item')
  }
  await expect(page.getByRole('list', { name: 'Delivery progress' })).toHaveCount(0)
  await page.getByRole('button', { name: /Yes, place order/ }).click()
  await expect(page.getByRole('button', { name: 'Cancel order', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Track order' }).click()
  await expect(page.getByRole('heading', { name: 'Your orders' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Delivery progress' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your receipt' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel order', exact: true })).toBeVisible()
  if (project.name === 'desktop') await page.getByRole('button', { name: 'Cancel order', exact: true }).click()
  await page.getByRole('link', { name: 'Live chat', exact: true }).click()
  await expect(page.getByText(/Order placed for/)).toBeVisible()
  if (project.name === 'phone') {
    await page.getByRole('button', { name: 'Cancel order', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: /Cancelled.*₹272/ })).toBeVisible()
  }
  await expect(page.getByRole('list', { name: 'Delivery progress' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Your receipt' })).toHaveCount(0)
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Start a new chat?' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Start new chat' }).click()
  await expect(page.getByRole('heading', { name: 'What sounds good?' })).toBeVisible()
  await page.reload()
  await expect(page.getByText(/Order placed for/)).toHaveCount(0)
  await page.getByRole('link', { name: 'Orders', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Order history' })).toContainText('Mysore Masala Dosa')
  await expect(page.getByRole('navigation', { name: 'Order history' })).toContainText('Cancelled')
})

test('live cart removes one dish and clears saved items after a new chat', async ({ page }, { project }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in to order' }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(`clear-cart-${project.name}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill('Browser clear cart password')
  await page.getByLabel('Delivery address').fill('Test address')
  await page.getByLabel(/Default budget/).fill('650')
  await page.getByRole('button', { name: 'Create account' }).click()
  const prompt = page.getByRole('textbox', { name: 'Message Genie' })
  await expect(prompt).toBeEnabled()
  for (const dishId of ['D2114', 'D2109']) {
    const response = await page.request.post('/api/cart/items', { data: { dishId } })
    expect(response.ok()).toBeTruthy()
  }
  await prompt.fill('Review my cart')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible()

  const phone = project.name === 'phone'
  const cart = phone ? page.getByRole('dialog', { name: 'Your cart', exact: true }) : page.getByRole('complementary', { name: 'Cart' })
  if (phone) await page.getByRole('button', { name: /View cart · 2 items/ }).click()
  await cart.getByRole('button', { name: 'Remove Medu Vada (Combo)' }).click()
  await expect(cart).toContainText('1 item')
  await expect(cart).toContainText('Mysore Masala Dosa (Regular)')
  if (phone) await cart.getByRole('button', { name: 'Close cart' }).click()
  await expect(page.getByRole('heading', { name: 'Review your order' })).toHaveCount(0)

  if (phone) await page.getByRole('button', { name: /View cart · 1 item/ }).click()
  await cart.getByRole('button', { name: 'Increase Mysore Masala Dosa (Regular)' }).click()
  await expect(page.getByRole('button', { name: /Yes, place order · ₹544/ })).toBeVisible()
  if (phone) await page.getByRole('button', { name: /View cart · 2 items/ }).click()
  await cart.getByRole('button', { name: 'Decrease Mysore Masala Dosa (Regular)' }).click()
  await expect(page.getByRole('button', { name: /Yes, place order · ₹272/ })).toBeVisible()

  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  await clickBackdrop(page, phone)
  await expect(page.getByRole('dialog', { name: 'Start a new chat?' })).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Review your order' })).toBeVisible()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  await page.getByRole('button', { name: 'Start new chat' }).click()
  if (phone) await page.getByRole('button', { name: /View cart · 1 item/ }).click()
  await cart.getByRole('button', { name: 'Clear cart', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: 'Clear your cart?' })
  await clickBackdrop(page, phone)
  await expect(confirmation).toBeHidden()
  await expect(cart).toContainText('1 item')
  await cart.getByRole('button', { name: 'Clear cart', exact: true }).click()
  await confirmation.getByRole('button', { name: 'Clear cart', exact: true }).click()
  await expect(cart).toContainText('Your cart is empty')
  await page.reload()
  if (phone) await page.getByRole('button', { name: /View cart · 0 items/ }).click()
  await expect(cart).toContainText('Your cart is empty')
})

test('long chats scroll inside the panel and assistant setup supports deliberate token reveal', async ({ page }, { project }) => {
  const history = Array.from({ length: 20 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', text: `Conversation line ${index + 1}. `.repeat(9) }))
  await page.route('**/api/chat', route => route.fulfill({ json: { messages: history, approval: null, configured: true } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in to order' }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(`workspace-${project.name}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill('Workspace setup test password')
  await page.getByLabel('Delivery address').fill('Test address')
  await page.getByRole('button', { name: 'Create account' }).click()
  const transcript = page.getByRole('region', { name: 'Conversation transcript' })
  const composer = page.getByRole('textbox', { name: 'Message Genie' })
  await expect(composer).toBeEnabled()
  const bottom = await composer.boundingBox()
  expect(bottom!.y + bottom!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight))
  await expect.poll(() => transcript.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200)
  await transcript.evaluate(node => { node.scrollTop = 0 })
  await expect(page.getByRole('button', { name: 'Latest reply' })).toBeVisible()
  expect((await composer.boundingBox())!.y).toBe(bottom!.y)
  await page.getByRole('button', { name: 'Latest reply' }).click()
  await expect.poll(() => transcript.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(2)

  await page.getByRole('button', { name: 'Connect an assistant' }).click()
  const setup = page.getByRole('dialog', { name: 'Use Twiggy in your assistant' })
  await setup.getByRole('button', { name: 'Create connection token' }).click()
  await expect(setup.getByRole('button', { name: 'Copy Cursor config' })).toBeVisible()
  await expect(setup.getByLabel('Cursor MCP configuration')).toHaveCount(0)
  await setup.getByRole('button', { name: 'Show configuration' }).click()
  const config = JSON.parse(await setup.getByLabel('Cursor MCP configuration').inputValue())
  expect(config.mcpServers.twiggy.url).toMatch(/\/mcp$/)
  expect(config.mcpServers.twiggy.headers.Authorization).toMatch(/^Bearer [\w-]{40,}$/)
  await setup.getByRole('button', { name: 'Revoke connection' }).click()
  await expect(setup.getByRole('status')).toHaveText('Connection revoked.')
  await expect(setup.getByLabel('Cursor MCP configuration')).toHaveCount(0)
  await clickBackdrop(page, project.name === 'phone')
  await expect(setup).toBeHidden()
})

test('Explore hands a picked listing to checkout and a guest can add from the shared menu', async ({ page, browser }, { project }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in to order' }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Email').fill(`group-explore-${project.name}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill('Explore group browser password')
  await page.getByLabel('Delivery address').fill('Test address')
  await page.getByLabel(/Default budget/).fill('850')
  await page.getByRole('button', { name: 'Create account' }).click()
  const phone = project.name === 'phone'
  if (phone) await page.getByRole('button', { name: /View cart · 0 items/ }).click()
  await page.getByRole('button', { name: 'Invite friends', exact: true }).click()
  const invite = page.getByRole('dialog', { name: 'Order together' })
  await invite.getByLabel('Restaurant for the group').selectOption('R085')
  await invite.getByRole('button', { name: 'Create invitation' }).click()
  const link = invite.getByLabel('Private invitation link')
  await expect(link).toHaveValue(/\/group#[\w-]{43}$/)
  const url = await link.inputValue()
  await clickBackdrop(page, phone)
  await expect(invite).toBeHidden()
  if (phone) {
    const cart = page.getByRole('dialog', { name: 'Your cart' })
    await expect(cart).toBeVisible()
    await clickBackdrop(page, phone)
    await expect(cart).toBeHidden()
  }
  await page.getByRole('link', { name: 'Explore', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Explore the menu' })).toBeVisible()
  await page.getByLabel('Dish or restaurant').fill('Mysore Masala Dosa')
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page.getByLabel('Dish or restaurant')).toBeEmpty()
  await page.getByLabel('Dish or restaurant').fill('Mysore Masala Dosa')
  await page.getByLabel('Max dish price (₹)').fill('300')
  await page.getByRole('button', { name: 'Find dishes' }).click()
  await page.getByRole('button', { name: 'View menu from Sweet Corner 85' }).click()
  const menu = page.getByRole('dialog', { name: 'Sweet Corner 85' })
  await expect(menu).toBeVisible()
  await clickBackdrop(page, phone)
  await expect(menu).toBeHidden()
  await page.getByRole('button', { name: 'Add Mysore Masala Dosa (Regular) from Sweet Corner 85', exact: true }).click()
  await expect(page.getByRole('button', { name: /Yes, place order · ₹272/ })).toBeVisible()
  const guest = await browser.newPage()
  try {
    await guest.goto(url)
    await expect(guest.getByRole('heading', { name: 'Sweet Corner 85' })).toBeVisible()
    const add = guest.getByRole('button', { name: 'Add Medu Vada (Combo)', exact: true })
    const dish = guest.locator('.explore-dish').filter({ has: add })
    await add.click()
    await expect(dish).toContainText('1 in cart')
    await add.click()
    await expect(dish).toContainText('2 in cart')
    await expect(add).toBeDisabled()
    await expect(dish).toContainText('Over remaining group budget')
    await expect(page.getByRole('heading', { name: 'Review your order' })).toHaveCount(0)
    if (phone) await page.getByRole('button', { name: /View cart · 3 items/ }).click()
    await page.getByRole('button', { name: 'Review cart', exact: true }).click()
    await expect(page.getByRole('button', { name: /Yes, place order · ₹816/ })).toBeVisible()
    await page.getByRole('button', { name: /Yes, place order · ₹816/ }).click()
    await expect(page.getByText(/Order placed for/)).toBeVisible()
    await guest.reload()
    await expect(guest.getByRole('alert')).toContainText('group invitation has closed')
  } finally { await guest.close() }
})

test('welcome artwork moves on scroll and respects reduced motion', async ({ page }, testInfo) => {
  await page.goto('/')
  const favicon = await page.locator('link[rel="icon"]').getAttribute('href')
  expect(favicon).toBe('/twiggy.svg')
  const icon = await page.request.get(favicon!)
  expect(icon.ok()).toBe(true)
  expect(icon.headers()['content-type']).toMatch(/image\/svg\+xml/)
  expect(await page.getByRole('button', { name: 'Sign in', exact: true }).evaluate(element => {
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

test('a different meal carries its own price and name through the demo', async ({ page }, { project }) => {
  await page.goto('/tour')
  await page.getByRole('button', { name: 'Dal Makhani' }).click()
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('heading', { name: 'Dal Makhani (Combo)' })).toBeVisible()
  await page.getByRole('button', { name: 'Make it two' }).click()
  await expect(page.getByRole('heading', { name: 'Two would cost ₹368.' })).toBeVisible()
  await page.getByRole('button', { name: 'Raise limit to ₹368 and update cart' }).click()
  await page.getByRole('button', { name: 'Confirm sample order · ₹368' }).click()
  if (project.name === 'phone') await page.getByRole('button', { name: /View receipt/ }).click()
  const receipt = project.name === 'phone' ? page.getByRole('dialog') : page.getByRole('complementary')
  await expect(receipt).toContainText('Dal Makhani')
  await expect(receipt.locator('.receipt-total')).toContainText('₹368')
})

test('theme persists and the account form can show its password', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Switch to light mode' }).click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Sign in' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Create an account' }).click()
  await expect(page.getByRole('dialog', { name: 'Create an account' })).toBeVisible()
  await page.getByLabel('Password', { exact: true }).fill('visible-test-password')
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Hide password' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password')
  await page.screenshot({ path: testInfo.outputPath('account-dark.png') })
})

test('the printed receipt shows items and the total without the chat', async ({ page }, { project }) => {
  await page.goto('/tour')
  await page.getByRole('button', { name: /something spicy under/i }).click()
  await page.getByRole('button', { name: 'Send message' }).click()
  await page.getByRole('button', { name: /Confirm sample order/ }).click()
  if (project.name === 'phone') await page.getByRole('button', { name: /View receipt/ }).click()
  await expect(page.getByRole('heading', { name: 'Your receipt' })).toBeVisible()
  const tear = page.getByRole('button', { name: 'Tear off' })
  await tear.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Paper detached', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Feed again' }).click()
  await expect(tear).toBeVisible()
  if (project.name === 'desktop') {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const grip = page.locator('.desktop-slip .receipt-grip')
    await grip.scrollIntoViewIfNeeded()
    const box = await grip.boundingBox()
    expect(box).not.toBeNull()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 75, { steps: 6 })
    await page.mouse.up()
    await expect(page.getByText('Paper detached', { exact: true })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Print receipt' })).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  const receipt = page.locator('.desktop-slip')
  await expect(receipt).toBeVisible()
  await expect(receipt).toContainText('Mysore Masala Dosa')
  await expect(receipt.locator('.receipt-total')).toContainText('₹272')
  await expect(page.getByRole('button', { name: 'Print receipt' })).toHaveCount(0)
  await expect(receipt.locator('.printer-body')).toBeHidden()
  await expect(page.locator('.conversation')).toBeHidden()
})
