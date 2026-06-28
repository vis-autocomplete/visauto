import { toToken } from "./dataset_profile_core.js";

// hashFnv1a — numeric variant (returns unsigned int, used as PRNG seed for mulberry32)
function hashFnv1a(raw) {
  const text = String(raw || "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(value, fallback = 0) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return Math.max(0, Math.min(1, Number(fallback) || 0));
  if (numeric < 0) return 0;
  if (numeric > 1) return 1;
  return numeric;
}

function softmax(scores, temperature) {
  const list = Array.isArray(scores) ? scores : [];
  if (list.length === 0) return [];
  const safeTemp = Math.max(1e-6, Number(temperature) || 1e-6);
  const maxScore = list.reduce((acc, value) => Math.max(acc, Number(value) || 0), Number.NEGATIVE_INFINITY);
  const exps = list.map((value) => Math.exp(((Number(value) || 0) - maxScore) / safeTemp));
  const sum = exps.reduce((acc, value) => acc + value, 0);
  if (!Number.isFinite(sum) || sum <= 0) {
    const uniform = 1 / Math.max(1, list.length);
    return list.map(() => uniform);
  }
  return exps.map((value) => Math.max(0, value / sum));
}

function entropyNorm(probabilities) {
  const probs = Array.isArray(probabilities) ? probabilities : [];
  if (probs.length <= 1) return 0;
  let entropy = 0;
  probs.forEach((value) => {
    const p = Math.max(0, Math.min(1, Number(value) || 0));
    if (p <= 0) return;
    entropy -= p * Math.log(p);
  });
  const maxEntropy = Math.log(Math.max(1, probs.length));
  if (!Number.isFinite(entropy) || !Number.isFinite(maxEntropy) || maxEntropy <= 0) return 0;
  return Math.max(0, Math.min(1, entropy / maxEntropy));
}

function weightedPick(probabilities, rand) {
  const probs = Array.isArray(probabilities) ? probabilities : [];
  if (probs.length === 0) return 0;
  const total = probs.reduce((acc, value) => acc + Math.max(0, Number(value) || 0), 0);
  if (!Number.isFinite(total) || total <= 0) return 0;
  const ticket = rand() * total;
  let acc = 0;
  for (let idx = 0; idx < probs.length; idx += 1) {
    acc += Math.max(0, Number(probs[idx]) || 0);
    if (ticket <= acc) return idx;
  }
  return probs.length - 1;
}

function familyToken(actionId) {
  const token = toToken(actionId);
  if (token.startsWith("encode.map.position.")) return "position";
  if (token.startsWith("encode.map.property.")) return "property";
  if (token.startsWith("encode.map.facet.")) return "facet";
  if (token.startsWith("transform.apply.")) return "transform";
  if (token.startsWith("scale.configure.")) return "scale";
  if (token.startsWith("guide.")) return "guide";
  if (token.startsWith("coord.configure.")) return "coord";
  if (token.startsWith("style.configure.")) return "style";
  return token.split(".")[0] || "unknown";
}

function slotHyperparams(agentSlot, agentCount, context = {}) {
  const safeCount = Math.max(1, Number(agentCount) || 1);
  const progress = safeCount <= 1 ? 0.5 : Math.max(0, Math.min(1, agentSlot / (safeCount - 1)));
  const minRandomness = 0.02;
  const maxRandomness = 0.4;
  const minSaturation = 0.96;
  const maxSaturation = 0.995;
  const spreadRandomness = minRandomness + progress * (maxRandomness - minRandomness);
  const spreadSaturation = minSaturation + progress * (maxSaturation - minSaturation);
  const baseRandomness = clamp01(context.agent_randomness, 0.16);
  const baseSaturation = clamp01(context.agent_saturation_thrd, 0.96);
  const mixedRandomness = clamp01((0.35 * baseRandomness + 0.65 * spreadRandomness) * 0.92, 0.2);
  const mixedSaturation = clamp01(0.35 * baseSaturation + 0.65 * spreadSaturation, 0.97);
  return {
    randomness: mixedRandomness,
    saturation: mixedSaturation,
  };
}

function slotStepBudget(agentSlot, agentCount, maxSteps, seedBase) {
  const cappedMax = Math.max(1, Number(maxSteps) || 1);
  if (cappedMax <= 1) return 1;
  const safeCount = Math.max(1, Number(agentCount) || 1);
  const progress = safeCount <= 1 ? 0 : Math.max(0, Math.min(1, agentSlot / (safeCount - 1)));
  const base = cappedMax * (1 - 0.6 * progress);
  const jitterSeed = hashFnv1a(`${toToken(seedBase)}|${agentSlot}|${cappedMax}|step_budget`) >>> 0;
  const jitterUnit = (jitterSeed % 1000) / 999;
  const jitter = (jitterUnit - 0.5) * 0.9;
  const budget = Math.round(base + jitter);
  return Math.max(1, Math.min(cappedMax, budget));
}

function normalizeScoredPool(scored) {
  return (Array.isArray(scored) ? scored : [])
    .filter((item) => item && typeof item === "object" && String(item.family || "").startsWith("encode."))
    .map((item) => ({
      canonical_action_id: toToken(item.canonical_action_id),
      score: Number(item.score) || 0,
      family: toToken(item.family),
    }))
    .filter((item) => item.canonical_action_id)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return left.canonical_action_id.localeCompare(right.canonical_action_id);
    })
    .slice(0, 64);
}

function trajectoryScore(memberScores, maxSteps) {
  const scores = Array.isArray(memberScores) ? memberScores : [];
  if (scores.length === 0) return 0;
  const mean = scores.reduce((acc, value) => acc + (Number(value) || 0), 0) / Math.max(1, scores.length);
  const depthBonus = Math.min(1, scores.length / Math.max(1, Number(maxSteps) || 1));
  return mean + 0.1 * depthBonus;
}

function buildTraceEntropyMean(trace) {
  const selected = (Array.isArray(trace) ? trace : []).filter((step) => toToken(step && step.selected_action_id));
  if (!selected.length) return 0;
  const sum = selected.reduce((acc, step) => acc + (Number(step.entropy_norm) || 0), 0);
  return sum / selected.length;
}

function dedupeTrajectories(items) {
  const out = [];
  const seenSignature = new Set();
  (Array.isArray(items) ? items : []).forEach((item) => {
    if (!item || typeof item !== "object") return;
    const members = Array.isArray(item.members) ? item.members.map((m) => toToken(m)).filter(Boolean) : [];
    if (!members.length) return;
    const signature = members.join("||");
    if (seenSignature.has(signature)) return;
    seenSignature.add(signature);
    out.push({
      ...item,
      members,
    });
  });
  return out;
}

function selectDiverseSample(items, sampleCount = 5) {
  const pool = Array.isArray(items) ? items : [];
  const target = Math.max(1, Number(sampleCount) || 1);
  if (pool.length <= target) return pool.slice();
  const selected = [];
  const seenLengths = new Set();
  const seenHeads = new Set();
  for (let idx = 0; idx < pool.length && selected.length < target; idx += 1) {
    const candidate = pool[idx];
    const members = Array.isArray(candidate.members) ? candidate.members : [];
    if (!members.length) continue;
    const len = members.length;
    const head = members[0];
    let novelty = 0;
    if (!seenLengths.has(len)) novelty += 1;
    if (!seenHeads.has(head)) novelty += 1;
    if (novelty <= 0 && selected.length < target - 1) {
      continue;
    }
    selected.push(candidate);
    seenLengths.add(len);
    seenHeads.add(head);
  }
  if (selected.length < target) {
    for (let idx = 0; idx < pool.length && selected.length < target; idx += 1) {
      const candidate = pool[idx];
      if (selected.includes(candidate)) continue;
      selected.push(candidate);
    }
  }
  return selected;
}

function actionScoreById(scored) {
  const map = new Map();
  (Array.isArray(scored) ? scored : []).forEach((item) => {
    if (!item || typeof item !== "object") return;
    const id = toToken(item.canonical_action_id);
    if (!id) return;
    map.set(id, Number(item.score) || 0);
  });
  return map;
}

function candidateScoreWithPair(baseScore, prevActionId, nextActionId, countPair) {
  const core = Number(baseScore) || 0;
  if (!toToken(prevActionId) || typeof countPair !== "function") return core;
  const pair = Number(countPair(prevActionId, nextActionId) || 0);
  if (!Number.isFinite(pair) || pair <= 0) return core;
  return core + 0.05 * Math.log1p(pair);
}

export function buildAgentTrajectoriesRuntime({
  scored = [],
  context = {},
  scope = "both",
  pairCount = null,
  hashFn = null,
} = {}) {
  const pool = normalizeScoredPool(scored);
  if (pool.length === 0) return [];

  const hasher = typeof hashFn === "function" ? hashFn : hashFnv1a;
  const countPair = typeof pairCount === "function" ? pairCount : () => 0;
  const scoreMap = actionScoreById(pool);

  const agentCount = Math.max(1, Math.min(6, Number(context.agent_count) || 6));
  const sampleCount = 5;
  const maxSteps = Math.max(1, Math.min(6, Number(context.agent_max_steps) || 4));
  const seedBase = `${toToken(context.context_key)}|${toToken(context.selected_mark)}|${toToken(scope)}`;

  const trajectories = [];
  for (let slot = 0; slot < agentCount; slot += 1) {
    const slotSeed = (hasher(`${seedBase}:${slot}`) ^ Math.imul(slot + 1, 2654435761)) >>> 0;
    const rand = mulberry32(slotSeed);
    const params = slotHyperparams(slot, agentCount, context);
    const slotRandomness = params.randomness;
    const slotSaturation = params.saturation;
    const slotStepMax = slotStepBudget(slot, agentCount, maxSteps, seedBase);
    const temperature = 0.05 + 0.95 * slotRandomness;

    const sequence = [];
    const trace = [];
    let stopReason = "max_steps";

    for (let stepIndex = 0; stepIndex < slotStepMax; stepIndex += 1) {
      const candidates = pool.filter((item) => !sequence.includes(item.canonical_action_id));
      if (candidates.length === 0) {
        stopReason = "no_candidates";
        trace.push({
          step_index: stepIndex,
          selected_action_id: null,
          entropy_norm: 0,
          stop_reason: stopReason,
        });
        break;
      }

      const prevActionId = sequence.length > 0 ? sequence[sequence.length - 1] : "";
      const candidateScores = candidates.map((item) =>
        candidateScoreWithPair(item.score, prevActionId, item.canonical_action_id, countPair)
      );
      const probabilities = softmax(candidateScores, temperature);
      const entropy = entropyNorm(probabilities);
      if (stepIndex > 0 && entropy >= slotSaturation) {
        stopReason = "entropy_saturation";
        trace.push({
          step_index: stepIndex,
          selected_action_id: null,
          entropy_norm: entropy,
          stop_reason: stopReason,
        });
        break;
      }

      const pickedIndex = weightedPick(probabilities, rand);
      const picked = candidates[Math.max(0, Math.min(candidates.length - 1, pickedIndex))];
      if (!picked) {
        stopReason = "sampling_failed";
        trace.push({
          step_index: stepIndex,
          selected_action_id: null,
          entropy_norm: entropy,
          stop_reason: stopReason,
        });
        break;
      }

      sequence.push(picked.canonical_action_id);
      trace.push({
        step_index: stepIndex,
        selected_action_id: picked.canonical_action_id,
        entropy_norm: entropy,
        stop_reason: null,
      });

      const uniqueFamilies = new Set(sequence.map((member) => familyToken(member)));
      const familyEntropy = uniqueFamilies.size / Math.max(1, sequence.length);
      if (sequence.length >= 2 && familyEntropy >= slotSaturation) {
        stopReason = "entropy_saturation";
        trace.push({
          step_index: stepIndex + 1,
          selected_action_id: null,
          entropy_norm: familyEntropy,
          stop_reason: stopReason,
        });
        break;
      }
      if (stepIndex + 1 >= slotStepMax) {
        stopReason = "max_steps";
        trace.push({
          step_index: stepIndex + 1,
          selected_action_id: null,
          entropy_norm: 0,
          stop_reason: stopReason,
        });
      }
    }

    if (sequence.length === 0) continue;
    const id = `trajectory.${toToken(scope) || "both"}.${slot}.${hasher(sequence.join("|")).toString(16).padStart(8, "0")}`;
    const memberScores = sequence.map((member) => Number(scoreMap.get(member)) || 0);
    const score = trajectoryScore(memberScores, slotStepMax);
    const entropyMean = buildTraceEntropyMean(trace);
    trajectories.push({
      id,
      kind: sequence.length > 1 ? "group" : "node",
      members: sequence.slice(),
      score,
      explain: {
        steps: sequence.length,
        entropy_mean: entropyMean,
      },
      trajectory_meta: {
        trajectory_id: id,
        scope: toToken(scope) || "both",
        agent_slot: slot,
        seed: slotSeed >>> 0,
        randomness: slotRandomness,
        saturation_thrd: slotSaturation,
        max_steps: slotStepMax,
        stop_reason: stopReason,
        trace,
      },
    });
  }

  const deduped = dedupeTrajectories(trajectories).sort((left, right) => {
    const leftRandomness = Number(left && left.trajectory_meta ? left.trajectory_meta.randomness : 1);
    const rightRandomness = Number(right && right.trajectory_meta ? right.trajectory_meta.randomness : 1);
    if (leftRandomness !== rightRandomness) return leftRandomness - rightRandomness;
    const leftScore = Number(left && left.score) || 0;
    const rightScore = Number(right && right.score) || 0;
    if (rightScore !== leftScore) return rightScore - leftScore;
    return toToken(left && left.id).localeCompare(toToken(right && right.id));
  });
  return selectDiverseSample(deduped, sampleCount);
}
