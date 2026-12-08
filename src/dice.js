// Простой бросатель кубиков: "2d6+3", "1d8 + 1d6 - 1", "d20".

export function rollDie(sides) {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return (arr[0] % sides) + 1;
}

/** Возвращает { total, parts: [{dice:"2d6", rolls:[..]}|{value:3}], text } или null */
export function rollFormula(formula) {
  const src = String(formula).replace(/\s+/g, "").toLowerCase();
  if (!src) return null;
  const re = /([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/g;
  let m, total = 0, consumed = 0;
  const parts = [];
  while ((m = re.exec(src))) {
    if (m.index !== consumed) return null;
    consumed = re.lastIndex;
    if (m[3]) {
      const sign = m[1] === "-" ? -1 : 1;
      const count = Math.min(Number(m[2] || 1), 100);
      const sides = Number(m[3]);
      if (!sides) return null;
      const rolls = Array.from({ length: count }, () => rollDie(sides));
      total += sign * rolls.reduce((a, b) => a + b, 0);
      parts.push({ sign, dice: `${count}d${sides}`, rolls });
    } else {
      const sign = m[4] === "-" ? -1 : 1;
      total += sign * Number(m[5]);
      parts.push({ sign, value: Number(m[5]) });
    }
  }
  if (consumed !== src.length || !parts.length) return null;
  const text = parts
    .map((p, i) => {
      const s = p.sign < 0 ? "−" : i ? "+" : "";
      return p.dice ? `${s}[${p.rolls.join(",")}]` : `${s}${p.value}`;
    })
    .join(" ");
  return { total, parts, text };
}

/** Вытаскивает формулу из строки вида "1d6 Fire" -> "1d6" */
export function leadingFormula(str) {
  const m = String(str).match(/^\s*([\dd+\-\s]+?)(?=\s+[a-zа-я]|$)/i);
  return m && /d\d|^\s*\d+\s*$/.test(m[1]) ? m[1].trim() : null;
}

export const fmtMod = (n) => (n >= 0 ? "+" + n : "−" + Math.abs(n));
