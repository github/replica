// Runs work items across slots; each slot takes the next item when it finishes one.
export async function runPool<T>(
  slots: number[],
  items: T[],
  work: (slot: number, item: T) => Promise<void>,
) {
  let next = 0
  await Promise.all(
    slots.map(async (slot) => {
      for (let item = items[next++]; item !== undefined; item = items[next++]) {
        await work(slot, item)
      }
    }),
  )
}
