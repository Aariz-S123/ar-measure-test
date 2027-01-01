// Autocomplete over the catalogue. Runs on the device, with no network and no library.
const SMALL_WORDS = new Set(['the', 'of', 'a', 'an', 'and'])

export const normalise = (text) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()

// Build once, then reuse for every keystroke.
export function buildIndex({ groups, categories, entities }) {
  const entry = (item, category, kind) => {
    const names = [item.name, ...item.aliases].map(normalise)
    const group = groups.find((g) => g.id === category.group)
    const about = [...item.tags, ...(kind === 'entity' ? [category.name, ...category.aliases, ...category.tags] : []), group.name]
    return {
      id: item.id, name: item.name, kind, category: category.id, categoryName: category.name, group: group.id,
      names: names.map((text) => ({ text, words: text.split(' '), joined: text.replaceAll(' ', '') })),
      about: normalise(about.join(' ')).split(' '),
    }
  }
  return [
    ...categories.map((c) => entry(c, c, 'category')),
    ...entities.map((e) => entry(e, categories.find((c) => c.id === e.category), 'entity')),
  ]
}

// True when a becomes b with at most max typing slips (add, drop, change or swap letters).
export function nearly(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false
  let before = [], last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1)
    }
    if (Math.min(...row) > max) return false
    before = last
    last = row
  }
  return last[b.length] <= max
}

// Numbers must match exactly: a 737 is not a misspelt 747.
const slips = (word) => (/\d/.test(word) || word.length < 4 ? 0 : word.length < 6 ? 1 : 2)
const typo = (word, target) => {
  const max = slips(word)
  return max > 0 && (nearly(word, target, max) || (target.length > word.length && nearly(word, target.slice(0, word.length), max)))
}

// Higher is better, 0 is no match. Exact name > start of name > words of the name > its category or tags > typos.
function score(item, q) {
  let best = 0
  item.names.forEach((name, i) => {
    const alias = i ? 3 : 0
    const starts = q.words.every((w) => name.words.some((n) => n.startsWith(w)))
    const points = name.text === q.text ? 100
      : name.joined === q.joined ? 95
        : name.text.startsWith(`${q.text} `) ? 85
          // A whole word beats the start of one: "ship" means cruise ship, not shipping container.
          : starts ? 60 + 10 * (q.words.length / name.words.length) + 10 * (q.words.filter((w) => name.words.includes(w)).length / q.words.length)
            : q.joined.length > 2 && name.joined.startsWith(q.joined) ? 55 : 0
    if (points) best = Math.max(best, points - alias)
  })
  if (best) return best
  const words = [...item.names.flatMap((n) => n.words), ...item.about]
  if (q.words.every((w) => words.some((n) => n.startsWith(w)))) return 40
  const named = item.names.flatMap((n) => n.words)
  if (q.words.every((w) => named.some((n) => n.startsWith(w) || typo(w, n)))) return 25
  return item.names.some((n) => typo(q.joined, n.joined)) ? 20 : 0
}

// With nothing typed this lists the categories, which is the browse view.
export function search(index, query, { group = null, limit = 8 } = {}) {
  const pool = group ? index.filter((i) => i.group === group) : index
  const text = normalise(query)
  if (!text) return pool.filter((i) => i.kind === 'category')
  const all = text.split(' '), main = all.filter((w) => !SMALL_WORDS.has(w))
  const q = { text, joined: text.replaceAll(' ', ''), words: main.length ? main : all }
  const found = pool.map((item) => ({ item, points: score(item, q) })).filter((r) => r.points > 0)
  const real = found.filter((r) => r.points >= 40) // guess at typos only when nothing really matches
  return (real.length ? real : found)
    .sort((a, b) => b.points - a.points || (a.item.kind === 'category' ? 0 : 1) - (b.item.kind === 'category' ? 0 : 1)
      || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
    .slice(0, limit).map((r) => r.item)
}
