/** Satu data asal untuk satu cabang tujuan. `target` = data cabang itu yang diperbarui, null = data baru */
export type Copy<Row, Branch = { id: string }> = { id: string; name: string; source: Row; branch: Branch; target: Row | null };

/** Cara membaca satu jenis data: `source_id` = data paling awal bila ia hasil salin */
export type Identity<Row> = (row: Row) => { name: string; source_id: string | null };

type BranchRow = { id: string; company_id: string | null };

/** Nama dianggap sama tanpa membedakan huruf besar/kecil, seperti saat dibuat manual */
export const nameKey = (company_id: string | null, name: string): string => `${company_id}:${name.trim().toLowerCase()}`;

/** Data paling awal dari sebuah salinan, supaya menyalin salinannya lagi tetap dikenali sebagai data yang sama */
export const originId = <Row extends BranchRow>(row: Row, identify: Identity<Row>): string => identify(row).source_id ?? row.id;

const planBranch = <Row extends BranchRow, Branch extends { id: string }>(
  sources: Row[], branch: Branch, existing: Row[], identify: Identity<Row>, updates: boolean
): Copy<Row, Branch>[] => {
  const keyOf = (row: Row) => nameKey(branch.id, identify(row).name);
  const byOrigin = new Map(existing.map((row) => [originId(row, identify), row]));
  const byName = new Map(existing.map((row) => [keyOf(row), row]));
  const holder = new Map(existing.map((row) => [keyOf(row), row.id]));

  const update = (source: Row, target: Row): Copy<Row, Branch> => {
    const key = keyOf(source);
    // yang tidak akan diperbarui, atau nama barunya sedang dipakai data lain di cabang itu, tetap memakai nama lamanya
    if (!updates || (holder.get(key) ?? target.id) !== target.id) return { id: target.id, name: identify(target).name, source, branch, target };
    holder.delete(keyOf(target));
    holder.set(key, target.id);
    return { id: target.id, name: identify(source).name, source, branch, target };
  };

  // yang asalnya sama lebih dulu, karena penggantian namanya bisa membebaskan nama untuk data baru
  const known = sources.flatMap((source) => {
    const target = byOrigin.get(originId(source, identify));
    return target ? [update(source, target)] : [];
  });
  const matched = new Set(known.map((copy) => copy.id));

  const rest = sources.flatMap((source): Copy<Row, Branch>[] => {
    if (byOrigin.has(originId(source, identify))) return [];
    const key = keyOf(source);
    const target = byName.get(key);
    // buatan sendiri yang namanya sama dianggap data yang sama, lalu dihubungkan
    if (target && !identify(target).source_id && !matched.has(target.id)) return [update(source, target)];
    if (holder.has(key)) return [];
    const id: string = crypto.randomUUID();
    holder.set(key, id);
    return [{ id, name: identify(source).name, source, branch, target: null }];
  });
  return [...known, ...rest];
};

/** Menentukan data mana yang dibuat dan mana yang diperbarui di tiap cabang tujuan. `updates` false = yang sudah ada dibiarkan */
export const planCopies = <Row extends BranchRow, Branch extends { id: string }>(
  sources: Row[], branches: Branch[], existing: Row[], identify: Identity<Row>, updates: boolean
): Copy<Row, Branch>[] =>
  branches.flatMap((branch) => planBranch(sources, branch, existing.filter((row) => row.company_id === branch.id), identify, updates));

/** Asal yang dicatat pada salinan. Menyalin balik ke cabang pembuatnya: data paling awal tidak menunjuk dirinya sendiri */
export const sourceIdOf = <Row extends BranchRow>({ id, source }: Copy<Row>, identify: Identity<Row>): string | null => {
  const origin = originId(source, identify);
  return id === origin ? null : origin;
};
