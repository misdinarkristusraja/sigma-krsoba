export async function fetchAllPages<T>(load: (from: number, to: number) => PromiseLike<{data: T[] | null; error: any}>, pageSize = 1000): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await load(from, from + pageSize - 1);
    if (error) throw error;
    if (!data) throw new Error('Data tidak tersedia');
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}
