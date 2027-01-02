import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import localAvatarIcons from '../../data/pokedexAvatarIcons.json';
import { PokedexAvatar, pokedexLocalAvatarUrl } from './PokedexAvatar';

const LOCAL_AVATAR_GAME_IDS = [
  3831, 3907, 3908, 3909, 3910, 3911, 5075, 5076, 5078, 5079, 5080, 5081,
] as const;

describe('图鉴新形态头像本地资源', () => {
  test('官方 CDN 缺失 / 旧外站映射的新形态全部指向站内头像', () => {
    for (const gameId of LOCAL_AVATAR_GAME_IDS) {
      expect(pokedexLocalAvatarUrl(gameId)).toBe(`/ui/pokedex/avatars/${gameId}.png`);
    }
    expect(Object.keys(localAvatarIcons)).toHaveLength(LOCAL_AVATAR_GAME_IDS.length);
    expect(pokedexLocalAvatarUrl(3115)).toBeNull();
    expect(pokedexLocalAvatarUrl(null)).toBeNull();
  });

  test('风铃鲨（冲浪的样子）直接出本地头像，不走外站；本地图失败退回首字占位', () => {
    render(<PokedexAvatar gameId={3909} name="风铃鲨" size={72} />);
    const image = screen.getByTestId('pokedex-local-avatar');
    expect(image).toHaveAttribute('src', '/ui/pokedex/avatars/3909.png');
    expect(image).toHaveAttribute('width', '72');
    expect(image).toHaveAttribute('height', '72');
    fireEvent.error(image);
    expect(screen.queryByTestId('pokedex-local-avatar')).toBeNull();
    expect(screen.getByTestId('pet-avatar-fallback')).toHaveTextContent('风');
  });

  test('普通形态仍交给统一 PetAvatar，不改变官方头像链路', () => {
    render(<PokedexAvatar gameId={3115} name="风铃鲨" size={72} />);
    expect(screen.queryByTestId('pokedex-local-avatar')).toBeNull();
    expect(screen.getByTestId('pet-avatar')).toHaveAttribute(
      'src',
      'https://game.gtimg.cn/images/rocom/rocodata/jingling/3115/icon.png',
    );
  });
});
