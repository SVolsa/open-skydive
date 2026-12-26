// These are the only operations shared by the host and disposable desktop.
// Neither the model nor a renderer can supply a script, selector, file or URL.
export const width = 1360,
  height = 560

export function workflow(input) {
  if (
    !['local', 'codex'].includes(input?.planner) ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > 12
  )
    throw Error('Invalid workflow')
  const { kind, planner, limit } = input
  const save = { field: 'save' }
  if (kind === 'agenda') {
    const title = typeof input.title === 'string' && input.title.trim()
    const { slot } = input
    if (
      !title ||
      title.length > 96 ||
      /[\p{Cc}\p{Cf}]/u.test(title) ||
      !['morning', 'evening'].includes(slot)
    )
      throw Error('Invalid agenda')
    return {
      input: { kind, planner, limit, slot, title },
      steps: [{ field: slot }, { field: 'title', text: title }, save],
      draft: { slot, title },
    }
  }
  const q = input.quantity
  if (kind !== 'quotes' || !Number.isInteger(q) || q < 1 || q > 8) throw Error('Invalid quantity')
  // Independent oracle for the four fixed sample rows. The deadline is two days.
  const [vendor, price, fee, days] = [
    ['Juniper', 43, 90, 1],
    ['Cedar', 45, 27, 2],
    ['Pine', 48, 40, 2],
  ].sort((a, b) => q * (a[1] - b[1]) + a[2] - b[2])[0]
  const total = q * price + fee
  const rationale = q + '*' + price + '+' + fee + '=' + total + ', ' + days + ' days'
  return {
    input: { kind, planner, limit, quantity: q },
    steps: [
      { field: 'vendor', text: vendor },
      { field: 'total', text: String(total) },
      { field: 'rationale', text: rationale },
      save,
    ],
    draft: { vendor, total, rationale, id: 'PO-142' },
  }
}

export function goalFor(input, field) {
  const task =
    input.kind === 'agenda'
      ? 'Choose the ' + input.slot + ' slot and set the session title to ' + JSON.stringify(input.title) + '.'
      : 'Compare quotes for ' +
        input.quantity +
        ' kits. Pick the cheapest that arrives within two days, including one shipping fee. Enter vendor name, total (digits), rationale in the exact format Q*P+F=T, N days using numbers, no currency symbols.'
  return (
    task +
    ' Only edit the right-hand form. This turn target ' +
    field +
    '. Return only one click for a slot or Save, or click and type for a text field. Never submit with Enter.'
  )
}

export function checkProposal(step, bounds, actions) {
  const [click, type] = Array.isArray(actions) ? actions : []
  if (
    click?.name !== 'click' ||
    !Number.isFinite(click.x) ||
    !Number.isFinite(click.y) ||
    actions.length !== (step.text ? 2 : 1) ||
    (step.text && (type?.name !== 'type' || type.text !== step.text))
  )
    return false
  const x = Math.round((click.x * (width - 1)) / 1000),
    y = Math.round((click.y * (height - 1)) / 1000)
  return x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height
}
