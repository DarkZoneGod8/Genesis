export const items = {
  berrySeed: {name:'◆ Berry seed',color:'#f5cc68',limit:20},
  berries: {name:'Berries', color:'#e88675', limit:12},
  wood: {name:'Wood', color:'#dba674', limit:20},
  branches: {name:'Branches', color:'#b7c987', limit:16},
  stones: {name:'Stone', color:'#c1ced4', limit:16},
  axe: {name:'Stone axe', color:'#ecce88', limit:1, tool:true},
  pick: {name:'Pickaxe', color:'#a9d4da', limit:1, tool:true}
};
export const recipes = {
  axe: {stones:2, branches:1},
  pick: {stones:2, branches:2}
};

export function counts(slots) {
  const totals = Object.fromEntries(Object.keys(items).map(key=>[key,0]));
  for (const stack of slots) if (stack) totals[stack.kind] += stack.qty;
  return totals;
}

export function limit(pack, kind) {
  return Math.min(pack.stackLimit, items[kind].limit);
}

// Stage the whole exchange before committing. Inputs can free output slots.
export function exchange(pack, cost, output) {
  const slots = structuredClone(pack.slots);
  for (const [kind, amount] of Object.entries(cost)) {
    let left = amount;
    for (let i=slots.length-1; i>=0 && left; i--) {
      const stack = slots[i];
      if (stack?.kind !== kind) continue;
      const take = Math.min(left,stack.qty);
      stack.qty -= take;
      left -= take;
      if (!stack.qty) slots[i] = null;
    }
    if (left) return 'Need more '+items[kind].name;
  }
  for (const [kind, amount] of Object.entries(output)) {
    let left = amount;
    for (const empty of [false,true]) {
      for (let i=0; i<slots.length && left; i++) {
        if (empty ? slots[i] : slots[i]?.kind !== kind) continue;
        const stack = slots[i] ??= {kind,qty:0};
        const added = Math.min(left,limit(pack,kind)-stack.qty);
        stack.qty += added;
        left -= added;
      }
    }
    if (left) return 'Pack full';
  }
  pack.slots = slots;
  return '';
}

export function transfer(pack, {from,to,qty}) {
  if (![from,to].every(i=>Number.isInteger(i) && i>=0 && i<pack.slots.length) || from===to) return 'Invalid slot';
  const a = pack.slots[from], b = pack.slots[to];
  if (!a || !Number.isInteger(qty) || qty<1 || qty>a.qty) return 'Invalid quantity';
  if (b && b.kind!==a.kind) {
    if (qty!==a.qty) return 'Split into a free slot';
    [pack.slots[from],pack.slots[to]] = [b,a];
  } else {
    if (qty+(b?.qty??0)>limit(pack,a.kind)) return 'Stack limit reached';
    pack.slots[to] = {kind:a.kind, qty:qty+(b?.qty??0)};
    a.qty -= qty;
    if (!a.qty) pack.slots[from] = null;
  }
  return '';
}

export function equipped(pack) {
  const kind = pack.slots[pack.selected]?.kind;
  return items[kind]?.tool ? kind : null;
}
