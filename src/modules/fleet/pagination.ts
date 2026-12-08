export async function collectAllPages<T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize = 500,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error("O tamanho da página deve ser um inteiro positivo.");
  }

  const records: T[] = [];
  for (let page = 0; ; page += 1) {
    const batch = await fetchPage(page * pageSize, (page + 1) * pageSize - 1);
    records.push(...batch);
    if (batch.length < pageSize) return records;
  }
}
