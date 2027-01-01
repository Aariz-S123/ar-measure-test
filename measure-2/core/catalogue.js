// Two tiers: a category has a generic object, and an entity is one exact thing in a category.
// Every size is in metres. See content/catalogue.schema.json.
const AXES = ['length', 'height', 'width'] // the model's x, y and z

// Everything the app needs to place one object.
// fidelity: 'exact'    its own model
//           'stand-in' the category's model, scaled to this object's real size
//           'outline'  no model yet, so draw a box of the real size
export function resolveAsset(catalogue, id) {
  const entity = catalogue.entities.find((e) => e.id === id)
  const category = catalogue.categories.find((c) => c.id === (entity ? entity.category : id))
  if (!category) return null
  const facts = entity || category.generic
  const model = facts.model || (entity?.ownShape ? null : category.generic.model)
  return {
    id,
    name: (entity || category).name,
    category: category.id,
    categoryName: category.name,
    group: category.group,
    generic: !entity,
    size: facts.size,
    measure: facts.measure,
    value: facts.size[facts.measure],
    estimated: facts.estimated,
    note: facts.note,
    sourceUrl: facts.sourceUrl,
    model,
    fidelity: facts.model ? 'exact' : model ? 'stand-in' : 'outline',
  }
}

// Every object, smallest first.
export const allAssets = (catalogue) => [...catalogue.categories, ...catalogue.entities]
  .map(({ id }) => resolveAsset(catalogue, id)).sort((a, b) => a.value - b.value)

// [x, y, z] of the box drawn while a model loads or when there is none.
// An unknown side gets a guess, which is never shown as a number.
export const boxSize = (asset) => AXES.map((axis) => asset.size[axis] || asset.value * 0.35)

// How much to stretch a model along x, y and z so that 1 unit is 1 metre at the real size.
//   modelSize: [x, y, z] of the loaded file, in whatever unit it was made
// The headline dimension is always exact. An object's own model keeps its proportions. A stand-in
// also follows the other known dimensions, unless that would visibly distort it.
export function scaleFor(asset, modelSize, limit = 1.25) {
  const main = AXES.indexOf(asset.measure)
  const base = asset.value / modelSize[main]
  return AXES.map((axis, i) => {
    const known = asset.size[axis]
    if (i === main || asset.fidelity !== 'stand-in' || !known) return base
    const own = known / modelSize[i]
    return own / base <= limit && base / own <= limit ? own : base
  })
}

// Problems a JSON schema cannot see. An empty list means the catalogue is sound.
export function checkCatalogue({ unit, groups, categories, entities }) {
  const problems = []
  if (unit !== 'm') problems.push('unit must be m')
  const seen = new Set()
  for (const { id } of [...categories, ...entities]) {
    if (seen.has(id)) problems.push(`${id}: used twice`)
    seen.add(id)
  }
  for (const c of categories) if (!groups.some((g) => g.id === c.group)) problems.push(`${c.id}: unknown group ${c.group}`)
  for (const e of entities) if (!categories.some((c) => c.id === e.category)) problems.push(`${e.id}: unknown category ${e.category}`)
  for (const { id, generic, ...own } of [...categories, ...entities]) {
    const { size, measure, sourceUrl, estimated, model } = generic || own
    if (!(size[measure] > 0)) problems.push(`${id}: no ${measure}, which is its headline size`)
    if (!sourceUrl && !estimated) problems.push(`${id}: needs a source or must be marked estimated`)
    if (model && !model.licence) problems.push(`${id}: the model needs a licence`)
  }
  return problems
}
