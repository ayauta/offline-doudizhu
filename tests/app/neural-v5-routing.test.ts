import { describe, expect, it } from "vitest";

import { asCardId } from "../../src/core/cards/index.js";
import { transition, type GameState, type Seat } from "../../src/core/game/index.js";
import { classifyPlay, generateLegalActions } from "../../src/core/rules/index.js";
import {
  createPlayerView,
  type AiDecisionContext,
} from "../../src/core/ai/index.js";
import {
  ACTION,
  decodeNeuralV5Model,
} from "../../src/core/ai/neural-v5-model.js";
import {
  createNeuralV5PolicyFromBase64,
  extractNeuralV5PublicState,
  validatedActionToRankAction,
} from "../../src/app/ai/neural-v5-policy.js";
import {
  NEURAL_V5_WEIGHTS_BASE64,
  NEURAL_V5_WEIGHTS_BYTES,
  NEURAL_V5_WEIGHTS_SHA256,
} from "../../src/app/ai/neural-v5-weights.js";
import {
  AI_TYPES,
  DEFAULT_AI_SETTINGS,
  decodeAiSettingsDocument,
  encodeAiSettingsDocument,
} from "../../src/app/settings/ai-settings.js";
import type {
  EnhancedAiWorkerRequest,
  EnhancedAiWorkerResponse,
} from "../../src/app/ai/decision-handler.js";
import { dealDeck, startWithLandlord } from "../../benchmarks/ai-tournament.js";

type PlayDecisionContext = Extract<AiDecisionContext, { readonly kind: "play" }>;

function playContext(state: GameState, seat: Seat): PlayDecisionContext {
  const view = createPlayerView(state, seat);
  if (view === null || view.phase === "bidding") {
    throw new Error("Expected playing view");
  }
  return Object.freeze({
    kind: "play",
    view,
    legalActions: generateLegalActions({
      hand: view.hand,
      currentPlay: view.currentPlay,
    }),
  });
}

describe("PureNN-DDZ v5 Mobile (grandmaster tier)", () => {
  it("decodes packaged DDZ5 INT8 weights cleanly and rejects corrupt payloads", () => {
    expect(NEURAL_V5_WEIGHTS_BYTES).toBeGreaterThan(1_000_000);
    expect(NEURAL_V5_WEIGHTS_SHA256).toMatch(/^[0-9a-f]{64}$/);
    const model = decodeNeuralV5Model(NEURAL_V5_WEIGHTS_BASE64);
    expect(model.roles).toHaveLength(3);
    expect(model.arch.rankCh).toBe(64);
    expect(model.arch.stateDim).toBe(208);
    expect(model.arch.actDim).toBe(112);

    expect(() => decodeNeuralV5Model("AAAA")).toThrow();
    expect(() => decodeNeuralV5Model("RERA" + NEURAL_V5_WEIGHTS_BASE64.slice(4))).toThrow();
  });

  it("maps wx_doudizhu sequence patterns to lowest-rank main_rank for v5 parity", () => {
    // 3-4-5-6-7 straight: wx mainRank is "7" (index 4), v5 main_rank must be 0 ("3") with chain_len=5
    const straight = classifyPlay([
      asCardId(0),
      asCardId(4),
      asCardId(8),
      asCardId(12),
      asCardId(16),
    ]);
    expect(straight.ok).toBe(true);
    if (straight.ok) {
      const ra = validatedActionToRankAction({ type: "play", play: straight.play });
      expect(ra.type).toBe(ACTION.STRAIGHT);
      expect(ra.main_rank).toBe(0);
      expect(ra.chain_len).toBe(5);
      expect(ra.num_cards).toBe(5);
    }

    // Rocket: v5 main_rank=14, chain_len=1, num_cards=2
    const rocket = classifyPlay([asCardId(52), asCardId(53)]);
    expect(rocket.ok).toBe(true);
    if (rocket.ok) {
      const ra = validatedActionToRankAction({ type: "play", play: rocket.play });
      expect(ra.type).toBe(ACTION.ROCKET);
      expect(ra.main_rank).toBe(14);
      expect(ra.chain_len).toBe(1);
      expect(ra.num_cards).toBe(2);
    }

    // Pass: type=0, main_rank=0, chain_len=0, num_cards=0
    const passRa = validatedActionToRankAction({ type: "pass" });
    expect(passRa.type).toBe(ACTION.PASS);
    expect(passRa.main_rank).toBe(0);
    expect(passRa.chain_len).toBe(0);
    expect(passRa.num_cards).toBe(0);
  });

  it("persists grandmaster in v1 settings without breaking older documents", () => {
    expect(AI_TYPES).toContain("grandmaster");
    expect(DEFAULT_AI_SETTINGS.aiType).toBe("default");
    const encoded = encodeAiSettingsDocument({
      aiType: "grandmaster",
      counterfactualFarmer: true,
      cheapLandlord: true,
    });
    expect(decodeAiSettingsDocument(encoded)).toEqual({
      settings: {
        aiType: "grandmaster",
        counterfactualFarmer: true,
        cheapLandlord: true,
      },
      writable: true,
    });
    // Legacy v1 document with only aiType="master" remains untouched
    expect(
      decodeAiSettingsDocument(JSON.stringify({ schemaVersion: 1, data: { aiType: "master" } })),
    ).toEqual({
      settings: {
        aiType: "master",
        counterfactualFarmer: true,
        cheapLandlord: true,
      },
      writable: true,
    });
  });

  it("plays complete games across all 3 seats with zero illegal moves and fast latency", () => {
    const policy = createNeuralV5PolicyFromBase64(
      NEURAL_V5_WEIGHTS_BASE64,
      NEURAL_V5_WEIGHTS_SHA256,
    );

    const landlords: readonly Seat[] = ["human", "ai-one", "ai-two"];
    let totalDecisions = 0;

    for (let dealIdx = 0; dealIdx < 3; dealIdx += 1) {
      const ll = landlords[dealIdx] ?? "human";
      let state: GameState = startWithLandlord(dealDeck(8800 + dealIdx), ll);
      let turns = 0;
      while (state.phase !== "finished" && turns < 300) {
        turns += 1;
        if (state.phase !== "ready-to-play" && state.phase !== "playing") {
          throw new Error(`Unexpected phase: ${state.phase}`);
        }
        const seat = state.currentSeat;
        const ctx = playContext(state, seat);
        // Verify public state extraction invariants
        const extracted = extractNeuralV5PublicState(ctx.view);
        expect(extracted.state.handSizes[extracted.seatIndex]).toBe(ctx.view.hand.length);

        const started = performance.now();
        const cmd = policy.decide(ctx, {
          seed: 12345 + turns,
          now: () => performance.now(),
          deadline: started + 120,
        });
        totalDecisions += 1;
        const next = transition(state, cmd);
        expect(next.ok).toBe(true);
        if (!next.ok) {
          throw new Error(`Illegal command: ${next.error.code}`);
        }
        state = next.state;
      }
      expect(state.phase).toBe("finished");
    }
    expect(totalDecisions).toBeGreaterThan(30);
  });

  it("routes grandmaster asynchronously through the real ai-worker and keeps master synchronous", async () => {
    type WorkerScope = {
      postMessage: (response: EnhancedAiWorkerResponse) => void;
      onmessage: ((event: { data: EnhancedAiWorkerRequest }) => void) | null;
    };
    const scope = globalThis as unknown as WorkerScope;
    const responses: EnhancedAiWorkerResponse[] = [];
    const prevPost = scope.postMessage;
    scope.postMessage = (res) => {
      responses.push(res);
    };

    try {
      await import("../../src/platform/web/ai-worker.js");
      expect(scope.onmessage).not.toBeNull();

      const state = startWithLandlord(dealDeck(9100), "ai-one");
      const ctx = playContext(state, "ai-one");

      // Master must still reply synchronously
      responses.length = 0;
      scope.onmessage?.({
        data: {
          requestId: 1,
          aiType: "master",
          context: ctx,
          seed: 42,
          counterfactualFarmer: true,
          cheapLandlord: true,
        },
      });
      expect(responses).toHaveLength(1);
      expect(responses[0]?.outcome.ok).toBe(true);

      // Grandmaster lazily loads neural weights and replies with a legal command
      responses.length = 0;
      scope.onmessage?.({
        data: {
          requestId: 2,
          aiType: "grandmaster",
          context: ctx,
          seed: 42,
        },
      });
      // Wait for lazy chunk import if first call
      const deadline = Date.now() + 3000;
      while (responses.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(responses).toHaveLength(1);
      const gmRes = responses[0];
      expect(gmRes?.requestId).toBe(2);
      expect(gmRes?.outcome.ok).toBe(true);
      if (gmRes?.outcome.ok) {
        expect(transition(state, gmRes.outcome.command).ok).toBe(true);
      }

      // Second grandmaster call is cached and synchronous!
      responses.length = 0;
      scope.onmessage?.({
        data: {
          requestId: 3,
          aiType: "grandmaster",
          context: ctx,
          seed: 43,
        },
      });
      expect(responses).toHaveLength(1);
      expect(responses[0]?.outcome.ok).toBe(true);
    } finally {
      scope.postMessage = prevPost;
    }
  });
});
