import { PlacementMethod } from '../enums/placement-method.enum';
import { PlacementSide } from '../enums/placement-side.enum';
import type { BinaryTreeReader, PlacedNode } from './binary-placement.strategy';
import { BreadthFirstLeftFirstStrategy } from './breadth-first-left-first.strategy';

const SPONSOR: PlacedNode = { internalId: 'A', publicId: 'RKA', depth: 0, ancestors: [] };

class FakeTree implements BinaryTreeReader {
  private readonly children = new Map<string, { left: PlacedNode | null; right: PlacedNode | null }>();

  add(parent: PlacedNode, side: PlacementSide, node: PlacedNode): PlacedNode {
    const current = this.children.get(parent.internalId) ?? { left: null, right: null };
    if (side === PlacementSide.Left) {
      current.left = node;
    } else {
      current.right = node;
    }
    this.children.set(parent.internalId, current);
    return node;
  }

  async getChildren(parentInternalId: string): Promise<{ left: PlacedNode | null; right: PlacedNode | null }> {
    return this.children.get(parentInternalId) ?? { left: null, right: null };
  }
}

const node = (internalId: string, depth: number, ancestors: string[]): PlacedNode => ({
  internalId,
  publicId: `RK${internalId}`,
  depth,
  ancestors,
});

describe('BreadthFirstLeftFirstStrategy', () => {
  const strategy = new BreadthFirstLeftFirstStrategy();

  it('places DIRECT on the preferred LEFT side of an empty sponsor', async () => {
    const tree = new FakeTree();
    const decision = await strategy.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Left },
      tree,
    );

    expect(decision).toEqual({
      parent: { internalId: 'A', publicId: 'RKA' },
      side: PlacementSide.Left,
      method: PlacementMethod.Direct,
      depth: 1,
      ancestors: ['A'],
    });
  });

  it('places DIRECT on the preferred RIGHT side when selected', async () => {
    const tree = new FakeTree();
    const decision = await strategy.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Right },
      tree,
    );

    expect(decision).toMatchObject({
      parent: { internalId: 'A' },
      side: PlacementSide.Right,
      method: PlacementMethod.Direct,
      depth: 1,
    });
  });

  it('spills over to the first open LEFT slot of the selected branch', async () => {
    const tree = new FakeTree();
    const b = node('B', 1, ['A']);
    tree.add(SPONSOR, PlacementSide.Left, b);

    const decision = await strategy.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Left },
      tree,
    );

    expect(decision).toEqual({
      parent: { internalId: 'B', publicId: 'RKB' },
      side: PlacementSide.Left,
      method: PlacementMethod.Spillover,
      depth: 2,
      ancestors: ['A', 'B'],
    });
  });

  it('inspects LEFT before RIGHT at each level', async () => {
    const tree = new FakeTree();
    const b = node('B', 1, ['A']);
    tree.add(SPONSOR, PlacementSide.Left, b);
    const d = node('D', 2, ['A', 'B']);
    tree.add(b, PlacementSide.Left, d);

    const decision = await strategy.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Left },
      tree,
    );

    expect(decision).toMatchObject({
      parent: { internalId: 'B' },
      side: PlacementSide.Right,
      method: PlacementMethod.Spillover,
      depth: 2,
    });
  });

  it('takes the first open slot in level order (LEFT before RIGHT within a node)', async () => {
    const tree = new FakeTree();
    const b = node('B', 1, ['A']);
    tree.add(SPONSOR, PlacementSide.Left, b);
    const d = node('D', 2, ['A', 'B']);
    const e = node('E', 2, ['A', 'B']);
    tree.add(b, PlacementSide.Left, d);
    tree.add(b, PlacementSide.Right, e);
    const f = node('F', 3, ['A', 'B', 'D']);
    tree.add(d, PlacementSide.Left, f);

    const decision = await strategy.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Left },
      tree,
    );

    // Level order: B.LEFT, B.RIGHT (both taken), then D.LEFT (taken), D.RIGHT (open).
    expect(decision).toMatchObject({
      parent: { internalId: 'D' },
      side: PlacementSide.Right,
      method: PlacementMethod.Spillover,
      depth: 3,
      ancestors: ['A', 'B', 'D'],
    });
  });

  it('falls back to the opposite branch only when the preferred branch is exhausted', async () => {
    const bounded = new BreadthFirstLeftFirstStrategy(2);
    const tree = new FakeTree();
    const b = node('B', 1, ['A']);
    const c = node('C', 1, ['A']);
    tree.add(SPONSOR, PlacementSide.Left, b);
    // Right branch is empty; left branch is filled to the depth bound.
    tree.add(b, PlacementSide.Left, node('D', 2, ['A', 'B']));
    tree.add(b, PlacementSide.Right, node('E', 2, ['A', 'B']));

    const decision = await bounded.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Left },
      tree,
    );

    expect(decision).toMatchObject({
      parent: { internalId: 'A' },
      side: PlacementSide.Right,
      method: PlacementMethod.Direct,
      depth: 1,
    });
    expect(c.internalId).toBe('C');
  });

  it('returns null when no position is available within the depth bound', async () => {
    const bounded = new BreadthFirstLeftFirstStrategy(2);
    const tree = new FakeTree();
    const b = node('B', 1, ['A']);
    const c = node('C', 1, ['A']);
    tree.add(SPONSOR, PlacementSide.Left, b);
    tree.add(SPONSOR, PlacementSide.Right, c);
    tree.add(b, PlacementSide.Left, node('D', 2, ['A', 'B']));
    tree.add(b, PlacementSide.Right, node('E', 2, ['A', 'B']));
    tree.add(c, PlacementSide.Left, node('F', 2, ['A', 'C']));
    tree.add(c, PlacementSide.Right, node('G', 2, ['A', 'C']));

    const decision = await bounded.selectPosition(
      { sponsor: { internalId: 'A', publicId: 'RKA' }, sponsorPlacement: null, preferredSide: PlacementSide.Left },
      tree,
    );

    expect(decision).toBeNull();
  });

  it('places directly under the sponsor when the sponsor itself is placed', async () => {
    const tree = new FakeTree();
    const sponsor: PlacedNode = node('B', 1, ['A']);

    const decision = await strategy.selectPosition(
      { sponsor: { internalId: 'B', publicId: 'RKB' }, sponsorPlacement: sponsor, preferredSide: PlacementSide.Left },
      tree,
    );

    expect(decision).toEqual({
      parent: { internalId: 'B', publicId: 'RKB' },
      side: PlacementSide.Left,
      method: PlacementMethod.Direct,
      depth: 2,
      ancestors: ['A', 'B'],
    });
  });
});