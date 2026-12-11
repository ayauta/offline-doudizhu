/**
 * Neural v5 (DDZ5) mobile runtime in strict TypeScript.
 *
 * The binary decoder, floating point kernels and objective feature extractors
 * mirror the reference mobile runtime exactly; tensors match ddz_v5_ext.cpp.
 */

export const NUM_RANKS = 15;
export const V5_STATE_CH = 40;
export const V5_HIST_LEN = 15;
export const V5_HIST_DIM = 64;
export const V5_SCALAR_DIM = 57;
export const V5_ACT_CH = 8;
export const V5_ACT_SCALAR = 20;
export const V5_BELIEF_DIM = 15;

export const DECK_COUNTS = new Uint8Array([4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 1, 1]);

export const ACTION = Object.freeze({
  PASS: 0, SINGLE: 1, PAIR: 2, TRIPLE: 3, TRIPLE_1: 4, TRIPLE_2: 5,
  STRAIGHT: 6, PAIR_STRAIGHT: 7, AIRPLANE: 8, AIRPLANE_1: 9, AIRPLANE_2: 10,
  FOUR_2_SINGLES: 11, FOUR_2_PAIRS: 12, BOMB: 13, ROCKET: 14,
} as const);

export type RankAction = {
  readonly type: number;
  readonly main_rank: number;
  readonly chain_len: number;
  readonly num_cards: number;
  readonly c: Uint8Array;
};

export type NeuralV5PublicState = {
  readonly landlordSeat: number;
  readonly ownHand: Uint8Array;
  readonly handSizes: Uint8Array;
  readonly playedCounts: Uint8Array;
  readonly playedBy: readonly Uint8Array[];
  readonly bottomUnplayed: Uint8Array;
  readonly lastPlay: RankAction;
  readonly lastPlayer: number;
  readonly consecutivePasses: number;
  readonly turnNumber: number;
  readonly bombsPlayed: number;
  readonly lastMoveC: readonly Uint8Array[];
  readonly histC: readonly Uint8Array[];
  readonly histSeat: Int8Array;
  readonly histPass: Uint8Array;
  readonly histLen: number;
};

export type NeuralV5Arch = Readonly<{
  rankCh: number; histDim: number; rankProjDim: number; stateDim: number;
  actC1: number; actC2: number; actC3: number; actDim: number; numHeads: number;
}>;

type ResBlock1D = Readonly<{
  k: number; norm1W: Float32Array; norm1B: Float32Array; conv1W: Float32Array;
  norm2W: Float32Array; norm2B: Float32Array; conv2W: Float32Array;
}>;

type ResMlp = Readonly<{
  normW: Float32Array; normB: Float32Array; fc1W: Float32Array;
  fc1B: Float32Array; fc2W: Float32Array; fc2B: Float32Array;
}>;

type AttnWeights = Readonly<{
  norm1W: Float32Array; norm1B: Float32Array; qkvW: Float32Array; qkvB: Float32Array;
  outProjW: Float32Array; outProjB: Float32Array; norm2W: Float32Array; norm2B: Float32Array;
  ffn1W: Float32Array; ffn1B: Float32Array; ffn2W: Float32Array; ffn2B: Float32Array;
}>;

type NeuralV5RoleWeights = Readonly<{
  rankStemW: Float32Array; rankPos: Float32Array; rankB0: ResBlock1D;
  rankB1: ResBlock1D; rankB2: ResBlock1D; attn: AttnWeights;
  rankOutNormW: Float32Array; rankOutNormB: Float32Array;
  rankProjW: Float32Array; rankProjB: Float32Array;
  histInW: Float32Array; histInB: Float32Array;
  gruWih: Float32Array; gruWhh: Float32Array; gruBih: Float32Array; gruBhh: Float32Array;
  histNormW: Float32Array; histNormB: Float32Array;
  stateInW: Float32Array; stateInB: Float32Array; stateBlock: ResMlp;
  stateNormW: Float32Array; stateNormB: Float32Array;
  stateToActW: Float32Array; stateToActB: Float32Array;
  beliefFc1W: Float32Array; beliefFc1B: Float32Array;
  beliefFc2W: Float32Array; beliefFc2B: Float32Array;
  valueFc1W: Float32Array; valueFc1B: Float32Array;
  valueFc2W: Float32Array; valueFc2B: Float32Array;
  actConv1W: Float32Array; actConv1B: Float32Array;
  actConv2W: Float32Array; actConv2B: Float32Array;
  actConv3W: Float32Array; actConv3B: Float32Array;
  actProjFcW: Float32Array; actProjFcB: Float32Array;
  actProjNormW: Float32Array; actProjNormB: Float32Array;
  qInW0: Float32Array; qInW1: Float32Array; qInW2: Float32Array; qInB: Float32Array;
  qBlock: ResMlp; qOutNormW: Float32Array; qOutNormB: Float32Array;
  qOutFcW: Float32Array; qOutFcB: Float32Array;
}>;

export type NeuralV5Model = Readonly<{
  arch: NeuralV5Arch;
  roles: readonly NeuralV5RoleWeights[];
}>;

/* Base64 and CRC32, with no dependencies outside this module. */

const B64_TABLE = new Int8Array(128).fill(-1);
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
for (let i = 0; i < B64_ALPHABET.length; i += 1) B64_TABLE[B64_ALPHABET.charCodeAt(i)] = i;

export function decodeBase64ToBytes(b64: string): Uint8Array {
  let len = b64.length;
  while (len > 0 && b64.charCodeAt(len - 1) === 61) len -= 1;
  const out = new Uint8Array((len * 3) >> 2);
  let p = 0;
  let i = 0;
  while (i + 3 < len) {
    const a = B64_TABLE[b64.charCodeAt(i)] ?? 0;
    const b = B64_TABLE[b64.charCodeAt(i + 1)] ?? 0;
    const c = B64_TABLE[b64.charCodeAt(i + 2)] ?? 0;
    const d = B64_TABLE[b64.charCodeAt(i + 3)] ?? 0;
    const v = (a << 18) | (b << 12) | (c << 6) | d;
    out[p] = (v >> 16) & 255;
    out[p + 1] = (v >> 8) & 255;
    out[p + 2] = v & 255;
    p += 3;
    i += 4;
  }
  const rem = len - i;
  if (rem === 2) {
    const a = B64_TABLE[b64.charCodeAt(i)] ?? 0;
    const b = B64_TABLE[b64.charCodeAt(i + 1)] ?? 0;
    out[p] = ((a << 2) | (b >> 4)) & 255;
  } else if (rem === 3) {
    const a = B64_TABLE[b64.charCodeAt(i)] ?? 0;
    const b = B64_TABLE[b64.charCodeAt(i + 1)] ?? 0;
    const c = B64_TABLE[b64.charCodeAt(i + 2)] ?? 0;
    out[p] = ((a << 2) | (b >> 4)) & 255;
    out[p + 1] = (((b & 15) << 4) | (c >> 2)) & 255;
  }
  return out;
}

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32Bytes(bytes: Uint8Array, offset: number, length: number): number {
  let c = 0xffffffff;
  const end = offset + length;
  for (let i = offset; i < end; i += 1) {
    c = (CRC32_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/* DDZ5 binary decoder. */

export function decodeNeuralV5Model(input: string | Uint8Array | ArrayBuffer): NeuralV5Model {
  const bytes = typeof input === "string" ? decodeBase64ToBytes(input)
    : input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 28) throw new Error("DDZ5 model buffer too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 68 || bytes[1] !== 68 || bytes[2] !== 90 || bytes[3] !== 53) {
    throw new Error("Invalid DDZ5 magic header");
  }
  const version = view.getUint16(4, true);
  if (version !== 1) throw new Error("Unsupported DDZ5 version: " + version);
  const arch: NeuralV5Arch = {
    rankCh: view.getUint16(6, true), histDim: view.getUint16(8, true),
    rankProjDim: view.getUint16(10, true), stateDim: view.getUint16(12, true),
    actC1: view.getUint16(14, true), actC2: view.getUint16(16, true),
    actC3: view.getUint16(18, true), actDim: view.getUint16(20, true),
    numHeads: view.getUint16(22, true),
  };
  const expectedCrc = view.getUint32(24, true);
  if (crc32Bytes(bytes, 28, bytes.byteLength - 28) !== expectedCrc) {
    throw new Error("DDZ5 CRC32 mismatch");
  }

  let off = 28;
  const readF32 = (numel: number): Float32Array => {
    const out = new Float32Array(numel);
    for (let i = 0; i < numel; i += 1) {
      out[i] = view.getFloat32(off, true);
      off += 4;
    }
    return out;
  };
  const readQInt8 = (outCh: number, perCh: number): Float32Array => {
    const scales = new Float32Array(outCh);
    for (let o = 0; o < outCh; o += 1) {
      scales[o] = view.getFloat32(off, true);
      off += 4;
    }
    const out = new Float32Array(outCh * perCh);
    let idx = 0;
    for (let o = 0; o < outCh; o += 1) {
      const scale = scales[o] ?? 0;
      for (let j = 0; j < perCh; j += 1) {
        out[idx] = view.getInt8(off) * scale;
        off += 1;
        idx += 1;
      }
    }
    return out;
  };

  const rch = arch.rankCh, hdim = arch.histDim, rpdim = arch.rankProjDim;
  const sdim = arch.stateDim, ac1 = arch.actC1, ac2 = arch.actC2, ac3 = arch.actC3;
  const adim = arch.actDim, trunkIn = rpdim + hdim + V5_SCALAR_DIM;

  const readRes1D = (k: number): ResBlock1D => ({
    k,
    norm1W: readF32(rch), norm1B: readF32(rch), conv1W: readQInt8(rch, rch * k),
    norm2W: readF32(rch), norm2B: readF32(rch), conv2W: readQInt8(rch, rch * k),
  });
  const readResMLP = (dim: number): ResMlp => ({
    normW: readF32(dim), normB: readF32(dim), fc1W: readQInt8(dim, dim),
    fc1B: readF32(dim), fc2W: readQInt8(dim, dim), fc2B: readF32(dim),
  });

  const roles: NeuralV5RoleWeights[] = [];
  for (let r = 0; r < 3; r += 1) {
    const rankStemW = readQInt8(rch, V5_STATE_CH * 3);
    const rankPos = readF32(rch * NUM_RANKS);
    const rankB0 = readRes1D(3), rankB1 = readRes1D(5), rankB2 = readRes1D(3);
    const attn: AttnWeights = {
      norm1W: readF32(rch), norm1B: readF32(rch), qkvW: readQInt8(3 * rch, rch), qkvB: readF32(3 * rch),
      outProjW: readQInt8(rch, rch), outProjB: readF32(rch), norm2W: readF32(rch), norm2B: readF32(rch),
      ffn1W: readQInt8(2 * rch, rch), ffn1B: readF32(2 * rch), ffn2W: readQInt8(rch, 2 * rch), ffn2B: readF32(rch),
    };
    const rankOutNormW = readF32(rch), rankOutNormB = readF32(rch);
    const rankProjW = readQInt8(rpdim, rch * NUM_RANKS), rankProjB = readF32(rpdim);
    const histInW = readQInt8(hdim, V5_HIST_DIM), histInB = readF32(hdim);
    const gruWih = readQInt8(3 * hdim, hdim), gruWhh = readQInt8(3 * hdim, hdim);
    const gruBih = readF32(3 * hdim), gruBhh = readF32(3 * hdim);
    const histNormW = readF32(hdim), histNormB = readF32(hdim);
    const stateInW = readQInt8(sdim, trunkIn), stateInB = readF32(sdim);
    const stateBlock = readResMLP(sdim);
    const stateNormW = readF32(sdim), stateNormB = readF32(sdim);
    const stateToActW = readQInt8(adim, sdim), stateToActB = readF32(adim);
    const beliefFc1W = readQInt8(64, sdim), beliefFc1B = readF32(64);
    const beliefFc2W = readQInt8(V5_BELIEF_DIM, 64), beliefFc2B = readF32(V5_BELIEF_DIM);
    const valueFc1W = readQInt8(64, sdim), valueFc1B = readF32(64);
    const valueFc2W = readQInt8(1, 64), valueFc2B = readF32(1);
    const actConv1W = readQInt8(ac1, V5_ACT_CH * 3), actConv1B = readF32(ac1);
    const actConv2W = readQInt8(ac2, ac1 * 5), actConv2B = readF32(ac2);
    const actConv3W = readQInt8(ac3, ac2 * 3), actConv3B = readF32(ac3);
    const actProjFcW = readQInt8(adim, ac3 * NUM_RANKS + V5_ACT_SCALAR), actProjFcB = readF32(adim);
    const actProjNormW = readF32(adim), actProjNormB = readF32(adim);
    const qInW = readQInt8(adim, adim * 3), qInB = readF32(adim);
    const qBlock = readResMLP(adim);
    const qOutNormW = readF32(adim), qOutNormB = readF32(adim);
    const qOutFcW = readQInt8(1, adim), qOutFcB = readF32(1);

    const qInW0 = new Float32Array(adim * adim);
    const qInW1 = new Float32Array(adim * adim);
    const qInW2 = new Float32Array(adim * adim);
    for (let o = 0; o < adim; o += 1) {
      const src = o * adim * 3, dst = o * adim;
      for (let j = 0; j < adim; j += 1) {
        qInW0[dst + j] = qInW[src + j]!;
        qInW1[dst + j] = qInW[src + adim + j]!;
        qInW2[dst + j] = qInW[src + adim * 2 + j]!;
      }
    }

    roles.push({
      rankStemW, rankPos, rankB0, rankB1, rankB2, attn,
      rankOutNormW, rankOutNormB, rankProjW, rankProjB,
      histInW, histInB, gruWih, gruWhh, gruBih, gruBhh, histNormW, histNormB,
      stateInW, stateInB, stateBlock, stateNormW, stateNormB, stateToActW, stateToActB,
      beliefFc1W, beliefFc1B, beliefFc2W, beliefFc2B, valueFc1W, valueFc1B, valueFc2W, valueFc2B,
      actConv1W, actConv1B, actConv2W, actConv2B, actConv3W, actConv3B,
      actProjFcW, actProjFcB, actProjNormW, actProjNormB,
      qInW0, qInW1, qInW2, qInB, qBlock, qOutNormW, qOutNormB, qOutFcW, qOutFcB,
    });
  }

  if (off !== bytes.byteLength) {
    throw new Error("DDZ5 trailing bytes: consumed " + off + " of " + bytes.byteLength);
  }
  return { arch, roles };
}

/* Float32Array tensor kernels. */

export function sigmoid(x: number): number {
  if (x >= 0) return 1.0 / (1.0 + Math.exp(-x));
  const z = Math.exp(x);
  return z / (1.0 + z);
}

function siluInPlace(arr: Float32Array, len: number): void {
  for (let i = 0; i < len; i += 1) {
    const x = arr[i] ?? 0;
    arr[i] = x / (1.0 + Math.exp(-x));
  }
}

function linearInto(
  input: Float32Array, w: Float32Array, bias: Float32Array | null,
  inDim: number, outDim: number, out: Float32Array,
): void {
  const n4 = inDim & ~3;
  for (let o = 0; o < outDim; o += 1) {
    const row = o * inDim;
    let s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0, j = 0;
    for (; j < n4; j += 4) {
      s0 += input[j]! * w[row + j]!;
      s1 += input[j + 1]! * w[row + j + 1]!;
      s2 += input[j + 2]! * w[row + j + 2]!;
      s3 += input[j + 3]! * w[row + j + 3]!;
    }
    let sum = (s0 + s1) + (s2 + s3);
    for (; j < inDim; j += 1) sum += input[j]! * w[row + j]!;
    out[o] = bias !== null ? sum + bias[o]! : sum;
  }
}

function layerNormInto(
  input: Float32Array, w: Float32Array, b: Float32Array, dim: number, out: Float32Array,
): void {
  let mean = 0.0;
  for (let i = 0; i < dim; i += 1) mean += input[i]!;
  mean /= dim;
  let varSum = 0.0;
  for (let i = 0; i < dim; i += 1) {
    const d = input[i]! - mean;
    varSum += d * d;
  }
  const invStd = 1.0 / Math.sqrt(varSum / dim + 1e-5);
  for (let i = 0; i < dim; i += 1) out[i] = (input[i]! - mean) * invStd * w[i]! + b[i]!;
}

function groupNorm15Into(
  input: Float32Array, w: Float32Array, b: Float32Array,
  channels: number, groups: number, out: Float32Array,
): void {
  const chPerG = (channels / groups) | 0;
  const gLen = chPerG * NUM_RANKS;
  for (let g = 0; g < groups; g += 1) {
    const cStart = g * chPerG, base = cStart * NUM_RANKS;
    let mean = 0.0;
    for (let i = 0; i < gLen; i += 1) mean += input[base + i]!;
    mean /= gLen;
    let varSum = 0.0;
    for (let i = 0; i < gLen; i += 1) {
      const d = input[base + i]! - mean;
      varSum += d * d;
    }
    const invStd = 1.0 / Math.sqrt(varSum / gLen + 1e-5);
    for (let c = cStart; c < cStart + chPerG; c += 1) {
      const wc = w[c]! * invStd, bc = b[c]!, off = c * NUM_RANKS;
      for (let t = 0; t < NUM_RANKS; t += 1) out[off + t] = (input[off + t]! - mean) * wc + bc;
    }
  }
}

function conv1d15Into(
  input: Float32Array, w: Float32Array, bias: Float32Array | null,
  inCh: number, outCh: number, k: number, out: Float32Array,
): void {
  const pad = k >> 1, wStrideO = inCh * k;
  for (let oc = 0; oc < outCh; oc += 1) {
    const oBase = oc * NUM_RANKS, bVal = bias !== null ? bias[oc]! : 0.0;
    for (let t = 0; t < NUM_RANKS; t += 1) out[oBase + t] = bVal;
    const wOBase = oc * wStrideO;
    for (let ic = 0; ic < inCh; ic += 1) {
      const iBase = ic * NUM_RANKS, wBase = wOBase + ic * k;
      if (k === 3) {
        const w0 = w[wBase]!, w1 = w[wBase + 1]!, w2 = w[wBase + 2]!;
        out[oBase] = (out[oBase] ?? 0) + (input[iBase]! * w1 + input[iBase + 1]! * w2);
        for (let t = 1; t < 14; t += 1) {
          out[oBase + t] = (out[oBase + t] ?? 0) +
            ((input[iBase + t - 1]! * w0 + input[iBase + t]! * w1) + input[iBase + t + 1]! * w2);
        }
        out[oBase + 14] = (out[oBase + 14] ?? 0) + (input[iBase + 13]! * w0 + input[iBase + 14]! * w1);
      } else {
        for (let t = 0; t < NUM_RANKS; t += 1) {
          let sum = 0.0;
          for (let ki = 0; ki < k; ki += 1) {
            const pos = t + ki - pad;
            if (pos >= 0 && pos < NUM_RANKS) sum += input[iBase + pos]! * w[wBase + ki]!;
          }
          out[oBase + t] = (out[oBase + t] ?? 0) + sum;
        }
      }
    }
  }
}

/* Reusable preallocated buffers, one set per engine. */

function createScratch(a: NeuralV5Arch) {
  const rch = a.rankCh, hdim = a.histDim, rpdim = a.rankProjDim;
  const sdim = a.stateDim, adim = a.actDim;
  return {
    rank0: new Float32Array(rch * NUM_RANKS), rank1: new Float32Array(rch * NUM_RANKS),
    rank2: new Float32Array(rch * NUM_RANKS), tokens: new Float32Array(NUM_RANKS * rch),
    tokNorm: new Float32Array(rch), qkv: new Float32Array(NUM_RANKS * 3 * rch),
    scores: new Float32Array(NUM_RANKS), ctx: new Float32Array(rch),
    proj: new Float32Array(rch), ffn: new Float32Array(2 * rch),
    hRank: new Float32Array(rpdim), histRow: new Float32Array(V5_HIST_DIM),
    histIn: new Float32Array(hdim), gruH: new Float32Array(hdim),
    gruGi: new Float32Array(3 * hdim), gruGh: new Float32Array(3 * hdim),
    hHist: new Float32Array(hdim), trunkCat: new Float32Array(rpdim + hdim + V5_SCALAR_DIM),
    state0: new Float32Array(sdim), state1: new Float32Array(sdim),
    state2: new Float32Array(sdim), stateOut: new Float32Array(sdim),
    hSp: new Float32Array(adim), headHid: new Float32Array(64),
    beliefLogits: new Float32Array(V5_BELIEF_DIM), beliefProbs: new Float32Array(V5_BELIEF_DIM),
    valueLogit: new Float32Array(1), actIn: new Float32Array(V5_ACT_CH * NUM_RANKS),
    actC1: new Float32Array(a.actC1 * NUM_RANKS), actC2: new Float32Array(a.actC2 * NUM_RANKS),
    actC3: new Float32Array(a.actC3 * NUM_RANKS + V5_ACT_SCALAR),
    actProj: new Float32Array(adim), hA: new Float32Array(adim),
    qBase: new Float32Array(adim), q0: new Float32Array(adim),
    q1: new Float32Array(adim), q2: new Float32Array(adim),
    qOut: new Float32Array(1), stateGridF: new Float32Array(V5_STATE_CH * NUM_RANKS),
  };
}

type Scratch = ReturnType<typeof createScratch>;

export class NeuralV5Engine {
  readonly model: NeuralV5Model;
  readonly arch: NeuralV5Arch;
  private readonly b: Scratch;

  constructor(model: NeuralV5Model) {
    this.model = model;
    this.arch = model.arch;
    this.b = createScratch(model.arch);
  }

  private _runResBlock1D(x: Float32Array, blk: ResBlock1D): void {
    const b = this.b, rch = this.arch.rankCh, len = rch * NUM_RANKS;
    groupNorm15Into(x, blk.norm1W, blk.norm1B, rch, 8, b.rank1);
    siluInPlace(b.rank1, len);
    conv1d15Into(b.rank1, blk.conv1W, null, rch, rch, blk.k, b.rank2);
    groupNorm15Into(b.rank2, blk.norm2W, blk.norm2B, rch, 8, b.rank1);
    siluInPlace(b.rank1, len);
    conv1d15Into(b.rank1, blk.conv2W, null, rch, rch, blk.k, b.rank2);
    for (let i = 0; i < len; i += 1) x[i] = (x[i] ?? 0) + b.rank2[i]!;
  }

  private _runRankAttention(x: Float32Array, attn: AttnWeights): void {
    const b = this.b, rch = this.arch.rankCh, numHeads = this.arch.numHeads;
    const headDim = (rch / numHeads) | 0;
    const scale = 1.0 / Math.sqrt(headDim);
    const tokens = b.tokens, qkv = b.qkv;

    for (let t = 0; t < NUM_RANKS; t += 1) {
      const tBase = t * rch;
      for (let c = 0; c < rch; c += 1) tokens[tBase + c] = x[c * NUM_RANKS + t]!;
    }

    const qkvRow = new Float32Array(3 * rch);
    for (let t = 0; t < NUM_RANKS; t += 1) {
      const tok = tokens.subarray(t * rch, (t + 1) * rch);
      layerNormInto(tok, attn.norm1W, attn.norm1B, rch, b.tokNorm);
      linearInto(b.tokNorm, attn.qkvW, attn.qkvB, rch, 3 * rch, qkvRow);
      qkv.set(qkvRow, t * 3 * rch);
    }

    const scores = b.scores, ctx = b.ctx;
    for (let t = 0; t < NUM_RANKS; t += 1) {
      ctx.fill(0);
      for (let h = 0; h < numHeads; h += 1) {
        const qBase = t * 3 * rch + h * headDim;
        let maxS = -1e30;
        for (let s = 0; s < NUM_RANKS; s += 1) {
          const kBase = s * 3 * rch + rch + h * headDim;
          let dot = 0.0;
          for (let d = 0; d < headDim; d += 1) dot += qkv[qBase + d]! * qkv[kBase + d]!;
          const sc = dot * scale;
          scores[s] = sc;
          if (sc > maxS) maxS = sc;
        }
        let sumE = 0.0;
        for (let s = 0; s < NUM_RANKS; s += 1) {
          const e = Math.exp(scores[s]! - maxS);
          scores[s] = e;
          sumE += e;
        }
        const invSum = 1.0 / sumE, cOff = h * headDim;
        for (let s = 0; s < NUM_RANKS; s += 1) {
          const w = scores[s]! * invSum;
          const vBase = s * 3 * rch + 2 * rch + h * headDim;
          for (let d = 0; d < headDim; d += 1) {
            ctx[cOff + d] = (ctx[cOff + d] ?? 0) + w * qkv[vBase + d]!;
          }
        }
      }
      linearInto(ctx, attn.outProjW, attn.outProjB, rch, rch, b.proj);
      const tBase = t * rch;
      for (let c = 0; c < rch; c += 1) tokens[tBase + c] = (tokens[tBase + c] ?? 0) + b.proj[c]!;
    }

    for (let t = 0; t < NUM_RANKS; t += 1) {
      const tok = tokens.subarray(t * rch, (t + 1) * rch);
      layerNormInto(tok, attn.norm2W, attn.norm2B, rch, b.tokNorm);
      linearInto(b.tokNorm, attn.ffn1W, attn.ffn1B, rch, 2 * rch, b.ffn);
      siluInPlace(b.ffn, 2 * rch);
      linearInto(b.ffn, attn.ffn2W, attn.ffn2B, 2 * rch, rch, b.proj);
      const tBase = t * rch;
      for (let c = 0; c < rch; c += 1) tokens[tBase + c] = (tokens[tBase + c] ?? 0) + b.proj[c]!;
    }

    for (let c = 0; c < rch; c += 1) {
      const cBase = c * NUM_RANKS;
      for (let t = 0; t < NUM_RANKS; t += 1) x[cBase + t] = tokens[t * rch + c]!;
    }
  }

  private _runResMLP(
    x: Float32Array, blk: ResMlp, dim: number, b1: Float32Array, b2: Float32Array,
  ): void {
    layerNormInto(x, blk.normW, blk.normB, dim, b1);
    linearInto(b1, blk.fc1W, blk.fc1B, dim, dim, b2);
    // Two SiLU passes are intentional and required for exact parity.
    siluInPlace(b2, dim);
    siluInPlace(b2, dim);
    linearInto(b2, blk.fc2W, blk.fc2B, dim, dim, b1);
    for (let i = 0; i < dim; i += 1) x[i] = (x[i] ?? 0) + b1[i]!;
  }

  encodeState(
    role: number, stateGrid: Uint8Array, histSeq: Uint8Array, scalars: Float32Array,
  ) {
    const b = this.b, rw = this.model.roles[role]!;
    const a = this.arch;
    const rch = a.rankCh, hdim = a.histDim, rpdim = a.rankProjDim;
    const sdim = a.stateDim, adim = a.actDim;

    const sgF = b.stateGridF;
    for (let i = 0; i < V5_STATE_CH * NUM_RANKS; i += 1) sgF[i] = stateGrid[i]!;
    conv1d15Into(sgF, rw.rankStemW, null, V5_STATE_CH, rch, 3, b.rank0);
    const rLen = rch * NUM_RANKS;
    for (let i = 0; i < rLen; i += 1) b.rank0[i] = (b.rank0[i] ?? 0) + rw.rankPos[i]!;
    this._runResBlock1D(b.rank0, rw.rankB0);
    this._runResBlock1D(b.rank0, rw.rankB1);
    this._runResBlock1D(b.rank0, rw.rankB2);
    this._runRankAttention(b.rank0, rw.attn);
    groupNorm15Into(b.rank0, rw.rankOutNormW, rw.rankOutNormB, rch, 8, b.rank1);
    siluInPlace(b.rank1, rLen);
    linearInto(b.rank1, rw.rankProjW, rw.rankProjB, rLen, rpdim, b.hRank);
    siluInPlace(b.hRank, rpdim);

    const h = b.gruH;
    h.fill(0);
    const gi = b.gruGi, gh = b.gruGh, rowF = b.histRow;
    for (let t = 0; t < V5_HIST_LEN; t += 1) {
      const base = t * V5_HIST_DIM;
      for (let j = 0; j < V5_HIST_DIM; j += 1) rowF[j] = histSeq[base + j]!;
      linearInto(rowF, rw.histInW, rw.histInB, V5_HIST_DIM, hdim, b.histIn);
      siluInPlace(b.histIn, hdim);
      linearInto(b.histIn, rw.gruWih, rw.gruBih, hdim, 3 * hdim, gi);
      linearInto(h, rw.gruWhh, rw.gruBhh, hdim, 3 * hdim, gh);
      for (let i = 0; i < hdim; i += 1) {
        const rGate = sigmoid(gi[i]! + gh[i]!);
        const zGate = sigmoid(gi[hdim + i]! + gh[hdim + i]!);
        const nGate = Math.tanh(gi[2 * hdim + i]! + rGate * gh[2 * hdim + i]!);
        h[i] = (1.0 - zGate) * nGate + zGate * h[i]!;
      }
    }
    layerNormInto(h, rw.histNormW, rw.histNormB, hdim, b.hHist);

    const cat = b.trunkCat;
    cat.set(b.hRank, 0);
    cat.set(b.hHist, rpdim);
    cat.set(scalars, rpdim + hdim);
    linearInto(cat, rw.stateInW, rw.stateInB, cat.length, sdim, b.state0);
    siluInPlace(b.state0, sdim);
    this._runResMLP(b.state0, rw.stateBlock, sdim, b.state1, b.state2);
    layerNormInto(b.state0, rw.stateNormW, rw.stateNormB, sdim, b.stateOut);
    linearInto(b.stateOut, rw.stateToActW, rw.stateToActB, sdim, adim, b.hSp);
    siluInPlace(b.hSp, adim);

    linearInto(b.stateOut, rw.beliefFc1W, rw.beliefFc1B, sdim, 64, b.headHid);
    siluInPlace(b.headHid, 64);
    linearInto(b.headHid, rw.beliefFc2W, rw.beliefFc2B, 64, V5_BELIEF_DIM, b.beliefLogits);
    for (let r = 0; r < V5_BELIEF_DIM; r += 1) b.beliefProbs[r] = sigmoid(b.beliefLogits[r]!);

    linearInto(b.stateOut, rw.valueFc1W, rw.valueFc1B, sdim, 64, b.headHid);
    siluInPlace(b.headHid, 64);
    linearInto(b.headHid, rw.valueFc2W, rw.valueFc2B, 64, 1, b.valueLogit);

    return {
      hSp: b.hSp,
      beliefLogits: b.beliefLogits,
      beliefProbs: b.beliefProbs,
      valueLogit: b.valueLogit[0]!,
      valueProb: sigmoid(b.valueLogit[0]!),
    };
  }

  scoreActions(
    role: number, hSp: Float32Array, actGrid: Uint8Array, actScalars: Float32Array,
    numActions: number, outQ: Float32Array | null = null,
  ): Float32Array {
    const b = this.b, rw = this.model.roles[role]!, a = this.arch;
    const ac1 = a.actC1, ac2 = a.actC2, ac3 = a.actC3, adim = a.actDim;
    const c3Len = ac3 * NUM_RANKS, actInDim = c3Len + V5_ACT_SCALAR;

    linearInto(hSp, rw.qInW0, rw.qInB, adim, adim, b.qBase);
    const qBase = b.qBase, qInW1 = rw.qInW1, qInW2 = rw.qInW2;
    const q0 = b.q0, actIn = b.actIn, c1 = b.actC1, c2 = b.actC2, c3 = b.actC3, hA = b.hA;
    const qRes = outQ !== null && outQ.length >= numActions ? outQ : new Float32Array(numActions);
    const n4 = adim & ~3;

    for (let k = 0; k < numActions; k += 1) {
      const agOff = k * V5_ACT_CH * NUM_RANKS;
      for (let i = 0; i < V5_ACT_CH * NUM_RANKS; i += 1) actIn[i] = actGrid[agOff + i]!;
      conv1d15Into(actIn, rw.actConv1W, rw.actConv1B, V5_ACT_CH, ac1, 3, c1);
      siluInPlace(c1, ac1 * NUM_RANKS);
      conv1d15Into(c1, rw.actConv2W, rw.actConv2B, ac1, ac2, 5, c2);
      siluInPlace(c2, ac2 * NUM_RANKS);
      conv1d15Into(c2, rw.actConv3W, rw.actConv3B, ac2, ac3, 3, c3);
      siluInPlace(c3, c3Len);

      const asOff = k * V5_ACT_SCALAR;
      for (let j = 0; j < V5_ACT_SCALAR; j += 1) c3[c3Len + j] = actScalars[asOff + j]!;
      linearInto(c3, rw.actProjFcW, rw.actProjFcB, actInDim, adim, b.actProj);
      layerNormInto(b.actProj, rw.actProjNormW, rw.actProjNormB, adim, hA);
      siluInPlace(hA, adim);

      for (let o = 0; o < adim; o += 1) {
        const row = o * adim;
        let s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0, j = 0;
        for (; j < n4; j += 4) {
          s0 += hA[j]! * (qInW1[row + j]! + qInW2[row + j]! * hSp[j]!);
          s1 += hA[j + 1]! * (qInW1[row + j + 1]! + qInW2[row + j + 1]! * hSp[j + 1]!);
          s2 += hA[j + 2]! * (qInW1[row + j + 2]! + qInW2[row + j + 2]! * hSp[j + 2]!);
          s3 += hA[j + 3]! * (qInW1[row + j + 3]! + qInW2[row + j + 3]! * hSp[j + 3]!);
        }
        let sum = qBase[o]! + (s0 + s1) + (s2 + s3);
        for (; j < adim; j += 1) sum += hA[j]! * (qInW1[row + j]! + qInW2[row + j]! * hSp[j]!);
        q0[o] = sum / (1.0 + Math.exp(-sum));
      }

      this._runResMLP(q0, rw.qBlock, adim, b.q1, b.q2);
      layerNormInto(q0, rw.qOutNormW, rw.qOutNormB, adim, b.q1);
      siluInPlace(b.q1, adim);
      linearInto(b.q1, rw.qOutFcW, rw.qOutFcB, adim, 1, b.qOut);
      qRes[k] = b.qOut[0]!;
    }
    return qRes;
  }
}

/* Objective v5 feature extraction. */

export function writeThermo(dst: Uint8Array, offset: number, counts: Uint8Array): void {
  for (let r = 0; r < NUM_RANKS; r += 1) {
    const v = counts[r]!;
    dst[offset + r] = v > 0 ? 1 : 0;
    dst[offset + 15 + r] = v > 1 ? 1 : 0;
    dst[offset + 30 + r] = v > 2 ? 1 : 0;
    dst[offset + 45 + r] = v > 3 ? 1 : 0;
  }
}

export function extractStateObsV5(
  state: NeuralV5PublicState, seat: number,
  outGrid: Uint8Array, outHist: Uint8Array, outScalars: Float32Array,
): void {
  const nxt = (seat + 1) % 3, prv = (seat + 2) % 3, own = state.ownHand;
  const unseen = new Uint8Array(NUM_RANKS);
  for (let r = 0; r < NUM_RANKS; r += 1) {
    let u = DECK_COUNTS[r]! - state.playedCounts[r]! - own[r]!;
    if (u < 0) u = 0;
    if (u > 4) u = 4;
    unseen[r] = u;
  }

  writeThermo(outGrid, 0, own);
  writeThermo(outGrid, 60, unseen);
  writeThermo(outGrid, 120, state.bottomUnplayed);
  writeThermo(outGrid, 180, state.playedBy[seat]!);
  writeThermo(outGrid, 240, state.playedBy[nxt]!);
  writeThermo(outGrid, 300, state.playedBy[prv]!);
  writeThermo(outGrid, 360, state.lastPlay.c);
  writeThermo(outGrid, 420, state.lastMoveC[seat]!);
  writeThermo(outGrid, 480, state.lastMoveC[nxt]!);
  writeThermo(outGrid, 540, state.lastMoveC[prv]!);

  outHist.fill(0);
  const pad = V5_HIST_LEN - state.histLen;
  for (let i = 0; i < state.histLen; i += 1) {
    const rowOff = (pad + i) * V5_HIST_DIM;
    writeThermo(outHist, rowOff, state.histC[i]!);
    const rel = (state.histSeat[i]! - seat + 3) % 3;
    outHist[rowOff + 60 + rel] = 1;
    outHist[rowOff + 63] = state.histPass[i]!;
  }

  outScalars.fill(0);
  const role = (seat - state.landlordSeat + 3) % 3;
  outScalars[role] = 1.0;
  const ownSz = state.handSizes[seat]!;
  const nxtSz = state.handSizes[nxt]!;
  const prvSz = state.handSizes[prv]!;
  outScalars[3] = ownSz / 20.0;
  outScalars[4] = nxtSz / 20.0;
  outScalars[5] = prvSz / 20.0;
  outScalars[6] = (ownSz + nxtSz + prvSz) / 54.0;
  outScalars[7] = Math.min(state.bombsPlayed, 8) / 4.0;
  outScalars[8] = state.consecutivePasses / 2.0;
  outScalars[9] = state.lastPlay.type === ACTION.PASS ? 1.0 : 0.0;
  outScalars[10] = Math.min(state.turnNumber, 100) / 50.0;

  if (state.lastPlay.type === ACTION.PASS || state.lastPlayer < 0) {
    outScalars[11] = 1.0;
  } else {
    outScalars[12 + ((state.lastPlayer - seat + 3) % 3)] = 1.0;
  }
  const nxtClamped = Math.max(0, Math.min(20, nxtSz));
  const prvClamped = Math.max(0, Math.min(20, prvSz));
  outScalars[15 + nxtClamped] = 1.0;
  outScalars[36 + prvClamped] = 1.0;
}

export function extractActionsObsV5(
  ownHand: Uint8Array, actions: readonly RankAction[],
  outActGrid: Uint8Array, outActScalars: Float32Array,
): void {
  let ownTotal = 0;
  for (let r = 0; r < NUM_RANKS; r += 1) ownTotal += ownHand[r]!;
  const post = new Uint8Array(NUM_RANKS);
  for (let i = 0; i < actions.length; i += 1) {
    const a = actions[i]!;
    for (let r = 0; r < NUM_RANKS; r += 1) {
      const have = ownHand[r]!, take = a.c[r]!;
      post[r] = have >= take ? have - take : 0;
    }
    const agOff = i * V5_ACT_CH * NUM_RANKS;
    writeThermo(outActGrid, agOff, a.c);
    writeThermo(outActGrid, agOff + 60, post);

    const asOff = i * V5_ACT_SCALAR;
    for (let j = 0; j < V5_ACT_SCALAR; j += 1) outActScalars[asOff + j] = 0.0;
    if (a.type < 15) outActScalars[asOff + a.type] = 1.0;
    outActScalars[asOff + 15] = a.main_rank / 14.0;
    outActScalars[asOff + 16] = a.chain_len / 12.0;
    outActScalars[asOff + 17] = a.num_cards / 20.0;
    outActScalars[asOff + 18] = a.type === ACTION.PASS ? 1.0 : 0.0;
    outActScalars[asOff + 19] = Math.max(0, ownTotal - a.num_cards) / 20.0;
  }
}
