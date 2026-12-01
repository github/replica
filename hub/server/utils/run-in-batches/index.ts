/**
 * Runs `run` for a few items at a time and returns results in input order. Each batch settles
 * before a failure is thrown, so no operation is left running after the caller stops.
 */
export async function runInBatches<Input, Output>(
  items: readonly Input[],
  size: number,
  run: (item: Input) => Promise<Output>,
) {
  const results: Output[] = []
  for (let offset = 0; offset < items.length; offset += size) {
    const batch = await Promise.allSettled(items.slice(offset, offset + size).map(run))
    for (const result of batch) {
      if (result.status === "rejected") throw result.reason
      results.push(result.value)
    }
  }
  return results
}
