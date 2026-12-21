import { Text } from "@primer/react"

export function PrototypeDeletionDetails({
  branchName,
  className,
  questionId,
}: {
  branchName: string
  className: string
  questionId: string
}) {
  return (
    <>
      <Text as="p" id={questionId}>
        Are you sure you want to delete <strong>{branchName}</strong>?
      </Text>
      <ul className={className}>
        <li>
          Hub <strong>deletes this branch</strong> from the repository.
        </li>
        <li>
          Share links stop working, but exported links may work briefly while Hub revokes them.
        </li>
        <li>Builds and reviews stay in Hub. Other prototypes are unaffected.</li>
      </ul>
    </>
  )
}
