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
