import type { CardId, Rank } from "../../core/cards/index.js";
import type { GameCommand, Seat } from "../../core/game/index.js";
import {
  RANK_ORDER,
  type PlayPatternKind,
  type ValidatedPlayAction,
} from "../../core/rules/index.js";
import type { AiDecisionContext, PlayingPlayerView } from "../../core/ai/ai.js";
import {
  ACTION,
  NeuralV5Engine,
  decodeNeuralV5Model,
  extractActionsObsV5,
  extractStateObsV5,
  type NeuralV5Model,
  type NeuralV5PublicState,
  type RankAction,
} from "../../core/ai/neural-v5-model.js";
import {
  EndgameSolverV5,
  Mulberry32,
  sampleNeuralWorld,
} from "../../core/ai/neural-v5-endgame.js";

const RANK_COUNT = 15;
const HIST_LEN = 15;
const HIST_DIM = 64;
const STATE_GRID_LEN = 40 * RANK_COUNT;
const ACT_GRID_LEN = 8 * RANK_COUNT;
const ACT_SCALAR_LEN = 20;
const SCALAR_LEN = 57;

const SEAT_INDEX: Readonly<Record<Seat, number>> = Object.freeze({
  human: 0,
  "ai-one": 1,
  "ai-two": 2,
});

export type NeuralV5PolicyOptions = Readonly<{
  mode?: "0ply" | "exact";
  endgameCards?: number;
  endgameWorlds?: number;
  endgameNodes?: number;
  endgameTopK?: number;
  exactWeight?: number;
  endgameBudgetMs?: number;
}>;

export type NeuralV5Policy = Readonly<{
  modelSha256: string;
  decide: (
    context: Extract<AiDecisionContext, { readonly kind: "play" }>,
    runtime: Readonly<{ seed: number; now: () => number; deadline: number }>,
  ) => GameCommand;
}>;

export function cardIdToRankIndex(cardId: CardId): number {
  return cardId === 52 ? 13 : cardId === 53 ? 14 : cardId >> 2;
}

function rankIndex(rank: Rank): number {
  return RANK_ORDER.indexOf(rank);
}

function countsFromCards(cards: readonly CardId[]): Uint8Array {
  const counts = new Uint8Array(RANK_COUNT);
  for (const cardId of cards) {
    const index = cardIdToRankIndex(cardId);
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

function actionType(kind: PlayPatternKind): RankAction["type"] {
  switch (kind) {
    case "single":
      return ACTION.SINGLE;
    case "pair":
      return ACTION.PAIR;
    case "triple":
      return ACTION.TRIPLE;
    case "triple-with-single":
      return ACTION.TRIPLE_1;
    case "triple-with-pair":
      return ACTION.TRIPLE_2;
    case "straight":
      return ACTION.STRAIGHT;
    case "consecutive-pairs":
      return ACTION.PAIR_STRAIGHT;
    case "airplane":
      return ACTION.AIRPLANE;
    case "airplane-with-singles":
      return ACTION.AIRPLANE_1;
    case "airplane-with-pairs":
      return ACTION.AIRPLANE_2;
    case "four-with-two-cards":
      return ACTION.FOUR_2_SINGLES;
    case "four-with-two-pairs":
      return ACTION.FOUR_2_PAIRS;
    case "bomb":
      return ACTION.BOMB;
    case "rocket":
      return ACTION.ROCKET;
  }
}

export function validatedActionToRankAction(action: ValidatedPlayAction): RankAction {
  if (action.type === "pass") {
    return {
      type: ACTION.PASS,
      main_rank: 0,
      chain_len: 0,
      num_cards: 0,
      c: new Uint8Array(RANK_COUNT),
    };
  }

  const pattern = action.play.pattern;
  const counts = countsFromCards(action.play.cards);
  if (pattern.kind === "rocket") {
    return {
      type: ACTION.ROCKET,
      main_rank: 14,
      chain_len: 1,
      num_cards: 2,
      c: counts,
    };
  }

  if (
    pattern.kind === "straight" ||
    pattern.kind === "consecutive-pairs" ||
    pattern.kind === "airplane" ||
    pattern.kind === "airplane-with-singles" ||
    pattern.kind === "airplane-with-pairs"
  ) {
    return {
      type: actionType(pattern.kind),
      main_rank: rankIndex(pattern.mainRank) - (pattern.sequenceLength - 1),
      chain_len: pattern.sequenceLength,
      num_cards: action.play.cards.length,
      c: counts,
    };
  }

  return {
    type: actionType(pattern.kind),
    main_rank: rankIndex(pattern.mainRank),
    chain_len: 1,
    num_cards: action.play.cards.length,
    c: counts,
  };
}

function makePassAction(): RankAction {
  return {
    type: ACTION.PASS,
    main_rank: 0,
    chain_len: 0,
    num_cards: 0,
    c: new Uint8Array(RANK_COUNT),
  };
}

function commandFor(seat: Seat, action: ValidatedPlayAction): GameCommand {
  return action.type === "pass"
    ? Object.freeze({ type: "pass" as const, seat })
    : Object.freeze({
        type: "play" as const,
        seat,
        cards: Object.freeze([...action.play.cards]),
      });
}

export function extractNeuralV5PublicState(
  view: PlayingPlayerView,
): Readonly<{ state: NeuralV5PublicState; seatIndex: number }> {
  const seatIndex = SEAT_INDEX[view.seat];
  const landlordSeat = SEAT_INDEX[view.landlord];
  const ownHand = countsFromCards(view.hand);
  const playedCounts = new Uint8Array(RANK_COUNT);
  const bottomUnplayed = countsFromCards(view.bottomCards);
  const playedBy: [Uint8Array, Uint8Array, Uint8Array] = [
    new Uint8Array(RANK_COUNT),
    new Uint8Array(RANK_COUNT),
    new Uint8Array(RANK_COUNT),
  ];
  const lastMoveC: [Uint8Array, Uint8Array, Uint8Array] = [
    new Uint8Array(RANK_COUNT),
    new Uint8Array(RANK_COUNT),
    new Uint8Array(RANK_COUNT),
  ];
  const histC: Uint8Array[] = Array.from(
    { length: HIST_LEN },
    () => new Uint8Array(RANK_COUNT),
  );
  const histSeat = new Int8Array(HIST_LEN).fill(-1);
  const histPass = new Uint8Array(HIST_LEN);

  let histLen = 0;
  let lastPlay = makePassAction();
  let lastPlayer = -1;
  let consecutivePasses = 0;
  let turnNumber = 0;
  let bombsPlayed = 0;

  for (const entry of view.history) {
    const actor = SEAT_INDEX[entry.seat];
    const rankAction =
      entry.type === "pass"
        ? makePassAction()
        : validatedActionToRankAction({ type: "play", play: entry.play });

    if (histLen >= HIST_LEN) {
      for (let index = 0; index < HIST_LEN - 1; index += 1) {
        const target = histC[index];
        const source = histC[index + 1];
        if (target !== undefined && source !== undefined) {
          target.set(source);
        }
        histSeat[index] = histSeat[index + 1] ?? -1;
        histPass[index] = histPass[index + 1] ?? 0;
      }
    }
    const slot = histLen < HIST_LEN ? histLen : HIST_LEN - 1;
    const historySlot = histC[slot];
    if (historySlot !== undefined) {
      historySlot.set(rankAction.c);
    }
    histSeat[slot] = actor;
    histPass[slot] = rankAction.type === ACTION.PASS ? 1 : 0;
    if (histLen < HIST_LEN) {
      histLen += 1;
    }

    const lastMove = lastMoveC[actor] ?? lastMoveC[0];
    lastMove.fill(0);
    if (rankAction.type !== ACTION.PASS) {
      lastMove.set(rankAction.c);
    }

    turnNumber += 1;
    if (rankAction.type === ACTION.PASS) {
      consecutivePasses += 1;
      if (consecutivePasses >= 2) {
        lastPlay = makePassAction();
        lastPlayer = -1;
        consecutivePasses = 0;
      }
      continue;
    }

    const actorPlayed = playedBy[actor] ?? playedBy[0];
    for (let rank = 0; rank < RANK_COUNT; rank += 1) {
      const take = rankAction.c[rank] ?? 0;
      if (take === 0) {
        continue;
      }
      playedCounts[rank] = Math.min(4, (playedCounts[rank] ?? 0) + take);
      actorPlayed[rank] = Math.min(4, (actorPlayed[rank] ?? 0) + take);
      if (actor === landlordSeat) {
        bottomUnplayed[rank] = Math.max(0, (bottomUnplayed[rank] ?? 0) - take);
      }
    }
    if (rankAction.type === ACTION.BOMB || rankAction.type === ACTION.ROCKET) {
      bombsPlayed += 1;
    }
    lastPlay = rankAction;
    lastPlayer = actor;
    consecutivePasses = 0;
  }

  const handSizes = new Uint8Array([
    view.remainingCardCounts.human,
    view.remainingCardCounts["ai-one"],
    view.remainingCardCounts["ai-two"],
  ]);
  handSizes[seatIndex] = view.hand.length;

  const state: NeuralV5PublicState = {
    landlordSeat,
    ownHand,
    handSizes,
    playedCounts,
    playedBy,
    bottomUnplayed,
    lastPlay,
    lastPlayer,
    consecutivePasses,
    turnNumber,
    bombsPlayed,
    lastMoveC,
    histC,
    histSeat,
    histPass,
    histLen,
  };
  return Object.freeze({ state, seatIndex });
}

type EndgameState = {
  hands: [Uint8Array, Uint8Array, Uint8Array];
  sizes: Uint8Array;
  landlordSeat: number;
  currentSeat: number;
  lastType: RankAction["type"];
  lastMain: number;
  lastChain: number;
  lastPlayer: number;
  consecPasses: number;
};

function copyCounts(counts: Uint8Array): Uint8Array {
  const copy = new Uint8Array(RANK_COUNT);
  copy.set(counts);
  return copy;
}

function totalCount(counts: Uint8Array): number {
  let total = 0;
  for (let rank = 0; rank < RANK_COUNT; rank += 1) {
    total += counts[rank] ?? 0;
  }
  return total;
}

function cloneEndgameState(source: EndgameState): EndgameState {
  return {
    hands: [
      copyCounts(source.hands[0]),
      copyCounts(source.hands[1]),
      copyCounts(source.hands[2]),
    ],
    sizes: source.sizes.slice(),
    landlordSeat: source.landlordSeat,
    currentSeat: source.currentSeat,
    lastType: source.lastType,
    lastMain: source.lastMain,
    lastChain: source.lastChain,
    lastPlayer: source.lastPlayer,
    consecPasses: source.consecPasses,
  };
}

function applyEndgameAction(state: EndgameState, action: RankAction): number {
  const actor = state.currentSeat;
  if (action.type === ACTION.PASS) {
    state.consecPasses += 1;
    if (state.consecPasses >= 2) {
      const owner = state.lastPlayer >= 0 ? state.lastPlayer : actor;
      state.lastType = ACTION.PASS;
      state.lastMain = 0;
      state.lastChain = 0;
      state.lastPlayer = -1;
      state.consecPasses = 0;
      state.currentSeat = owner;
    } else {
      state.currentSeat = (actor + 1) % 3;
    }
    return -1;
  }

  const hand = state.hands[actor] ?? state.hands[0];
  for (let rank = 0; rank < RANK_COUNT; rank += 1) {
    const take = action.c[rank] ?? 0;
    if (take > 0) {
      const remaining = hand[rank] ?? 0;
      hand[rank] = remaining >= take ? remaining - take : 0;
    }
  }
  const remaining = totalCount(hand);
  state.sizes[actor] = remaining;
  state.lastType = action.type;
  state.lastMain = action.main_rank;
  state.lastChain = action.chain_len;
  state.lastPlayer = actor;
  state.consecPasses = 0;
  if (remaining === 0) {
    return actor;
  }
  state.currentSeat = (actor + 1) % 3;
  return -1;
}

function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

export function createNeuralV5Policy(
  model: NeuralV5Model,
  modelSha256: string,
  options: NeuralV5PolicyOptions = {},
): NeuralV5Policy {
  const mode = options.mode ?? "exact";
  const endgameCards = options.endgameCards ?? 22;
  const endgameWorlds = options.endgameWorlds ?? 12;
  const endgameNodes = options.endgameNodes ?? 12000;
  const endgameTopK = options.endgameTopK ?? 6;
  const exactWeight = options.exactWeight ?? 0.2;
  const endgameBudgetMs = options.endgameBudgetMs ?? 45;

  const engine = new NeuralV5Engine(model);
  const solver = new EndgameSolverV5(1 << 16);
  const stateGridBuf = new Uint8Array(STATE_GRID_LEN);
  const histSeqBuf = new Uint8Array(HIST_LEN * HIST_DIM);
  const scalarsBuf = new Float32Array(SCALAR_LEN);

  const decide: NeuralV5Policy["decide"] = (context, runtime) => {
    const view = context.view;
    const legalActions = context.legalActions;
    const seat = view.seat;

    for (const action of legalActions) {
      if (action.type === "play" && action.play.cards.length === view.hand.length) {
        return commandFor(seat, action);
      }
    }
    if (legalActions.length === 1) {
      const only = legalActions[0];
      if (only !== undefined) {
        return commandFor(seat, only);
      }
    }

    const actions: ValidatedPlayAction[] = [];
    const rankActions: RankAction[] = [];
    const seen = new Set<string>();
    for (const action of legalActions) {
      const rankAction = validatedActionToRankAction(action);
      const key = `${rankAction.type}:${rankAction.c.join(",")}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      actions.push(action);
      rankActions.push(rankAction);
    }

    const firstAction = actions[0];
    if (firstAction === undefined) {
      throw new Error("Neural V5 policy received no legal actions.");
    }

    const extracted = extractNeuralV5PublicState(view);
    const state = extracted.state;
    const seatIndex = extracted.seatIndex;
    const role = (seatIndex - state.landlordSeat + 3) % 3;
    const total = actions.length;

    extractStateObsV5(state, seatIndex, stateGridBuf, histSeqBuf, scalarsBuf);
    const encoded = engine.encodeState(role, stateGridBuf, histSeqBuf, scalarsBuf);
    const actGrid = new Uint8Array(total * ACT_GRID_LEN);
    const actScalars = new Float32Array(total * ACT_SCALAR_LEN);
    extractActionsObsV5(state.ownHand, rankActions, actGrid, actScalars);
    const qLogits = engine.scoreActions(
      role,
      encoded.hSp,
      actGrid,
      actScalars,
      total,
    );

    let bestIndex = 0;
    for (let index = 1; index < total; index += 1) {
      const candidate = qLogits[index] ?? Number.NEGATIVE_INFINITY;
      const incumbent = qLogits[bestIndex] ?? Number.NEGATIVE_INFINITY;
      if (candidate > incumbent) {
        bestIndex = index;
      }
    }

    const totalCards =
      (state.handSizes[0] ?? 0) +
      (state.handSizes[1] ?? 0) +
      (state.handSizes[2] ?? 0);
    if (
      mode === "exact" &&
      totalCards <= endgameCards &&
      runtime.now() < runtime.deadline
    ) {
      const order = Array.from({ length: total }, (_, index) => index);
      order.sort(
        (left, right) =>
          (qLogits[right] ?? Number.NEGATIVE_INFINITY) -
          (qLogits[left] ?? Number.NEGATIVE_INFINITY),
      );
      const candidateSet = new Set<number>();
      const limit = Math.min(endgameTopK, total);
      for (let index = 0; index < limit; index += 1) {
        const candidate = order[index];
        if (candidate !== undefined) {
          candidateSet.add(candidate);
        }
      }
      for (let index = 0; index < total; index += 1) {
        const type = rankActions[index]?.type;
        if (type === ACTION.PASS || type === ACTION.BOMB || type === ACTION.ROCKET) {
          candidateSet.add(index);
        }
      }

      const candidates = Array.from(candidateSet);
      if (candidates.length > 0) {
        const effDeadline = Math.min(
          runtime.deadline,
          runtime.now() + endgameBudgetMs,
        );
        const rng = new Mulberry32(
          (runtime.seed ^
            (state.turnNumber * 2654435761) ^
            (seatIndex * 40503)) >>>
            0,
        );
        const nextHand = new Uint8Array(RANK_COUNT);
        const prevHand = new Uint8Array(RANK_COUNT);
        const nextSeat = (seatIndex + 1) % 3;
        const prevSeat = (seatIndex + 2) % 3;
        const actorIsLandlord = seatIndex === state.landlordSeat;
        const wins = new Float64Array(candidates.length);
        const solved = new Int32Array(candidates.length);

        for (let world = 0; world < endgameWorlds; world += 1) {
          if (runtime.now() >= effDeadline) {
            break;
          }
          if (
            !sampleNeuralWorld(
              state,
              seatIndex,
              encoded.beliefProbs,
              rng,
              nextHand,
              prevHand,
            )
          ) {
            continue;
          }

          solver.clear();
          const hands: [Uint8Array, Uint8Array, Uint8Array] = [
            new Uint8Array(RANK_COUNT),
            new Uint8Array(RANK_COUNT),
            new Uint8Array(RANK_COUNT),
          ];
          (hands[seatIndex] ?? hands[0]).set(state.ownHand);
          (hands[nextSeat] ?? hands[0]).set(nextHand);
          (hands[prevSeat] ?? hands[0]).set(prevHand);
          const base: EndgameState = {
            hands,
            sizes: state.handSizes.slice(),
            landlordSeat: state.landlordSeat,
            currentSeat: seatIndex,
            lastType: state.lastPlay.type,
            lastMain: state.lastPlay.main_rank,
            lastChain: state.lastPlay.chain_len,
            lastPlayer: state.lastPlayer,
            consecPasses: state.consecutivePasses,
          };

          for (let ci = 0; ci < candidates.length; ci += 1) {
            if (runtime.now() >= effDeadline) {
              break;
            }
            const candidateIndex = candidates[ci];
            if (candidateIndex === undefined) {
              continue;
            }
            const action = rankActions[candidateIndex];
            if (action === undefined) {
              continue;
            }
            const child = cloneEndgameState(base);
            const winner = applyEndgameAction(child, action);
            const landlordWin =
              winner >= 0
                ? winner === state.landlordSeat
                  ? 1
                  : 0
                : solver.solve(child, endgameNodes, runtime.now, effDeadline);
            if (landlordWin < 0) {
              continue;
            }
            solved[ci] = (solved[ci] ?? 0) + 1;
            const actorWon = actorIsLandlord
              ? landlordWin === 1
              : landlordWin === 0;
            if (actorWon) {
              wins[ci] = (wins[ci] ?? 0) + 1;
            }
          }
        }

        let finalIndex = candidates[0] ?? bestIndex;
        let finalScore = -1;
        for (let ci = 0; ci < candidates.length; ci += 1) {
          const index = candidates[ci];
          if (index === undefined) {
            continue;
          }
          const prior = sigmoid(qLogits[index] ?? 0);
          const solvedCount = solved[ci] ?? 0;
          const exactRate =
            solvedCount > 0 ? (wins[ci] ?? 0) / solvedCount : prior;
          const blended = (1 - exactWeight) * exactRate + exactWeight * prior;
          if (blended > finalScore) {
            finalScore = blended;
            finalIndex = index;
          }
        }
        bestIndex = finalIndex;
      }
    }

    return commandFor(seat, actions[bestIndex] ?? firstAction);
  };

  return Object.freeze({ modelSha256, decide });
}

export function createNeuralV5PolicyFromBase64(
  weightsBase64: string,
  modelSha256: string,
  options?: NeuralV5PolicyOptions,
): NeuralV5Policy {
  const model = decodeNeuralV5Model(weightsBase64);
  return createNeuralV5Policy(model, modelSha256, options);
}
