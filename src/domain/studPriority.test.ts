import { describe, expect, test } from 'vitest';
import { eggGroupNames, species } from '../data/catalog';
import { PRIORITY_STUD_IDS, buildPriorityStuds, priorityStudRank } from './studPriority';

describe('种公优先推荐清单', () => {
  test('按用户给定顺序返回 7 只桥接种公，并恰好覆盖全部 14 个可孵蛋组', () => {
    expect([...PRIORITY_STUD_IDS]).toEqual([3814, 3386, 3678, 3044, 3183, 3593, 3367]);
    const studs = buildPriorityStuds(species, eggGroupNames);
    expect(studs.map((item) => item.gameId)).toEqual([...PRIORITY_STUD_IDS]);
    const groups = new Set(studs.flatMap((item) => item.groups));
    expect([...groups].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    for (const stud of studs) {
      expect(stud.groups).toHaveLength(2);
      expect(stud.groupLabels).toHaveLength(2);
      expect(stud.displayName).not.toBe('');
    }
  });

  test('清单顺序决定优先级，清单外的物种排在最后', () => {
    expect(priorityStudRank(3814)).toBe(0);
    expect(priorityStudRank(3367)).toBe(6);
    expect(priorityStudRank(3183)).toBeLessThan(priorityStudRank(3593));
    expect(priorityStudRank(1)).toBe(Number.MAX_SAFE_INTEGER);
  });
});
