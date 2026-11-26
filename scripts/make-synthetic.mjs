#!/usr/bin/env node
// Синтетические данные для замеров: N участников и остатки примерно на 90% потребности.
//   node scripts/make-synthetic.mjs 1000 participants > /tmp/participants-1000.csv
//   node scripts/make-synthetic.mjs 1000 stock > /tmp/stock-1000.csv
// Генератор детерминированный: одинаковые N дают одинаковые файлы.
const n = Number(process.argv[2] ?? 1000);
const kind = process.argv[3] ?? 'participants';
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const weights = [0.05, 0.2, 0.3, 0.25, 0.15, 0.05];
const pickSize = () => {
  let r = rand();
  for (let i = 0; i < sizes.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return sizes[i];
  }
  return 'M';
};

if (kind === 'participants') {
  const lines = ['id,name,team,TSHIRT,HOODIE,BADGE,STICKERS'];
  for (let i = 1; i <= n; i += 1) {
    const hoodie = rand() < 0.6 ? pickSize() : '-';
    lines.push(`S${String(i).padStart(5, '0')},Участник ${i},Команда ${1 + (i % 25)},${pickSize()},${hoodie},ONE,ONE`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
} else {
  const lines = ['sku,size,qty,name'];
  for (let i = 0; i < sizes.length; i += 1) lines.push(`TSHIRT,${sizes[i]},${Math.round(n * weights[i] * 0.9)},Футболка`);
  for (let i = 0; i < sizes.length; i += 1) lines.push(`HOODIE,${sizes[i]},${Math.round(n * 0.6 * weights[i] * 0.9)},Худи`);
  lines.push(`BADGE,ONE,${n},Бейдж`, `STICKERS,ONE,${Math.round(n * 0.95)},Набор стикеров`);
  process.stdout.write(`${lines.join('\n')}\n`);
}
