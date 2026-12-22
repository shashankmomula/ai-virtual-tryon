// A clean, accepted-looking set of photo facts; tests override what they need.
function makeFacts(overrides = {}) {
  return {
    personFound: true,
    people: 1,
    target: null,
    facing: 'front',
    framing: 'full',
    visible: { upper: true, legs: true, feet: true },
    subjectTooSmall: false,
    tooDark: false,
    blurry: false,
    gender: { value: 'man', confidence: 'high' },
    apparentMinor: false,
    bwPhoto: false,
    topLength: 'regular',
    longTopOverBottoms: false,
    outerLayers: [],
    outerLayerClosed: false,
    lowestVisible: 'feet',
    photoRotated: false,
    keepItems: [],
    ...overrides,
  };
}

module.exports = { makeFacts };
