import { ACTION, DECK_COUNTS, NUM_RANKS } from "./neural-v5-model.js";
import type { NeuralV5PublicState, RankAction } from "./neural-v5-model.js";

const ENDGAME_LL_WIN = 1;
const ENDGAME_FM_WIN = 2;
const MAX_ENDGAME_PLY = 60;
const MAX_ACTIONS = 1024;
const NO_COUNTS = new Uint8Array(NUM_RANKS);

function countTotal(c: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < c.length; i += 1) n += c[i]!;
  return n;
}

export function makePassAction(): RankAction {
  return {
    type: ACTION.PASS,
    main_rank: 0,
    chain_len: 0,
    num_cards: 0,
    c: new Uint8Array(NUM_RANKS),
  };
}

function makeAction(
  type: number,
  mainRank: number,
  chainLen: number,
  numCards: number,
  c: Uint8Array,
): RankAction {
  return { type, main_rank: mainRank, chain_len: chainLen, num_cards: numCards, c };
}

function isSeqOf(c: Uint8Array, amount: number, k: number): number {
  let start = -1;
  for (let r = 0; r < NUM_RANKS; r += 1) {
    const v = c[r]!;
    if (v !== 0 && v !== amount) return -1;
    if (v === amount && start < 0) start = r;
  }
  if (start < 0 || start + k > 12) return -1;
  for (let r = start; r < start + k; r += 1) {
    if (c[r] !== amount) return -1;
  }
  return start;
}

export function classifyRankCounts(c: Uint8Array): RankAction | null {
  const n = countTotal(c);
  if (n <= 0) return null;
  if (n === 2 && c[13] === 1 && c[14] === 1) {
    return makeAction(ACTION.ROCKET, 14, 1, 2, c.slice());
  }
  if (n === 4) {
    for (let r = 0; r <= 12; r += 1) {
      if (c[r] === 4) return makeAction(ACTION.BOMB, r, 1, 4, c.slice());
    }
  }
  if (n === 1) {
    for (let r = 0; r < NUM_RANKS; r += 1) {
      if (c[r] === 1) return makeAction(ACTION.SINGLE, r, 1, 1, c.slice());
    }
  }
  if (n === 2) {
    for (let r = 0; r <= 12; r += 1) {
      if (c[r] === 2) return makeAction(ACTION.PAIR, r, 1, 2, c.slice());
    }
  }
  if (n === 3) {
    for (let r = 0; r <= 12; r += 1) {
      if (c[r] === 3) return makeAction(ACTION.TRIPLE, r, 1, 3, c.slice());
    }
  }
  if (n === 4) {
    for (let core = 0; core <= 12; core += 1) {
      if (c[core] !== 3) continue;
      for (let q = 0; q < NUM_RANKS; q += 1) {
        if (q !== core && c[q] === 1) return makeAction(ACTION.TRIPLE_1, core, 1, 4, c.slice());
      }
    }
  }
  if (n === 5) {
    for (let core = 0; core <= 12; core += 1) {
      if (c[core] !== 3) continue;
      for (let q = 0; q <= 12; q += 1) {
        if (q !== core && c[q] === 2) return makeAction(ACTION.TRIPLE_2, core, 1, 5, c.slice());
      }
    }
  }
  if (n >= 5 && n <= 12) {
    const start = isSeqOf(c, 1, n);
    if (start >= 0) return makeAction(ACTION.STRAIGHT, start, n, n, c.slice());
  }
  if (n >= 6 && n <= 20 && (n & 1) === 0) {
    const k = n >> 1;
    if (k >= 3 && k <= 10) {
      const start = isSeqOf(c, 2, k);
      if (start >= 0) return makeAction(ACTION.PAIR_STRAIGHT, start, k, n, c.slice());
    }
  }
  if (n >= 6 && n <= 18 && n % 3 === 0) {
    const k = (n / 3) | 0;
    if (k >= 2 && k <= 6) {
      const start = isSeqOf(c, 3, k);
      if (start >= 0) return makeAction(ACTION.AIRPLANE, start, k, n, c.slice());
    }
  }
  if (n >= 8 && n <= 20 && n % 4 === 0) {
    const k = n >> 2;
    if (k >= 2 && k <= 5) {
      const tr: number[] = [];
      for (let r = 0; r <= 12; r += 1) {
        if (c[r]! >= 3) tr.push(r);
      }
      const tr0 = tr[0];
      if (tr.length === k && tr0 !== undefined && tr0 + k <= 12) {
        let ok = true;
        for (let i = 0; i < k; i += 1) {
          if (c[tr[i]!] !== 3 || (i > 0 && tr[i] !== tr0 + i)) ok = false;
        }
        if (ok) {
          let wings = 0;
          for (let r = 0; r < NUM_RANKS; r += 1) {
            if (r >= tr0 && r < tr0 + k) continue;
            if (c[r]! > 2) ok = false;
            wings += c[r]!;
          }
          if (wings === k && !(c[13]! && c[14]!) && ok) {
            return makeAction(ACTION.AIRPLANE_1, tr0, k, n, c.slice());
          }
        }
      }
    }
  }
  if (n >= 10 && n <= 20 && n % 5 === 0) {
    const k = (n / 5) | 0;
    if (k >= 2 && k <= 4) {
      const tr: number[] = [];
      for (let r = 0; r <= 12; r += 1) {
        if (c[r]! >= 3) tr.push(r);
      }
      const tr0 = tr[0];
      if (tr.length === k && tr0 !== undefined && tr0 + k <= 12) {
        let ok = true;
        for (let i = 0; i < k; i += 1) {
          if (c[tr[i]!] !== 3 || (i > 0 && tr[i] !== tr0 + i)) ok = false;
        }
        let wp = 0;
        for (let r = 0; r < NUM_RANKS; r += 1) {
          if (r >= tr0 && r < tr0 + k) continue;
          const v = c[r]!;
          if (v === 0) continue;
          if (v !== 2) ok = false;
          else wp += 1;
        }
        if (ok && wp === k) return makeAction(ACTION.AIRPLANE_2, tr0, k, n, c.slice());
      }
    }
  }
  if (n === 6) {
    let core = -1;
    for (let r = 0; r <= 12; r += 1) {
      if (c[r] === 4) {
        core = r;
        break;
      }
    }
    if (core >= 0) {
      let nw = 0;
      let pairRank = -1;
      let w0 = -1;
      let w1 = -1;
      let bad = false;
      for (let r = 0; r < NUM_RANKS; r += 1) {
        const v = c[r]!;
        if (r === core || v === 0) continue;
        if (v > 2) {
          bad = true;
          break;
        }
        if (v === 2) {
          if (pairRank >= 0) bad = true;
          pairRank = r;
        } else {
          if (nw === 0) w0 = r;
          else if (nw === 1) w1 = r;
          nw += 1;
        }
      }
      if (!bad) {
        if (pairRank >= 0 && pairRank <= 12 && nw === 0) {
          return makeAction(ACTION.FOUR_2_SINGLES, core, 1, 6, c.slice());
        }
        if (pairRank < 0 && nw === 2 && !(w0 === 13 && w1 === 14)) {
          return makeAction(ACTION.FOUR_2_SINGLES, core, 1, 6, c.slice());
        }
      }
    }
  }
  if (n === 8) {
    let core = -1;
    for (let r = 0; r <= 12; r += 1) {
      if (c[r] === 4) {
        core = r;
        break;
      }
    }
    if (core >= 0) {
      let pairs = 0;
      let bad = false;
      for (let r = 0; r < NUM_RANKS; r += 1) {
        if (r === core || c[r] === 0) continue;
        if (c[r] !== 2) {
          bad = true;
          break;
        }
        pairs += 1;
      }
      if (!bad && pairs === 2) return makeAction(ACTION.FOUR_2_PAIRS, core, 1, 8, c.slice());
    }
  }
  return null;
}

export function canBeatRankAction(a: RankAction, prev: RankAction): boolean {
  if (a.type === ACTION.PASS) return false;
  if (prev.type === ACTION.PASS) return true;
  if (a.type === ACTION.ROCKET) return true;
  if (prev.type === ACTION.ROCKET) return false;
  if (a.type === ACTION.BOMB) {
    return prev.type !== ACTION.BOMB || a.main_rank > prev.main_rank;
  }
  if (prev.type === ACTION.BOMB) return false;
  return a.type === prev.type && a.chain_len === prev.chain_len && a.main_rank > prev.main_rank;
}

export function generateRankLegalActions(hand: Uint8Array, lastPlay: RankAction): RankAction[] {
  const out: RankAction[] = [];
  const leading = lastPlay.type === ACTION.PASS;
  if (!leading) out.push(makePassAction());

  const addVec = (
    type: number,
    mainRank: number,
    chainLen: number,
    numCards: number,
    vec: Uint8Array,
  ): void => {
    out.push(makeAction(type, mainRank, chainLen, numCards, vec));
  };
  const want = (t: number): boolean => leading || lastPlay.type === t;
  const minRank = (t: number): number => (leading || lastPlay.type !== t ? -1 : lastPlay.main_rank);

  if (want(ACTION.SINGLE)) {
    const mr = minRank(ACTION.SINGLE);
    for (let r = mr + 1; r < NUM_RANKS; r += 1) {
      if (hand[r]! < 1) continue;
      const v = new Uint8Array(NUM_RANKS);
      v[r] = 1;
      addVec(ACTION.SINGLE, r, 1, 1, v);
    }
  }

  if (want(ACTION.PAIR)) {
    const mr = minRank(ACTION.PAIR);
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! < 2) continue;
      const v = new Uint8Array(NUM_RANKS);
      v[r] = 2;
      addVec(ACTION.PAIR, r, 1, 2, v);
    }
  }

  if (want(ACTION.TRIPLE)) {
    const mr = minRank(ACTION.TRIPLE);
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! < 3) continue;
      const v = new Uint8Array(NUM_RANKS);
      v[r] = 3;
      addVec(ACTION.TRIPLE, r, 1, 3, v);
    }
  }

  if (want(ACTION.TRIPLE_1)) {
    const mr = minRank(ACTION.TRIPLE_1);
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! < 3) continue;
      for (let q = 0; q < NUM_RANKS; q += 1) {
        if (q === r || hand[q]! < 1) continue;
        const v = new Uint8Array(NUM_RANKS);
        v[r] = 3;
        v[q] = 1;
        addVec(ACTION.TRIPLE_1, r, 1, 4, v);
      }
    }
  }

  if (want(ACTION.TRIPLE_2)) {
    const mr = minRank(ACTION.TRIPLE_2);
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! < 3) continue;
      for (let q = 0; q <= 12; q += 1) {
        if (q === r || hand[q]! < 2) continue;
        const v = new Uint8Array(NUM_RANKS);
        v[r] = 3;
        v[q] = 2;
        addVec(ACTION.TRIPLE_2, r, 1, 5, v);
      }
    }
  }

  if (want(ACTION.STRAIGHT)) {
    const kMin = leading ? 5 : lastPlay.chain_len;
    const kMax = leading ? 12 : lastPlay.chain_len;
    const mr = minRank(ACTION.STRAIGHT);
    for (let k = kMin; k <= kMax; k += 1) {
      for (let s = mr + 1; s + k <= 12; s += 1) {
        let ok = true;
        for (let r = s; r < s + k; r += 1) {
          if (hand[r]! < 1) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const v = new Uint8Array(NUM_RANKS);
        for (let r = s; r < s + k; r += 1) v[r] = 1;
        addVec(ACTION.STRAIGHT, s, k, k, v);
      }
    }
  }

  if (want(ACTION.PAIR_STRAIGHT)) {
    const kMin = leading ? 3 : lastPlay.chain_len;
    const kMax = leading ? 10 : lastPlay.chain_len;
    const mr = minRank(ACTION.PAIR_STRAIGHT);
    for (let k = kMin; k <= kMax; k += 1) {
      for (let s = mr + 1; s + k <= 12; s += 1) {
        let ok = true;
        for (let r = s; r < s + k; r += 1) {
          if (hand[r]! < 2) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const v = new Uint8Array(NUM_RANKS);
        for (let r = s; r < s + k; r += 1) v[r] = 2;
        addVec(ACTION.PAIR_STRAIGHT, s, k, k * 2, v);
      }
    }
  }

  const genAir = (airType: number, wingType: number): void => {
    if (!want(airType)) return;
    const kMin = leading ? 2 : lastPlay.chain_len;
    const maxK = wingType === 0 ? 6 : wingType === 1 ? 5 : 4;
    const kMax = leading ? maxK : lastPlay.chain_len;
    const mr = minRank(airType);
    for (let k = kMin; k <= kMax; k += 1) {
      for (let s = mr + 1; s + k <= 12; s += 1) {
        let ok = true;
        for (let r = s; r < s + k; r += 1) {
          if (hand[r]! < 3) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        if (wingType === 0) {
          const v = new Uint8Array(NUM_RANKS);
          for (let r = s; r < s + k; r += 1) v[r] = 3;
          addVec(ACTION.AIRPLANE, s, k, k * 3, v);
        } else if (wingType === 1) {
          const base = new Uint8Array(NUM_RANKS);
          for (let r = s; r < s + k; r += 1) base[r] = 3;
          const avail: number[] = [];
          for (let r = 0; r < NUM_RANKS; r += 1) {
            if (r >= s && r < s + k) continue;
            if (hand[r]! >= 1) avail.push(r);
          }
          const pickSingles = (idx: number, need: number, cur: Uint8Array): void => {
            if (need === 0) {
              if (cur[13]! > 0 && cur[14]! > 0) return;
              addVec(ACTION.AIRPLANE_1, s, k, k * 4, cur.slice());
              return;
            }
            if (idx >= avail.length || out.length >= MAX_ACTIONS) return;
            const r = avail[idx]!;
            const maxTake = Math.min(2, hand[r]!, need);
            for (let t = maxTake; t >= 0; t -= 1) {
              cur[r] = t;
              pickSingles(idx + 1, need - t, cur);
            }
            cur[r] = 0;
          };
          pickSingles(0, k, base);
        } else {
          const base = new Uint8Array(NUM_RANKS);
          for (let r = s; r < s + k; r += 1) base[r] = 3;
          const avail: number[] = [];
          for (let r = 0; r <= 12; r += 1) {
            if (r >= s && r < s + k) continue;
            if (hand[r]! >= 2) avail.push(r);
          }
          const pickPairs = (idx: number, need: number, cur: Uint8Array): void => {
            if (need === 0) {
              addVec(ACTION.AIRPLANE_2, s, k, k * 5, cur.slice());
              return;
            }
            if (idx >= avail.length || out.length >= MAX_ACTIONS) return;
            if (avail.length - idx < need) return;
            const r = avail[idx]!;
            cur[r] = 2;
            pickPairs(idx + 1, need - 1, cur);
            cur[r] = 0;
            pickPairs(idx + 1, need, cur);
          };
          pickPairs(0, k, base);
        }
      }
    }
  };
  genAir(ACTION.AIRPLANE, 0);
  genAir(ACTION.AIRPLANE_1, 1);
  genAir(ACTION.AIRPLANE_2, 2);

  if (want(ACTION.FOUR_2_SINGLES)) {
    const mr = minRank(ACTION.FOUR_2_SINGLES);
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! < 4) continue;
      for (let a = 0; a < NUM_RANKS; a += 1) {
        const ha = hand[a]!;
        if (a === r || ha < 1) continue;
        if (ha >= 2 && a <= 12) {
          const v = new Uint8Array(NUM_RANKS);
          v[r] = 4;
          v[a] = 2;
          addVec(ACTION.FOUR_2_SINGLES, r, 1, 6, v);
        }
        for (let b = a + 1; b < NUM_RANKS; b += 1) {
          if (b === r || hand[b]! < 1) continue;
          if (a === 13 && b === 14) continue;
          const v = new Uint8Array(NUM_RANKS);
          v[r] = 4;
          v[a] = 1;
          v[b] = 1;
          addVec(ACTION.FOUR_2_SINGLES, r, 1, 6, v);
        }
      }
    }
  }

  if (want(ACTION.FOUR_2_PAIRS)) {
    const mr = minRank(ACTION.FOUR_2_PAIRS);
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! < 4) continue;
      for (let a = 0; a <= 12; a += 1) {
        if (a === r || hand[a]! < 2) continue;
        for (let b = a + 1; b <= 12; b += 1) {
          if (b === r || hand[b]! < 2) continue;
          const v = new Uint8Array(NUM_RANKS);
          v[r] = 4;
          v[a] = 2;
          v[b] = 2;
          addVec(ACTION.FOUR_2_PAIRS, r, 1, 8, v);
        }
      }
    }
  }

  if (lastPlay.type !== ACTION.ROCKET) {
    const mr = lastPlay.type === ACTION.BOMB ? lastPlay.main_rank : -1;
    for (let r = mr + 1; r <= 12; r += 1) {
      if (hand[r]! !== 4) continue;
      const v = new Uint8Array(NUM_RANKS);
      v[r] = 4;
      addVec(ACTION.BOMB, r, 1, 4, v);
    }
  }

  if (hand[13]! >= 1 && hand[14]! >= 1) {
    const v = new Uint8Array(NUM_RANKS);
    v[13] = 1;
    v[14] = 1;
    addVec(ACTION.ROCKET, 14, 1, 2, v);
  }

  return out;
}

export interface UniformRng {
  uniform01(): number;
}

export class Mulberry32 implements UniformRng {
  state: number;

  constructor(seed: number) {
    this.state = (seed | 0) >>> 0;
  }

  nextU32(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  uniform01(): number {
    return (this.nextU32() + 0.5) / 4294967296.0;
  }
}

interface WeightedRank {
  rank: number;
  key: number;
}

export function sampleNeuralWorld(
  state: NeuralV5PublicState,
  seat: number,
  beliefProbs: ArrayLike<number> | null,
  rng: UniformRng,
  outNext: Uint8Array,
  outPrev: Uint8Array,
): boolean {
  const nxt = (seat + 1) % 3;
  const prv = (seat + 2) % 3;
  let remNxt = state.handSizes[nxt]!;
  let remPrv = state.handSizes[prv]!;
  outNext.fill(0);
  outPrev.fill(0);

  const pool = new Uint8Array(NUM_RANKS);
  let poolTotal = 0;

  for (let r = 0; r < NUM_RANKS; r += 1) {
    let u = DECK_COUNTS[r]! - state.playedCounts[r]! - state.ownHand[r]!;
    if (u < 0) u = 0;
    let locked = 0;
    const bottom = state.bottomUnplayed[r]!;
    if (nxt === state.landlordSeat && bottom > 0) {
      locked = Math.min(u, Math.min(bottom, remNxt));
      outNext[r] = locked;
      remNxt -= locked;
    } else if (prv === state.landlordSeat && bottom > 0) {
      locked = Math.min(u, Math.min(bottom, remPrv));
      outPrev[r] = locked;
      remPrv -= locked;
    }
    pool[r] = u - locked;
    poolTotal += u - locked;
  }

  if (remNxt < 0 || remPrv < 0 || remNxt + remPrv !== poolTotal) return false;
  if (poolTotal === 0) return true;

  const items: WeightedRank[] = [];
  for (let r = 0; r < NUM_RANKS; r += 1) {
    const cnt = pool[r]!;
    if (cnt === 0) continue;
    let p = beliefProbs === null ? 0.5 : beliefProbs[r]!;
    if (p < 0.02) p = 0.02;
    else if (p > 0.98) p = 0.98;
    const logit = Math.log(p / (1.0 - p));
    for (let k = 0; k < cnt; k += 1) {
      const u = Math.max(1e-12, Math.min(1.0 - 1e-12, rng.uniform01()));
      const gumbel = -Math.log(-Math.log(u));
      items.push({ rank: r, key: logit + gumbel });
    }
  }
  items.sort((a, b) => b.key - a.key);
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (i < remNxt) outNext[item.rank] = outNext[item.rank]! + 1;
    else outPrev[item.rank] = outPrev[item.rank]! + 1;
  }
  return (
    countTotal(outNext) === state.handSizes[nxt]! &&
    countTotal(outPrev) === state.handSizes[prv]!
  );
}

export interface EndgameState {
  hands: [Uint8Array, Uint8Array, Uint8Array];
  sizes: Uint8Array;
  landlordSeat: number;
  currentSeat: number;
  lastType: number;
  lastMain: number;
  lastChain: number;
  lastPlayer: number;
  consecPasses: number;
}

export function cloneEndgameState(es: EndgameState): EndgameState {
  return {
    hands: [es.hands[0].slice(), es.hands[1].slice(), es.hands[2].slice()],
    sizes: es.sizes.slice(),
    landlordSeat: es.landlordSeat,
    currentSeat: es.currentSeat,
    lastType: es.lastType,
    lastMain: es.lastMain,
    lastChain: es.lastChain,
    lastPlayer: es.lastPlayer,
    consecPasses: es.consecPasses,
  };
}

export function applyEndgameAction(es: EndgameState, a: RankAction): number {
  const actor = es.currentSeat;
  if (a.type === ACTION.PASS) {
    es.consecPasses += 1;
    if (es.consecPasses >= 2) {
      const owner = es.lastPlayer >= 0 ? es.lastPlayer : actor;
      es.lastType = ACTION.PASS;
      es.lastMain = 0;
      es.lastChain = 0;
      es.lastPlayer = -1;
      es.consecPasses = 0;
      es.currentSeat = owner;
    } else {
      es.currentSeat = (actor + 1) % 3;
    }
    return -1;
  }
  const h = es.hands[actor]!;
  for (let r = 0; r < NUM_RANKS; r += 1) {
    const t = a.c[r]!;
    if (t > 0) h[r] = h[r]! >= t ? h[r]! - t : 0;
  }
  es.sizes[actor] = countTotal(h);
  es.lastType = a.type;
  es.lastMain = a.main_rank;
  es.lastChain = a.chain_len;
  es.lastPlayer = actor;
  es.consecPasses = 0;
  const size = es.sizes[actor]!;
  if (size === 0) return actor;
  es.currentSeat = (actor + 1) % 3;
  return -1;
}

interface ZobristPair {
  lo: Uint32Array;
  hi: Uint32Array;
}

interface ZobristTables {
  hand: ZobristPair;
  cur: ZobristPair;
  ll: ZobristPair;
  lt: ZobristPair;
  lm: ZobristPair;
  lc: ZobristPair;
  lp: ZobristPair;
  cp: ZobristPair;
}

let zobristCache: ZobristTables | null = null;

function makeZobristPair(n: number, rng: Mulberry32): ZobristPair {
  const lo = new Uint32Array(n);
  const hi = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) {
    lo[i] = rng.nextU32();
    hi[i] = rng.nextU32();
  }
  return { lo, hi };
}

function getZobrist(): ZobristTables {
  if (zobristCache !== null) return zobristCache;
  const rng = new Mulberry32(0x9e3779b9);
  zobristCache = {
    hand: makeZobristPair(3 * NUM_RANKS * 5, rng),
    cur: makeZobristPair(3, rng),
    ll: makeZobristPair(3, rng),
    lt: makeZobristPair(16, rng),
    lm: makeZobristPair(16, rng),
    lc: makeZobristPair(13, rng),
    lp: makeZobristPair(4, rng),
    cp: makeZobristPair(3, rng),
  };
  return zobristCache;
}

let hashLo = 0;
let hashHi = 0;

function hashEndgame(es: EndgameState): void {
  const z = getZobrist();
  let lo = 0;
  let hi = 0;
  for (let s = 0; s < 3; s += 1) {
    const h = es.hands[s]!;
    for (let r = 0; r < NUM_RANKS; r += 1) {
      const raw = h[r]!;
      const c = raw > 4 ? 4 : raw;
      const idx = (s * NUM_RANKS + r) * 5 + c;
      lo ^= z.hand.lo[idx]!;
      hi ^= z.hand.hi[idx]!;
    }
  }
  lo ^= z.cur.lo[es.currentSeat]!;
  hi ^= z.cur.hi[es.currentSeat]!;
  lo ^= z.ll.lo[es.landlordSeat]!;
  hi ^= z.ll.hi[es.landlordSeat]!;
  const lt = es.lastType;
  const lm = lt === ACTION.PASS ? 0 : es.lastMain;
  const lc = lt === ACTION.PASS ? 0 : es.lastChain;
  const lp = lt === ACTION.PASS ? -1 : es.lastPlayer;
  const cp = lt === ACTION.PASS ? 0 : es.consecPasses;
  lo ^= z.lt.lo[lt]!;
  hi ^= z.lt.hi[lt]!;
  lo ^= z.lm.lo[lm]!;
  hi ^= z.lm.hi[lm]!;
  lo ^= z.lc.lo[lc]!;
  hi ^= z.lc.hi[lc]!;
  lo ^= z.lp.lo[lp + 1]!;
  hi ^= z.lp.hi[lp + 1]!;
  lo ^= z.cp.lo[cp]!;
  hi ^= z.cp.hi[cp]!;
  hashLo = lo >>> 0;
  hashHi = hi >>> 0;
}

function moveOrderScore(es: EndgameState, a: RankAction, leading: boolean): number {
  if (leading) {
    if (a.type === ACTION.BOMB || a.type === ACTION.ROCKET) return 100000 + a.main_rank;
    if (a.num_cards >= 4) return 800000 + a.num_cards * 1000 - a.main_rank;
    return 400000 + a.num_cards * 500 - a.main_rank;
  }
  if (a.type === ACTION.PASS) {
    const sameTeam =
      es.lastPlayer >= 0 &&
      es.lastPlayer !== es.currentSeat &&
      (es.lastPlayer === es.landlordSeat) === (es.currentSeat === es.landlordSeat);
    return sameTeam ? 950000 : 200000;
  }
  if (a.type === ACTION.BOMB || a.type === ACTION.ROCKET) return 100000 + a.main_rank;
  return 700000 + a.num_cards * 1000 + a.main_rank * 10;
}

export class EndgameSolverV5 {
  readonly entries: number;
  readonly mask: number;
  readonly keyLo: Uint32Array;
  readonly keyHi: Uint32Array;
  readonly gen: Uint16Array;
  readonly val: Uint8Array;
  generation: number;
  nodes: number;
  nodeLimit: number;
  aborted: boolean;
  now: (() => number) | null;
  deadline: number;

  constructor(entries = 1 << 16) {
    const size = entries > 0 ? entries : 1 << 16;
    this.entries = size;
    this.mask = size - 1;
    this.keyLo = new Uint32Array(size);
    this.keyHi = new Uint32Array(size);
    this.gen = new Uint16Array(size);
    this.val = new Uint8Array(size);
    this.generation = 1;
    this.nodes = 0;
    this.nodeLimit = 10000;
    this.aborted = false;
    this.now = null;
    this.deadline = 0;
  }

  clear(): void {
    this.generation = (this.generation + 1) & 0xffff;
    if (this.generation === 0) {
      this.generation = 1;
      this.gen.fill(0);
    }
  }

  solve(
    es: EndgameState,
    nodeLimit: number,
    now: (() => number) | null,
    deadline: number,
  ): number {
    this.nodes = 0;
    this.nodeLimit = nodeLimit;
    this.aborted = false;
    this.now = now;
    this.deadline = deadline;
    const res = this._dfs(es, 0);
    if (this.aborted || res < 0) return -1;
    return res === ENDGAME_LL_WIN ? 1 : 0;
  }

  private _store(slot: number, lo: number, hi: number, value: number): void {
    this.keyLo[slot] = lo;
    this.keyHi[slot] = hi;
    this.gen[slot] = this.generation;
    this.val[slot] = value;
  }

  private _dfs(es: EndgameState, depth: number): number {
    if (this.aborted) return -1;
    if (this.nodes >= this.nodeLimit || depth >= MAX_ENDGAME_PLY) {
      this.aborted = true;
      return -1;
    }
    const clock = this.now;
    if (
      clock !== null &&
      this.deadline > 0 &&
      (this.nodes & 127) === 127 &&
      clock() >= this.deadline
    ) {
      this.aborted = true;
      return -1;
    }
    this.nodes += 1;

    const ll = es.landlordSeat;
    if (es.sizes[ll] === 0) return ENDGAME_LL_WIN;
    if (es.sizes[(ll + 1) % 3] === 0 || es.sizes[(ll + 2) % 3] === 0) return ENDGAME_FM_WIN;

    hashEndgame(es);
    const lo = hashLo;
    const hi = hashHi;
    const slot = lo & this.mask;
    if (this.gen[slot] === this.generation && this.keyLo[slot] === lo && this.keyHi[slot] === hi) {
      const v = this.val[slot]!;
      if (v === ENDGAME_LL_WIN || v === ENDGAME_FM_WIN) return v;
    }

    const cur = es.currentSeat;
    const lastPlay: RankAction = {
      type: es.lastType,
      main_rank: es.lastMain,
      chain_len: es.lastChain,
      num_cards: 0,
      c: NO_COUNTS,
    };

    const whole = classifyRankCounts(es.hands[cur]!);
    if (whole !== null && (lastPlay.type === ACTION.PASS || canBeatRankAction(whole, lastPlay))) {
      const winVal = cur === ll ? ENDGAME_LL_WIN : ENDGAME_FM_WIN;
      this._store(slot, lo, hi, winVal);
      return winVal;
    }

    const actions = generateRankLegalActions(es.hands[cur]!, lastPlay);
    if (actions.length === 0 || actions.length >= MAX_ACTIONS) {
      this.aborted = true;
      return -1;
    }
    const leading = lastPlay.type === ACTION.PASS;
    actions.sort((a, b) => moveOrderScore(es, b, leading) - moveOrderScore(es, a, leading));

    const isLL = cur === ll;
    for (let i = 0; i < actions.length; i += 1) {
      const action = actions[i]!;
      const child = cloneEndgameState(es);
      const w = applyEndgameAction(child, action);
      let val: number;
      if (w >= 0) {
        val = w === ll ? ENDGAME_LL_WIN : ENDGAME_FM_WIN;
      } else {
        val = this._dfs(child, depth + 1);
        if (this.aborted) return -1;
      }
      if (isLL) {
        if (val === ENDGAME_LL_WIN) {
          this._store(slot, lo, hi, ENDGAME_LL_WIN);
          return ENDGAME_LL_WIN;
        }
      } else if (val === ENDGAME_FM_WIN) {
        this._store(slot, lo, hi, ENDGAME_FM_WIN);
        return ENDGAME_FM_WIN;
      }
    }

    const loseVal = isLL ? ENDGAME_FM_WIN : ENDGAME_LL_WIN;
    this._store(slot, lo, hi, loseVal);
    return loseVal;
  }
}
