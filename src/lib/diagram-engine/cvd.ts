// Simulated color vision deficiency, on linear sRGB.
//
// Brettel 1997 and Viénot 1999 use the precomputed parameters of libDaltonLens
// (https://github.com/DaltonLens/libDaltonLens, public domain). Machado 2009
// uses the authors' matrices at severities 0.0 to 1.0 in steps of 0.1, linearly
// interpolated between steps, as in DaltonLens-Python and colorspacious.
// Results are clamped to 0–1, as both libraries do before display.

import { clamp01, mul3, toGam, toLin, type Vec3 } from './color'

type Mat3 = readonly [Vec3, Vec3, Vec3]
interface Brettel { m1: Mat3, m2: Mat3, n: Vec3 }

const BRETTEL: Record<'protan' | 'deutan' | 'tritan', Brettel> = {
  protan: {
    m1: [[0.14980, 1.19548, -0.34528], [0.10764, 0.84864, 0.04372], [0.00384, -0.00540, 1.00156]],
    m2: [[0.14570, 1.16172, -0.30742], [0.10816, 0.85291, 0.03892], [0.00386, -0.00524, 1.00139]],
    n: [0.00048, 0.00393, -0.00441]
  },
  deutan: {
    m1: [[0.36477, 0.86381, -0.22858], [0.26294, 0.64245, 0.09462], [-0.02006, 0.02728, 0.99278]],
    m2: [[0.37298, 0.88166, -0.25464], [0.25954, 0.63506, 0.10540], [-0.01980, 0.02784, 0.99196]],
    n: [-0.00281, -0.00611, 0.00892]
  },
  tritan: {
    m1: [[1.01277, 0.13548, -0.14826], [-0.01243, 0.86812, 0.14431], [0.07589, 0.80500, 0.11911]],
    m2: [[0.93678, 0.18979, -0.12657], [0.06154, 0.81526, 0.12320], [-0.37562, 1.12767, 0.24796]],
    n: [0.03901, -0.02788, -0.01113]
  }
}

const VIENOT: Record<'protan' | 'deutan', Mat3> = {
  protan: [[0.11238, 0.88762, 0.0], [0.11238, 0.88762, 0.0], [0.00401, -0.00401, 1.0]],
  deutan: [[0.29275, 0.70725, 0.0], [0.29275, 0.70725, 0.0], [-0.02234, 0.02234, 1.0]]
}

// Machado, Oliveira & Fernandes 2009, severity 0.0, 0.1, … 1.0.
const MACHADO: Record<'protan' | 'deutan' | 'tritan', readonly Mat3[]> = {
  protan: [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[0.856167, 0.182038, -0.038205], [0.029342, 0.955115, 0.015544], [-0.00288, -0.001563, 1.004443]],
    [[0.734766, 0.334872, -0.069637], [0.05184, 0.919198, 0.028963], [-0.004928, -0.004209, 1.009137]],
    [[0.630323, 0.465641, -0.095964], [0.069181, 0.890046, 0.040773], [-0.006308, -0.007724, 1.014032]],
    [[0.539009, 0.579343, -0.118352], [0.082546, 0.866121, 0.051332], [-0.007136, -0.011959, 1.019095]],
    [[0.458064, 0.679578, -0.137642], [0.092785, 0.846313, 0.060902], [-0.007494, -0.016807, 1.024301]],
    [[0.38545, 0.769005, -0.154455], [0.100526, 0.829802, 0.069673], [-0.007442, -0.02219, 1.029632]],
    [[0.319627, 0.849633, -0.169261], [0.106241, 0.815969, 0.07779], [-0.007025, -0.028051, 1.035076]],
    [[0.259411, 0.923008, -0.18242], [0.110296, 0.80434, 0.085364], [-0.006276, -0.034346, 1.040622]],
    [[0.203876, 0.990338, -0.194214], [0.112975, 0.794542, 0.092483], [-0.005222, -0.041043, 1.046265]],
    [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]]
  ],
  deutan: [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[0.866435, 0.177704, -0.044139], [0.049567, 0.939063, 0.01137], [-0.003453, 0.007233, 0.99622]],
    [[0.760729, 0.319078, -0.079807], [0.090568, 0.889315, 0.020117], [-0.006027, 0.013325, 0.992702]],
    [[0.675425, 0.43385, -0.109275], [0.125303, 0.847755, 0.026942], [-0.00795, 0.018572, 0.989378]],
    [[0.605511, 0.52856, -0.134071], [0.155318, 0.812366, 0.032316], [-0.009376, 0.023176, 0.9862]],
    [[0.547494, 0.607765, -0.155259], [0.181692, 0.781742, 0.036566], [-0.01041, 0.027275, 0.983136]],
    [[0.498864, 0.674741, -0.173604], [0.205199, 0.754872, 0.039929], [-0.011131, 0.030969, 0.980162]],
    [[0.457771, 0.731899, -0.18967], [0.226409, 0.731012, 0.042579], [-0.011595, 0.034333, 0.977261]],
    [[0.422823, 0.781057, -0.203881], [0.245752, 0.709602, 0.044646], [-0.011843, 0.037423, 0.974421]],
    [[0.392952, 0.82361, -0.216562], [0.263559, 0.69021, 0.046232], [-0.01191, 0.040281, 0.97163]],
    [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]]
  ],
  tritan: [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[0.92667, 0.092514, -0.019184], [0.021191, 0.964503, 0.014306], [0.008437, 0.054813, 0.93675]],
    [[0.89572, 0.13333, -0.02905], [0.029997, 0.9454, 0.024603], [0.013027, 0.104707, 0.882266]],
    [[0.905871, 0.127791, -0.033662], [0.026856, 0.941251, 0.031893], [0.01341, 0.148296, 0.838294]],
    [[0.948035, 0.08949, -0.037526], [0.014364, 0.946792, 0.038844], [0.010853, 0.193991, 0.795156]],
    [[1.017277, 0.027029, -0.044306], [-0.006113, 0.958479, 0.047634], [0.006379, 0.248708, 0.744913]],
    [[1.104996, -0.046633, -0.058363], [-0.032137, 0.971635, 0.060503], [0.001336, 0.317922, 0.680742]],
    [[1.193214, -0.109812, -0.083402], [-0.058496, 0.97941, 0.079086], [-0.002346, 0.403492, 0.598854]],
    [[1.257728, -0.139648, -0.118081], [-0.078003, 0.975409, 0.102594], [-0.003316, 0.501214, 0.502102]],
    [[1.278864, -0.125333, -0.153531], [-0.084748, 0.957674, 0.127074], [-0.000989, 0.601151, 0.399838]],
    [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]]
  ]
}

/** The Machado matrix at a severity from 0 to 1. */
export function machadoMatrix (deficiency: 'protan' | 'deutan' | 'tritan', severity: number): Mat3 {
  const table = MACHADO[deficiency]
  const s = Math.min(1, Math.max(0, severity)) * 10
  const lo = Math.floor(s)
  const a = table[lo] ?? table[10]
  const b = table[Math.min(10, lo + 1)] ?? table[10]
  if (a === undefined || b === undefined) throw new Error('Machado table is incomplete.')
  const f = s - lo
  return a.map((row, i) => row.map((v, j) => v * (1 - f) + (b[i]?.[j] ?? 0) * f) as Vec3) as unknown as Mat3
}

/**
 * Every vision condition the lab knows. The research's objective used the
 * first eight (Machado at severity 0.6); Machado full dichromacy is reported only.
 */
export const CONDITIONS = [
  { id: 'normal', label: 'Normal vision', abbr: 'N' },
  { id: 'brettel-protan', label: 'Protanopia (Brettel)', abbr: 'P(Br)' },
  { id: 'vienot-protan', label: 'Protanopia (Viénot)', abbr: 'P(Vi)' },
  { id: 'brettel-deutan', label: 'Deuteranopia (Brettel)', abbr: 'D(Br)' },
  { id: 'vienot-deutan', label: 'Deuteranopia (Viénot)', abbr: 'D(Vi)' },
  { id: 'brettel-tritan', label: 'Tritanopia (Brettel)', abbr: 'T(Br)' },
  { id: 'protanomaly', label: 'Protanomaly (Machado)', abbr: 'Pa' },
  { id: 'deuteranomaly', label: 'Deuteranomaly (Machado)', abbr: 'Da' },
  { id: 'machado-protan', label: 'Protanopia (Machado)', abbr: 'P(Ma)' },
  { id: 'machado-deutan', label: 'Deuteranopia (Machado)', abbr: 'D(Ma)' },
  { id: 'machado-tritan', label: 'Tritanopia (Machado)', abbr: 'T(Ma)' }
] as const
export type Condition = typeof CONDITIONS[number]['id']
export const OBJECTIVE_CONDITIONS: readonly Condition[] = CONDITIONS.slice(0, 8).map((c) => c.id)
export const REPORTED_CONDITIONS: readonly Condition[] = CONDITIONS.slice(8).map((c) => c.id)
export const conditionAbbr = (c: Condition, severity = 0.6): string => {
  const abbr = CONDITIONS.find((x) => x.id === c)?.abbr ?? c
  return c === 'protanomaly' || c === 'deuteranomaly' ? `${abbr}${String(severity).replace(/^0/, '')}` : abbr
}

/** Linear sRGB as seen under a condition. `severity` applies to the two anomalies. */
export function simulateLin (rgb: Vec3, condition: Condition, severity = 0.6): Vec3 {
  let out: Vec3
  switch (condition) {
    case 'normal': return rgb
    case 'brettel-protan':
    case 'brettel-deutan':
    case 'brettel-tritan': {
      const p = BRETTEL[condition.slice(8) as 'protan' | 'deutan' | 'tritan']
      const d = rgb[0] * p.n[0] + rgb[1] * p.n[1] + rgb[2] * p.n[2]
      out = mul3(d >= 0 ? p.m1 : p.m2, rgb)
      break
    }
    case 'vienot-protan':
    case 'vienot-deutan':
      out = mul3(VIENOT[condition.slice(7) as 'protan' | 'deutan'], rgb)
      break
    case 'protanomaly': out = mul3(machadoMatrix('protan', severity), rgb); break
    case 'deuteranomaly': out = mul3(machadoMatrix('deutan', severity), rgb); break
    case 'machado-protan': out = mul3(machadoMatrix('protan', 1), rgb); break
    case 'machado-deutan': out = mul3(machadoMatrix('deutan', 1), rgb); break
    case 'machado-tritan': out = mul3(machadoMatrix('tritan', 1), rgb); break
  }
  return out.map(clamp01) as Vec3
}

/** Gamma-encoded sRGB (0–1) as seen under a condition. */
export const simulateSrgb = (rgb: Vec3, condition: Condition, severity = 0.6): Vec3 =>
  simulateLin(rgb.map(toLin) as Vec3, condition, severity).map(toGam) as Vec3
