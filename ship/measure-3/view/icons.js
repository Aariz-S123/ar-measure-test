const icon = (body, size = 24) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
export const icons = {
  list: icon('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>', 22),
  undo: icon('<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5 5 0 0 1 0 10h-3"/>'),
  plus: icon('<path d="M12 4v16M4 12h16"/>', 34),
  ruler: icon('<rect x="2" y="8" width="20" height="8" rx="1.5"/><path d="M6 8v3M10 8v4M14 8v3M18 8v4"/>', 23),
  level: icon('<rect x="2" y="8" width="20" height="8" rx="4"/><path d="M9 8v8M15 8v8"/><circle cx="12" cy="12" r="1.4"/>', 23),
}
