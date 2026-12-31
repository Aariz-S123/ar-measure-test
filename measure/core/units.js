// Pure functions. All lengths are metres.
export const INCH = 0.0254

export function formatLength(m, units = 'imperial') {
  if (units === 'metric') {
    const cm = m * 100
    if (cm < 10) return `${cm.toFixed(1)} cm`
    if (Math.round(cm) < 100) return `${Math.round(cm)} cm`
    return `${m.toFixed(2)} m`
  }
  // Half inches below 3 ft, whole inches above (9", 35½", 3' 5").
  const halves = Math.round((m / INCH) * 2)
  if (halves < 72) {
    const whole = Math.floor(halves / 2)
    const half = halves % 2 ? '½' : ''
    return `${whole || !half ? whole : ''}${half}"`
  }
  const inches = Math.round(m / INCH)
  const ft = Math.floor(inches / 12)
  const rest = inches % 12
  return rest ? `${ft}' ${rest}"` : `${ft}'`
}

// "≈" marks a length whose scale has not been set from a known object.
export const formatResult = (m, units, exact) => `${exact ? '' : '≈ '}${formatLength(m, units)}`

export const formatExact = (m) => `${(m / INCH).toFixed(2)} in  ·  ${(m * 100).toFixed(1)} cm`

// Ruler graduations, coarse to fine: spacing and drawn length of each level, in metres.
export function tickLevels(units) {
  return units === 'metric'
    ? [{ step: 0.01, size: 0.01 }, { step: 0.005, size: 0.007 }, { step: 0.001, size: 0.004 }]
    : [{ step: INCH, size: 0.012 }, { step: INCH / 4, size: 0.007 }, { step: INCH / 8, size: 0.004 }]
}
