import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('mother cards restore a full 48px avatar between metadata and name', () => {
  const css = readFileSync('src/index.css','utf8')
  const avatar = css.split('.mother-card-slot [data-testid="pet-card-avatar"] {')[1].split('}')[0]
  expect(avatar).toContain('width: 48px')
  expect(avatar).toContain('height: 48px')
  const name = css.split('.mother-card-slot > article > h3 {')[1].split('}')[0]
  expect(Number(name.match(/top: (\d+)px/)?.[1])).toBeGreaterThanOrEqual(Number(avatar.match(/top: (\d+)px/)?.[1]) + 48)
})
