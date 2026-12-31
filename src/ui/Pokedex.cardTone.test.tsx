import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Pokedex } from './Pokedex';

vi.mock('./useOwnedPets', () => ({ useOwnedPets: () => ({ owned: [{gameId:3001}] }) }));
vi.mock('./accountFilterStore', () => ({ useAccountFilter: () => ({ excluded: new Set() }) }));
afterEach(cleanup);

test('only collected forms use full-card tone without a checkmark', () => {
  render(<Pokedex />);
  const card = screen.getByTestId('pokedex-card-pet_000001');
  expect(card.textContent).not.toContain('✓');
  expect(card).toHaveAttribute('data-owned','true');
  expect(card.textContent).toContain('已拥有');
  expect(screen.getByTestId('pokedex-card-pet_000004')).not.toHaveAttribute('data-owned','true');
});

test('panelFill host must generate a measurable box', () => {
  const css = readFileSync('src/index.css', 'utf8');
  expect(css.match(/\.dex \.panel \.pokedex-filters\s*\{[^}]+\}/)?.[0]).toContain('display: block');
});
