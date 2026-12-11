import {
  EXPERT_AI_STRATEGY,
  SCORING_CASUAL_AI_STRATEGY,
  rankMasterPlayActions,
  rankScoredPlayActions,
} from "../../core/ai/enhanced.js";
import type {
  AiDecisionContext,
  AiStrategy,
} from "../../core/ai/index.js";
import type { GameCommand } from "../../core/game/index.js";
/*
 * Type-only, and deliberately so. The landlord policy's *implementation* is
 * supplied by the caller, not imported here: a runtime import would put the
 * whole 403-column schema into this module's import closure, which is the
 * closure the frozen `master` and `ordered top three` identities are hashes
 * over. Injecting the function instead keeps the integration from rewriting a
 * closed research line's frozen identities — and under
 * `verbatimModuleSyntax` an `import type` is elided, so it adds no edge.
 */
import type { CheapLandlordDecision } from "./cheap-landlord.js";
import type {
  AiDecisionOutcome,
  EnhancedAiType,
} from "../ports/ai-decision-service.js";

export const ENHANCED_AI_BUDGET_MS: Readonly<Record<EnhancedAiType, number>> =
  Object.freeze({
    casual: 16,
    master: 120,
    grandmaster: 120,
  });

/**
 * Master's rollout sizing, named and exported because more than the handler
 * reads it: the benchmark's world-cap canary and the device probe both measure
 * against it. An inline literal here is how a shipped size and its check drift
 * apart silently.
 *
 * 8 worlds, not the 32 an earlier tier shipped. Two paired-deal measurements
 * put it here (both in docs/research/ai-experiment-results.md): cutting
 * 32 → 8 → 4 moves the win rate by −0.17pp [−0.62, +0.29] and −0.42pp
 * [−1.08, +0.25] over 400 deals, inside the harness's own resolution, while the
 * target phone wants ~208 ms for 32 worlds against a 120 ms budget and ~45 ms
 * for 8.
 *
 * The sample count is therefore a cost cap, not a strength knob. Do not derive
 * it from the budget: `shouldContinue` already truncates the rollout at runtime,
 * so deriving one from the other would encode the time cap twice.
 */
export const ENHANCED_AI_SEARCH = Object.freeze({
  maxWorlds: 8,
  rolloutDepth: 3,
  rootAnalyzerNodes: 220,
} as const);

export type EnhancedAiWorkerRequest = Readonly<{
  requestId: number;
  aiType: EnhancedAiType;
  context: AiDecisionContext;
  seed: number;
  /**
   * Experimental. Asks the worker to install the frozen counterfactual farmer
   * selector as a post-decision overlay. Absent means production behaviour.
   */
  counterfactualFarmer?: boolean;
  /**
   * Experimental. Asks the worker to hand the landlord seat to the frozen
   * full-action policy instead of running master's rollout. Absent means
   * production behaviour.
   */
  cheapLandlord?: boolean;
}>;

export type EnhancedAiWorkerResponse = Readonly<{
  requestId: number;
  outcome: AiDecisionOutcome;
}>;

/**
 * An optional post-decision overlay for a master play decision.
 *
 * It is handed the command production master actually chose — including the
 * deadline fallback — and returns the command to play. The shipped worker never
 * provides one, so production behaviour is unchanged by construction: the seam
 * is part of the runtime, exactly like the clock, and the worker's runtime has
 * only a clock.
 *
 * Anything the overlay throws is caught here and the production command is
 * played. A selector that cannot answer must never be able to block a legal
 * move.
 */
export type PlayDecisionOverlay = (
  context: Extract<AiDecisionContext, { readonly kind: "play" }>,
  productionCommand: GameCommand,
) => GameCommand;

/**
 * The landlord policy, as the runtime sees it.
 *
 * `observe` is a measurement seam, not a decision input: it is called with the
 * decision that was already made, and the policy never reads anything back. A
 * shipped Worker passes none, so the seam costs one undefined check.
 */
export type CheapLandlordRuntime = Readonly<{
  /**
   * Carried so a caller can assert it is the confirmed policy. It is never a
   * feature and never reaches a score.
   */
  modelSha256: string;
  /** The policy itself. Supplied by the Worker, never imported by this module. */
  decide: (
    context: Extract<AiDecisionContext, { readonly kind: "play" }>,
  ) => CheapLandlordDecision;
  observe?: (context: Extract<AiDecisionContext, { readonly kind: "play" }>, decision: CheapLandlordDecision) => void;
}>;

export type NeuralV5Runtime = Readonly<{
  modelSha256: string;
  decide: (
    context: Extract<AiDecisionContext, { readonly kind: "play" }>,
    options: Readonly<{ seed: number; now: () => number; deadline: number }>,
  ) => GameCommand;
}>;

export type AiDecisionRuntime = Readonly<{
  deadline: number;
  now: () => number;
  /** Absent in production. Present only when an experiment installs one. */
  overlay?: PlayDecisionOverlay;
  /** Absent in production. Present only when the landlord policy is installed. */
  landlord?: CheapLandlordRuntime;
  /** Supplied by the Worker for the neural grandmaster tier. */
  neural?: NeuralV5Runtime;
}>;

function actionCommand(
  context: Extract<AiDecisionContext, { readonly kind: "play" }>,
  action: ReturnType<typeof rankScoredPlayActions>[number]["action"] | undefined,
): GameCommand {
  if (action === undefined || action.type === "pass") {
    return Object.freeze({ type: "pass", seat: context.view.seat });
  }
  return Object.freeze({
    type: "play",
    seat: context.view.seat,
    cards: Object.freeze([...action.play.cards]),
  });
}

function strategyCommand(context: AiDecisionContext, strategy: AiStrategy): GameCommand {
  return strategy.chooseCommand(context);
}

/**
 * What master answers when its own budget is already spent: the expert ranking
 * it would have built its shortlist from, with no deadline of its own — there
 * is no time left to interrupt. Exported so the test can compare against the
 * real seam instead of re-deriving its `analyzerNodes`.
 */
export function expertFallbackPlayCommand(
  context: Extract<AiDecisionContext, { readonly kind: "play" }>,
): GameCommand {
  return actionCommand(
    context,
    rankScoredPlayActions(context, "expert", {
      analyzerNodes: ENHANCED_AI_SEARCH.rootAnalyzerNodes,
    })[0]?.action,
  );
}

function overlayed(
  runtime: AiDecisionRuntime,
  context: Extract<AiDecisionContext, { readonly kind: "play" }>,
  productionCommand: GameCommand,
): GameCommand {
  const overlay = runtime.overlay;
  if (overlay === undefined) {
    return productionCommand;
  }
  try {
    return overlay(context, productionCommand);
  } catch {
    // A selector that cannot answer plays production's move. It never blocks.
    return productionCommand;
  }
}

export function decideEnhancedAi(
  request: EnhancedAiWorkerRequest,
  runtime: AiDecisionRuntime,
): AiDecisionOutcome {
  try {
    const { context } = request;
    // Refuse a tier this handler cannot price. The worker computes its deadline
    // as `started + ENHANCED_AI_BUDGET_MS[aiType]`, so an unknown one gives
    // `NaN`: every budget check compares false and the search quietly degrades
    // to one candidate and zero rollout worlds, reported as `ok: true`. The
    // caller's fallback is a real answer; this silence is not.
    if (!Object.prototype.hasOwnProperty.call(ENHANCED_AI_BUDGET_MS, request.aiType)) {
      return Object.freeze({ ok: false, reason: "failed" });
    }
    if (context.kind === "bid") {
      const strategy = request.aiType === "casual"
        ? SCORING_CASUAL_AI_STRATEGY
        : EXPERT_AI_STRATEGY;
      return Object.freeze({ ok: true, command: strategyCommand(context, strategy) });
    }

    /*
     * The landlord branch runs *before* master's rollout, not after it. An
     * overlay would have to let master spend its whole budget and then throw the
     * answer away, which measures a product that does not exist. When the
     * policy is installed the rollout is never started, so `rankMasterPlayActions`
     * is not merely ignored — it is not called.
     *
     * Master only: `casual` is a deliberately weaker product tier and the
     * confirmation's baseline was the master tier. Widening this to casual would
     * be a product decision about that tier's difficulty, not an integration.
     *
     * A refusal falls through to the production path, so a landlord whose model
     * failed to load plays master's move rather than losing its turn. The
     * refusal is reported through `observe`, so it is counted rather than
     * inferred from a command that happens to look reasonable.
     */
    if (request.aiType === "grandmaster" && runtime.neural !== undefined) {
      try {
        const command = runtime.neural.decide(context, {
          seed: request.seed,
          now: runtime.now,
          deadline: runtime.deadline,
        });
        return Object.freeze({ ok: true, command });
      } catch {
        // A neural runtime failure falls through to the safe expert fallback.
      }
    }

    if (request.aiType === "master" && runtime.landlord !== undefined) {
      const landlord = runtime.landlord;
      const decision = landlord.decide(context);
      landlord.observe?.(context, decision);
      if (decision.kind === "cheap") {
        return Object.freeze({ ok: true, command: decision.command });
      }
    }

    if (request.aiType === "casual") {
      return Object.freeze({
        ok: true,
        command: actionCommand(
          context,
          rankScoredPlayActions(context, "casual", {
            analyzerNodes: 24,
            shouldContinue: () => runtime.now() < runtime.deadline,
          })[0]?.action,
        ),
      });
    }
    if (runtime.now() >= runtime.deadline) {
      return Object.freeze({
        ok: true,
        command: overlayed(runtime, context, expertFallbackPlayCommand(context)),
      });
    }

    const ranked = rankMasterPlayActions(context, {
      ...ENHANCED_AI_SEARCH,
      seed: request.seed,
      shouldContinue: () => runtime.now() < runtime.deadline,
    });
    return Object.freeze({
      ok: true,
      command: overlayed(runtime, context, actionCommand(context, ranked[0]?.action)),
    });
  } catch {
    return Object.freeze({ ok: false, reason: "failed" });
  }
}
