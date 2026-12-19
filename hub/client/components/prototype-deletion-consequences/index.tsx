export function PrototypeDeletionConsequences({
  className,
  consequences,
}: {
  className: string
  consequences: string[]
}) {
  return (
    <ul className={className}>
      <li>
        Hub <strong>deletes this branch</strong> from the repository.
      </li>
      {consequences.map((consequence) => (
        <li key={consequence}>{consequence}</li>
      ))}
    </ul>
  )
}
