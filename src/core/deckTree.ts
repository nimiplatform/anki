import { isCardDue } from './fsrs';
import type { Deck, Flashcard } from './types';

export interface DeckCounts {
  readonly newCount: number;
  readonly learningCount: number;
  readonly reviewDueCount: number;
  readonly dueTotal: number;
  readonly totalCount: number;
  readonly suspendedCount: number;
}

export interface DeckTreeNode {
  readonly key: string;
  readonly fullName: string;
  readonly segment: string;
  readonly depth: number;
  readonly deck: Deck | null;
  readonly counts: DeckCounts;
  readonly children: readonly DeckTreeNode[];
}

export function normalizeDeckName(raw: string): string {
  return raw
    .split('::')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('::');
}

export function getDeckIdsUnderPath(
  decks: readonly Deck[],
  deckPathOrId: string,
): Set<string> {
  const byId = decks.find((d) => d.id === deckPathOrId);
  const targetName = byId ? byId.name : normalizeDeckName(deckPathOrId);
  const prefix = `${targetName}::`;
  const ids = new Set<string>();
  for (const deck of decks) {
    if (deck.name === targetName || deck.name.startsWith(prefix)) {
      ids.add(deck.id);
    }
  }
  return ids;
}

export function computeDeckCounts(
  cards: readonly Flashcard[],
  now: Date = new Date(),
): DeckCounts {
  let newCount = 0;
  let learningCount = 0;
  let reviewDueCount = 0;
  let suspendedCount = 0;

  for (const card of cards) {
    if (card.suspended) {
      suspendedCount += 1;
      continue;
    }
    if (card.fsrs.state === 'new') {
      newCount += 1;
    } else if (card.fsrs.state === 'learning' || card.fsrs.state === 'relearning') {
      if (isCardDue(card, now)) {
        learningCount += 1;
      }
    } else if (card.fsrs.state === 'review') {
      if (isCardDue(card, now)) {
        reviewDueCount += 1;
      }
    }
  }

  return {
    newCount,
    learningCount,
    reviewDueCount,
    dueTotal: newCount + learningCount + reviewDueCount,
    totalCount: cards.length,
    suspendedCount,
  };
}

interface MutableNode {
  key: string;
  fullName: string;
  segment: string;
  depth: number;
  deck: Deck | null;
  directCards: Flashcard[];
  children: Map<string, MutableNode>;
}

/**
 * Builds an authentic Anki hierarchical `::` deck tree with rolled-up New / Learn / Due counts.
 */
export function buildDeckTree(
  decks: readonly Deck[],
  cards: readonly Flashcard[],
  now: Date = new Date(),
): DeckTreeNode[] {
  const cardsByDeckId = new Map<string, Flashcard[]>();
  for (const card of cards) {
    const list = cardsByDeckId.get(card.deckId) ?? [];
    list.push(card);
    cardsByDeckId.set(card.deckId, list);
  }

  const roots = new Map<string, MutableNode>();

  for (const deck of decks) {
    const segments = normalizeDeckName(deck.name).split('::').filter(Boolean);
    if (segments.length === 0) continue;

    let levelMap = roots;
    let runningPath = '';
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      runningPath = runningPath ? `${runningPath}::${seg}` : seg;
      let node = levelMap.get(seg);
      if (!node) {
        node = {
          key: runningPath,
          fullName: runningPath,
          segment: seg,
          depth: i,
          deck: null,
          directCards: [],
          children: new Map(),
        };
        levelMap.set(seg, node);
      }
      if (i === segments.length - 1) {
        node.deck = deck;
        node.directCards.push(...(cardsByDeckId.get(deck.id) ?? []));
      }
      levelMap = node.children;
    }
  }

  const finalize = (node: MutableNode): { readonly treeNode: DeckTreeNode; readonly allCards: Flashcard[] } => {
    const childResults = [...node.children.values()]
      .sort((a, b) => a.segment.localeCompare(b.segment))
      .map(finalize);

    const allCards = [...node.directCards];
    for (const child of childResults) {
      allCards.push(...child.allCards);
    }

    return {
      allCards,
      treeNode: {
        key: node.key,
        fullName: node.fullName,
        segment: node.segment,
        depth: node.depth,
        deck: node.deck,
        counts: computeDeckCounts(allCards, now),
        children: childResults.map((c) => c.treeNode),
      },
    };
  };

  return [...roots.values()]
    .sort((a, b) => a.segment.localeCompare(b.segment))
    .map((n) => finalize(n).treeNode);
}
